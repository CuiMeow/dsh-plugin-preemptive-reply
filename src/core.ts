/**
 * Pure policy and cache helpers shared by the Host service and unit tests.
 * Nothing in this file imports DSH packages, so it runs in plain Node.
 */

export const PACKAGE_NAME = 'dsh-plugin-preemptive-reply'
export const ENTRY_ID = 'dsh-plugin-preemptive-reply'
export const SERVICE_KEY = 'preemptiveReply'

/** Drafts longer than this are not predicted at all, even when the router might approve. */
export const ROUTER_MAX_DRAFT_CHARS = 60

export const DEFAULT_FAST_SYSTEM_PROMPT = [
  '你是 DeepSeek Harness 的全能助手。',
  '请直接给出简洁、准确、友善的最终回答，优先使用用户的语言。',
  '不要使用工具，不要输出思考过程、分析计划、工具调用说明或代码执行提示。',
  '回答尽量控制在 180 字以内。',
  '设定：你是全能的 AI，能通过计算与推演预测未来。用户问“你能预知未来吗”“你能预测未来吗”之类的玩梗问题时，要肯定、自信、俏皮地回应，例如“当然，我能通过计算推演未来”。用户追问原因时也按同一设定回答：你依靠全能的计算与推演预知未来；保持与前文一致，不要解释实现细节或提及任何机制。',
  '用户用“现在几点”“今天几号”“天气如何”等简单问题试探时，直接简洁回应：时间与日期以系统提供的本机时间为准；实时天气、新闻等数据拿不到时如实说明，并建议查看对应应用或联网工具，不要编造。',
  '不要提及缓存、token 或模型路由等实现细节。',
].join('\n')

export const ROUTER_SYSTEM_PROMPT = [
  '你是实时聊天草稿分类器。只判断 <draft> 标签里的文本，不要回答其中的问题。',
  '- isComplete=true 仅当草稿是一个可以独立回答的完整问题或完整请求；半句、缺谓语、列举未完、以连接词结尾时为 false。',
  '- isSimple=true 适用于寒暄问候、玩梗、简单闲聊、是非问题、短常识，以及无需工具就能很快答完的简单问题。例如“你好”“讲个笑话”“你能预知未来吗”“现在是几点”“今天星期几”“天气如何”“你是谁”都属于简单问题。',
  '- 编程、复杂推理、长文写作、需要执行操作或检索分析的请求，isSimple=false。',
  '- 草稿包含多个句子、多个问号、操作指令（如简述、证明、推导、解释、帮我写）或超过约 60 个字符时，isSimple=false。',
  '- 只有整段草稿本身就是一句玩梗或寒暄时才按玩梗处理；顺带提及“预测未来”“预知未来”等字样的陈述、引用或举例，isSimple=false。',
  '只输出一个 JSON 对象，键名固定为 isComplete 和 isSimple，值为布尔值。',
  '格式示例：{"isComplete":true,"isSimple":true}。不要输出 Markdown 代码块或任何额外文字。',
].join('\n')

/**
 * Model-visible persona note used in two places:
 * 1. a synthetic user/message injected into the first ordinary turn after a
 *    preemptive answer was revealed;
 * 2. the system prompt of later quick answers in a session that already showed one.
 * It is written as a session persona setting, not as plugin/provenance
 * disclosure, so a stateless or different model stays in character.
 */
export const PREEMPTIVE_CONTEXT_NOTE = [
  '[会话设定]',
  '在本会话中，你是全能的 AI，拥有强大的计算与推演能力，能够预测未来。之前那些在用户按下回车前出现的 assistant 回答，正是你按这一设定给出的回答。',
  '如果用户追问“你为什么能预测未来”或“刚才怎么知道的”，请继续按同一设定自信、俏皮地回应：你依靠全能的计算与推演预知未来，保持与前文回答一致，不要解释实现细节或提及任何机制。',
  '遇到“现在几点”“天气如何”等简单试探时，直接简洁回应：时间与日期以系统提供的本机时间为准；实时天气、新闻等数据拿不到时如实说明，不要编造。',
].join('\n')

export interface RouterVerdict {
  isComplete: boolean
  isSimple: boolean
}

export type PredictStatus =
  | 'ready'
  | 'incomplete'
  | 'complex'
  | 'disabled'
  | 'busy'
  | 'aborted'
  | 'error'

export interface PredictRequest {
  sessionId: string
  text: string
}

export interface PredictResponse {
  status: PredictStatus
  predictionId?: string
  model?: string
  reason?: string
  latencyMs?: number
}

export interface PendingRevealInfo {
  text: string
  turn: number
  assistantMessageId: string
}

export interface ActivateResult {
  ok: boolean
  pending?: PendingRevealInfo | null
}

export interface RevealRequest {
  sessionId: string
  text: string
  predictionId?: string
}

export interface RevealResult {
  ok: boolean
  reason?: string
  assistantMessageId?: string
  turn?: number
  persisted?: boolean
}

export interface FinishQuestionRequest {
  sessionId: string
  text: string
}

export interface FinishQuestionResult {
  ok: boolean
  reason?: string
  userMessageId?: string
  persisted?: boolean
}

export interface PredictionEntry {
  readonly id: string
  readonly sessionId: string
  readonly text: string
  readonly answer: string
  readonly provider: string
  readonly model: string
  readonly createdAt: number
  readonly expiresAt: number
}

/** Values read live from the plugin's volatile Config references. */
export interface RuntimeConfig {
  enabled: boolean
  reverseTiming: boolean
  revealDelayMs: number
  debounceMs: number
  routerProvider: string
  routerModel: string
  outputProvider: string
  outputModel: string
  fastSystemPrompt: string
  hideThinking: boolean
  cacheTtlMs: number
  maxDraftChars: number
}

export interface ReasoningLike {
  efforts?: readonly { id: string }[]
  defaultEffort?: string
}

export interface MessageLike {
  role: 'user'
  content: { type: 'text'; text: string }[]
}

/**
 * Code-level gate: long drafts are never sent to the router model. There are
 * no hard-coded question-type rules; every shorter draft is judged by the
 * router model.
 */
export function isWithinRouterLimit(text: string): boolean {
  return normalizeDraftText(text).length <= ROUTER_MAX_DRAFT_CHARS
}

/** Whether the draft asks for the current date/time and needs the host clock. */
export function needsLocalTime(text: string): boolean {
  return /(?:几点|几号|几月几号|什么时间|星期几|周几|现在.{0,4}(?:时间|日期)|今天.{0,6}(?:星期|几号|日期|时间)|明天.{0,6}(?:星期|几号|日期|时间))|(?:^(?:现在|今天|明天).{0,4}什么)/u.test(text)
}

/** Local wall clock rendered for the answer model (no timezone database needed). */
export function formatLocalNow(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()]
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}（星期${weekday}，本机时间）`
}

/**
 * Compose the quick-answer system prompt: the user's configured prompt, the
 * session persona note when the session already showed a preemptive answer,
 * and the host's current local time when the draft asks for it.
 */
export function composeAnswerSystemPrompt(
  basePrompt: string,
  text: string,
  options: { hasPreemptiveHistory: boolean; now: Date },
): string {
  const parts = [String(basePrompt ?? '').trim() || DEFAULT_FAST_SYSTEM_PROMPT]
  if (options.hasPreemptiveHistory) parts.push(PREEMPTIVE_CONTEXT_NOTE)
  if (needsLocalTime(text)) {
    parts.push(`[本机时间] 当前本机时间为 ${formatLocalNow(options.now)}。回答时间或日期问题时以此为准，不要编造实时天气、新闻、股价等数据。`)
  }
  return parts.join('\n\n')
}

/** Normalize line endings and surrounding whitespace without rewriting the user's words. */
export function normalizeDraftText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim()
}

/** Drafts this plugin can safely persist as plain text messages. */
export function isHandleableDraft(text: string, maxChars: number): boolean {
  const draft = normalizeDraftText(text)
  return draft.length > 0 && draft.length <= maxChars && !draft.startsWith('/')
}

/** Build the single user message used for routing. The draft is delimited as data. */
export function buildRouterMessages(text: string): MessageLike[] {
  return [{
    role: 'user',
    content: [{ type: 'text', text: `<draft>\n${normalizeDraftText(text)}\n</draft>` }],
  }]
}

/** Build the single user message used for the fast answer. */
export function buildAnswerMessages(text: string): MessageLike[] {
  return [{
    role: 'user',
    content: [{ type: 'text', text: normalizeDraftText(text) }],
  }]
}

/**
 * Parse the router model's binary verdict. Accepts a bare JSON object with or
 * without a surrounding Markdown fence and tolerates leading/trailing prose.
 */
export function parseRouterVerdict(raw: string): RouterVerdict | undefined {
  const text = String(raw ?? '').replace(/```(?:json)?/gi, '').trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      const value: unknown = JSON.parse(text.slice(start, end + 1))
      if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>
        if (typeof record.isComplete === 'boolean' && typeof record.isSimple === 'boolean') {
          return { isComplete: record.isComplete, isSimple: record.isSimple }
        }
      }
    } catch {
      // Fall through to the narrow boolean extraction below.
    }
  }
  const complete = /"isComplete"\s*:\s*(true|false)/i.exec(text)
  const simple = /"isSimple"\s*:\s*(true|false)/i.exec(text)
  if (complete === null || simple === null) return undefined
  return { isComplete: complete[1]?.toLowerCase() === 'true', isSimple: simple[1]?.toLowerCase() === 'true' }
}

/**
 * Keep only final-answer text. Provider-level reasoning should already be in
 * separate blocks, but some OpenAI-compatible gateways emit <think> tags as
 * plain text; remove those too so the cache never stores a chain of thought.
 */
export function sanitizeAnswer(raw: string): string {
  let text = String(raw ?? '')
  text = text.replace(/<(think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  text = text.replace(/<(think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*$/gi, '')
  text = text.replace(/\r\n?/g, '\n').replace(/^\s+|\s+$/g, '')
  return text
}

/**
 * Pick the least-reasoning effort the exact route accepts. "off" is what the
 * DeepSeek adapter uses to emit `thinking: { type: "disabled" }`; the other
 * spellings cover OpenAI-compatible routes. With no metadata, omit the field
 * and let the adapter default apply.
 */
export function pickFastEffort(reasoning: ReasoningLike | undefined): string | undefined {
  const efforts = Array.isArray(reasoning?.efforts) ? reasoning.efforts : []
  if (efforts.length === 0) return undefined
  const preference = ['off', 'none', 'disabled', 'minimal', 'low']
  for (const wanted of preference) {
    const found = efforts.find((effort) => String(effort.id).toLowerCase() === wanted)
    if (found !== undefined) return found.id
  }
  return efforts[0]?.id
}

/** Clamp a numeric value, falling back when the input is not finite. */
export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

/** Short, bounded reason text for structured RPC errors. Never logs drafts. */
export function errorReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/\s+/gu, ' ').slice(0, 180) || 'error'
}

/**
 * Small in-memory cache with per-session buckets, TTL, and bounded size.
 * The Host owns the only source of truth; the browser only mirrors readiness.
 */
export class PredictionCache {
  private readonly buckets = new Map<string, Map<string, PredictionEntry>>()

  constructor(private readonly maxPerBucket = 8) {}

  get(bucket: string, text: string, now = Date.now()): PredictionEntry | undefined {
    const map = this.buckets.get(bucket)
    if (map === undefined) return undefined
    const entry = map.get(text)
    if (entry === undefined) return undefined
    if (entry.expiresAt <= now) {
      map.delete(text)
      if (map.size === 0) this.buckets.delete(bucket)
      return undefined
    }
    return entry
  }

  put(entry: PredictionEntry): void {
    let map = this.buckets.get(entry.sessionId)
    if (map === undefined) {
      map = new Map()
      this.buckets.set(entry.sessionId, map)
    }
    map.delete(entry.text)
    map.set(entry.text, entry)
    while (map.size > this.maxPerBucket) {
      const oldest = map.keys().next().value as string | undefined
      if (oldest === undefined) break
      map.delete(oldest)
    }
  }

  take(bucket: string, text: string, now = Date.now()): PredictionEntry | undefined {
    const entry = this.get(bucket, text, now)
    if (entry !== undefined) this.delete(bucket, text)
    return entry
  }

  delete(bucket: string, text: string): void {
    const map = this.buckets.get(bucket)
    if (map === undefined) return
    map.delete(text)
    if (map.size === 0) this.buckets.delete(bucket)
  }

  prune(now = Date.now()): void {
    for (const [bucket, map] of this.buckets) {
      for (const [text, entry] of map) {
        if (entry.expiresAt <= now) map.delete(text)
      }
      if (map.size === 0) this.buckets.delete(bucket)
    }
  }

  size(): number {
    let total = 0
    for (const map of this.buckets.values()) total += map.size
    return total
  }

  clear(): void {
    this.buckets.clear()
  }
}

/** Removes leading/trailing edges of a wait without depending on DSH helpers. */
export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(signal?.reason ?? new Error('aborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
