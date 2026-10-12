import { APICallError, ToolLoopAgent, isStepCount, type ModelMessage } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { CchtEvent, SessionConfiguration, WireEvent } from '@corbet-labs/ccht';
import type { Dataset } from '../model.ts';
import type { PriceSnapshot } from '../prices.ts';
import type { ConversationFactory } from './state.ts';
import type { ChatBackend, ChatContext, ChatSession, ChatTransport } from './transport.ts';
import { createChatTools, chatInstructions } from './tools.ts';
import { autoModel, exhaustedCode, exhaustedMessage, freeModels, modelEndpoint, openrouterEndpoint, providers,
  responseTokenLimits, servedHeaders, servedLabel, unavailableMessage } from './provider.ts';
import { beginConnect, clearKey, directFetch, loadKey } from './byok.ts';
export { freeModels, openrouterEndpoint } from './provider.ts';
const storageKey = 'cccc.chat.v1';
const maxStoredBytes = 8 * 1024 * 1024;
type Store = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;
interface Model { value: string; name: string }
type Scope = 'free' | 'any';
const isFreeId = (id: string) => id.endsWith(':free');
const pinnedOwn = freeModels.filter(model => model.provider === 'openrouter');

function configuration(models: Model[], own: boolean, scope: Scope, keep: { model?: string; tokens?: string } = {}): SessionConfiguration {
  const model = models.some(item => item.value === keep.model) ? keep.model! : models[0]?.value ?? '';
  return { modes: null, options: [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: models },
    ...(own ? [{ id: 'scope', name: 'Models', type: 'select' as const, currentValue: scope, options: [
      { value: 'free', name: 'Free models only' }, { value: 'any', name: 'Any model (billed to my account)' }] }] : []),
    { id: 'max_tokens', name: 'Maximum response tokens', type: 'select', currentValue: keep.tokens ?? '2048',
      options: responseTokenLimits.map(value => ({ value: String(value), name: String(value) })) },
  ] };
}
const current = (session: ChatSession, id: string) => {
  const option = session.configuration.options.find(item => item.id === id);
  return option?.type === 'select' ? option.currentValue : '';
};

export function browserTransport(options: {
  catalogue: () => Dataset;
  displayedCatalogue?: () => Dataset;
  prices?: () => PriceSnapshot | null;
  createModel: ConversationFactory;
  endpoint?: string;
  /** Persistent store for history and the visitor's own OpenRouter key. */
  storage?: Store;
  /** Tab-scoped store for the OAuth verifier. */
  session?: Store;
  navigate?: (url: string) => void;
  fetcher?: typeof fetch;
}): ChatTransport {
  const fetcher = options.fetcher ?? fetch;
  const page = typeof location === 'undefined' ? new URL('https://localhost/') : location;
  const baseURL = modelEndpoint(options.endpoint, page.href);
  const sessions = new Map<string, ChatSession>();
  const active = new Map<string, AbortController>();
  let freeList: Model[] = [];
  let ownList: Model[] = pinnedOwn;
  let preferred: ChatBackend | null = null;
  let scope: Scope = 'free';
  let storageWarning = '';
  const connected = () => loadKey(options.storage) !== '';
  // Once a key exists the visitor's own account is the default; the settings can return to the shared models.
  const backend = (): ChatBackend => !connected() || preferred === 'free' ? 'free' : 'openrouter';
  const models = (): Model[] => backend() === 'free' ? freeList : scope === 'any' ? ownList : ownList.filter(item => isFreeId(item.value));
  const fresh = (session: ChatSession): SessionConfiguration =>
    configuration(models(), backend() === 'openrouter', scope, { model: current(session, 'model'), tokens: current(session, 'max_tokens') || undefined });
  try {
    const stored = options.storage?.getItem(storageKey);
    if (stored && stored.length <= maxStoredBytes) {
      const records: unknown = JSON.parse(stored);
      if (!Array.isArray(records) || records.length > 40) throw new Error();
      for (const record of records) {
        if (typeof record?.id !== 'string' || !Array.isArray(record.events) ||
            !record.configuration?.options || record.events.length > 20000) throw new Error();
        // Replay is validated by the Wasm model when selected; settings never gain authority.
        sessions.set(record.id, record as ChatSession);
      }
    }
  } catch { storageWarning = 'Saved history could not be read. Existing storage has been preserved.'; }
  function persist() {
    if (storageWarning) return;
    try {
      // Long model lists are rebuilt on load; keep only the chosen model.
      const slim = [...sessions.values()].map(session => ({ ...session, configuration: { ...session.configuration,
        options: session.configuration.options.map(option => option.type === 'select' && option.options.length > 12
          ? { ...option, options: option.options.filter(item => 'value' in item && item.value === option.currentValue) } : option) } }));
      const serialized = JSON.stringify(slim);
      if (serialized.length > maxStoredBytes) throw new Error();
      options.storage?.setItem(storageKey, serialized);
    } catch { storageWarning = 'History storage is full or unavailable; this conversation remains in this tab.'; }
  }
  const get = (id: string) => {
    const session = sessions.get(id);
    if (!session) throw new Error('Unknown browser conversation.');
    return session;
  };
  const history = () => [...sessions.values()].filter(session => session.events.length).map(session => {
    const user = session.events.find(event => event.event.kind === 'update' && event.event.update.sessionUpdate === 'user_message_chunk');
    const update = user?.event.kind === 'update' ? user.event.update : null;
    const content = update?.content as { text?: string } | undefined;
    return { id: session.id, title: content?.text?.slice(0, 70) ?? 'Conversation',
      message_count: new Set(session.events.map(event => event.request_id)).size };
  }).reverse();
  async function discover(): Promise<{ ready: boolean; message: string }> {
    if (backend() === 'openrouter') {
      try {
        // The public model list needs no key; only tool-capable models can drive the catalogue.
        const response = await fetcher(`${openrouterEndpoint}/models`, { credentials: 'omit' });
        const list = await response.json() as { data?: Array<{ id?: unknown; name?: unknown; supported_parameters?: unknown }> };
        const found = (list.data ?? []).flatMap(item => typeof item.id === 'string' && Array.isArray(item.supported_parameters) &&
          item.supported_parameters.includes('tools') ? [{ value: item.id, name: `${typeof item.name === 'string' ? item.name : item.id}${isFreeId(item.id) ? ' (free)' : ''}` }] : []);
        const rank = (model: Model) => pinnedOwn.findIndex(item => item.value === model.value);
        ownList = found.length ? found.sort((a, b) => Number(isFreeId(b.value)) - Number(isFreeId(a.value)) ||
          (rank(a) < 0 ? 99 : rank(a)) - (rank(b) < 0 ? 99 : rank(b)) || a.name.localeCompare(b.name)).slice(0, 500) : pinnedOwn;
      } catch { ownList = pinnedOwn; }
      return { ready: models().length > 0, message: '' };
    }
    try {
      const response = await fetcher(`${baseURL}/models`, { credentials: 'omit' });
      if (!response.ok) return { ready: false, message: `The shared free models returned HTTP ${response.status}. Check connection to retry.` };
      const catalogue = await response.json() as { data?: Array<{ id: string }>; inference_available?: boolean };
      const ids = new Set(catalogue.data?.map(model => model.id) ?? []);
      freeList = [autoModel, ...freeModels].filter(model => ids.has(model.value)).map(({ value, name }) => ({ value, name }));
      if (catalogue.inference_available === false) return { ready: false, message: unavailableMessage };
      return { ready: ids.has(autoModel.value), message: ids.has(autoModel.value) ? '' : 'Shared free chat is unavailable.' };
    } catch { return { ready: false, message: 'The shared free chat could not be reached. Check connection to retry.' }; }
  }

  return {
    async status() {
      const found = await discover();
      const message = [found.message, storageWarning].filter(Boolean).join(' ');
      return { ready: found.ready, backend: backend(), connected: connected(), history: history(), message };
    },
    async create() {
      if (sessions.size >= 40) throw new Error('Browser history holds 40 conversations. Continue an existing conversation.');
      const session = { id: crypto.randomUUID(), events: [], configuration: configuration(models(), backend() === 'openrouter', scope) };
      sessions.set(session.id, session);
      return session;
    },
    async load(id) {
      const session = get(id);
      // Stored model lists may predate the current source or provider.
      if (models().length) session.configuration = fresh(session);
      return session;
    },
    async configure(id, option, value) {
      const session = get(id);
      if (active.has(id)) throw new Error('Stop the current response before changing settings.');
      const control = session.configuration.options.find(item => item.id === option);
      if (control?.type !== 'select' || typeof value !== 'string' ||
          !control.options.some(item => !('options' in item) && item.value === value) ||
          (option === 'model' && !models().some(model => model.value === value))) throw new Error('Unsupported model setting.');
      if (option === 'scope') {
        scope = value as Scope;
        session.configuration = fresh(session);
      } else {
        session.configuration = { ...session.configuration, options: session.configuration.options.map(item => item.id === option && item.type === 'select' ? { ...item, currentValue: value } : item) };
      }
      persist(); return session.configuration;
    },
    async backend(id, value) {
      const session = get(id);
      if (active.has(id)) throw new Error('Stop the current response before changing settings.');
      if (value === 'openrouter' && !connected()) throw new Error('Connect OpenRouter first.');
      preferred = value;
      await discover();
      session.configuration = fresh(session);
      persist(); return session.configuration;
    },
    async signIn() {
      const url = await beginConnect(page, options.session);
      (options.navigate ?? (target => location.assign(target)))(url);
    },
    async signOut() {
      clearKey(options.storage);
      preferred = null;
      await discover();
    },
    async *prompt(id, text, context, signal) {
      const session = get(id);
      if (active.has(id)) throw new Error('A response is already running.');
      const own = backend() === 'openrouter';
      const model = current(session, 'model');
      if (!models().some(item => item.value === model) || (own && scope === 'free' && !isFreeId(model))) throw new Error('The selected model is unavailable.');
      const limit = session.configuration.options.find(item => item.id === 'max_tokens');
      const maxOutputTokens = limit?.type === 'select' ? Number(limit.currentValue) : 2048;
      if (!responseTokenLimits.includes(maxOutputTokens)) throw new Error('Unsupported response size.');
      const replay = await options.createModel(id);
      let messages: ModelMessage[];
      try {
        for (const event of session.events) replay.applyEvent(event);
        messages = replay.snapshot().turns.filter(turn => turn.status === 'completed').flatMap(turn => [
          { role: 'user' as const, content: turn.user_text }, { role: 'assistant' as const, content: turn.text },
        ]);
      } finally { replay.free(); }
      messages.push({ role: 'user', content: text });
      // Which provider and model answered, from relay headers or (own account) the request.
      const served = new Set<string>();
      const track = (send: typeof fetch): typeof fetch => async (input, init) => {
        const response = await send(input, init);
        if (response.ok) {
          const label = own ? `${providers.openrouter.name} · ${ownList.find(item => item.value === model)?.name.replace(/ \(free\)$/, '') ?? model}`
            : servedLabel(response.headers.get(servedHeaders.provider), response.headers.get(servedHeaders.model));
          if (label) served.add(label);
        }
        return response;
      };
      // Relay requests carry no credentials; only direct OpenRouter requests carry the visitor's own key.
      const provider = own
        ? createOpenAICompatible({ name: 'openrouter', baseURL: openrouterEndpoint, fetch: track(directFetch(fetcher, () => loadKey(options.storage))) })
        : createOpenAICompatible({ name: 'cccc-free', baseURL, headers: {}, fetch: track((url, init) => fetcher(url, { ...init, credentials: 'omit' })) });
      const tools = createChatTools(options.catalogue(), context, options.prices?.(), options.displayedCatalogue?.());
      const agent = new ToolLoopAgent({ model: provider.chatModel(model), instructions: `${chatInstructions}\nCurrent view: ${JSON.stringify(context)}`,
        stopWhen: isStepCount(4), maxOutputTokens, maxRetries: 0,
        // The SDK forwards prepared options to streamText; suppress its raw-error logger.
        prepareCall: parameters => ({ ...parameters, onError: () => {} }),
        tools });
      const controller = new AbortController();
      active.set(id, controller);
      const abort = () => controller.abort();
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) controller.abort();
      const requestId = crypto.randomUUID();
      let sequence = 0;
      let terminal = false;
      function event(event: CchtEvent): WireEvent {
        const wire: WireEvent = { version: 1, conversation_id: id, request_id: requestId, sequence: ++sequence, event };
        session.events.push(wire); return wire;
      }
      try {
        yield event({ kind: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } });
        if (controller.signal.aborted) { terminal = true; yield event({ kind: 'completed', stop_reason: 'cancelled' }); return; }
        const result = await agent.stream({ messages, abortSignal: controller.signal });
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta' || part.type === 'reasoning-delta') {
            yield event({ kind: 'update', update: { sessionUpdate: part.type === 'text-delta' ? 'agent_message_chunk' : 'agent_thought_chunk', content: { type: 'text', text: part.text } } });
          } else if (part.type === 'tool-call') {
            yield event({ kind: 'update', update: { sessionUpdate: 'tool_call', toolCallId: part.toolCallId, title: part.toolName, kind: 'read', status: 'in_progress', rawInput: part.input } });
          } else if (part.type === 'tool-result' || part.type === 'tool-error') {
            yield event({ kind: 'update', update: { sessionUpdate: 'tool_call_update', toolCallId: part.toolCallId,
              status: part.type === 'tool-result' ? 'completed' : 'failed', rawOutput: part.type === 'tool-result' ? part.output : { error: 'Catalogue tool rejected this request.' } } });
          } else if (part.type === 'finish') {
            const usage = typeof part.totalUsage.totalTokens === 'number' ? part.totalUsage : undefined;
            if (usage || served.size) {
              yield event({ kind: 'update', update: { sessionUpdate: 'session_info_update', _meta: {
                ...(usage ? { 'cccc/token_usage': usage } : {}), ...(served.size ? { 'cccc/served': [...served] } : {}) } } });
            }
            terminal = true;
            yield event({ kind: 'completed', stop_reason: part.finishReason === 'length' ? 'max_tokens' : part.finishReason === 'content-filter' ? 'refusal' : part.finishReason === 'tool-calls' ? 'max_turn_requests' : 'end_turn' });
          } else if (part.type === 'abort') {
            terminal = true; yield event({ kind: 'completed', stop_reason: 'cancelled' });
          } else if (part.type === 'error') {
            const failed = APICallError.isInstance(part.error) ? part.error : null;
            const code = (failed?.data as { error?: { code?: unknown } } | undefined)?.error?.code;
            const exhausted = failed?.statusCode === 429 && code === exhaustedCode;
            terminal = true; yield event({ kind: 'error', code: exhausted ? 'free_capacity_exhausted' : 'provider_error',
              message: exhausted ? exhaustedMessage
                : own ? (failed?.statusCode === 401 ? 'OpenRouter rejected the key. Disconnect and connect again.'
                  : failed?.statusCode === 402 ? 'Your OpenRouter account has no credit for this model.'
                  : failed?.statusCode === 429 ? 'OpenRouter rate limit reached for your account. Try again later.'
                  : 'OpenRouter failed. Check the model and your account; no other model was selected.')
                : 'The free providers failed. Try again later.' }); break;
          }
        }
        if (!terminal) yield event(controller.signal.aborted ? { kind: 'completed', stop_reason: 'cancelled' }
          : { kind: 'error', code: 'incomplete_stream', message: 'The provider stream ended before completion. Your prompt was not retried.' });
      } catch {
        if (!terminal) yield event(controller.signal.aborted ? { kind: 'completed', stop_reason: 'cancelled' }
          : { kind: 'error', code: 'connection_failed', message: `${own ? 'OpenRouter' : 'The shared free chat'} could not respond. Check connection. No paid fallback was used.` });
      } finally {
        signal.removeEventListener('abort', abort); active.delete(id); persist();
      }
    },
    async cancel(id) { active.get(id)?.abort(); },
  };
}
