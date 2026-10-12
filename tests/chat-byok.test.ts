import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createConversation } from '@corbet-labs/ccht';
import { authorizeURL, callbackURL, clearKey, codeChallenge, codeVerifier, completeConnect, directFetch, exchangeCode,
  keyStorageKey, loadKey, saveKey } from '../src/chat/byok.ts';
import { browserTransport } from '../src/chat/browser.ts';
import { ChatController } from '../src/chat/state.ts';
import type { ChatContext } from '../src/chat/transport.ts';
import type { Dataset } from '../src/model.ts';

const wasm = readFileSync(new URL('../node_modules/@corbet-labs/ccht/wasm/ccht_bg.wasm', import.meta.url));
const factory = (id: string) => createConversation(id, { wasm });
const catalogue: Dataset = { metadata: { checked_at: '2026-10-11' }, suppliers: [], search_log: [], devices: [] };
const context: ChatContext = { filters: {}, visible_device_ids: [], selected_device_ids: [], catalogue_checked_at: '2026-10-11' };
const ownKey = 'sk-or-v1-visitor-secret';
const pending = 'cccc.chat.pkce.v1';
function storage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
}
const page = (search: string, hash = '') => ({ origin: 'https://cccc.example', pathname: '/', search, hash, href: `https://cccc.example/${search}${hash}` }) as Location;
const sse = (parts: unknown[]) => new Response(parts.map(part => `data: ${JSON.stringify(part)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });

test('PKCE verifier and S256 challenge follow RFC 7636', async () => {
  assert.equal(await codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const verifier = codeVerifier();
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.notEqual(verifier, codeVerifier());
  const url = new URL(authorizeURL('https://cccc.example/', 'challenge'));
  assert.equal(url.origin + url.pathname, 'https://openrouter.ai/auth');
  assert.deepEqual([...url.searchParams], [['callback_url', 'https://cccc.example/'], ['code_challenge', 'challenge'], ['code_challenge_method', 'S256']]);
  assert.equal(callbackURL(page('?code=abc', '#filters')), 'https://cccc.example/');
});

test('code exchange posts the verifier to OpenRouter only and rejects anything without a key', async () => {
  let seen: { url: string; body: unknown; credentials?: RequestCredentials } | undefined;
  const key = await exchangeCode(async (url, init) => {
    seen = { url: String(url), body: JSON.parse(String(init?.body)), credentials: init?.credentials };
    return Response.json({ key: ownKey, user_id: 'user' });
  }, 'the-code', 'the-verifier');
  assert.equal(key, ownKey);
  assert.deepEqual(seen, { url: 'https://openrouter.ai/api/v1/auth/keys', credentials: 'omit',
    body: { code: 'the-code', code_verifier: 'the-verifier', code_challenge_method: 'S256' } });
  await assert.rejects(exchangeCode(async () => Response.json({ error: 'bad' }, { status: 400 }), 'c', 'v'), /did not accept/);
  await assert.rejects(exchangeCode(async () => Response.json({ key: 7 }), 'c', 'v'), /no key/);
  await assert.rejects(exchangeCode(async () => new Response('not json'), 'c', 'v'), /no key/);
});

test('the key lives only in local storage, survives a blocked store and is removed on disconnect', () => {
  const local = storage();
  assert.equal(loadKey(local), '');
  assert.equal(saveKey(local, ownKey), true); assert.equal(loadKey(local), ownKey);
  assert.equal(clearKey(local), true); assert.equal(loadKey(local), ''); assert.equal(local.values.has(keyStorageKey), false);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(loadKey(blocked), ''); assert.equal(saveKey(blocked, ownKey), false); assert.equal(clearKey(blocked), false);
  assert.equal(loadKey(undefined), '');
});

test('redirect handling exchanges the code once, stores the key, strips the code and keeps other state', async () => {
  const local = storage(); const session = storage();
  let replaced = ''; let calls = 0;
  const fetcher: typeof fetch = async (_url, init) => {
    calls++; assert.equal(JSON.parse(String(init?.body)).code_verifier, 'verifier-1');
    return Response.json({ key: ownKey });
  };
  const run = (search: string) => completeConnect({ page: page(search, '#view=grid'), replace: url => { replaced = url; }, fetcher, local, session });
  assert.equal(await run('?code=abc'), 'none');
  assert.equal(calls, 0, 'a code without a verifier from this tab is ignored');
  session.setItem(pending, JSON.stringify({ verifier: 'verifier-1', at: Date.now() }));
  assert.equal(await run('?lang=de&code=abc'), 'connected');
  assert.equal(replaced, '/?lang=de#view=grid'); assert.equal(loadKey(local), ownKey);
  assert.equal(session.values.has(pending), false); assert.equal(calls, 1);
  assert.equal(await run('?code=abc'), 'none'); assert.equal(calls, 1);
  session.setItem(pending, JSON.stringify({ verifier: 'old', at: Date.now() - 3600_000 }));
  await assert.rejects(run('?code=abc'), /expired/); assert.equal(calls, 1);
  session.setItem(pending, JSON.stringify({ verifier: 'v', at: Date.now() }));
  await assert.rejects(completeConnect({ page: page('?code=x'), replace: () => {}, fetcher: async () => new Response('no', { status: 500 }), local, session }), /did not accept/);
  const blocked = { getItem: () => null, setItem() { throw new Error('blocked'); } };
  session.setItem(pending, JSON.stringify({ verifier: 'v', at: Date.now() }));
  await assert.rejects(completeConnect({ page: page('?code=x'), replace: () => {}, fetcher: async () => Response.json({ key: 'k' }), local: blocked, session }), /could not be stored/);
});

test('direct requests attach the key only for OpenRouter and refuse any other target', async () => {
  const seen: Array<{ url: string; authorization: string | null; credentials?: RequestCredentials }> = [];
  const send = directFetch(async (url, init) => {
    seen.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization'), credentials: init?.credentials });
    return new Response('{}');
  }, () => ownKey);
  await send('https://openrouter.ai/api/v1/chat/completions', { headers: { authorization: 'Bearer other', 'content-type': 'application/json' } });
  assert.deepEqual(seen, [{ url: 'https://openrouter.ai/api/v1/chat/completions', authorization: `Bearer ${ownKey}`, credentials: 'omit' }]);
  for (const target of ['https://cccc.example/api/ai/chat/completions', 'https://openrouter.ai.evil.example/api/v1/x', 'https://openrouter.ai/api/v2/x']) {
    assert.throws(() => send(target), /only sent to OpenRouter/);
  }
  assert.equal(seen.length, 1);
});

test('a connected visitor talks to OpenRouter directly, free models by default, and the key never reaches this site', async () => {
  const local = storage(); saveKey(local, ownKey);
  const requests: Array<{ url: string; authorization: string | null; model?: string }> = [];
  const fetcher: typeof fetch = async (url, init) => {
    const target = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    requests.push({ url: target, authorization: new Headers(init?.headers).get('authorization'), model: body.model });
    if (target.startsWith('https://openrouter.ai/api/v1/models')) return Response.json({ data: [
      { id: 'vendor/paid-model', name: 'Paid', supported_parameters: ['tools'] },
      { id: 'vendor/no-tools:free', name: 'No tools', supported_parameters: [] },
      { id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B', supported_parameters: ['tools'] },
      { id: 'other/free-one:free', name: 'Free One', supported_parameters: ['tools'] }] });
    assert.equal(target, 'https://openrouter.ai/api/v1/chat/completions');
    return sse([{ id: 'x', model: body.model, created: 1, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'Direct answer.' }, finish_reason: 'stop' }] }]);
  };
  const transport = browserTransport({ catalogue: () => catalogue, createModel: factory, storage: local, fetcher });
  const controller = new ChatController(transport, factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.backend, 'openrouter'); assert.equal(controller.view.host?.connected, true);
  assert.equal(controller.view.host?.ready, true);
  const model = controller.view.configuration.options.find(option => option.id === 'model');
  assert.deepEqual(model?.type === 'select' && model.options.map(item => 'value' in item && item.value), ['google/gemma-4-31b-it:free', 'other/free-one:free']);
  await assert.rejects(transport.configure(controller.view.sessionId!, 'model', 'vendor/paid-model'));
  await controller.send('Hello.', context);
  assert.equal(controller.view.snapshot!.turns[0].text, 'Direct answer.');
  assert.deepEqual((controller.view.snapshot!.turns[0].updates.session_info_update as { _meta: Record<string, unknown> })._meta['cccc/served'], ['OpenRouter · Gemma 4 31B']);
  const chat = requests.find(request => request.url.endsWith('/chat/completions'))!;
  assert.deepEqual([chat.authorization, chat.model], [`Bearer ${ownKey}`, 'google/gemma-4-31b-it:free']);
  assert.equal(requests.every(request => request.url.startsWith('https://openrouter.ai/')), true);
  // Opting into any model is explicit and applies to the visitor's own account only.
  await transport.configure(controller.view.sessionId!, 'scope', 'any');
  await transport.configure(controller.view.sessionId!, 'model', 'vendor/paid-model');
  await controller.send('Again.', context);
  assert.equal(requests.at(-1)!.model, 'vendor/paid-model');
  assert.equal(JSON.stringify(controller.view.snapshot).includes(ownKey), false);
  assert.equal(local.getItem('cccc.chat.v1')!.includes(ownKey), false);
  // The shared relay stays selectable and never receives the key; Disconnect deletes it.
  await controller.backend('free');
  assert.equal(controller.view.host?.backend, 'free');
  assert.equal(requests.some(request => !request.url.startsWith('https://openrouter.ai/') && request.authorization !== null), false);
  assert.equal(requests.some(request => request.url.startsWith('https://localhost/api/ai/models')), true);
  await controller.signOut();
  assert.equal(loadKey(local), ''); assert.equal(controller.view.host?.connected, false);
  controller.dispose();
});

test('provider rejections of the visitor key explain the next step without echoing provider text', async () => {
  const local = storage(); saveKey(local, ownKey);
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory, storage: local,
    fetcher: async url => String(url).endsWith('/models') ? Response.json({ data: [] })
      : Response.json({ error: { message: 'private provider detail' } }, { status: 401 }) }), factory, () => {});
  await controller.connect();
  await controller.send('Hello.', context);
  assert.equal(controller.view.snapshot!.turns[0].status, 'failed');
  assert.match(controller.view.error, /Disconnect and connect again/);
  assert.doesNotMatch(controller.view.error, /private provider detail/);
  controller.dispose();
});

test('sign-in stores a verifier for this tab only and sends the visitor to OpenRouter with an S256 challenge', async () => {
  const local = storage(); const session = storage();
  let target = '';
  const transport = browserTransport({ catalogue: () => catalogue, createModel: factory, storage: local, session, navigate: url => { target = url; },
    fetcher: async () => Response.json({ data: [{ id: 'auto' }], inference_available: true }) });
  await transport.signIn();
  const url = new URL(target);
  assert.equal(url.origin + url.pathname, 'https://openrouter.ai/auth');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const stored = JSON.parse(session.getItem(pending)!);
  assert.equal(url.searchParams.get('code_challenge'), await codeChallenge(stored.verifier));
  assert.equal(local.values.size, 0, 'nothing persists across tabs until the exchange succeeds');
  const noStorage = browserTransport({ catalogue: () => catalogue, createModel: factory, navigate: () => {}, fetcher: async () => new Response() });
  await assert.rejects(noStorage.signIn(), /storage is required/);
});
