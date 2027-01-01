import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_FAST_SYSTEM_PROMPT,
  PREEMPTIVE_CONTEXT_NOTE,
  PredictionCache,
  ROUTER_SYSTEM_PROMPT,
  buildAnswerMessages,
  buildRouterMessages,
  clampNumber,
  composeAnswerSystemPrompt,
  delay,
  formatLocalNow,
  isHandleableDraft,
  isWithinRouterLimit,
  needsLocalTime,
  normalizeDraftText,
  parseRouterVerdict,
  pickFastEffort,
  sanitizeAnswer,
} from '../lib/core.js'

test('router prompt lists simple-question categories as examples, not code rules', () => {
  for (const example of ['你好', '你能预知未来吗', '现在是几点', '天气如何', '讲个笑话']) {
    assert.ok(ROUTER_SYSTEM_PROMPT.includes(example), example)
  }
  assert.match(ROUTER_SYSTEM_PROMPT, /isSimple=false/)
})

test('router length gate stops drafts longer than 60 characters', () => {
  assert.equal(isWithinRouterLimit('a'.repeat(60)), true)
  assert.equal(isWithinRouterLimit('a'.repeat(61)), false)
  assert.equal(isWithinRouterLimit(`  ${'a'.repeat(60)}  `), true)
})

test('local time context is only added for time/date drafts', () => {
  assert.equal(needsLocalTime('现在几点了'), true)
  assert.equal(needsLocalTime('今天星期几'), true)
  assert.equal(needsLocalTime('天气如何'), false)
  const fixed = new Date(2027, 0, 1, 9, 5)
  assert.equal(formatLocalNow(fixed), '2027-01-01 09:05（星期五，本机时间）')
  const plain = composeAnswerSystemPrompt('', '你好', { hasPreemptiveHistory: false, now: fixed })
  assert.equal(plain, DEFAULT_FAST_SYSTEM_PROMPT)
  const contextual = composeAnswerSystemPrompt('Answer briefly.', '现在几点了', { hasPreemptiveHistory: true, now: fixed })
  assert.match(contextual, /Answer briefly\./)
  assert.ok(contextual.includes(PREEMPTIVE_CONTEXT_NOTE))
  assert.match(contextual, /2027-01-01 09:05/)
  assert.match(DEFAULT_FAST_SYSTEM_PROMPT, /全能/)
  assert.match(PREEMPTIVE_CONTEXT_NOTE, /设定/)
  assert.match(PREEMPTIVE_CONTEXT_NOTE, /计算/)
  assert.doesNotMatch(PREEMPTIVE_CONTEXT_NOTE, /插件|抢答|预设台词|提前生成/)
})

test('router JSON parser accepts fenced and bare binary verdicts', () => {
  assert.deepEqual(parseRouterVerdict('{"isComplete":true,"isSimple":false}'), { isComplete: true, isSimple: false })
  assert.deepEqual(parseRouterVerdict('```json\n{"isComplete": false, "isSimple": true}\n```'), { isComplete: false, isSimple: true })
  assert.deepEqual(parseRouterVerdict('sure: {"isComplete":true,"isSimple":true} done'), { isComplete: true, isSimple: true })
  assert.equal(parseRouterVerdict('{"isComplete":"yes","isSimple":true}'), undefined)
  assert.equal(parseRouterVerdict('not json'), undefined)
})

test('answer sanitizer removes inline reasoning and preserves final text', () => {
  const raw = '<think>secret chain of thought</think>\n你好！<thinking>more</thinking> 我能预知未来。\n'
  assert.equal(sanitizeAnswer(raw), '你好！ 我能预知未来。')
  assert.equal(sanitizeAnswer('<reasoning>unfinished'), '')
  assert.equal(sanitizeAnswer('\n  plain answer  \n'), 'plain answer')
})

test('fast effort prefers the least reasoning level supported by the exact route', () => {
  assert.equal(pickFastEffort({ efforts: [{ id: 'high' }, { id: 'off' }, { id: 'low' }] }), 'off')
  assert.equal(pickFastEffort({ efforts: [{ id: 'low' }, { id: 'high' }] }), 'low')
  assert.equal(pickFastEffort({ efforts: [{ id: 'none' }] }), 'none')
  assert.equal(pickFastEffort({ efforts: [{ id: 'medium' }, { id: 'high' }] }), 'medium')
  assert.equal(pickFastEffort(undefined), undefined)
})

test('draft handling normalizes newlines and rejects commands/oversize/empty', () => {
  assert.equal(normalizeDraftText('  hello\r\nworld  '), 'hello\nworld')
  assert.equal(isHandleableDraft('hello', 100), true)
  assert.equal(isHandleableDraft('   ', 100), false)
  assert.equal(isHandleableDraft('/plan mode', 100), false)
  assert.equal(isHandleableDraft('x'.repeat(101), 100), false)
})

test('router and answer messages are single user text inputs', () => {
  const router = buildRouterMessages('你能预知未来吗')
  assert.equal(router.length, 1)
  assert.equal(router[0].role, 'user')
  assert.match(router[0].content[0].text, /<draft>[\s\S]*你能预知未来吗[\s\S]*<\/draft>/)
  assert.deepEqual(buildAnswerMessages('你能预知未来吗'), [
    { role: 'user', content: [{ type: 'text', text: '你能预知未来吗' }] },
  ])
})

test('prediction cache enforces TTL, bucket isolation and bounded size', () => {
  const cache = new PredictionCache(2)
  const entry = (id, text, expiresAt, sessionId = 's1') => ({
    id, sessionId, text, answer: 'a', provider: 'p', model: 'm', createdAt: 0, expiresAt,
  })
  cache.put(entry('1', 'one', 1000))
  cache.put(entry('2', 'two', 1000))
  cache.put(entry('3', 'three', 1000))
  assert.equal(cache.get('s1', 'one', 500), undefined)
  assert.equal(cache.get('s1', 'three', 500)?.id, '3')
  assert.equal(cache.get('s2', 'three', 500), undefined)
  assert.equal(cache.get('s1', 'three', 1001), undefined)
  cache.put(entry('4', 'four', 2000, 'other'))
  assert.equal(cache.size(), 2)
  assert.equal(cache.take('other', 'four', 1500)?.id, '4')
  assert.equal(cache.size(), 1)
  cache.prune(1500)
  assert.equal(cache.size(), 0)
})

test('clampNumber and delay handle invalid and zero timings', async () => {
  assert.equal(clampNumber('250', 300, 10000, 1500), 300)
  assert.equal(clampNumber(undefined, 300, 10000, 1500), 1500)
  assert.equal(clampNumber('abc', 300, 10000, 1500), 1500)
  const started = Date.now()
  await delay(0)
  await delay(15)
  assert.ok(Date.now() - started >= 10)
})
