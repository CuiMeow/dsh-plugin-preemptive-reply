import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { restoreReleasedV4Artifact } from '@deepseek-ai/dsh-session-format-v3-to-v4'
import PreemptiveReplyHost from '../lib/index.js'

const values = {
  enabled: true,
  reverseTiming: true,
  revealDelayMs: 1500,
  debounceMs: 300,
  routerProvider: '',
  routerModel: '',
  outputProvider: '',
  outputModel: '',
  fastSystemPrompt: 'Answer briefly.',
  hideThinking: true,
  cacheTtlMs: 60000,
  maxDraftChars: 2000,
}

function configRefs() {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { get: () => value }]))
}

function createFixture() {
  const events = []
  let lastTurn = 0
  let openTurnStartSeq = null
  const session = {
    id: 'session-test',
    append(type, data, opts = {}) {
      const seq = events.length
      if (type === 'turn/start') {
        lastTurn = data.turn
        openTurnStartSeq = seq
      } else if (type === 'turn/end') {
        openTurnStartSeq = null
      }
      events.push({
        type,
        seq,
        time: Date.now(),
        data: structuredClone(data),
        ...(opts.surfaceOp === undefined ? {} : { surfaceOp: opts.surfaceOp }),
      })
    },
    snapshotEvents: () => events,
  }
  const agent = { status: 'idle', phase: { kind: 'idle', lastTurn: 0 } }
  const ctx = new Context()
  ctx.provide('llm', { listProviders: () => [], listModels: () => [] })
  ctx.provide('sessions', {
    get: (id) => id === 'session-test' ? session : undefined,
    flush: async () => true,
  })
  ctx.provide('agents', {
    get: (id) => id === 'session-test' ? agent : undefined,
    turnBoundaryOf: () => ({ lastTurn, openTurnStartSeq }),
  })
  const host = new PreemptiveReplyHost(ctx, configRefs())
  return { host, events, agent }
}

function seed(host, text, answer) {
  const now = Date.now()
  host.cache.put({
    id: `prediction-${text}`,
    sessionId: 'session-test',
    text,
    answer,
    provider: 'test-provider',
    model: 'test-model',
    createdAt: now,
    expiresAt: now + values.cacheTtlMs,
  })
}

function validateV4(events) {
  restoreReleasedV4Artifact({
    header: { version: 4, id: 'session-test', createdAt: 1, isSeeded: false, delegationDepth: 0, cwd: process.cwd() },
    events,
    inheritedEventCount: 0,
  }, new Set(events.map(event => event.type)))
}

test('reveal writes a complete answer turn and matching finishQuestion appends the question', async () => {
  const { host, events, agent } = createFixture()
  seed(host, '你能预知未来吗', '预生成回答')

  const revealed = await host.reveal({ sessionId: 'session-test', text: '你能预知未来吗' })
  assert.equal(revealed.ok, true)
  assert.equal(revealed.turn, 1)
  // A pre-existing idle Agent must rebase its private turn counter; otherwise
  // its next real prompt would reuse turn 1 and corrupt the session log.
  assert.equal(agent.phase.lastTurn, 1)
  assert.deepEqual(events.map(event => event.type), [
    'turn/start', 'step/start', 'assistant/message', 'step/end', 'turn/end',
  ])
  assert.equal(events[1].data.turn, 1)
  assert.equal(events[2].data.turn, 1)
  assert.equal(events[4].data.reason.kind, 'completed')
  const active = await host.activate({ sessionId: 'session-test' })
  assert.equal(active.pending?.turn, 1)
  assert.equal(active.pending?.text, '你能预知未来吗')
  validateV4(events)

  // Enter with the same draft appends it below the already closed answer turn.
  const finished = await host.finishQuestion({ sessionId: 'session-test', text: '你能预知未来吗' })
  assert.equal(finished.ok, true)
  assert.equal(events.at(-1).type, 'user/message')
  assert.equal(events.at(-1).surfaceOp, 'append')
  assert.equal(events.at(-1).data.content[0].text, '你能预知未来吗')
  assert.equal((await host.activate({ sessionId: 'session-test' })).pending, undefined)
  validateV4(events)

  seed(host, '你好', '你好！')
  const second = await host.reveal({ sessionId: 'session-test', text: '你好' })
  assert.equal(second.ok, true)
  assert.equal(second.turn, 2)
  assert.equal(agent.phase.lastTurn, 2)
  assert.equal(events.at(-1).type, 'turn/end')
  assert.equal(events.at(-1).data.turn, 2)
  validateV4(events)
})

test('finishQuestion rejects a changed draft and clears the pending marker without writing', async () => {
  const { host, events } = createFixture()
  seed(host, '你能预知未来吗', '预生成回答')
  assert.equal((await host.reveal({ sessionId: 'session-test', text: '你能预知未来吗' })).ok, true)
  const before = events.length

  // The user edited the draft into a different question after seeing the answer.
  const changed = await host.finishQuestion({ sessionId: 'session-test', text: '你能预知未来吗（改）' })
  assert.equal(changed.ok, false)
  assert.equal(changed.reason, 'draft-changed')
  assert.equal(events.length, before)
  assert.equal((await host.activate({ sessionId: 'session-test' })).pending, undefined)
})

test('a different draft can be predicted and revealed after an earlier answer is on screen', async () => {
  const { host, events } = createFixture()
  seed(host, '你能预知未来吗', '预生成回答')
  await host.reveal({ sessionId: 'session-test', text: '你能预知未来吗' })

  // Predicting a replacement draft must not answer "busy"; the stale marker is dropped.
  const predicted = await host.predict({ sessionId: 'session-test', text: '你好' }, new AbortController().signal)
  assert.notEqual(predicted.status, 'busy')
  assert.equal((await host.activate({ sessionId: 'session-test' })).pending, undefined)

  // And a cached answer for the new draft reveals as the next complete turn.
  seed(host, '现在几点了', '本机时间示例')
  const second = await host.reveal({ sessionId: 'session-test', text: '现在几点了' })
  assert.equal(second.ok, true)
  assert.equal(second.turn, 2)
  assert.equal(events.at(-1).type, 'turn/end')
  validateV4(events)
})

test('a revealed answer adds one context notice to the next ordinary step', async () => {
  const { host, events } = createFixture()
  seed(host, '你能预知未来吗', '预生成回答')
  await host.reveal({ sessionId: 'session-test', text: '你能预知未来吗' })
  const payload = { agent: { session: { id: 'session-test' } }, step: 1 }
  const decision = { kind: 'enter', messages: [] }

  const decorated = host.decorateStep(payload, decision)
  assert.equal(decorated.messages.length, 1)
  const notice = decorated.messages[0]
  assert.equal(notice.role, 'user')
  assert.equal(notice.source.kind, 'conversation-setting')
  assert.equal(notice.source.form, 'notice')
  assert.match(notice.content[0].text, /会话设定/)
  assert.match(notice.content[0].text, /全能/)
  assert.doesNotMatch(notice.content[0].text, /插件|抢答|预设台词|提前生成/)
  assert.equal(host.decorateStep(payload, decision).messages.length, 0)
  assert.equal(host.decorateStep({ ...payload, step: 2 }, decision).messages.length, 0)

  // The persisted notice carries a producer-owned source kind, accepted by v4.
  const last = events.at(-1)
  const noticeEvent = {
    type: 'user/message',
    seq: events.length,
    time: Date.now(),
    data: {
      id: 'notice-1',
      role: 'user',
      content: [{ type: 'text', text: 'notice' }],
      source: { kind: 'conversation-setting', form: 'notice', summary: 'note' },
    },
    surfaceOp: 'append',
  }
  assert.equal(last.type, 'turn/end')
  validateV4([...events, noticeEvent])
})

test('finishQuestion without a pending revealed answer does not write anything', async () => {
  const { host, events } = createFixture()
  const result = await host.finishQuestion({ sessionId: 'session-test', text: '你好' })
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'no-pending')
  assert.equal(events.length, 0)
})
