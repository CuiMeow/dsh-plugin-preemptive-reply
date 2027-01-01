/**
 * Composer-side headless controller.
 *
 * It renders no visible UI; it owns:
 * 1. debounced draft prediction with AbortController cancellation and IME guard;
 * 2. an idle timer that reveals the cached answer without waiting for Enter;
 * 3. Enter/send interception that appends the question only after an answer
 *    was revealed (or is being revealed), with native fallback otherwise.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CompositionTracker } from './composition'
import { DEFAULT_CONFIG, normalizeDraftText, type PendingRevealInfo, type PreemptiveApi, type RuntimeConfig } from './shared'
import { useConfigForm } from './useConfigForm'

interface StatusDockProps {
  api: PreemptiveApi
  form: any
  tracker: CompositionTracker
  isComposerSendButton: (button: Element) => boolean
  useInput: (selector: (state: any) => any) => any
  useSession: (selector: (state: any) => any) => any
  inputActions: any
}

interface LocalRevealed extends PendingRevealInfo {
  sessionId: string
}

export function StatusDock(props: StatusDockProps) {
  const { api, form, tracker, isComposerSendButton, useInput, useSession, inputActions } = props

  const sessionId = useSession((s: any) => s?.sessionId) as string | undefined
  const running = Boolean(useSession((s: any) => s?.running))
  const draft = String(useInput((s: any) => s?.draft ?? '') ?? '')
  const phase = String(useInput((s: any) => s?.phase ?? 'plain') ?? 'plain')
  const attachmentIds = useInput((s: any) => s?.attachmentIds) as readonly unknown[] | undefined
  const occurrences = useInput((s: any) => s?.occurrences) as readonly unknown[] | undefined
  const attachmentCount = attachmentIds?.length ?? 0
  const occurrenceCount = occurrences?.length ?? 0

  const snapshot = useConfigForm(form)
  const stored = snapshot?.value as Partial<RuntimeConfig> | undefined
  const cfg: RuntimeConfig = { ...DEFAULT_CONFIG, ...(stored ?? {}) }
  const compositionRevision = useSyncExternalStore(tracker.subscribe, tracker.getSnapshot, tracker.getSnapshot)

  const [revealed, setRevealed] = useState<LocalRevealed | null>(null)
  const currentRevealed = revealed !== null && revealed.sessionId === sessionId ? revealed : null
  // The pending answer only belongs to the draft it was generated for. Once
  // the draft becomes a different question (or is cleared), the marker is
  // dropped and the new draft can be predicted and revealed on its own.
  const revealedMatchesDraft = currentRevealed !== null
    && normalizeDraftText(draft) === normalizeDraftText(currentRevealed.text)

  const abortRef = useRef<AbortController | null>(null)
  const committingRef = useRef(false)
  const settledRef = useRef<string | null>(null)
  const revealedRef = useRef<LocalRevealed | null>(null)
  const revealInFlightSessionRef = useRef<string | null>(null)
  const revealPromiseRef = useRef<Promise<void> | null>(null)
  const stateRef = useRef<any>(null)
  const attemptRevealRef = useRef<(text: string) => void>(() => undefined)
  const sendQuestionRef = useRef<() => Promise<void>>(async () => undefined)
  revealedRef.current = currentRevealed

  const draftEligible = Boolean(
    cfg.enabled
    && cfg.reverseTiming
    && sessionId
    && !running
    && phase === 'plain'
    && draft.trim().length > 0
    && draft.length <= cfg.maxDraftChars
    && !draft.trimStart().startsWith('/')
    && attachmentCount === 0
    && occurrenceCount === 0,
  )
  const canPredictNow = draftEligible && !revealedMatchesDraft

  stateRef.current = {
    sessionId,
    draft,
    running,
    phase,
    inputActions,
    canReveal: () => canPredictNow,
    canFinish: () => draftEligible,
  }

  // Restore an answer that is already visible but still waiting for its question.
  useEffect(() => {
    if (!sessionId) return
    let disposed = false
    void api.activate(sessionId).then((result) => {
      if (disposed || !result?.ok) return
      if (stateRef.current?.sessionId !== sessionId) return
      if (result.pending) {
        const info: LocalRevealed = {
          sessionId,
          text: result.pending.text,
          turn: result.pending.turn,
          assistantMessageId: result.pending.assistantMessageId,
        }
        revealedRef.current = info
        setRevealed(info)
      }
    }).catch(() => undefined)
    return () => { disposed = true }
  }, [api, sessionId])

  // If the draft becomes empty, non-plain, disabled, or the session starts
  // running after an answer was revealed, stop waiting for its question. The
  // same applies when the draft changes into a different question: the old
  // answer stays in the session, and the new text can be predicted on its own.
  useEffect(() => {
    if (currentRevealed === null || (draftEligible && revealedMatchesDraft)) return
    revealedRef.current = null
    setRevealed(null)
    void api.clearPending(currentRevealed.sessionId).catch(() => undefined)
  }, [
    api, currentRevealed?.sessionId, currentRevealed?.assistantMessageId, currentRevealed?.turn,
    draftEligible, revealedMatchesDraft,
  ])

  // Debounced prediction. Every draft/config/composition change aborts the previous RPC.
  useEffect(() => {
    abortRef.current?.abort()
    abortRef.current = null
    if (!canPredictNow || sessionId === undefined) return
    if (tracker.isActiveComposerComposing()) return

    let disposed = false
    const timer = window.setTimeout(() => {
      if (disposed) return
      const controller = new AbortController()
      abortRef.current = controller
      api.predict({ sessionId, text: draft }, controller.signal)
        .then((result) => {
          if (disposed || controller.signal.aborted) return
          // The idle timer may have fired while the model was still generating.
          if (result.status === 'ready' && settledRef.current === draft) {
            attemptRevealRef.current(draft)
          }
        })
        .catch(() => undefined)
    }, cfg.debounceMs)

    return () => {
      disposed = true
      window.clearTimeout(timer)
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [
    draft, sessionId, running, phase, attachmentCount, occurrenceCount, compositionRevision,
    canPredictNow, cfg.enabled, cfg.reverseTiming, cfg.debounceMs, cfg.routerProvider, cfg.routerModel,
    cfg.outputProvider, cfg.outputModel, cfg.fastSystemPrompt, cfg.hideThinking,
    cfg.cacheTtlMs, cfg.maxDraftChars, api, tracker,
  ])

  const attemptReveal = (text: string): void => {
    const state = stateRef.current
    if (committingRef.current) return
    if (!state || typeof state.sessionId !== 'string' || !state.canReveal()) return
    const sid = state.sessionId as string
    if (revealedRef.current?.sessionId === sid) return
    if (revealInFlightSessionRef.current === sid) return
    if (String(state.draft) !== text || settledRef.current !== text) return
    if (tracker.isActiveComposerComposing()) return

    revealInFlightSessionRef.current = sid
    const request = (async () => {
      try {
        const result = await api.reveal({ sessionId: sid, text })
        if (result?.ok && stateRef.current?.sessionId === sid) {
          const info: LocalRevealed = {
            sessionId: sid,
            text,
            turn: result.turn ?? 0,
            assistantMessageId: result.assistantMessageId ?? '',
          }
          revealedRef.current = info
          setRevealed(info)
        }
      } catch {
        // Miss/error: the next prediction completion or draft change can try again.
      }
    })()
    revealPromiseRef.current = request
    void request.finally(() => {
      if (revealPromiseRef.current !== request) return
      revealPromiseRef.current = null
      if (revealInFlightSessionRef.current === sid) revealInFlightSessionRef.current = null
    })
  }
  attemptRevealRef.current = attemptReveal

  // After the configured quiet interval the question is considered settled.
  // Reveal the cached answer now, without requiring Enter.
  useEffect(() => {
    settledRef.current = null
    if (!canPredictNow || sessionId === undefined) return
    if (tracker.isActiveComposerComposing()) return

    let disposed = false
    const timer = window.setTimeout(() => {
      if (disposed) return
      const state = stateRef.current
      if (!state || state.sessionId !== sessionId || String(state.draft) !== draft) return
      if (!state.canReveal()) return
      settledRef.current = draft
      attemptRevealRef.current(draft)
    }, cfg.revealDelayMs)

    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [
    draft, sessionId, running, phase, attachmentCount, occurrenceCount, compositionRevision,
    canPredictNow, cfg.enabled, cfg.reverseTiming, cfg.revealDelayMs, api, tracker,
  ])

  // Whether an already-revealed answer still belongs to the exact draft text.
  const answersCurrentDraft = (state: any): boolean => {
    const visible = revealedRef.current
    return visible !== null
      && typeof state?.sessionId === 'string'
      && visible.sessionId === state.sessionId
      && normalizeDraftText(String(state.draft ?? '')) === normalizeDraftText(visible.text)
  }

  const sendQuestion = async (): Promise<void> => {
    const state = stateRef.current
    if (!state || committingRef.current || typeof state.sessionId !== 'string') return
    const sid = state.sessionId as string
    const pendingKnown = answersCurrentDraft(state) || revealInFlightSessionRef.current === sid
    if (!pendingKnown || !state.canFinish()) return

    committingRef.current = true
    let committed = false
    try {
      // Enter may race with the reveal RPC started by the idle timer. Let the
      // answer commit finish first so the question always lands below it.
      if (revealInFlightSessionRef.current === sid && revealPromiseRef.current !== null) {
        try { await revealPromiseRef.current } catch { /* ignored */ }
      }

      const latest = stateRef.current
      const visible = revealedRef.current?.sessionId === sid ? revealedRef.current : null
      const matchesRevealed = visible !== null
        && normalizeDraftText(String(latest?.draft ?? '')) === normalizeDraftText(visible.text)
      if (matchesRevealed && latest?.sessionId === sid && latest.canFinish()) {
        const text = String(latest.draft)
        try {
          const result = await api.finishQuestion({ sessionId: sid, text })
          committed = result?.ok === true
        } catch {
          committed = false
        }
        if (committed) {
          if (revealedRef.current?.sessionId === sid) {
            revealedRef.current = null
            if (stateRef.current?.sessionId === sid) setRevealed(null)
          }
          if (stateRef.current?.sessionId === sid) {
            const current = String(stateRef.current.draft ?? '')
            if (current.startsWith(text)) {
              try { stateRef.current.inputActions.setDraft(current.slice(text.length)) } catch { /* editor between mount states */ }
            }
          }
        }
      }

      if (!committed) {
        // No usable Host pending (for example after a Host restart): clear any
        // stale local marker and fall back to DSH's ordinary send path.
        if (revealedRef.current?.sessionId === sid) {
          revealedRef.current = null
          if (stateRef.current?.sessionId === sid) setRevealed(null)
          void api.clearPending(sid).catch(() => undefined)
        }
        if (stateRef.current?.sessionId === sid) {
          try { stateRef.current.inputActions.submit() } catch { /* native composer unavailable */ }
        }
      }
    } finally {
      committingRef.current = false
    }
  }
  sendQuestionRef.current = sendQuestion

  // One capture-phase keydown listener is enough for the mounted composer.
  useEffect(() => {
    const swallow = (event: Event): void => {
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (!(target instanceof Element) || target.closest('[data-composer-input]') === null) return
      const card = target.closest('[data-composer-card]')
      // Let DSH's slash/@ trigger menu consume Enter while it is open.
      if (card?.querySelector('[data-composer-overlay] [role="listbox"], [data-composer-overlay] [role="menu"], [data-composer-overlay] [role="option"]') != null) return

      // IME safety: never treat a candidate-confirming Enter as a send, and never
      // treat a just-finished composition (legacy Safari late keydown) as one either.
      if (event.isComposing || event.keyCode === 229 || tracker.isComposing(target)) return

      if (committingRef.current) {
        swallow(event)
        return
      }
      const state = stateRef.current
      if (!state || typeof state.sessionId !== 'string') return
      const pendingKnown = answersCurrentDraft(state) || revealInFlightSessionRef.current === state.sessionId
      // No matching revealed answer: Enter is DSH's native send, not an interception.
      if (!pendingKnown || !state.canFinish()) return
      swallow(event)
      void sendQuestionRef.current()
    }

    const onClick = (event: MouseEvent): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('[data-composer-card]') === null) return
      const button = target.closest('button')
      if (button === null || button.hasAttribute('disabled')) return
      if (!isComposerSendButton(button)) return

      if (committingRef.current) {
        swallow(event)
        return
      }
      const state = stateRef.current
      if (!state || typeof state.sessionId !== 'string') return
      const pendingKnown = answersCurrentDraft(state) || revealInFlightSessionRef.current === state.sessionId
      if (!pendingKnown || !state.canFinish()) return
      swallow(event)
      void sendQuestionRef.current()
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('click', onClick, true)
    }
  }, [tracker, isComposerSendButton])

  // Headless: prediction, automatic reveal and Enter interception remain active,
  // but the composer shows no idle / predicting / ready status prompt.
  return null
}
