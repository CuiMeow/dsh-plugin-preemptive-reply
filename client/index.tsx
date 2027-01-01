/**
 * Browser half of dsh-plugin-preemptive-reply.
 * Mounts the plugin's Remote contribution, global IME tracker, scoped styles,
 * the headless composer controller and the native settings section.
 */

import { CompositionTracker } from './composition'
import { en, zh } from './locales'
import { createApi, createRemoteContribution } from './remote'
import { SettingsSection } from './SettingsSection'
import { ENTRY_ID, type ModelCatalog } from './shared'
import { StatusDock } from './StatusDock'
import { STYLES } from './styles'

export const inject = ['slots', 'locale', 'configForms', 'remote']

const NS = 'preemptiveReply'

export async function apply(ctx: any): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(createRemoteContribution())

  try {
    // Dynamic Remote namespaces are read through ctx.get(): their dotted keys
    // cannot be listed in this plugin's static inject before $mount creates them.
    const api = createApi((name) => ctx.get(name))
    const form = ctx.configForms.get(ENTRY_ID)

    ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'preemptive-reply: locale dictionaries')
    const t = ctx.locale.bind(NS)

    const tracker = new CompositionTracker()
    ctx.effect(() => tracker.attach(), 'preemptive-reply: IME composition tracker')

    ctx.effect(() => {
      const style = document.createElement('style')
      style.dataset.dshPreemptiveReply = '1'
      style.textContent = STYLES
      document.head.appendChild(style)
      return () => { style.remove() }
    }, 'preemptive-reply: scoped styles')

    const loadCatalog = async (): Promise<ModelCatalog> => {
      // Reuse the same live model catalog as DSH's native model selector.
      // 'remote.session' is another plugin's dotted service, so read it with
      // ctx.get() instead of relying on an undeclared property inject.
      const sessionRemote = ctx.get('remote.session')
      if (sessionRemote === undefined) throw new Error('DSH session Remote namespace is unavailable')
      const result = await sessionRemote.modelCatalog()
      if (result?.ok !== true) {
        throw result?.error ?? new Error('DSH model catalog unavailable')
      }
      return result.value as ModelCatalog
    }

    // Identify the real send button by DSH's own localized labels, so retry and
    // stop buttons in the same position are never mistaken for a send gesture.
    const conversationT = ctx.locale.bind('conversation')
    const isComposerSendButton = (button: Element): boolean => {
      const label = button.getAttribute('aria-label') ?? ''
      if (label.length === 0) return false
      return label === conversationT('input.send')
        || label === conversationT('input.send.steer')
        || label === conversationT('input.send.queue')
    }

    // Headless controller seat: renders no visible text or badge, but keeps
    // prediction and Enter interception active for the mounted composer.
    ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
      name: 'conversation.input.left',
      id: 'preemptive-reply.controller',
      order: 200,
      inject: () => ({ api, form, tracker, isComposerSendButton }),
    }, StatusDock))

    // A native-page entry in DSH Settings, styled like the built-in sections.
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id: 'preemptive-reply',
      order: 80,
      label: () => t('nav'),
      locale: NS,
      inject: () => ({ form, loadCatalog }),
    }, SettingsSection))

    return async () => { await unmountRemote() }
  } catch (error) {
    await unmountRemote()
    throw error
  }
}
