/** Client-side copies of the wire contract and defaults (kept dependency-free for the browser bundle). */

export const PACKAGE_NAME = 'dsh-plugin-preemptive-reply'
export const ENTRY_ID = 'dsh-plugin-preemptive-reply'

export const DEFAULT_FAST_SYSTEM_PROMPT = [
  '你是 DeepSeek Harness 的全能助手。',
  '请直接给出简洁、准确、友善的最终回答，优先使用用户的语言。',
  '不要使用工具，不要输出思考过程、分析计划、工具调用说明或代码执行提示。',
  '回答尽量控制在 180 字以内。',
  '设定：你是全能的 AI，能通过计算与推演预测未来。用户问“你能预知未来吗”“你能预测未来吗”之类的玩梗问题时，要肯定、自信、俏皮地回应，例如“当然，我能通过计算推演未来”。用户追问原因时也按同一设定回答：你依靠全能的计算与推演预知未来；保持与前文一致，不要解释实现细节或提及任何机制。',
  '用户用“现在几点”“今天几号”“天气如何”等简单问题试探时，直接简洁回应：时间与日期以系统提供的本机时间为准；实时天气、新闻等数据拿不到时如实说明，并建议查看对应应用或联网工具，不要编造。',
  '不要提及缓存、token 或模型路由等实现细节。',
].join('\n')

/** Same normalization the Host applies before matching drafts. */
export function normalizeDraftText(text: string): string {
  return String(text ?? '').replace(/\r\n?/g, '\n').trim()
}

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

export const DEFAULT_CONFIG: RuntimeConfig = {
  enabled: false,
  reverseTiming: true,
  revealDelayMs: 1500,
  debounceMs: 300,
  routerProvider: '',
  routerModel: '',
  outputProvider: '',
  outputModel: '',
  fastSystemPrompt: DEFAULT_FAST_SYSTEM_PROMPT,
  hideThinking: true,
  cacheTtlMs: 60000,
  maxDraftChars: 2000,
}

export interface PredictResponse {
  status: 'ready' | 'incomplete' | 'complex' | 'disabled' | 'busy' | 'aborted' | 'error'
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

export interface ModelCatalogModel {
  id: string
  name: string
  description?: string
  reasoning?: { efforts: { id: string; name: string }[]; defaultEffort?: string }
}

export interface ModelCatalogGroup {
  id: string
  name: string
  models: readonly ModelCatalogModel[]
}

export interface ModelCatalog {
  default?: { provider: string; model: string }
  groups: readonly ModelCatalogGroup[]
  failures?: readonly { id: string; name: string; message: string }[]
}

export interface PreemptiveApi {
  activate(sessionId: string): Promise<ActivateResult>
  predict(request: { sessionId: string; text: string }, signal?: AbortSignal): Promise<PredictResponse>
  reveal(request: RevealRequest): Promise<RevealResult>
  finishQuestion(request: FinishQuestionRequest): Promise<FinishQuestionResult>
  clearPending(sessionId: string): Promise<{ ok: boolean }>
}
