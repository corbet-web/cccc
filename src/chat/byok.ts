import { openrouterEndpoint } from './provider.ts';
// Bring-your-own-account fallback: OpenRouter OAuth PKCE, https://openrouter.ai/docs/use-cases/oauth-pkce .
// The exchanged key is stored only in this visitor's localStorage and is sent only to OpenRouter.
export const keyStorageKey = 'cccc.chat.openrouter.v1';
const pendingKey = 'cccc.chat.pkce.v1';
const authURL = 'https://openrouter.ai/auth';
const maxPendingMs = 30 * 60 * 1000;
type Store = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export function codeVerifier(): string { return base64url(crypto.getRandomValues(new Uint8Array(48))); }
export async function codeChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}
export function authorizeURL(callback: string, challenge: string): string {
  const url = new URL(authURL);
  url.searchParams.set('callback_url', callback);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.href;
}
/** The page itself, without query or hash; OpenRouter appends `?code=`. */
export const callbackURL = (page: Location | URL) => page.origin + page.pathname;

function read(store: Store | undefined, name: string): string {
  try { return store?.getItem(name) ?? ''; } catch { return ''; }
}
function write(store: Store | undefined, name: string, value: string | null): boolean {
  if (!store) return false;
  try {
    if (value === null) { if (store.removeItem) store.removeItem(name); else store.setItem(name, ''); }
    else store.setItem(name, value);
    return true;
  } catch { return false; }
}
export const loadKey = (store?: Store) => read(store, keyStorageKey);
export const saveKey = (store: Store | undefined, key: string) => write(store, keyStorageKey, key);
export const clearKey = (store?: Store) => write(store, keyStorageKey, null);

/** Direct OpenRouter requests carry the visitor's key; any other target never receives it. */
export function directFetch(fetcher: typeof fetch, key: () => string): typeof fetch {
  return (input, init) => {
    const target = input instanceof Request ? input.url : String(input);
    if (!target.startsWith(`${openrouterEndpoint}/`)) throw new Error('The OpenRouter key is only sent to OpenRouter.');
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${key()}`);
    return fetcher(input, { ...init, headers, credentials: 'omit', redirect: 'manual' });
  };
}

/** Remember the verifier for this tab and return the OpenRouter URL to visit. */
export async function beginConnect(page: Location | URL, session: Store | undefined): Promise<string> {
  const verifier = codeVerifier();
  if (!write(session, pendingKey, JSON.stringify({ verifier, at: Date.now() }))) {
    throw new Error('Browser storage is required to connect OpenRouter.');
  }
  return authorizeURL(callbackURL(page), await codeChallenge(verifier));
}
/** True when the page was opened by an OpenRouter redirect that this tab started. */
export function pendingCallback(search: string, session: Store | undefined): boolean {
  return new URLSearchParams(search).has('code') && read(session, pendingKey) !== '';
}

export async function exchangeCode(fetcher: typeof fetch, code: string, verifier: string): Promise<string> {
  const response = await fetcher(`${openrouterEndpoint}/auth/keys`, { method: 'POST', credentials: 'omit', redirect: 'manual',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }) });
  if (!response.ok) throw new Error('OpenRouter did not accept the sign-in. Connect again.');
  const value: unknown = await response.json().catch(() => null);
  const key = value && typeof value === 'object' ? (value as { key?: unknown }).key : null;
  if (typeof key !== 'string' || !key) throw new Error('OpenRouter returned no key. Connect again.');
  return key;
}

/** Finish the redirect: exchange `code`, store the key locally and strip `code` from the address. */
export async function completeConnect(options: { page: Location; replace: (url: string) => void; fetcher: typeof fetch;
  local: Store | undefined; session: Store | undefined }): Promise<'connected' | 'none'> {
  const params = new URLSearchParams(options.page.search);
  const code = params.get('code');
  const pending = read(options.session, pendingKey);
  if (!code || !pending) return 'none';
  params.delete('code');
  const rest = params.toString();
  options.replace(options.page.pathname + (rest ? `?${rest}` : '') + options.page.hash);
  write(options.session, pendingKey, null);
  let verifier = '';
  try {
    const record: unknown = JSON.parse(pending);
    const stored = record as { verifier?: unknown; at?: unknown };
    if (typeof stored.verifier !== 'string' || typeof stored.at !== 'number' || Date.now() - stored.at > maxPendingMs) throw new Error();
    verifier = stored.verifier;
  } catch { throw new Error('The OpenRouter sign-in expired. Connect again.'); }
  const key = await exchangeCode(options.fetcher, code, verifier);
  if (!saveKey(options.local, key)) throw new Error('The key could not be stored; browser storage is unavailable.');
  return 'connected';
}
