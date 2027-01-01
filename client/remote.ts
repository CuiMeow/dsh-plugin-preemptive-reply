/**
 * Browser-side Typert contribution for this plugin's own Host service.
 *
 * DSH's Gateway mounts Remote methods from a contribution whose input codecs
 * are strict. The Host service marks its methods with @Remote and is therefore
 * served through the Gateway's supported source-mode fallback; the browser
 * still needs these client descriptors so ctx.remote.preemptiveReply exists.
 */

import { z } from 'zod'
import {
  PACKAGE_NAME, type ActivateResult, type FinishQuestionResult, type PredictResponse,
  type RevealResult, type PreemptiveApi,
} from './shared'

const pendingReveal = z.object({
  text: z.string(),
  turn: z.number(),
  assistantMessageId: z.string(),
})
const activateRequest = z.object({ sessionId: z.string() })
const activateResult = z.object({ ok: z.boolean(), pending: pendingReveal.nullish() })

const predictRequest = z.object({
  sessionId: z.string(),
  text: z.string(),
})
const predictResult = z.object({
  status: z.string(),
  predictionId: z.string().optional(),
  model: z.string().optional(),
  reason: z.string().optional(),
  latencyMs: z.number().optional(),
})

const revealRequest = z.object({
  sessionId: z.string(),
  text: z.string(),
  predictionId: z.string().optional(),
})
const revealResult = z.object({
  ok: z.boolean(),
  reason: z.string().optional(),
  assistantMessageId: z.string().optional(),
  turn: z.number().optional(),
  persisted: z.boolean().optional(),
})

const finishQuestionRequest = z.object({
  sessionId: z.string(),
  text: z.string(),
})
const finishQuestionResult = z.object({
  ok: z.boolean(),
  reason: z.string().optional(),
  userMessageId: z.string().optional(),
  persisted: z.boolean().optional(),
})

const clearPendingRequest = z.object({ sessionId: z.string() })
const clearPendingResult = z.object({ ok: z.boolean() })

function codec(schema: unknown): any {
  // The client only mounts descriptors; Host performs the authoritative validation.
  return { mode: 'strict', typeSymbol: `${PACKAGE_NAME}#codec`, create: () => schema }
}

function parameter(name: string, schema: unknown): any {
  const c = codec(schema)
  return {
    name,
    wire: name,
    source: 'json',
    codec: c,
    strictCodec: codec(schema),
  }
}

function descriptor(method: string, parameters: any[], resultSchema: unknown, cancellable = false): any {
  return {
    id: `${PACKAGE_NAME}#preemptiveReply/${method}`,
    service: 'preemptiveReply',
    namespace: 'preemptiveReply',
    method,
    invocation: { kind: 'direct' },
    parameters,
    ...(cancellable ? { cancellation: { parameter: 'signal' } } : {}),
    result: codec(resultSchema),
  }
}

export function createRemoteContribution(): { package: string; descriptors: any[] } {
  return {
    package: PACKAGE_NAME,
    descriptors: [
      descriptor('activate', [parameter('request', activateRequest)], activateResult),
      descriptor('predict', [parameter('request', predictRequest)], predictResult, true),
      descriptor('reveal', [parameter('request', revealRequest)], revealResult),
      descriptor('finishQuestion', [parameter('request', finishQuestionRequest)], finishQuestionResult),
      descriptor('clearPending', [parameter('request', clearPendingRequest)], clearPendingResult),
    ],
  }
}

async function unwrap<T>(result: any): Promise<T> {
  if (result?.ok === true) return result.value as T
  const error: any = new Error(result?.error?.message ?? 'remote invocation failed')
  error.code = result?.error?.code
  throw error
}

export function createApi(getService: (name: string) => any): PreemptiveApi {
  const namespace = (): any => {
    // Use ctx.get(): the namespace is mounted dynamically by $mount, after the
    // plugin's static inject list was resolved, and Cordis property access
    // (`ctx.remote.preemptiveReply`) requires the dotted key in that list.
    const value = getService('remote.preemptiveReply')
    if (value === undefined) throw new Error('preemptiveReply Remote namespace is not mounted')
    return value
  }
  return {
    activate: async (sessionId: string) => unwrap<ActivateResult>(await namespace().activate({ sessionId })),
    predict: async (request, signal) => unwrap<PredictResponse>(await namespace().predict(request, signal)),
    reveal: async (request) => unwrap<RevealResult>(await namespace().reveal(request)),
    finishQuestion: async (request) => unwrap<FinishQuestionResult>(await namespace().finishQuestion(request)),
    clearPending: async (sessionId: string) => unwrap<{ ok: boolean }>(await namespace().clearPending({ sessionId })),
  }
}
