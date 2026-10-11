import { ToolLoopAgent, isStepCount, tool, jsonSchema, type ModelMessage } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { CchtEvent, SessionConfiguration, WireEvent } from '@corbet-labs/ccht';
import type { Dataset } from '../model.ts';
import type { PriceSnapshot } from '../prices.ts';
import { defaults, type State } from '../filters.ts';
import type { ConversationFactory } from './state.ts';
import type { ChatContext, ChatSession, ChatTransport } from './transport.ts';
import { catalogueTools, chatInstructions } from './tools.ts';

// Official zero-priced chat-completion models, checked 2026-10-11:
// https://docs.opencode.ai/docs/zen/#pricing . Unknown models fail closed.
export const freeModels = [
  { value: 'space-bunny-free', name: 'Space Bunny Free' },
  { value: 'big-pickle', name: 'Big Pickle' },
  { value: 'mimo-v2.6-flash-free', name: 'MiMo V2.6 Flash Free' },
  { value: 'longcat-2.5-preview-free', name: 'LongCat 2.5 Preview Free' },
];
export const directEndpoint = 'https://opencode.ai/zen/v1';
const storageKey = 'cccc.chat.v1';
const maxStoredBytes = 8 * 1024 * 1024;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

function configuration(models = freeModels): SessionConfiguration {
  return { modes: null, options: [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'space-bunny-free', options: models },
    { id: 'max_tokens', name: 'Maximum response tokens', type: 'select', currentValue: '2048',
      options: [512, 1024, 2048, 4096].map(value => ({ value: String(value), name: String(value) })) },
  ] };
}

export function browserTransport(options: {
  catalogue: () => Dataset;
  prices?: () => PriceSnapshot | null;
  createModel: ConversationFactory;
  endpoint?: string;
  storage?: Store;
  fetcher?: typeof fetch;
}): ChatTransport {
  const fetcher = options.fetcher ?? fetch;
  const base = new URL(options.endpoint || directEndpoint, typeof location === 'undefined' ? 'https://localhost/' : location.href);
  if (base.username || base.password || base.search || base.hash ||
      (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)))) {
    throw new Error('Use an HTTPS model endpoint without URL credentials.');
  }
  const baseURL = base.href.replace(/\/$/, '');
  const sessions = new Map<string, ChatSession>();
  const active = new Map<string, AbortController>();
  let available = freeModels;
  let storageWarning = '';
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
      const serialized = JSON.stringify([...sessions.values()]);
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
  const provider = createOpenAICompatible({ name: 'opencode-free', baseURL,
    // Empty explicit headers and fetch credentials prevent ambient account authentication.
    headers: {}, fetch: (url, init) => fetcher(url, { ...init, credentials: 'omit' }) });

  return {
    async status() {
      try {
        const response = await fetcher(`${baseURL}/models`, { credentials: 'omit' });
        if (!response.ok) return { ready: false, backend: 'opencode-free', history: history(), message: `The Free model list returned HTTP ${response.status}. Check connection to retry.` };
        const catalogue = await response.json() as { data?: Array<{ id: string }> };
        const ids = new Set(catalogue.data?.map(model => model.id) ?? []);
        available = freeModels.filter(model => ids.has(model.value));
        return { ready: available.some(model => model.value === 'space-bunny-free'), backend: 'opencode-free', history: history(),
          message: storageWarning || (available.some(model => model.value === 'space-bunny-free')
            ? 'Questions and selected catalogue data are sent to OpenCode.' : 'The selected default Free model is unavailable.') };
      } catch {
        return { ready: false, backend: 'opencode-free', history: history(),
          message: 'OpenCode Free could not be reached from this browser. Its direct endpoint currently blocks cross-origin requests (CORS).' };
      }
    },
    async create() {
      if (sessions.size >= 40) throw new Error('Browser history holds 40 conversations. Continue an existing conversation.');
      const session = { id: crypto.randomUUID(), events: [], configuration: configuration(available) };
      sessions.set(session.id, session);
      return session;
    },
    async load(id) { return get(id); },
    async configure(id, option, value) {
      const session = get(id);
      if (active.has(id)) throw new Error('Stop the current response before changing settings.');
      const control = session.configuration.options.find(item => item.id === option);
      if (control?.type !== 'select' || typeof value !== 'string' ||
          !control.options.some(item => !('options' in item) && item.value === value) ||
          (option === 'model' && !available.some(model => model.value === value))) throw new Error('Unsupported model setting.');
      session.configuration = { ...session.configuration, options: session.configuration.options.map(item => item.id === option && item.type === 'select' ? { ...item, currentValue: value } : item) };
      persist(); return session.configuration;
    },
    async *prompt(id, text, context, signal) {
      const session = get(id);
      if (active.has(id)) throw new Error('A response is already running.');
      const selected = session.configuration.options.find(item => item.id === 'model');
      const model = selected?.type === 'select' ? selected.currentValue : '';
      if (!available.some(item => item.value === model)) throw new Error('The selected Free model is unavailable.');
      const limit = session.configuration.options.find(item => item.id === 'max_tokens');
      const maxOutputTokens = limit?.type === 'select' ? Number(limit.currentValue) : 2048;
      if (![512, 1024, 2048, 4096].includes(maxOutputTokens)) throw new Error('Unsupported response size.');
      const replay = await options.createModel(id);
      let messages: ModelMessage[];
      try {
        for (const event of session.events) replay.applyEvent(event);
        messages = replay.snapshot().turns.filter(turn => turn.status === 'completed').flatMap(turn => [
          { role: 'user' as const, content: turn.user_text }, { role: 'assistant' as const, content: turn.text },
        ]);
      } finally { replay.free(); }
      messages.push({ role: 'user', content: text });
      const local = catalogueTools(options.catalogue(), context, options.prices?.());
      const schema = jsonSchema<{ filters?: Partial<State>; limit?: number }>({ type: 'object', additionalProperties: false,
        properties: { filters: { type: 'object', additionalProperties: false, properties: Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, { type: typeof value === 'boolean' ? 'boolean' : 'string' }])) }, limit: { type: 'integer', minimum: 1, maximum: 40 } } });
      const idSchema = jsonSchema<{ id: string }>({ type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false });
      const agent = new ToolLoopAgent({ model: provider.chatModel(model), instructions: `${chatInstructions}\nCurrent view: ${JSON.stringify(context)}`,
        stopWhen: isStepCount(4), maxOutputTokens, maxRetries: 0,
        // The SDK forwards prepared options to streamText; suppress its raw-error logger.
        prepareCall: parameters => ({ ...parameters, onError: () => {} }),
        tools: {
          catalogue_search: tool({ description: 'Search the catalogue using the same exact mode/offer filters as the page.', inputSchema: schema, execute: ({ filters, limit }) => local.search(filters, limit) }),
          catalogue_inspect: tool({ description: 'Read the full exact device record, caveats, claims and source citations.', inputSchema: idSchema, execute: ({ id }) => local.inspect(id) }),
          catalogue_prices: tool({ description: 'Read actual observed prices and offers in native currencies, with source dates.', inputSchema: idSchema, execute: ({ id }) => local.prices(id) }),
          catalogue_view: tool({ description: 'Read current page filters and selected devices.', inputSchema: jsonSchema<Record<string, never>>({ type: 'object', properties: {}, additionalProperties: false }), execute: () => local.view() }),
          propose_correction: tool({ description: 'Return a reviewable correction proposal. Never writes to the catalogue.',
            inputSchema: jsonSchema<{ id: string; correction: string; source_url: string }>({ type: 'object', properties: { id: { type: 'string' }, correction: { type: 'string', maxLength: 4000 }, source_url: { type: 'string' } }, required: ['id', 'correction', 'source_url'], additionalProperties: false }),
            execute: ({ id, correction, source_url }) => local.propose(id, correction, source_url) }),
        } });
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
            if (typeof part.totalUsage.totalTokens === 'number') {
              yield event({ kind: 'update', update: { sessionUpdate: 'session_info_update', _meta: { 'cccc/token_usage': part.totalUsage } } });
            }
            terminal = true;
            yield event({ kind: 'completed', stop_reason: part.finishReason === 'length' ? 'max_tokens' : part.finishReason === 'content-filter' ? 'refusal' : part.finishReason === 'tool-calls' ? 'max_turn_requests' : 'end_turn' });
          } else if (part.type === 'abort') {
            terminal = true; yield event({ kind: 'completed', stop_reason: 'cancelled' });
          } else if (part.type === 'error') {
            terminal = true; yield event({ kind: 'error', code: 'provider_error', message: 'OpenCode Free failed. Check availability and browser access; no other model was selected.' }); break;
          }
        }
        if (!terminal) yield event(controller.signal.aborted ? { kind: 'completed', stop_reason: 'cancelled' }
          : { kind: 'error', code: 'incomplete_stream', message: 'The provider stream ended before completion. Your prompt was not retried.' });
      } catch {
        if (!terminal) yield event(controller.signal.aborted ? { kind: 'completed', stop_reason: 'cancelled' }
          : { kind: 'error', code: 'connection_failed', message: 'OpenCode Free could not respond. Check browser CORS access or model availability. No paid fallback was used.' });
      } finally {
        signal.removeEventListener('abort', abort); active.delete(id); persist();
      }
    },
    async cancel(id) { active.get(id)?.abort(); },
  };
}
