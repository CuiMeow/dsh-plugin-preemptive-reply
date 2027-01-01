/**
 * Tracks IME composition on DSH composer contenteditable elements. Prediction
 * and Enter interception both consult this tracker so a candidate-confirming
 * Enter in a Chinese input method can never be mistaken for a send gesture.
 */

function composerInput(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null
  return target.closest('[data-composer-input]')
}

export class CompositionTracker {
  private readonly active = new WeakMap<Element, boolean>()
  private readonly endedAt = new WeakMap<Element, number>()

  private revision = 0
  private readonly listeners = new Set<() => void>()

  /** Stable subscribe function for useSyncExternalStore. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Stable snapshot function; changes whenever composition starts, ends, or blurs. */
  readonly getSnapshot = (): number => this.revision

  private bump(): void {
    this.revision += 1
    for (const listener of [...this.listeners]) listener()
  }

  attach(): () => void {
    const onStart = (event: CompositionEvent): void => {
      const element = composerInput(event.target)
      if (element === null) return
      this.active.set(element, true)
      this.bump()
    }
    const onEnd = (event: CompositionEvent): void => {
      const element = composerInput(event.target)
      if (element === null) return
      this.active.set(element, false)
      this.endedAt.set(element, performance.now())
      this.bump()
    }
    const onBlur = (event: FocusEvent): void => {
      const element = composerInput(event.target)
      if (element === null) return
      this.active.set(element, false)
      this.bump()
    }
    // Literal DOM input observation; DSH's InputState remains the draft source
    // of truth, while this bump makes the prediction effect re-evaluate as soon
    // as the browser reports an input event.
    const onInput = (event: Event): void => {
      if (composerInput(event.target) === null) return
      this.bump()
    }
    document.addEventListener('compositionstart', onStart, true)
    document.addEventListener('compositionend', onEnd, true)
    document.addEventListener('focusout', onBlur, true)
    document.addEventListener('input', onInput, true)
    return () => {
      document.removeEventListener('compositionstart', onStart, true)
      document.removeEventListener('compositionend', onEnd, true)
      document.removeEventListener('focusout', onBlur, true)
      document.removeEventListener('input', onInput, true)
    }
  }

  /** True while an IME is composing or immediately after it ended (legacy WebKit late Enter). */
  isComposing(target: EventTarget | null): boolean {
    const element = target instanceof Element ? target.closest('[data-composer-input]') : null
    if (element === null) return false
    if (this.active.get(element) === true) return true
    if (element.hasAttribute('data-composer-composing')) return true
    const ended = this.endedAt.get(element)
    return ended !== undefined && performance.now() - ended < 70
  }

  isActiveComposerComposing(): boolean {
    const active = document.activeElement
    return active instanceof Element && this.isComposing(active)
  }
}
