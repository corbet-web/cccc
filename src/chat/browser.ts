import type { WireEvent } from '@corbet-labs/ccht';
import { createBrowserAgent, historyFromTurns } from '../vendor/ccht/agent/index.ts';
import { builtin, openrouter, pollinations } from '../vendor/ccht/providers/index.ts';
import { inspectProviders, type ProviderEntry } from '../vendor/ccht/providers/inspect.ts';
import { openAiStream } from '../vendor/ccht/providers/openai.ts';
import { localTools } from '../vendor/ccht/tools/local.ts';
import type { ModelInfo, ModelProvider, ProviderAvailability } from '../vendor/ccht/agent/types.ts';
import type { Dataset } from '../model.ts';
import type { PriceSnapshot } from '../prices.ts';
import type { ConversationFactory } from './state.ts';
import type { ChatContext, ChatHistory, ChatHost, ChatSession, ChatTransport } from './transport.ts';
import { createChatTools, chatInstructions, type IndexSource } from './tools.ts';
import { autoModel, freeModels, modelEndpoint } from './provider.ts';

const storageKey = 'cccc.chat.v1';
const selectionKey = 'cccc.chat.provider.v1';
const maxStoredBytes = 8 * 1024 * 1024;
type Store = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;
const openrouterNames = { key: 'cccc.chat.openrouter.v1', pending: 'cccc.chat.pkce.v1' };
const pinnedOpenrouter = freeModels.filter(model => model.provider === 'openrouter').map(model => model.value);

/** Same-origin relay as a browser-agent provider, offered only while it reports free capacity. */
function relayProvider(baseURL: string, fetcher: typeof fetch, listed: { value: string; name: string }[]): ModelProvider {
  return {
    id: 'cccc-relay',
    label: 'Shared free models',
    attribution: 'Shared free chat',
    billing: 'free',
    async available(): Promise<ProviderAvailability> {
      try {
        const response = await fetcher(`${baseURL}/models`, { credentials: 'omit' });
        if (!response.ok) return { ok: false, state: 'unavailable', reason: 'Shared free chat could not be reached.' };
        const catalogue = await response.json() as { inference_available?: boolean };
        return catalogue.inference_available === true
          ? { ok: true, state: 'ready' }
          : { ok: false, state: 'unavailable', reason: 'Shared free chat is not configured.' };
      } catch {
        return { ok: false, state: 'unavailable', reason: 'Shared free chat could not be reached.' };
      }
    },
    async models(): Promise<ModelInfo[]> {
      return listed;
    },
    stream(request) {
      return openAiStream({
        url: `${baseURL}/chat/completions`,
        fetch: (input, init) => fetcher(input, { ...init, credentials: 'omit' }),
        request,
      });
    },
  };
}

export function browserTransport(options: {
  catalogue: () => Dataset;
  /** Pause before retrying a rate-limited free provider (tests shorten it). */
  rateLimitPauseMs?: number;
  displayedCatalogue?: () => Dataset;
  /** Index entries and single-record loading, when the catalogue is the compact index rather than the full snapshot. */
  source?: IndexSource;
  prices?: () => PriceSnapshot | null;
  createModel: ConversationFactory;
  endpoint?: string;
  /** Persistent store for history and provider selection. */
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
  let storageWarning = '';
  let selectedId = 'pollinations';
  let selectedModel = '';
  let allowPaid = false;
  let relayModels: { value: string; name: string }[] = [];
  let relayOffered = false;
  let lastEntries: ProviderEntry[] = [];
  const pollinationsProvider = pollinations({ fetch: fetcher });
  const builtinProvider = builtin();
  const openrouterProvider = openrouter({
    storage: options.storage, session: options.session, fetch: fetcher,
    storageNames: openrouterNames, pinned: pinnedOpenrouter,
    page: { origin: page.origin, pathname: page.pathname, search: page.search, hash: page.hash },
    navigate: options.navigate,
  });
  try {
    const raw = options.storage?.getItem(selectionKey);
    if (raw) {
      const saved = JSON.parse(raw) as { provider?: unknown; model?: unknown; allowPaid?: unknown };
      if (typeof saved.provider === 'string') selectedId = saved.provider;
      if (typeof saved.model === 'string') selectedModel = saved.model;
      if (typeof saved.allowPaid === 'boolean') allowPaid = saved.allowPaid;
    }
  } catch { /* Keep defaults when the stored selection cannot be read. */ }
  openrouterProvider.allowPaid = allowPaid;
  function persistSelection() {
    try { options.storage?.setItem(selectionKey, JSON.stringify({ provider: selectedId, model: selectedModel, allowPaid })); }
    catch { /* Selection stays in this tab when storage is unavailable. */ }
  }
  try {
    const stored = options.storage?.getItem(storageKey);
    if (stored && stored.length <= maxStoredBytes) {
      const records: unknown = JSON.parse(stored);
      if (!Array.isArray(records) || records.length > 40) throw new Error();
      for (const record of records) {
        const candidate = record as { id?: unknown; events?: unknown };
        if (typeof candidate?.id !== 'string' || !Array.isArray(candidate.events) || candidate.events.length > 20000) throw new Error();
        sessions.set(candidate.id, { id: candidate.id, events: candidate.events as ChatSession['events'] });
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
  const history = (): ChatHistory[] => [...sessions.values()].filter(session => session.events.length).map(session => {
    const user = session.events.find(event => event.event.kind === 'update' && event.event.update.sessionUpdate === 'user_message_chunk');
    const update = user?.event.kind === 'update' ? user.event.update : null;
    const content = update?.content as { text?: string } | undefined;
    return { id: session.id, title: content?.text?.slice(0, 70) ?? 'Conversation',
      message_count: new Set(session.events.map(event => event.request_id)).size };
  }).reverse();

  function providers(): ModelProvider[] {
    const list: ModelProvider[] = [pollinationsProvider, builtinProvider, openrouterProvider];
    if (relayOffered) list.push(relayProvider(baseURL, fetcher, relayModels));
    return list;
  }
  async function discoverRelay(): Promise<void> {
    try {
      const response = await fetcher(`${baseURL}/models`, { credentials: 'omit' });
      if (!response.ok) { relayOffered = false; return; }
      const catalogue = await response.json() as { data?: Array<{ id: string }>; inference_available?: boolean };
      if (catalogue.inference_available !== true) { relayOffered = false; return; }
      const ids = new Set(catalogue.data?.map(model => model.id) ?? []);
      const names = new Map(freeModels.map(model => [model.value, model.name]));
      relayModels = [{ value: autoModel.value, name: autoModel.name },
        ...freeModels.filter(model => ids.has(model.value)).map(model => ({ value: model.value, name: model.name }))];
      void names;
      relayOffered = relayModels.length > 0;
      if (relayOffered && !relayModels.some(model => model.value === selectedModel) && selectedId === 'cccc-relay') selectedModel = '';
    } catch { relayOffered = false; }
  }
  async function inspect(): Promise<ProviderEntry[]> {
    await discoverRelay();
    const entries = await inspectProviders(providers());
    lastEntries = entries;
    if (!entries.some(entry => entry.id === selectedId)) {
      selectedId = 'pollinations';
      selectedModel = '';
    }
    const selected = entries.find(entry => entry.id === selectedId);
    const models = selected?.models ?? [];
    if (!models.some(model => model.value === selectedModel)) selectedModel = models[0]?.value ?? '';
    persistSelection();
    return entries;
  }

  return {
    async status(): Promise<ChatHost> {
      const entries = await inspect();
      const selected = entries.find(entry => entry.id === selectedId);
      const connected = openrouterProvider.account.connected();
      const ready = !!selected && selected.availability.ok && selectedModel !== '';
      const message = [ready ? '' : (selected?.availability.reason ?? 'No chat provider is available.'), storageWarning].filter(Boolean).join(' ');
      return { ready, selectedId, model: selectedModel, connected, allowPaid, entries, message, history: history() };
    },
    async create(): Promise<ChatSession> {
      if (sessions.size >= 40) throw new Error('Browser history holds 40 conversations. Continue an existing conversation.');
      const session: ChatSession = { id: crypto.randomUUID(), events: [] };
      sessions.set(session.id, session);
      return session;
    },
    async load(id: string): Promise<ChatSession> {
      return get(id);
    },
    async selectProvider(id: string, provider: string): Promise<ChatHost> {
      get(id);
      if (active.has(id)) throw new Error('Stop the current response before changing settings.');
      const entry = lastEntries.find(item => item.id === provider);
      if (!entry || entry.availability.state === 'unsupported' || entry.availability.state === 'unavailable') {
        throw new Error('This provider is unavailable.');
      }
      selectedId = provider;
      selectedModel = entry.models[0]?.value ?? '';
      persistSelection();
      return this.status();
    },
    async selectModel(id: string, model: string): Promise<ChatHost> {
      get(id);
      if (active.has(id)) throw new Error('Stop the current response before changing settings.');
      const entry = lastEntries.find(item => item.id === selectedId);
      if (!entry?.models.some(item => item.value === model)) throw new Error('The selected model is unavailable.');
      selectedModel = model;
      persistSelection();
      return this.status();
    },
    async setAllowPaid(value: boolean): Promise<ChatHost> {
      allowPaid = value;
      openrouterProvider.allowPaid = value;
      persistSelection();
      return this.status();
    },
    async prepare(provider: string, model?: string, onProgress?: (loaded: number) => void, signal?: AbortSignal): Promise<ChatHost> {
      const target = providers().find(item => item.id === provider);
      if (!target?.prepare) throw new Error('This provider needs no download.');
      await target.prepare({ model: model || undefined, ...(onProgress ? { onProgress: ({ loaded }) => onProgress(loaded) } : {}), ...(signal ? { signal } : {}) });
      return this.status();
    },
    async signIn(): Promise<void> {
      await openrouterProvider.account.connect();
    },
    async signOut(): Promise<ChatHost> {
      openrouterProvider.account.disconnect();
      if (selectedId === 'openrouter') {
        selectedId = 'pollinations';
        selectedModel = '';
        persistSelection();
      }
      return this.status();
    },
    async completeRedirect(): Promise<'connected' | 'none'> {
      try {
        return await openrouterProvider.completeRedirect();
      } catch (error) {
        throw error instanceof Error ? error : new Error('OpenRouter sign-in failed.');
      }
    },
    async *prompt(id, text, context, signal): AsyncGenerator<WireEvent, void, void> {
      const session = get(id);
      if (active.has(id)) throw new Error('A response is already running.');
      const list = providers();
      const provider = list.find(item => item.id === selectedId);
      if (!provider) throw new Error('The selected provider is unavailable.');
      const models = await provider.models().catch(() => [] as ModelInfo[]);
      const model = models.some(item => item.value === selectedModel) ? selectedModel : models[0]?.value ?? '';
      if (!model) throw new Error('The selected model is unavailable.');
      selectedModel = model;
      persistSelection();
      const replay = await options.createModel(id);
      let past: { status: string; user_text: string; text: string }[] = [];
      try {
        for (const event of session.events) replay.applyEvent(event);
        past = replay.snapshot().turns.map(turn => ({ status: turn.status, user_text: turn.user_text, text: turn.text }));
      } finally { replay.free(); }
      const tools = localTools(createChatTools(options.catalogue(), context, options.prices?.(), options.displayedCatalogue?.(), undefined, options.source));
      const agent = createBrowserAgent({ provider, tools, system: chatInstructions, maxOutputTokens: 2048, rateLimitRetries: 2, rateLimitPauseMs: options.rateLimitPauseMs });
      const controller = new AbortController();
      active.set(id, controller);
      const abort = () => controller.abort();
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) controller.abort();
      try {
        for await (const wire of agent.turn({ conversationId: id, text,
          history: historyFromTurns(past.filter(turn => turn.status === 'completed') as { status: 'completed'; user_text: string; text: string }[]),
          model, context: JSON.stringify(context), signal: controller.signal })) {
          session.events.push(wire);
          yield wire;
        }
      } finally {
        signal.removeEventListener('abort', abort); active.delete(id); persist();
      }
    },
    async cancel(id) { active.get(id)?.abort(); },
  };
}
