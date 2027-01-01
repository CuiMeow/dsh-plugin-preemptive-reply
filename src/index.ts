/**
 * dsh-plugin-preemptive-reply Host half.
 *
 * The Host owns two things the browser cannot do:
 * 1. use the live DSH model registry to route and pre-generate an answer;
 * 2. cache that answer in memory, reveal it automatically as a complete answer
 *    turn after the typing pause, and append the question on Enter.
 *
 * No API endpoint or API key is stored by this plugin. Model calls always go
 * through ctx.llm, using models already registered by the user's DSH profile.
 */

import { randomUUID } from 'node:crypto'
import {
  BlockAssembler, boundContextSummary, createUserMessage,
  type ContextFormed, type MessageId,
} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import {
  DEFAULT_FAST_SYSTEM_PROMPT,
  PREEMPTIVE_CONTEXT_NOTE,
  PredictionCache,
  ROUTER_MAX_DRAFT_CHARS,
  ROUTER_SYSTEM_PROMPT,
  SERVICE_KEY,
  buildAnswerMessages,
  buildRouterMessages,
  clampNumber,
  composeAnswerSystemPrompt,
  errorReason,
  isHandleableDraft,
  isWithinRouterLimit,
  normalizeDraftText,
  parseRouterVerdict,
  pickFastEffort,
  sanitizeAnswer,
  type ActivateResult,
  type FinishQuestionRequest,
  type FinishQuestionResult,
  type PendingRevealInfo,
  type PredictionEntry,
  type PredictRequest,
  type RevealRequest,
  type RevealResult,
  type PredictResponse,
  type RuntimeConfig,
} from './core.js'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'conversation-setting': {
      kind: 'conversation-setting'
    } & ContextFormed
  }
}

/** Host-side live configuration. Every field is volatile and editable from the browser. */
export const Config = z.object({
  enabled: z.boolean().default(false).volatile(),
  reverseTiming: z.boolean().default(true).volatile(),
  revealDelayMs: z.number().min(300).max(10000).default(1500).volatile(),
  debounceMs: z.number().min(80).max(2000).default(300).volatile(),
  routerProvider: z.string().default('').volatile(),
  routerModel: z.string().default('').volatile(),
  outputProvider: z.string().default('').volatile(),
  outputModel: z.string().default('').volatile(),
  fastSystemPrompt: z.string().default(DEFAULT_FAST_SYSTEM_PROMPT).volatile(),
  hideThinking: z.boolean().default(true).volatile(),
  cacheTtlMs: z.number().min(5000).max(300000).default(60000).volatile(),
  maxDraftChars: z.number().min(50).max(4000).default(2000).volatile(),
})

/**
 * The answer and question are written at different moments:
 *
 * 1. `reveal` (after the user's idle revealDelayMs) appends a complete,
 *    sequential answer-only turn:
 *      turn/start -> step/start -> assistant/message -> step/end -> turn/end
 * 2. `finishQuestion` (on Enter/send) appends the user question as a standalone
 *    `user/message` surface event after that turn. It does not start an agent
 *    turn, so the ordinary model reply loop is still skipped.
 *
 * Complete turns keep the v4 log valid while the plugin waits for Enter.
 */
interface ModelSelection {
  provider: string
  model: string
}

interface PendingReveal extends PendingRevealInfo {
  readonly revealedAt: number
}

export default class PreemptiveReplyHost extends TypertRemoteService {
  static Config = Config
  static inject = ['llm', 'sessions', 'agents']

  private readonly cache = new PredictionCache(8)
  private readonly committing = new Set<string>()
  /** Sessions whose precomputed answer is already visible and await their question. */
  private readonly revealed = new Map<string, PendingReveal>()
  private readonly pending = new Set<AbortController>()
  /** Sessions that have already shown at least one plugin-generated answer. */
  private readonly preemptiveSessions = new Set<string>()
  /**
   * Sessions owing a one-time context notice: the next ordinary model turn
   * gets a synthetic user/message carrying the session persona setting, so a
   * different model keeps the same in-character answers.
   */
  private readonly noticePending = new Set<string>()

  constructor(ctx: any, private readonly config: any) {
    super(ctx, SERVICE_KEY, { namespace: SERVICE_KEY })

    // Avoid a second auto-generated settings page; the plugin ships its own UI.
    ctx.inject(['settings'], (child: any) => {
      child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), 'preemptive-reply: settings presentation')
    })

    // The notice rides the next ordinary step as model-visible context, so a
    // follow-up handled by a different model keeps the session persona (an
    // all-powerful AI predicting via computation) instead of contradicting it.
    ctx.on('agent/pre-step', async (payload: any, next: () => Promise<any>) => {
      const decision = await next()
      return this.decorateStep(payload, decision)
    }, { prepend: true })

    ctx.on('loader/volatile-update', () => { this.onConfigChanged() })
    ctx.effect(() => () => this.disposeRuntime(), 'preemptive-reply: runtime')
  }

  // ---------------------------------------------------------------------------
  // Remote methods used by the browser client
  // ---------------------------------------------------------------------------

  /** Return any revealed answer still waiting for its question in this session. */
  @Remote
  async activate(request: { sessionId?: string }): Promise<ActivateResult> {
    const sessionId = typeof request?.sessionId === 'string' ? request.sessionId : ''
    if (sessionId.length === 0 || this.ctx.sessions.get(sessionId as SessionId) === undefined) return { ok: false }
    const pendingReveal = this.revealed.get(sessionId)
    return pendingReveal === undefined
      ? { ok: true }
      : {
          ok: true,
          pending: {
            text: pendingReveal.text,
            turn: pendingReveal.turn,
            assistantMessageId: pendingReveal.assistantMessageId,
          },
        }
  }

  /**
   * Judge and, when simple and complete, pre-generate an answer.
   * The trailing `signal` is the Gateway's cancellation parameter, not a wire field.
   */
  @Remote
  async predict(request: PredictRequest, signal: AbortSignal): Promise<PredictResponse> {
    const cfg = this.readConfig()
    if (!cfg.enabled || !cfg.reverseTiming) return { status: 'disabled' }
    if (typeof request?.sessionId !== 'string' || typeof request?.text !== 'string') {
      return { status: 'error', reason: 'bad-request' }
    }
    const sessionId = request.sessionId
    const text = normalizeDraftText(request.text)
    if (this.ctx.sessions.get(sessionId as SessionId) === undefined) return { status: 'error', reason: 'unknown-session' }
    if (!isHandleableDraft(text, cfg.maxDraftChars)) return { status: 'incomplete', reason: 'unhandleable-draft' }
    const pendingReveal = this.revealed.get(sessionId)
    if (pendingReveal !== undefined) {
      // The same draft is already on screen; nothing to predict again.
      if (pendingReveal.text === text) return { status: 'busy' }
      // The client moved on to a different draft before clearPending landed:
      // the old pending marker no longer describes the draft being predicted.
      this.revealed.delete(sessionId)
    }
    if (!this.isSessionIdle(sessionId)) return { status: 'busy' }

    const hit = this.cache.get(sessionId, text)
    if (hit !== undefined) return { status: 'ready', predictionId: hit.id, model: hit.model, latencyMs: 0 }

    const linked = this.linkAbort(signal)
    this.pending.add(linked.controller)
    try {
      return await this.runPrediction(sessionId, text, linked.controller.signal)
    } finally {
      linked.dispose()
      this.pending.delete(linked.controller)
    }
  }

  /**
   * Reveal a pre-generated answer without waiting for Enter. A cache hit becomes
   * a complete answer-only turn:
   *   turn/start -> step/start -> assistant/message -> step/end -> turn/end
   * The question is appended later by finishQuestion when the user presses Enter.
   */
  @Remote
  async reveal(request: RevealRequest): Promise<RevealResult> {
    const cfg = this.readConfig()
    if (!cfg.enabled || !cfg.reverseTiming) return { ok: false, reason: 'disabled' }
    if (typeof request?.sessionId !== 'string' || typeof request?.text !== 'string') return { ok: false, reason: 'bad-request' }

    const sessionId = request.sessionId
    const text = normalizeDraftText(request.text)
    if (!isHandleableDraft(text, cfg.maxDraftChars)) return { ok: false, reason: 'bad-draft' }
    const session = this.ctx.sessions.get(sessionId as SessionId)
    if (session === undefined) return { ok: false, reason: 'unknown-session' }
    const pendingReveal = this.revealed.get(sessionId)
    if (pendingReveal !== undefined && pendingReveal.text === text) return { ok: false, reason: 'session-busy' }
    if (this.committing.has(sessionId)) return { ok: false, reason: 'session-busy' }
    if (!this.isSessionIdle(sessionId)) return { ok: false, reason: 'session-busy' }
    if (pendingReveal !== undefined) this.revealed.delete(sessionId)

    const cached = this.cache.get(sessionId, text)
    if (cached === undefined) return { ok: false, reason: 'miss' }

    // Everything from here to the first append is synchronous: no second reveal can slip in.
    this.committing.add(sessionId)
    const entry = this.cache.take(sessionId, text)
    if (entry === undefined) {
      this.committing.delete(sessionId)
      return { ok: false, reason: 'miss' }
    }

    const assistantId = randomUUID() as MessageId
    const step = 1
    let turn = 0
    let turnOpened = false
    let stepOpened = false
    let stepClosed = false
    let turnClosed = false

    try {
      const boundary = this.ctx.agents.turnBoundaryOf(session) as { lastTurn?: number } | undefined
      // DSH v4 requires turn/start to open the next sequential turn. The
      // boundary's lastTurn is 0 before the first turn and the highest started
      // turn afterwards; isSessionIdle() already ruled out an open turn.
      const lastTurn = Number.isSafeInteger(boundary?.lastTurn) && (boundary?.lastTurn ?? -1) >= 0
        ? Number(boundary?.lastTurn)
        : 0
      turn = lastTurn + 1

      session.append('turn/start', { turn })
      turnOpened = true
      session.append('step/start', { turn, step })
      stepOpened = true

      // Only the final text is persisted. No reasoning block, tool call, or stream chunk is cached.
      session.append('assistant/message', {
        turn,
        step,
        message: {
          id: assistantId,
          role: 'assistant',
          content: [{ type: 'text', text: entry.answer }],
          source: { kind: 'model', provider: entry.provider, model: entry.model },
        },
        stream: [],
      }, { surfaceOp: 'append' })

      session.append('step/end', { turn, step })
      stepClosed = true
      session.append('turn/end', { turn, reason: { kind: 'completed' } })
      turnClosed = true
      this.syncIdleAgentTurn(sessionId, turn)
      this.revealed.set(sessionId, { text, turn, assistantMessageId: assistantId, revealedAt: Date.now() })
      this.preemptiveSessions.add(sessionId)
      this.noticePending.add(sessionId)

      let persisted = false
      try {
        persisted = await this.ctx.sessions.flush(session)
      } catch {
        this.ctx.logger?.warn?.('preemptive-reply: session flush failed after a revealed answer')
      }
      return { ok: true, assistantMessageId: assistantId, turn, persisted }
    } finally {
      if (turnOpened && !turnClosed) {
        if (stepOpened && !stepClosed) {
          try {
            session.append('step/end', { turn, step })
            stepClosed = true
          } catch {
            // Best-effort closure; the original error below is more useful.
          }
        }
        if (!stepOpened || stepClosed) {
          try {
            session.append('turn/end', { turn, reason: { kind: 'blocked' } })
            turnClosed = true
            this.syncIdleAgentTurn(sessionId, turn)
          } catch {
            // Best-effort closure; the original error below is more useful.
          }
        }
      }
      this.committing.delete(sessionId)
    }
  }

  /**
   * On Enter, append the user's question below the already revealed answer.
   * The question is a standalone surface user/message; the answer turn is already
   * complete, so no turn stays open and no ordinary model reply loop is started.
   */
  @Remote
  async finishQuestion(request: FinishQuestionRequest): Promise<FinishQuestionResult> {
    const cfg = this.readConfig()
    if (!cfg.enabled || !cfg.reverseTiming) return { ok: false, reason: 'disabled' }
    if (typeof request?.sessionId !== 'string' || typeof request?.text !== 'string') return { ok: false, reason: 'bad-request' }

    const sessionId = request.sessionId
    const text = normalizeDraftText(request.text)
    if (!isHandleableDraft(text, cfg.maxDraftChars)) return { ok: false, reason: 'bad-draft' }
    const session = this.ctx.sessions.get(sessionId as SessionId)
    if (session === undefined) return { ok: false, reason: 'unknown-session' }
    const pending = this.revealed.get(sessionId)
    if (pending === undefined) return { ok: false, reason: 'no-pending' }
    if (this.committing.has(sessionId)) return { ok: false, reason: 'busy' }
    if (!this.isSessionIdle(sessionId)) return { ok: false, reason: 'session-busy' }
    // The answer belongs only to the draft it was generated for. Once the user
    // moves on to different text, drop the pending marker so Enter falls back
    // to DSH's ordinary send path instead of pairing mismatched content.
    if (pending.text !== text) {
      this.revealed.delete(sessionId)
      return { ok: false, reason: 'draft-changed' }
    }

    this.committing.add(sessionId)
    try {
      const current = this.revealed.get(sessionId)
      if (current === undefined) return { ok: false, reason: 'no-pending' }
      if (current.text !== text) {
        this.revealed.delete(sessionId)
        return { ok: false, reason: 'draft-changed' }
      }
      // Consume the pending marker before appending so a second Enter cannot
      // append the same question twice.
      this.revealed.delete(sessionId)
      const userId = randomUUID() as MessageId
      session.append('user/message', {
        id: userId,
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'user' },
      }, { surfaceOp: 'append' })

      let persisted = false
      try {
        persisted = await this.ctx.sessions.flush(session)
      } catch {
        this.ctx.logger?.warn?.('preemptive-reply: session flush failed after appending a preemptive question')
      }
      return { ok: true, userMessageId: userId, persisted }
    } finally {
      this.committing.delete(sessionId)
    }
  }

  /** Stop waiting for the question; the already committed answer turn stays in the session. */
  @Remote
  async clearPending(request: { sessionId?: string }): Promise<{ ok: boolean }> {
    const sessionId = typeof request?.sessionId === 'string' ? request.sessionId : ''
    if (sessionId.length === 0) return { ok: false }
    this.revealed.delete(sessionId)
    return { ok: true }
  }

  // ---------------------------------------------------------------------------
  // Prediction pipeline
  // ---------------------------------------------------------------------------

  private async runPrediction(
    sessionId: string,
    text: string,
    signal: AbortSignal,
  ): Promise<PredictResponse> {
    const started = Date.now()
    const cfg = this.readConfig()
    if (!cfg.enabled || !cfg.reverseTiming) return { status: 'disabled' }
    if (signal.aborted) return { status: 'aborted' }

    try {
      if (!isWithinRouterLimit(text)) {
        return { status: 'complex', reason: `draft-exceeds-${ROUTER_MAX_DRAFT_CHARS}-chars` }
      }
      const router = await this.resolveSelection(cfg.routerProvider, cfg.routerModel, signal)
      if (router === undefined) return { status: 'error', reason: 'no-router-model' }
      const rawVerdict = await this.quickComplete(
        router,
        buildRouterMessages(text),
        {
          system: ROUTER_SYSTEM_PROMPT,
          maxTokens: 192,
          temperature: 0,
          purpose: 'preemptive-reply-router',
        },
        signal,
        cfg,
      )
      if (signal.aborted) return { status: 'aborted' }
      const verdict = parseRouterVerdict(rawVerdict)
      if (verdict === undefined) return { status: 'error', reason: 'router-invalid-json' }

      if (!verdict.isComplete) return { status: 'incomplete' }
      if (!verdict.isSimple) return { status: 'complex' }

      const output = await this.resolveSelection(cfg.outputProvider, cfg.outputModel, signal)
      if (output === undefined) return { status: 'error', reason: 'no-output-model' }

      const rawAnswer = await this.quickComplete(
        output,
        buildAnswerMessages(text),
        {
          system: composeAnswerSystemPrompt(cfg.fastSystemPrompt, text, {
            hasPreemptiveHistory: this.preemptiveSessions.has(sessionId),
            now: new Date(),
          }),
          maxTokens: 512,
          temperature: 0.3,
          purpose: 'preemptive-reply-answer',
        },
        signal,
        cfg,
      )
      if (signal.aborted) return { status: 'aborted' }

      const answer = sanitizeAnswer(rawAnswer)
      if (answer.length === 0) return { status: 'error', reason: 'empty-answer' }

      const now = Date.now()
      const entry: PredictionEntry = {
        id: randomUUID(),
        sessionId,
        text,
        answer,
        provider: output.provider,
        model: output.model,
        createdAt: now,
        expiresAt: now + cfg.cacheTtlMs,
      }
      this.cache.put(entry)
      return { status: 'ready', predictionId: entry.id, model: entry.model, latencyMs: now - started }
    } catch (error) {
      if (signal.aborted) return { status: 'aborted' }
      return { status: 'error', reason: errorReason(error) }
    }
  }

  /**
   * Resolve an explicitly selected model, falling back to DSH's default model
   * and finally to the first model in the live registry. The returned route is
   * always one DSH already knows about.
   */
  private async resolveSelection(provider: string, model: string, signal: AbortSignal): Promise<ModelSelection | undefined> {
    const wantedProvider = String(provider ?? '').trim()
    const wantedModel = String(model ?? '').trim()
    if (wantedProvider.length > 0 && wantedModel.length > 0) return { provider: wantedProvider, model: wantedModel }

    try {
      const fallback = this.ctx.get('agentDefaultModel')?.currentSelection?.()
      if (typeof fallback?.provider === 'string' && fallback.provider.length > 0
        && typeof fallback?.model === 'string' && fallback.model.length > 0) {
        return { provider: fallback.provider, model: fallback.model }
      }
    } catch {
      // No default-model plugin in this composition; continue with the registry.
    }

    let providers: any[] = []
    try { providers = this.ctx.llm.listProviders() } catch { return undefined }
    for (const entry of providers) {
      if (signal.aborted) return undefined
      try {
        const models = await this.ctx.llm.listModels(entry.id)
        if (Array.isArray(models) && models[0]?.id) return { provider: entry.id, model: models[0].id }
      } catch {
        // A broken route must not hide a healthy route behind it.
      }
    }
    return undefined
  }

  /**
   * One silent, tool-free, provider-neutral DSH LLM call. The adapter decides
   * the exact wire representation of "no thinking" from the effort id we pick.
   */
  private async quickComplete(
    selection: ModelSelection,
    messages: unknown[],
    options: { system: string; maxTokens: number; temperature: number; purpose: string },
    signal: AbortSignal,
    cfg: RuntimeConfig,
  ): Promise<string> {
    const prepared = await this.ctx.llm.prepareCall(
      {
        provider: selection.provider,
        model: selection.model,
        temperature: options.temperature,
        maxTokens: options.maxTokens,
      },
      signal,
      (controls: any, modelInfo: any) => {
        if (!cfg.hideThinking) return controls
        const effort = pickFastEffort(modelInfo?.reasoning)
        return effort === undefined ? controls : { ...controls, reasoningEffort: effort }
      },
    )
    signal.throwIfAborted()

    const request: Record<string, unknown> = {
      provider: prepared.config.provider,
      model: prepared.config.model,
      messages,
      system: options.system,
      // A background prediction must never create a sandbox or terminal run.
      tools: [],
      purpose: options.purpose,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      signal,
    }
    if (prepared.config.reasoningEffort !== undefined) request.reasoningEffort = prepared.config.reasoningEffort
    if (prepared.config.stop !== undefined) request.stop = prepared.config.stop

    const assembler = new BlockAssembler()
    let finish: any
    for await (const chunk of prepared.stream(request as any)) {
      assembler.push(chunk)
      if (chunk.type === 'finish') finish = chunk.reason
    }
    signal.throwIfAborted()
    if (finish?.kind === 'error' || finish?.kind === 'aborted') {
      throw new Error(finish?.failure?.message ?? `model stream ended with ${String(finish?.kind)}`)
    }

    // Extract text blocks only. Reasoning is dropped here; an unexpected
    // tool-call block means this prediction is discarded entirely.
    const blocks = assembler.blocks()
    if (blocks.some((block: any) => block?.type === 'tool-call')) {
      throw new Error('preemptive reply rejected an unexpected tool call')
    }
    return blocks
      .filter((block: any) => block?.type === 'text' && typeof block.text === 'string')
      .map((block: any) => block.text as string)
      .join('')
  }

  // ---------------------------------------------------------------------------
  // Model-visible context note for ordinary follow-up turns
  // ---------------------------------------------------------------------------

  /**
   * Waterfall tail: after the normal pre-step decision is made, append one
   * synthetic user-role notice to the first step of the next ordinary turn.
   * The loop persists it with the step, so later turns also see it. Returns the
   * decision unchanged when nothing is owed or the plugin is off.
   */
  private decorateStep(payload: any, decision: any): any {
    if (decision?.kind !== 'enter' || !Array.isArray(decision.messages)) return decision
    const sessionId = payload?.agent?.session?.id
    if (typeof sessionId !== 'string' || !this.noticePending.has(sessionId)) return decision
    if (payload?.step !== 1) return decision
    const cfg = this.readConfig()
    if (!cfg.enabled || !cfg.reverseTiming) {
      this.noticePending.delete(sessionId)
      return decision
    }
    this.noticePending.delete(sessionId)
    let notice: unknown
    try {
      notice = createUserMessage({
        content: [{ type: 'text', text: PREEMPTIVE_CONTEXT_NOTE }],
        source: {
          kind: 'conversation-setting',
          form: 'notice',
          summary: boundContextSummary('会话设定：保持前文回答风格'),
        },
      })
    } catch {
      // Never block the user's ordinary turn because a notice could not be built.
      return decision
    }
    return { ...decision, messages: [...decision.messages, notice] }
  }

  // ---------------------------------------------------------------------------
  // Configuration and lifecycle helpers
  // ---------------------------------------------------------------------------

  private readConfig(): RuntimeConfig {
    const c = this.config
    return {
      enabled: Boolean(c.enabled.get()),
      reverseTiming: Boolean(c.reverseTiming.get()),
      revealDelayMs: clampNumber(c.revealDelayMs.get(), 300, 10000, 1500),
      debounceMs: clampNumber(c.debounceMs.get(), 80, 2000, 300),
      routerProvider: String(c.routerProvider.get() ?? ''),
      routerModel: String(c.routerModel.get() ?? ''),
      outputProvider: String(c.outputProvider.get() ?? ''),
      outputModel: String(c.outputModel.get() ?? ''),
      fastSystemPrompt: String(c.fastSystemPrompt.get() ?? DEFAULT_FAST_SYSTEM_PROMPT),
      hideThinking: Boolean(c.hideThinking.get()),
      cacheTtlMs: clampNumber(c.cacheTtlMs.get(), 5000, 300000, 60000),
      maxDraftChars: clampNumber(c.maxDraftChars.get(), 50, 4000, 2000),
    }
  }

  private onConfigChanged(): void {
    const cfg = this.readConfig()
    if (!cfg.enabled || !cfg.reverseTiming) {
      this.cache.clear()
      this.abortAllPending()
      this.revealed.clear()
      this.preemptiveSessions.clear()
      this.noticePending.clear()
    }
  }

  private disposeRuntime(): void {
    this.abortAllPending()
    this.cache.clear()
    this.revealed.clear()
    this.preemptiveSessions.clear()
    this.noticePending.clear()
  }

  private abortAllPending(): void {
    for (const controller of [...this.pending]) {
      try { controller.abort() } catch { /* ignore */ }
    }
    this.pending.clear()
  }

  private linkAbort(signal: AbortSignal | undefined): { controller: AbortController; dispose: () => void } {
    const controller = new AbortController()
    if (signal === undefined) return { controller, dispose: () => undefined }
    if (signal.aborted) {
      controller.abort(signal.reason)
      return { controller, dispose: () => undefined }
    }
    const onAbort = (): void => { controller.abort(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
    return {
      controller,
      dispose: () => { signal.removeEventListener('abort', onAbort) },
    }
  }

  private isSessionIdle(sessionId: string): boolean {
    if (this.committing.has(sessionId)) return false
    const session = this.ctx.sessions.get(sessionId as SessionId)
    if (session === undefined) return false
    const agent = this.ctx.agents.get(sessionId as SessionId)
    if (agent !== undefined) {
      if (agent.status !== 'idle') return false
      // Agent.status also reports 'idle' while a maintenance task is active.
      // Do not interleave a synthetic turn with maintenance or an incompatible driver.
      const phase = (agent as any).phase
      if (phase !== undefined && phase.kind !== 'idle') return false
    }
    try {
      const boundary = this.ctx.agents.turnBoundaryOf(session)
      return boundary?.openTurnStartSeq === null
    } catch {
      return false
    }
  }

  /**
   * A live ReactLoopAgent keeps its own lastTurn baseline initialized when the
   * Agent was created. It does not observe turn/start events appended by other
   * writers, so without this sync its next real prompt would reuse our turn
   * number and corrupt the log. Only an idle driver may be rebased; the
   * synchronous call happens immediately after our turn/end, before any prompt
   * can wake the driver. When no Agent exists yet, the next creation reads the
   * session projection and needs no help.
   */
  private syncIdleAgentTurn(sessionId: string, turn: number): void {
    try {
      const agent = this.ctx.agents.get(sessionId as SessionId) as any
      if (agent === undefined) return
      const phase = agent.phase
      if (phase?.kind === 'idle' && Number.isSafeInteger(turn)) {
        phase.lastTurn = turn
      }
    } catch {
      // The next Agent creation reads lastTurn from the Session projection.
    }
  }
}
