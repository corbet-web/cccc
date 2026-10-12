// Free chat-completion models, checked 2026-10-12. Only these ids are ever requested.
// Groq: https://console.groq.com/docs/rate-limits (free plan, per-model daily quota).
// OpenRouter: ids ending in ":free" have zero pricing in https://openrouter.ai/api/v1/models .
export type ProviderId = 'groq' | 'openrouter';
export interface FreeModel { value: string; name: string; provider: ProviderId; effort?: string }
export const providers = {
  groq: { name: 'Groq', base: 'https://api.groq.com/openai/v1' },
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1' },
} as const;
/** Order is the "auto" chain. Reasoning effort is capped to stay inside Groq's tokens-per-minute quota. */
export const freeModels: FreeModel[] = [
  { value: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B', provider: 'groq', effort: 'low' },
  { value: 'qwen/qwen3.8-27b', name: 'Qwen3.8 27B', provider: 'groq', effort: 'none' },
  { value: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B', provider: 'groq', effort: 'low' },
  { value: 'nvidia/nemotron-3-super-120b-a12b:free', name: 'Nemotron 3 Super 120B', provider: 'openrouter' },
  { value: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra 550B', provider: 'openrouter' },
  { value: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B', provider: 'openrouter' },
];
export const autoModel = { value: 'auto', name: 'Auto (free)' };
export const openrouterEndpoint = providers.openrouter.base;
export const defaultEndpoint = '/api/ai';
export const responseTokenLimits = [512, 1024, 2048, 4096];
export const exhaustedCode = 'cccc_free_capacity_exhausted';
export const exhaustedMessage = 'Shared free capacity is used up. Try again later or connect your own OpenRouter account in Settings.';
export const unavailableMessage = 'Shared free chat is not configured. Connect your own OpenRouter account in Settings.';
export const servedHeaders = { provider: 'x-cccc-provider', model: 'x-cccc-model' };

export const isFreeModel = (id: unknown): id is string => freeModels.some(model => model.value === id);
/** Provider and display name of an allowlisted model, for "via Groq · GPT-OSS 120B". */
export function servedLabel(provider: unknown, model: unknown): string {
  const known = freeModels.find(item => item.value === model && item.provider === provider);
  return known ? `${providers[known.provider].name} · ${known.name}` : '';
}

/** Resolve a same-site base path or explicit HTTPS provider; never URL credentials. */
export function modelEndpoint(endpoint = defaultEndpoint, pageURL = 'https://localhost/'): string {
  const page = new URL(pageURL);
  const candidate = endpoint || defaultEndpoint;
  const base = new URL(candidate, page);
  const sameSitePath = candidate.startsWith('/') && !candidate.startsWith('//') && base.origin === page.origin;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.username || base.password || base.search || base.hash ||
      (base.protocol !== 'https:' && !(base.protocol === 'http:' && (local || sameSitePath)))) {
    throw new Error('Use a same-site path or HTTPS model endpoint without URL credentials.');
  }
  return base.href.replace(/\/$/, '');
}
