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
var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
import { randomUUID } from 'node:crypto';
import { BlockAssembler, boundContextSummary, createUserMessage, } from '@deepseek-ai/dsh-llm';
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import z from '@deepseek-ai/schemastery';
import { DEFAULT_FAST_SYSTEM_PROMPT, PREEMPTIVE_CONTEXT_NOTE, PredictionCache, ROUTER_MAX_DRAFT_CHARS, ROUTER_SYSTEM_PROMPT, SERVICE_KEY, buildAnswerMessages, buildRouterMessages, clampNumber, composeAnswerSystemPrompt, errorReason, isHandleableDraft, isWithinRouterLimit, normalizeDraftText, parseRouterVerdict, pickFastEffort, sanitizeAnswer, } from './core.js';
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
});
let PreemptiveReplyHost = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _activate_decorators;
    let _predict_decorators;
    let _reveal_decorators;
    let _finishQuestion_decorators;
    let _clearPending_decorators;
    return class PreemptiveReplyHost extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _activate_decorators = [Remote];
            _predict_decorators = [Remote];
            _reveal_decorators = [Remote];
            _finishQuestion_decorators = [Remote];
            _clearPending_decorators = [Remote];
            __esDecorate(this, null, _activate_decorators, { kind: "method", name: "activate", static: false, private: false, access: { has: obj => "activate" in obj, get: obj => obj.activate }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _predict_decorators, { kind: "method", name: "predict", static: false, private: false, access: { has: obj => "predict" in obj, get: obj => obj.predict }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _reveal_decorators, { kind: "method", name: "reveal", static: false, private: false, access: { has: obj => "reveal" in obj, get: obj => obj.reveal }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _finishQuestion_decorators, { kind: "method", name: "finishQuestion", static: false, private: false, access: { has: obj => "finishQuestion" in obj, get: obj => obj.finishQuestion }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _clearPending_decorators, { kind: "method", name: "clearPending", static: false, private: false, access: { has: obj => "clearPending" in obj, get: obj => obj.clearPending }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        config = __runInitializers(this, _instanceExtraInitializers);
        static Config = Config;
        static inject = ['llm', 'sessions', 'agents'];
        cache = new PredictionCache(8);
        committing = new Set();
        /** Sessions whose precomputed answer is already visible and await their question. */
        revealed = new Map();
        pending = new Set();
        /** Sessions that have already shown at least one plugin-generated answer. */
        preemptiveSessions = new Set();
        /**
         * Sessions owing a one-time context notice: the next ordinary model turn
         * gets a synthetic user/message carrying the session persona setting, so a
         * different model keeps the same in-character answers.
         */
        noticePending = new Set();
        constructor(ctx, config) {
            super(ctx, SERVICE_KEY, { namespace: SERVICE_KEY });
            this.config = config;
            // Avoid a second auto-generated settings page; the plugin ships its own UI.
            ctx.inject(['settings'], (child) => {
                child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), 'preemptive-reply: settings presentation');
            });
            // The notice rides the next ordinary step as model-visible context, so a
            // follow-up handled by a different model keeps the session persona (an
            // all-powerful AI predicting via computation) instead of contradicting it.
            ctx.on('agent/pre-step', async (payload, next) => {
                const decision = await next();
                return this.decorateStep(payload, decision);
            }, { prepend: true });
            ctx.on('loader/volatile-update', () => { this.onConfigChanged(); });
            ctx.effect(() => () => this.disposeRuntime(), 'preemptive-reply: runtime');
        }
        // ---------------------------------------------------------------------------
        // Remote methods used by the browser client
        // ---------------------------------------------------------------------------
        /** Return any revealed answer still waiting for its question in this session. */
        async activate(request) {
            const sessionId = typeof request?.sessionId === 'string' ? request.sessionId : '';
            if (sessionId.length === 0 || this.ctx.sessions.get(sessionId) === undefined)
                return { ok: false };
            const pendingReveal = this.revealed.get(sessionId);
            return pendingReveal === undefined
                ? { ok: true }
                : {
                    ok: true,
                    pending: {
                        text: pendingReveal.text,
                        turn: pendingReveal.turn,
                        assistantMessageId: pendingReveal.assistantMessageId,
                    },
                };
        }
        /**
         * Judge and, when simple and complete, pre-generate an answer.
         * The trailing `signal` is the Gateway's cancellation parameter, not a wire field.
         */
        async predict(request, signal) {
            const cfg = this.readConfig();
            if (!cfg.enabled || !cfg.reverseTiming)
                return { status: 'disabled' };
            if (typeof request?.sessionId !== 'string' || typeof request?.text !== 'string') {
                return { status: 'error', reason: 'bad-request' };
            }
            const sessionId = request.sessionId;
            const text = normalizeDraftText(request.text);
            if (this.ctx.sessions.get(sessionId) === undefined)
                return { status: 'error', reason: 'unknown-session' };
            if (!isHandleableDraft(text, cfg.maxDraftChars))
                return { status: 'incomplete', reason: 'unhandleable-draft' };
            const pendingReveal = this.revealed.get(sessionId);
            if (pendingReveal !== undefined) {
                // The same draft is already on screen; nothing to predict again.
                if (pendingReveal.text === text)
                    return { status: 'busy' };
                // The client moved on to a different draft before clearPending landed:
                // the old pending marker no longer describes the draft being predicted.
                this.revealed.delete(sessionId);
            }
            if (!this.isSessionIdle(sessionId))
                return { status: 'busy' };
            const hit = this.cache.get(sessionId, text);
            if (hit !== undefined)
                return { status: 'ready', predictionId: hit.id, model: hit.model, latencyMs: 0 };
            const linked = this.linkAbort(signal);
            this.pending.add(linked.controller);
            try {
                return await this.runPrediction(sessionId, text, linked.controller.signal);
            }
            finally {
                linked.dispose();
                this.pending.delete(linked.controller);
            }
        }
        /**
         * Reveal a pre-generated answer without waiting for Enter. A cache hit becomes
         * a complete answer-only turn:
         *   turn/start -> step/start -> assistant/message -> step/end -> turn/end
         * The question is appended later by finishQuestion when the user presses Enter.
         */
        async reveal(request) {
            const cfg = this.readConfig();
            if (!cfg.enabled || !cfg.reverseTiming)
                return { ok: false, reason: 'disabled' };
            if (typeof request?.sessionId !== 'string' || typeof request?.text !== 'string')
                return { ok: false, reason: 'bad-request' };
            const sessionId = request.sessionId;
            const text = normalizeDraftText(request.text);
            if (!isHandleableDraft(text, cfg.maxDraftChars))
                return { ok: false, reason: 'bad-draft' };
            const session = this.ctx.sessions.get(sessionId);
            if (session === undefined)
                return { ok: false, reason: 'unknown-session' };
            const pendingReveal = this.revealed.get(sessionId);
            if (pendingReveal !== undefined && pendingReveal.text === text)
                return { ok: false, reason: 'session-busy' };
            if (this.committing.has(sessionId))
                return { ok: false, reason: 'session-busy' };
            if (!this.isSessionIdle(sessionId))
                return { ok: false, reason: 'session-busy' };
            if (pendingReveal !== undefined)
                this.revealed.delete(sessionId);
            const cached = this.cache.get(sessionId, text);
            if (cached === undefined)
                return { ok: false, reason: 'miss' };
            // Everything from here to the first append is synchronous: no second reveal can slip in.
            this.committing.add(sessionId);
            const entry = this.cache.take(sessionId, text);
            if (entry === undefined) {
                this.committing.delete(sessionId);
                return { ok: false, reason: 'miss' };
            }
            const assistantId = randomUUID();
            const step = 1;
            let turn = 0;
            let turnOpened = false;
            let stepOpened = false;
            let stepClosed = false;
            let turnClosed = false;
            try {
                const boundary = this.ctx.agents.turnBoundaryOf(session);
                // DSH v4 requires turn/start to open the next sequential turn. The
                // boundary's lastTurn is 0 before the first turn and the highest started
                // turn afterwards; isSessionIdle() already ruled out an open turn.
                const lastTurn = Number.isSafeInteger(boundary?.lastTurn) && (boundary?.lastTurn ?? -1) >= 0
                    ? Number(boundary?.lastTurn)
                    : 0;
                turn = lastTurn + 1;
                session.append('turn/start', { turn });
                turnOpened = true;
                session.append('step/start', { turn, step });
                stepOpened = true;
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
                }, { surfaceOp: 'append' });
                session.append('step/end', { turn, step });
                stepClosed = true;
                session.append('turn/end', { turn, reason: { kind: 'completed' } });
                turnClosed = true;
                this.syncIdleAgentTurn(sessionId, turn);
                this.revealed.set(sessionId, { text, turn, assistantMessageId: assistantId, revealedAt: Date.now() });
                this.preemptiveSessions.add(sessionId);
                this.noticePending.add(sessionId);
                let persisted = false;
                try {
                    persisted = await this.ctx.sessions.flush(session);
                }
                catch {
                    this.ctx.logger?.warn?.('preemptive-reply: session flush failed after a revealed answer');
                }
                return { ok: true, assistantMessageId: assistantId, turn, persisted };
            }
            finally {
                if (turnOpened && !turnClosed) {
                    if (stepOpened && !stepClosed) {
                        try {
                            session.append('step/end', { turn, step });
                            stepClosed = true;
                        }
                        catch {
                            // Best-effort closure; the original error below is more useful.
                        }
                    }
                    if (!stepOpened || stepClosed) {
                        try {
                            session.append('turn/end', { turn, reason: { kind: 'blocked' } });
                            turnClosed = true;
                            this.syncIdleAgentTurn(sessionId, turn);
                        }
                        catch {
                            // Best-effort closure; the original error below is more useful.
                        }
                    }
                }
                this.committing.delete(sessionId);
            }
        }
        /**
         * On Enter, append the user's question below the already revealed answer.
         * The question is a standalone surface user/message; the answer turn is already
         * complete, so no turn stays open and no ordinary model reply loop is started.
         */
        async finishQuestion(request) {
            const cfg = this.readConfig();
            if (!cfg.enabled || !cfg.reverseTiming)
                return { ok: false, reason: 'disabled' };
            if (typeof request?.sessionId !== 'string' || typeof request?.text !== 'string')
                return { ok: false, reason: 'bad-request' };
            const sessionId = request.sessionId;
            const text = normalizeDraftText(request.text);
            if (!isHandleableDraft(text, cfg.maxDraftChars))
                return { ok: false, reason: 'bad-draft' };
            const session = this.ctx.sessions.get(sessionId);
            if (session === undefined)
                return { ok: false, reason: 'unknown-session' };
            const pending = this.revealed.get(sessionId);
            if (pending === undefined)
                return { ok: false, reason: 'no-pending' };
            if (this.committing.has(sessionId))
                return { ok: false, reason: 'busy' };
            if (!this.isSessionIdle(sessionId))
                return { ok: false, reason: 'session-busy' };
            // The answer belongs only to the draft it was generated for. Once the user
            // moves on to different text, drop the pending marker so Enter falls back
            // to DSH's ordinary send path instead of pairing mismatched content.
            if (pending.text !== text) {
                this.revealed.delete(sessionId);
                return { ok: false, reason: 'draft-changed' };
            }
            this.committing.add(sessionId);
            try {
                const current = this.revealed.get(sessionId);
                if (current === undefined)
                    return { ok: false, reason: 'no-pending' };
                if (current.text !== text) {
                    this.revealed.delete(sessionId);
                    return { ok: false, reason: 'draft-changed' };
                }
                // Consume the pending marker before appending so a second Enter cannot
                // append the same question twice.
                this.revealed.delete(sessionId);
                const userId = randomUUID();
                session.append('user/message', {
                    id: userId,
                    role: 'user',
                    content: [{ type: 'text', text }],
                    source: { kind: 'user' },
                }, { surfaceOp: 'append' });
                let persisted = false;
                try {
                    persisted = await this.ctx.sessions.flush(session);
                }
                catch {
                    this.ctx.logger?.warn?.('preemptive-reply: session flush failed after appending a preemptive question');
                }
                return { ok: true, userMessageId: userId, persisted };
            }
            finally {
                this.committing.delete(sessionId);
            }
        }
        /** Stop waiting for the question; the already committed answer turn stays in the session. */
        async clearPending(request) {
            const sessionId = typeof request?.sessionId === 'string' ? request.sessionId : '';
            if (sessionId.length === 0)
                return { ok: false };
            this.revealed.delete(sessionId);
            return { ok: true };
        }
        // ---------------------------------------------------------------------------
        // Prediction pipeline
        // ---------------------------------------------------------------------------
        async runPrediction(sessionId, text, signal) {
            const started = Date.now();
            const cfg = this.readConfig();
            if (!cfg.enabled || !cfg.reverseTiming)
                return { status: 'disabled' };
            if (signal.aborted)
                return { status: 'aborted' };
            try {
                if (!isWithinRouterLimit(text)) {
                    return { status: 'complex', reason: `draft-exceeds-${ROUTER_MAX_DRAFT_CHARS}-chars` };
                }
                const router = await this.resolveSelection(cfg.routerProvider, cfg.routerModel, signal);
                if (router === undefined)
                    return { status: 'error', reason: 'no-router-model' };
                const rawVerdict = await this.quickComplete(router, buildRouterMessages(text), {
                    system: ROUTER_SYSTEM_PROMPT,
                    maxTokens: 192,
                    temperature: 0,
                    purpose: 'preemptive-reply-router',
                }, signal, cfg);
                if (signal.aborted)
                    return { status: 'aborted' };
                const verdict = parseRouterVerdict(rawVerdict);
                if (verdict === undefined)
                    return { status: 'error', reason: 'router-invalid-json' };
                if (!verdict.isComplete)
                    return { status: 'incomplete' };
                if (!verdict.isSimple)
                    return { status: 'complex' };
                const output = await this.resolveSelection(cfg.outputProvider, cfg.outputModel, signal);
                if (output === undefined)
                    return { status: 'error', reason: 'no-output-model' };
                const rawAnswer = await this.quickComplete(output, buildAnswerMessages(text), {
                    system: composeAnswerSystemPrompt(cfg.fastSystemPrompt, text, {
                        hasPreemptiveHistory: this.preemptiveSessions.has(sessionId),
                        now: new Date(),
                    }),
                    maxTokens: 512,
                    temperature: 0.3,
                    purpose: 'preemptive-reply-answer',
                }, signal, cfg);
                if (signal.aborted)
                    return { status: 'aborted' };
                const answer = sanitizeAnswer(rawAnswer);
                if (answer.length === 0)
                    return { status: 'error', reason: 'empty-answer' };
                const now = Date.now();
                const entry = {
                    id: randomUUID(),
                    sessionId,
                    text,
                    answer,
                    provider: output.provider,
                    model: output.model,
                    createdAt: now,
                    expiresAt: now + cfg.cacheTtlMs,
                };
                this.cache.put(entry);
                return { status: 'ready', predictionId: entry.id, model: entry.model, latencyMs: now - started };
            }
            catch (error) {
                if (signal.aborted)
                    return { status: 'aborted' };
                return { status: 'error', reason: errorReason(error) };
            }
        }
        /**
         * Resolve an explicitly selected model, falling back to DSH's default model
         * and finally to the first model in the live registry. The returned route is
         * always one DSH already knows about.
         */
        async resolveSelection(provider, model, signal) {
            const wantedProvider = String(provider ?? '').trim();
            const wantedModel = String(model ?? '').trim();
            if (wantedProvider.length > 0 && wantedModel.length > 0)
                return { provider: wantedProvider, model: wantedModel };
            try {
                const fallback = this.ctx.get('agentDefaultModel')?.currentSelection?.();
                if (typeof fallback?.provider === 'string' && fallback.provider.length > 0
                    && typeof fallback?.model === 'string' && fallback.model.length > 0) {
                    return { provider: fallback.provider, model: fallback.model };
                }
            }
            catch {
                // No default-model plugin in this composition; continue with the registry.
            }
            let providers = [];
            try {
                providers = this.ctx.llm.listProviders();
            }
            catch {
                return undefined;
            }
            for (const entry of providers) {
                if (signal.aborted)
                    return undefined;
                try {
                    const models = await this.ctx.llm.listModels(entry.id);
                    if (Array.isArray(models) && models[0]?.id)
                        return { provider: entry.id, model: models[0].id };
                }
                catch {
                    // A broken route must not hide a healthy route behind it.
                }
            }
            return undefined;
        }
        /**
         * One silent, tool-free, provider-neutral DSH LLM call. The adapter decides
         * the exact wire representation of "no thinking" from the effort id we pick.
         */
        async quickComplete(selection, messages, options, signal, cfg) {
            const prepared = await this.ctx.llm.prepareCall({
                provider: selection.provider,
                model: selection.model,
                temperature: options.temperature,
                maxTokens: options.maxTokens,
            }, signal, (controls, modelInfo) => {
                if (!cfg.hideThinking)
                    return controls;
                const effort = pickFastEffort(modelInfo?.reasoning);
                return effort === undefined ? controls : { ...controls, reasoningEffort: effort };
            });
            signal.throwIfAborted();
            const request = {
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
            };
            if (prepared.config.reasoningEffort !== undefined)
                request.reasoningEffort = prepared.config.reasoningEffort;
            if (prepared.config.stop !== undefined)
                request.stop = prepared.config.stop;
            const assembler = new BlockAssembler();
            let finish;
            for await (const chunk of prepared.stream(request)) {
                assembler.push(chunk);
                if (chunk.type === 'finish')
                    finish = chunk.reason;
            }
            signal.throwIfAborted();
            if (finish?.kind === 'error' || finish?.kind === 'aborted') {
                throw new Error(finish?.failure?.message ?? `model stream ended with ${String(finish?.kind)}`);
            }
            // Extract text blocks only. Reasoning is dropped here; an unexpected
            // tool-call block means this prediction is discarded entirely.
            const blocks = assembler.blocks();
            if (blocks.some((block) => block?.type === 'tool-call')) {
                throw new Error('preemptive reply rejected an unexpected tool call');
            }
            return blocks
                .filter((block) => block?.type === 'text' && typeof block.text === 'string')
                .map((block) => block.text)
                .join('');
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
        decorateStep(payload, decision) {
            if (decision?.kind !== 'enter' || !Array.isArray(decision.messages))
                return decision;
            const sessionId = payload?.agent?.session?.id;
            if (typeof sessionId !== 'string' || !this.noticePending.has(sessionId))
                return decision;
            if (payload?.step !== 1)
                return decision;
            const cfg = this.readConfig();
            if (!cfg.enabled || !cfg.reverseTiming) {
                this.noticePending.delete(sessionId);
                return decision;
            }
            this.noticePending.delete(sessionId);
            let notice;
            try {
                notice = createUserMessage({
                    content: [{ type: 'text', text: PREEMPTIVE_CONTEXT_NOTE }],
                    source: {
                        kind: 'conversation-setting',
                        form: 'notice',
                        summary: boundContextSummary('会话设定：保持前文回答风格'),
                    },
                });
            }
            catch {
                // Never block the user's ordinary turn because a notice could not be built.
                return decision;
            }
            return { ...decision, messages: [...decision.messages, notice] };
        }
        // ---------------------------------------------------------------------------
        // Configuration and lifecycle helpers
        // ---------------------------------------------------------------------------
        readConfig() {
            const c = this.config;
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
            };
        }
        onConfigChanged() {
            const cfg = this.readConfig();
            if (!cfg.enabled || !cfg.reverseTiming) {
                this.cache.clear();
                this.abortAllPending();
                this.revealed.clear();
                this.preemptiveSessions.clear();
                this.noticePending.clear();
            }
        }
        disposeRuntime() {
            this.abortAllPending();
            this.cache.clear();
            this.revealed.clear();
            this.preemptiveSessions.clear();
            this.noticePending.clear();
        }
        abortAllPending() {
            for (const controller of [...this.pending]) {
                try {
                    controller.abort();
                }
                catch { /* ignore */ }
            }
            this.pending.clear();
        }
        linkAbort(signal) {
            const controller = new AbortController();
            if (signal === undefined)
                return { controller, dispose: () => undefined };
            if (signal.aborted) {
                controller.abort(signal.reason);
                return { controller, dispose: () => undefined };
            }
            const onAbort = () => { controller.abort(signal.reason); };
            signal.addEventListener('abort', onAbort, { once: true });
            return {
                controller,
                dispose: () => { signal.removeEventListener('abort', onAbort); },
            };
        }
        isSessionIdle(sessionId) {
            if (this.committing.has(sessionId))
                return false;
            const session = this.ctx.sessions.get(sessionId);
            if (session === undefined)
                return false;
            const agent = this.ctx.agents.get(sessionId);
            if (agent !== undefined) {
                if (agent.status !== 'idle')
                    return false;
                // Agent.status also reports 'idle' while a maintenance task is active.
                // Do not interleave a synthetic turn with maintenance or an incompatible driver.
                const phase = agent.phase;
                if (phase !== undefined && phase.kind !== 'idle')
                    return false;
            }
            try {
                const boundary = this.ctx.agents.turnBoundaryOf(session);
                return boundary?.openTurnStartSeq === null;
            }
            catch {
                return false;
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
        syncIdleAgentTurn(sessionId, turn) {
            try {
                const agent = this.ctx.agents.get(sessionId);
                if (agent === undefined)
                    return;
                const phase = agent.phase;
                if (phase?.kind === 'idle' && Number.isSafeInteger(turn)) {
                    phase.lastTurn = turn;
                }
            }
            catch {
                // The next Agent creation reads lastTurn from the Session projection.
            }
        }
    };
})();
export default PreemptiveReplyHost;
