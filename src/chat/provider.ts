// Official zero-priced chat-completion models, checked 2026-10-11:
// https://docs.opencode.ai/docs/zen/#pricing . Unknown models fail closed.
export const freeModels = [
  { value: 'space-bunny-free', name: 'Space Bunny Free' },
  { value: 'big-pickle', name: 'Big Pickle' },
  { value: 'mimo-v2.6-flash-free', name: 'MiMo V2.6 Flash Free' },
  { value: 'longcat-2.5-preview-free', name: 'LongCat 2.5 Preview Free' },
];
export const directEndpoint = 'https://opencode.ai/zen/v1';
export const defaultEndpoint = '/api/ai';
export const responseTokenLimits = [512, 1024, 2048, 4096];
export const freeRestrictionCode = 'opencode_free_restricted';
export const freeRestrictionMessage = 'OpenCode Free currently permits use only within OpenCode. Website inference is unavailable.';

/** Recognize only the known restriction; arbitrary provider text is never UI copy. */
export function isFreeRestriction(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const error = (value as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return false;
  const detail = error as { code?: unknown; type?: unknown; message?: unknown };
  return detail.code === freeRestrictionCode ||
    (detail.type === 'FreeTierError' && detail.message === "OpenCode's free tier can only be used from within OpenCode");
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
