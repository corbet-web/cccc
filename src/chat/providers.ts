import type { ModelInfo, ModelProvider, ProviderAvailability } from '@corbet-labs/ccht/agent';
import { builtin, openAiStream, openrouter, pollinations, type OpenRouterProvider } from '@corbet-labs/ccht/providers';
import { strings } from '../strings.ts';
import { autoModel, freeModels, modelEndpoint } from './provider.ts';

/** Existing OpenRouter sign-ins live under these names and survive the move to the shared provider. */
export const openrouterNames = { key: 'cccc.chat.openrouter.v1', pending: 'cccc.chat.pkce.v1' };
const pinnedOpenrouter = freeModels.filter(model => model.provider === 'openrouter').map(model => model.value);
type Store = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;
type Listed = { value: string; name: string }[];

/** Same-origin relay as a browser-agent provider, offered only while it reports free capacity. */
function relayProvider(baseURL: string, fetcher: typeof fetch, listed: Listed): ModelProvider {
  const text = strings.chat.relay;
  return {
    id: 'cccc-relay',
    label: text.label,
    attribution: text.attribution,
    billing: 'free',
    async available(): Promise<ProviderAvailability> {
      try {
        const response = await fetcher(`${baseURL}/models`, { credentials: 'omit' });
        if (!response.ok) return { ok: false, state: 'unavailable', reason: text.unreachable };
        const catalogue = await response.json() as { inference_available?: boolean };
        return catalogue.inference_available === true
          ? { ok: true, state: 'ready' }
          : { ok: false, state: 'unavailable', reason: text.notConfigured };
      } catch {
        return { ok: false, state: 'unavailable', reason: text.unreachable };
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

export interface ChatProviders {
  pollinations: ModelProvider;
  builtin: ModelProvider;
  openrouter: OpenRouterProvider;
  /** Asks the same-origin relay whether it has free capacity; true when the relay is now offered. */
  discoverRelay(): Promise<boolean>;
  /** The providers to offer, in order: Pollinations, the built-in model, OpenRouter, then the relay when it is available. */
  list(): ModelProvider[];
}

/** One set of providers per page, shared by the chat and the accounts panel. */
export function createChatProviders(options: {
  endpoint?: string;
  fetcher?: typeof fetch;
  storage?: Store;
  session?: Store;
  navigate?: (url: string) => void;
  page?: Pick<Location, 'origin' | 'pathname' | 'search' | 'hash' | 'href'>;
} = {}): ChatProviders {
  const fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
  const page = options.page ?? (typeof location === 'undefined' ? new URL('https://localhost/') : location);
  const baseURL = modelEndpoint(options.endpoint, page.href);
  const pollinationsProvider = pollinations({ fetch: fetcher });
  const builtinProvider = builtin();
  const openrouterProvider = openrouter({
    ...(options.storage ? { storage: options.storage } : {}), ...(options.session ? { session: options.session } : {}),
    fetch: fetcher, storageNames: openrouterNames, pinned: pinnedOpenrouter,
    page: { origin: page.origin, pathname: page.pathname, search: page.search, hash: page.hash },
    ...(options.navigate ? { navigate: options.navigate } : {}),
  });
  let relay: ModelProvider | null = null;
  return {
    pollinations: pollinationsProvider,
    builtin: builtinProvider,
    openrouter: openrouterProvider,
    async discoverRelay() {
      try {
        const response = await fetcher(`${baseURL}/models`, { credentials: 'omit' });
        if (!response.ok) { relay = null; return false; }
        const catalogue = await response.json() as { data?: Array<{ id: string }>; inference_available?: boolean };
        if (catalogue.inference_available !== true) { relay = null; return false; }
        const ids = new Set(catalogue.data?.map(model => model.id) ?? []);
        const models: Listed = [{ value: autoModel.value, name: autoModel.name },
          ...freeModels.filter(model => ids.has(model.value)).map(model => ({ value: model.value, name: model.name }))];
        relay = relayProvider(baseURL, fetcher, models);
        return true;
      } catch { relay = null; return false; }
    },
    list: () => [pollinationsProvider, builtinProvider, openrouterProvider, ...(relay ? [relay] : [])],
  };
}
