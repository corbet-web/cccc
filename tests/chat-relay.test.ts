import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createChatRelay } from '../src/server/chat-relay.ts';
import { modelEndpoint, directEndpoint, freeRestrictionCode, freeRestrictionMessage } from '../src/chat/provider.ts';

const origin = 'https://cccc.example';
const input = { model: 'space-bunny-free', stream: true, max_tokens: 512,
  messages: [{ role: 'user', content: 'Compare the catalogue.' }] };
const request = (body: unknown = input, headers: HeadersInit = {}, signal?: AbortSignal) =>
  new Request(`${origin}/api/ai/chat/completions`, { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...Object.fromEntries(new Headers(headers)) }, signal });
const encoded = (text: string) => new TextEncoder().encode(text);

test('model endpoints default to this site while retaining explicit HTTPS providers', () => {
  assert.equal(modelEndpoint(undefined, `${origin}/catalogue`), `${origin}/api/ai`);
  assert.equal(modelEndpoint('/api/ai/', 'http://preview.example/catalogue'), 'http://preview.example/api/ai');
  assert.equal(modelEndpoint(directEndpoint, origin), directEndpoint);
  assert.equal(modelEndpoint('http://localhost:4173/api/ai', origin), 'http://localhost:4173/api/ai');
  for (const bad of ['http://external.example/v1', 'https://user:secret@external.example/v1',
    'https://external.example/v1?key=secret', 'https://external.example/v1#secret', 'javascript:alert(1)']) {
    assert.throws(() => modelEndpoint(bad, origin));
  }
});

test('relay rejects paid models, remote targets, hosted tools, unbounded output and cross-site requests before fetching', async () => {
  let calls = 0;
  const relay = createChatRelay({ inferenceAvailable: true, fetcher: async () => { calls++; throw new Error('Must not fetch.'); } });
  for (const body of [
    { ...input, model: 'paid-model' }, { ...input, model: 'future-free-model' },
    { ...input, upstream: 'https://private.example/' }, { ...input, models: ['paid-model'] },
    { ...input, stream: false }, { ...input, max_tokens: 4097 }, { ...input, max_tokens: 0 },
    { ...input, tools: [{ type: 'web_search' }] },
    { ...input, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: 'https://private.example/' }] }] },
  ]) assert.equal((await relay(request(body))).status, 400);
  assert.equal((await relay(request(input, { origin: 'https://other.example' }))).status, 403);
  assert.equal((await relay(new Request(`${origin}/api/ai/models?upstream=elsewhere`))).status, 404);
  assert.equal((await relay(new Request(`${origin}/api/ai/unknown`))).status, 404);
  const wrongMethod = await relay(new Request(`${origin}/api/ai/chat/completions`));
  assert.equal(wrongMethod.status, 405); assert.equal(wrongMethod.headers.get('allow'), 'POST');
  assert.equal((await relay(new Request(`${origin}/api/ai/chat/completions`, { method: 'POST', body: '{}' }))).status, 415);
  assert.equal(calls, 0);
});

test('body limits apply to actual chunks, not just the untrusted content-length header', async () => {
  const relay = createChatRelay({ inferenceAvailable: true, fetcher: async () => { throw new Error('Must not fetch.'); } });
  assert.equal((await relay(request(input, { 'content-length': String(1024 * 1024) }))).status, 413);
  const huge = { ...input, messages: [{ role: 'user', content: 'x'.repeat(256 * 1024) }] };
  assert.equal((await relay(request(huge, { 'content-length': '1' }))).status, 413);
  assert.equal((await relay(new Request(`${origin}/api/ai/chat/completions`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: '{' }))).status, 400);
});

test('model discovery returns only the shared Free allowlist without forwarding credentials or upstream cookies', async () => {
  const relay = createChatRelay({ inferenceAvailable: true, fetcher: async (url, init) => {
    assert.equal(String(url), `${directEndpoint}/models`);
    assert.equal(init?.credentials, 'omit'); assert.equal(init?.redirect, 'manual');
    assert.deepEqual([...new Headers(init?.headers)], [['accept', 'application/json']]);
    return Response.json({ data: [{ id: 'space-bunny-free', private_field: 'omit' }, { id: 'paid-model' }, { id: 'big-pickle' }] },
      { headers: { 'set-cookie': 'provider-account=private', 'cache-control': 'public' } });
  } });
  const response = await relay(new Request(`${origin}/api/ai/models`, { headers: { authorization: 'Bearer private', cookie: 'private', 'x-upstream': 'https://elsewhere' } }));
  assert.deepEqual(await response.json(), { data: [{ id: 'space-bunny-free' }, { id: 'big-pickle' }], inference_available: true });
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});

test('SSE bytes pass through incrementally with sanitized headers and fixed anonymous upstream', async () => {
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const relay = createChatRelay({ inferenceAvailable: true, fetcher: async (url, init) => {
    assert.equal(String(url), `${directEndpoint}/chat/completions`);
    assert.equal(init?.credentials, 'omit'); assert.equal(init?.redirect, 'manual');
    assert.deepEqual([...new Headers(init?.headers)], [['accept', 'text/event-stream'], ['content-type', 'application/json']]);
    assert.deepEqual(JSON.parse(String(init?.body)), input);
    return new Response(new ReadableStream({ start(controller) { upstream = controller; } }),
      { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'set-cookie': 'secret', 'access-control-allow-origin': '*' } });
  } });
  const response = await relay(request(input, { authorization: 'Bearer private', cookie: 'private', 'x-api-key': 'private' }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  const reader = response.body!.getReader();
  const first = reader.read(); upstream.enqueue(encoded('data: first\n\n'));
  assert.equal(new TextDecoder().decode((await first).value), 'data: first\n\n');
  upstream.enqueue(encoded('data: [DONE]\n\n')); upstream.close();
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: [DONE]\n\n');
  assert.equal((await reader.read()).done, true);
});

test('upstream error status and Retry-After survive; redirects, invalid models and unexpected bodies fail safely', async () => {
  const limited = createChatRelay({ inferenceAvailable: true, fetcher: async () => Response.json({ error: { message: 'sensitive upstream detail' } }, { status: 429, headers: { 'retry-after': '20' } }) });
  const response = await limited(request());
  assert.equal(response.status, 429); assert.equal(response.headers.get('retry-after'), '20');
  assert.doesNotMatch(await response.text(), /sensitive/);
  assert.equal((await createChatRelay({ inferenceAvailable: true, fetcher: async () => new Response(null, { status: 302, headers: { location: 'https://paid.example' } }) })(request())).status, 502);
  assert.equal((await createChatRelay({ inferenceAvailable: true, fetcher: async () => Response.json({ choices: [] }) })(request())).status, 502);
  assert.equal((await createChatRelay({ inferenceAvailable: true, fetcher: async () => new Response('invalid') })(new Request(`${origin}/api/ai/models`))).status, 502);
  assert.equal((await createChatRelay({ inferenceAvailable: true, fetcher: async () => { throw new Error('private network detail'); } })(request())).status, 502);
});

test('browser Stop and response-body cancellation both abort upstream and close streams', async () => {
  for (const cancelBody of [false, true]) {
    const controller = new AbortController();
    let upstreamSignal!: AbortSignal;
    let cancelled = false;
    const relay = createChatRelay({ inferenceAvailable: true, fetcher: async (_url, init) => {
      upstreamSignal = init!.signal!;
      return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'content-type': 'text/event-stream' } });
    } });
    const response = await relay(request(input, {}, controller.signal));
    if (cancelBody) await response.body!.cancel();
    else { const consuming = response.text(); controller.abort(); await assert.rejects(consuming, /interrupted/); }
    assert.equal(upstreamSignal.aborted, true); assert.equal(cancelled, true);
  }
});

test('header and stream deadlines abort stalled upstream without retrying', async () => {
  let calls = 0;
  const beforeHeaders = createChatRelay({ inferenceAvailable: true, headerTimeoutMs: 5, fetcher: async (_url, init) => {
    calls++;
    return await new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }));
  } });
  assert.equal((await beforeHeaders(request())).status, 504); assert.equal(calls, 1);
  let signal!: AbortSignal;
  const afterHeaders = createChatRelay({ inferenceAvailable: true, streamTimeoutMs: 5, fetcher: async (_url, init) => {
    signal = init!.signal!;
    return new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } });
  } });
  const response = await afterHeaders(request());
  await assert.rejects(response.text(), /interrupted/); assert.equal(signal.aborted, true);
});

test('stalled request uploads time out and already-cancelled discovery never fetches', async () => {
  let cancelled = false;
  let calls = 0;
  const relay = createChatRelay({ inferenceAvailable: true, headerTimeoutMs: 5, fetcher: async () => { calls++; throw new Error('Must not fetch.'); } });
  const upload = new Request(`${origin}/api/ai/chat/completions`, Object.assign({ method: 'POST',
    headers: { 'content-type': 'application/json' }, body: new ReadableStream({ cancel() { cancelled = true; } }) }, { duplex: 'half' }));
  assert.equal((await relay(upload)).status, 504); assert.equal(cancelled, true);
  const controller = new AbortController(); controller.abort();
  assert.equal((await relay(new Request(`${origin}/api/ai/models`, { signal: controller.signal }))).status, 499);
  assert.equal(calls, 0);
});

test('default anonymous Free discovery is unavailable and POST is blocked locally without any upstream request', async () => {
  let calls = 0;
  const relay = createChatRelay({ fetcher: async () => { calls++; throw new Error('No upstream request is allowed.'); } });
  const discovery = await relay(new Request(`${origin}/api/ai/models`));
  assert.deepEqual(await discovery.json(), { data: [], inference_available: false, reason: freeRestrictionMessage });
  const rejected = await relay(request());
  assert.equal(rejected.status, 403);
  assert.deepEqual(await rejected.json(), { error: { message: freeRestrictionMessage, type: 'relay_error', code: freeRestrictionCode } });
  assert.equal(calls, 0);
});

test('only the exact known FreeTierError becomes the canned restriction; raw provider errors never escape', async () => {
  for (const known of [true, false]) {
    const relay = createChatRelay({ inferenceAvailable: true, fetcher: async () => Response.json({ type: 'error',
      error: { type: 'FreeTierError', message: known ? "OpenCode's free tier can only be used from within OpenCode" : 'private detail: do not expose', private: 'secret' },
    }, { status: 403 }) });
    const response = await relay(request());
    assert.equal(response.status, 403);
    const value = await response.json();
    assert.equal(value.error.code, known ? freeRestrictionCode : 'http_403');
    if (known) assert.equal(value.error.message, freeRestrictionMessage);
    assert.doesNotMatch(JSON.stringify(value), /private detail|secret/);
  }
});
