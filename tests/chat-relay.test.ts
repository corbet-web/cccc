import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createChatRelay, type RelayKeys } from '../src/server/chat-relay.ts';
import { modelEndpoint, openrouterEndpoint, exhaustedCode, unavailableMessage, freeModels, providers } from '../src/chat/provider.ts';

const origin = 'https://cccc.example';
const groqKey = 'gsk_test_secret_value';
const routerKey = 'sk-or-test-secret-value';
const keys: RelayKeys = { groq: groqKey, openrouter: routerKey };
const input = { model: 'auto', stream: true, max_tokens: 512, messages: [{ role: 'user', content: 'Compare the catalogue.' }] };
const request = (body: unknown = input, headers: HeadersInit = {}, signal?: AbortSignal) =>
  new Request(`${origin}/api/ai/chat/completions`, { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...Object.fromEntries(new Headers(headers)) }, signal });
const encoded = (text: string) => new TextEncoder().encode(text);
const decoded = (bytes?: Uint8Array) => new TextDecoder().decode(bytes);
const stream = (text = 'data: first\n\n') => new Response(text, { headers: { 'content-type': 'text/event-stream' } });
const limited = (retry?: string) => Response.json({ error: { message: 'sensitive upstream detail' } },
  { status: 429, headers: retry ? { 'retry-after': retry } : {} });
const groqModels = freeModels.filter(model => model.provider === 'groq').map(model => model.value);
const routerModels = freeModels.filter(model => model.provider === 'openrouter').map(model => model.value);

/** Records every upstream call and answers by the model id actually requested. */
function upstream(answers: Record<string, () => Response | Promise<Response>>) {
  const calls: { url: string; model: string; authorization: string | null; effort?: string }[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(init?.credentials, 'omit'); assert.equal(init?.redirect, 'manual');
    calls.push({ url: String(url), model: body.model, authorization: new Headers(init?.headers).get('authorization'), effort: body.reasoning_effort });
    return await (answers[body.model] ?? (() => stream()))();
  };
  return { calls, fetcher };
}

test('model endpoints default to this site while retaining explicit HTTPS providers', () => {
  assert.equal(modelEndpoint(undefined, `${origin}/catalogue`), `${origin}/api/ai`);
  assert.equal(modelEndpoint('/api/ai/', 'http://preview.example/catalogue'), 'http://preview.example/api/ai');
  assert.equal(modelEndpoint(openrouterEndpoint, origin), openrouterEndpoint);
  assert.equal(modelEndpoint('http://localhost:4173/api/ai', origin), 'http://localhost:4173/api/ai');
  for (const bad of ['http://external.example/v1', 'https://user:secret@external.example/v1',
    'https://external.example/v1?key=secret', 'https://external.example/v1#secret', 'javascript:alert(1)']) {
    assert.throws(() => modelEndpoint(bad, origin));
  }
});

test('the allowlist contains only Groq models and zero-priced OpenRouter ":free" ids', () => {
  assert.deepEqual(groqModels, ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
  assert.ok(routerModels.length >= 2 && routerModels.every(id => id.endsWith(':free')));
  assert.equal(freeModels.every(model => providers[model.provider].base.startsWith('https://')), true);
});

test('relay rejects paid, unlisted and non-free ids, remote targets, hosted tools, unbounded output and cross-site requests before fetching', async () => {
  let calls = 0;
  const relay = createChatRelay({ keys, fetcher: async () => { calls++; throw new Error('Must not fetch.'); } });
  for (const body of [
    { ...input, model: 'paid-model' }, { ...input, model: 'openai/gpt-oss-120b:nitro' },
    { ...input, model: 'nvidia/nemotron-3-super-120b-a12b' }, { ...input, model: 'anthropic/claude-sonnet-5:free' },
    { ...input, model: 'openrouter/auto' }, { ...input, model: ['auto'] },
    { ...input, upstream: 'https://private.example/' }, { ...input, models: ['paid-model'] }, { ...input, route: 'fallback' },
    { ...input, stream: false }, { ...input, max_tokens: 4097 }, { ...input, max_tokens: 0 },
    { ...input, tools: [{ type: 'web_search' }] },
    { ...input, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: 'https://private.example/' }] }] },
  ]) assert.equal((await relay(request(body))).status, 400, JSON.stringify(body).slice(0, 80));
  assert.equal((await relay(request(input, { origin: 'https://other.example' }))).status, 403);
  assert.equal((await relay(new Request(`${origin}/api/ai/models?upstream=elsewhere`))).status, 404);
  assert.equal((await relay(new Request(`${origin}/api/ai/unknown`))).status, 404);
  const wrongMethod = await relay(new Request(`${origin}/api/ai/chat/completions`));
  assert.equal(wrongMethod.status, 405); assert.equal(wrongMethod.headers.get('allow'), 'POST');
  assert.equal((await relay(new Request(`${origin}/api/ai/chat/completions`, { method: 'POST', body: '{}' }))).status, 415);
  assert.equal(calls, 0);
});

test('body limits apply to actual chunks, not just the untrusted content-length header', async () => {
  const relay = createChatRelay({ keys, fetcher: async () => { throw new Error('Must not fetch.'); } });
  assert.equal((await relay(request(input, { 'content-length': String(1024 * 1024) }))).status, 413);
  const huge = { ...input, messages: [{ role: 'user', content: 'x'.repeat(256 * 1024) }] };
  assert.equal((await relay(request(huge, { 'content-length': '1' }))).status, 413);
  assert.equal((await relay(new Request(`${origin}/api/ai/chat/completions`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: '{' }))).status, 400);
});

test('discovery is local: auto plus the models of configured providers, no upstream call, no keys in the body', async () => {
  const relay = createChatRelay({ keys, fetcher: async () => { throw new Error('Discovery must not contact providers.'); } });
  const response = await relay(new Request(`${origin}/api/ai/models`, { headers: { authorization: 'Bearer private', cookie: 'private' } }));
  assert.deepEqual(await response.json(), { data: [{ id: 'auto' }, ...freeModels.map(model => ({ id: model.value }))], inference_available: true });
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const groqOnly = await createChatRelay({ keys: { groq: groqKey } })(new Request(`${origin}/api/ai/models`));
  assert.deepEqual((await groqOnly.json()).data.map((model: { id: string }) => model.id), ['auto', ...groqModels]);
  const none = createChatRelay({ keys: () => ({ groq: ' ', openrouter: undefined }), fetcher: async () => { throw new Error('No upstream request is allowed.'); } });
  assert.deepEqual(await (await none(new Request(`${origin}/api/ai/models`))).json(), { data: [], inference_available: false, reason: unavailableMessage });
  const post = await none(request());
  assert.equal(post.status, 503); assert.equal((await post.json()).error.code, 'cccc_free_unavailable');
});

test('auto starts at the first Groq model with its own key, shaped reasoning and sanitized SSE passthrough', async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const { calls, fetcher } = upstream({ 'openai/gpt-oss-120b': () => new Response(new ReadableStream({ start(stream) { controller = stream; } }),
    { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'set-cookie': 'secret', 'access-control-allow-origin': '*' } }) });
  const relay = createChatRelay({ keys, fetcher });
  const pending = relay(request(input, { authorization: 'Bearer private', cookie: 'private', 'x-api-key': 'private' }));
  await new Promise(resolve => setTimeout(resolve, 5));
  controller.enqueue(encoded('data: first\n\n'));
  const response = await pending;
  assert.deepEqual(calls, [{ url: `${providers.groq.base}/chat/completions`, model: 'openai/gpt-oss-120b', authorization: `Bearer ${groqKey}`, effort: 'low' }]);
  assert.equal(response.status, 200);
  for (const name of ['set-cookie', 'access-control-allow-origin']) assert.equal(response.headers.get(name), null);
  assert.equal(response.headers.get('x-cccc-provider'), 'groq'); assert.equal(response.headers.get('x-cccc-model'), 'openai/gpt-oss-120b');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const reader = response.body!.getReader();
  assert.equal(decoded((await reader.read()).value), 'data: first\n\n');
  const second = reader.read(); controller.enqueue(encoded('data: second\n\n'));
  assert.equal(decoded((await second).value), 'data: second\n\n');
  controller.enqueue(encoded('data: [DONE]\n\n')); controller.close();
  assert.equal(decoded((await reader.read()).value), 'data: [DONE]\n\n');
  assert.equal((await reader.read()).done, true);
});

test('auto falls through on 429, 5xx, timeout, empty and error-only streams, in allowlist order, with each provider keyed separately', async () => {
  const { calls, fetcher } = upstream({
    'openai/gpt-oss-120b': () => limited('7'),
    'qwen/qwen3.8-27b': () => new Response('overloaded', { status: 503 }),
    'openai/gpt-oss-20b': () => new Promise<Response>(() => {}),
    [routerModels[0]]: () => new Response(null, { headers: { 'content-type': 'text/event-stream' } }),
    [routerModels[1]]: () => stream('data: {"error":{"message":"upstream failed","code":502}}\n\n'),
    [routerModels[2]]: () => stream('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'),
  });
  const response = await createChatRelay({ keys, fetcher, attemptTimeoutMs: 10 })(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-cccc-provider'), 'openrouter'); assert.equal(response.headers.get('x-cccc-model'), routerModels[2]);
  assert.deepEqual(calls.map(call => call.model), freeModels.map(model => model.value));
  for (const call of calls) {
    const groq = call.url.startsWith(providers.groq.base);
    assert.equal(call.authorization, `Bearer ${groq ? groqKey : routerKey}`);
    assert.equal(call.effort !== undefined, groq);
  }
  assert.equal(calls.find(call => call.model === 'qwen/qwen3.8-27b')!.effort, 'none');
  assert.match(decoded((await response.body!.getReader().read()).value), /"hi"/);
});

test('earlier reasoning is not echoed upstream, because Groq rejects assistant reasoning_content', async () => {
  let sent: { messages: Record<string, unknown>[] } | undefined;
  const relay = createChatRelay({ keys, fetcher: async (_url, init) => { sent = JSON.parse(String(init?.body)); return stream(); } });
  const messages = [{ role: 'user', content: 'Hi' },
    { role: 'assistant', content: null, reasoning_content: 'private thought', tool_calls: [{ id: 'call', type: 'function', function: { name: 'f', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call', content: '{}' }];
  assert.equal((await relay(request({ ...input, messages }))).status, 200);
  assert.equal(JSON.stringify(sent).includes('private thought'), false);
  assert.deepEqual(sent!.messages[1].tool_calls, messages[1].tool_calls);
});

test('providers without a key are skipped; auth failures and redirects fall through without revealing why', async () => {
  const { calls, fetcher } = upstream({ [routerModels[0]]: () => new Response(null, { status: 302, headers: { location: 'https://paid.example' } }),
    [routerModels[1]]: () => Response.json({ error: 'bad key' }, { status: 401 }) });
  const response = await createChatRelay({ keys: { openrouter: routerKey }, fetcher })(request());
  assert.equal(response.status, 200); assert.equal(response.headers.get('x-cccc-model'), routerModels[2]);
  assert.deepEqual(calls.map(call => call.model), routerModels);
  const unavailable = await createChatRelay({ keys: { openrouter: routerKey }, fetcher })(request({ ...input, model: 'openai/gpt-oss-120b' }));
  assert.equal(unavailable.status, 400); assert.equal(calls.length, 3);
});

test('an explicit model is the only model tried, with no fall through', async () => {
  const { calls, fetcher } = upstream({ 'qwen/qwen3.8-27b': () => limited('9') });
  const response = await createChatRelay({ keys, fetcher })(request({ ...input, model: 'qwen/qwen3.8-27b' }));
  assert.deepEqual(calls.map(call => call.model), ['qwen/qwen3.8-27b']);
  assert.equal(response.status, 429); assert.equal(response.headers.get('retry-after'), '9');
  assert.equal((await response.json()).error.code, exhaustedCode);
  const ok = upstream({});
  assert.equal((await createChatRelay({ keys, fetcher: ok.fetcher })(request({ ...input, model: routerModels[1] }))).status, 200);
  assert.deepEqual(ok.calls.map(call => call.model), [routerModels[1]]);
});

test('once the first byte streamed the response never switches models, even if the stream fails', async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const { calls, fetcher } = upstream({ 'openai/gpt-oss-120b': () => new Response(new ReadableStream({
    start(stream) { controller = stream; stream.enqueue(encoded('data: partial\n\n')); } }), { headers: { 'content-type': 'text/event-stream' } }) });
  const response = await createChatRelay({ keys, fetcher })(request());
  const reader = response.body!.getReader();
  assert.equal(decoded((await reader.read()).value), 'data: partial\n\n');
  controller.error(new Error('upstream reset'));
  await assert.rejects(reader.read(), /interrupted/);
  assert.equal(calls.length, 1);
});

test('exhausted chains return a stable 429 code with the soonest Retry-After and no upstream detail', async () => {
  const all = Object.fromEntries(freeModels.map((model, index) => [model.value, () => limited(index === 2 ? '3' : '40')]));
  const { calls, fetcher } = upstream(all);
  const response = await createChatRelay({ keys, fetcher })(request());
  assert.equal(calls.length, freeModels.length);
  assert.equal(response.status, 429); assert.equal(response.headers.get('retry-after'), '3');
  const value = await response.json();
  assert.equal(value.error.code, exhaustedCode); assert.doesNotMatch(JSON.stringify(value), /sensitive/);
  const noHint = Object.fromEntries(freeModels.map(model => [model.value, () => limited()]));
  const unknown = await createChatRelay({ keys, fetcher: upstream(noHint).fetcher })(request());
  assert.equal(unknown.status, 429); assert.equal(unknown.headers.get('retry-after'), null);
  const down = Object.fromEntries(freeModels.map(model => [model.value, () => new Response('x', { status: 500 })]));
  assert.equal((await createChatRelay({ keys, fetcher: upstream(down).fetcher })(request())).status, 502);
  const stalled = createChatRelay({ keys, attemptTimeoutMs: 3, fetcher: () => new Promise<Response>(() => {}) });
  assert.equal((await stalled(request())).status, 504);
  const big = Object.fromEntries(freeModels.map(model => [model.value, () => new Response('x', { status: 413 })]));
  assert.equal((await createChatRelay({ keys, fetcher: upstream(big).fetcher })(request())).status, 413);
});

test('API keys never appear in responses, errors or response headers', async () => {
  const leaky: typeof fetch = async (_url, init) => {
    const authorization = new Headers(init?.headers).get('authorization')!;
    if (authorization.includes(groqKey)) throw new Error(`network failure for ${authorization}`);
    return Response.json({ error: { message: `invalid ${authorization}` } }, { status: 401, headers: { 'x-echo': authorization, 'set-cookie': authorization } });
  };
  const failed = await createChatRelay({ keys, fetcher: leaky })(request());
  const dump = JSON.stringify([...failed.headers]) + await failed.text();
  for (const secret of [groqKey, routerKey, 'Bearer']) assert.equal(dump.includes(secret), false, secret);
  const good = upstream({});
  const served = await createChatRelay({ keys, fetcher: good.fetcher })(request());
  assert.equal(JSON.stringify([...served.headers]).includes(groqKey), false);
  assert.equal((await served.text()).includes(groqKey), false);
  const listing = await createChatRelay({ keys })(new Request(`${origin}/api/ai/models`));
  assert.equal((await listing.text()).includes(groqKey), false);
});

test('browser Stop and response-body cancellation both abort upstream and close streams', async () => {
  for (const cancelBody of [false, true]) {
    const controller = new AbortController();
    let upstreamSignal!: AbortSignal;
    let cancelled = false;
    const relay = createChatRelay({ keys, fetcher: async (_url, init) => {
      upstreamSignal = init!.signal!;
      return new Response(new ReadableStream({ start(stream) { stream.enqueue(encoded('data: first\n\n')); }, cancel() { cancelled = true; } }),
        { headers: { 'content-type': 'text/event-stream' } });
    } });
    const response = await relay(request(input, {}, controller.signal));
    if (cancelBody) await response.body!.cancel();
    else { const consuming = response.text(); controller.abort(); await assert.rejects(consuming, /interrupted/); }
    assert.equal(upstreamSignal.aborted, true); assert.equal(cancelled, true);
  }
});

test('the overall deadline and the stream deadline abort stalled upstreams without extra attempts', async () => {
  let calls = 0;
  const beforeHeaders = createChatRelay({ keys, headerTimeoutMs: 5, attemptTimeoutMs: 1000, fetcher: async (_url, init) => {
    calls++;
    return await new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }));
  } });
  assert.equal((await beforeHeaders(request())).status, 504); assert.equal(calls, 1);
  let signal!: AbortSignal;
  const afterHeaders = createChatRelay({ keys, streamTimeoutMs: 5, fetcher: async (_url, init) => {
    signal = init!.signal!;
    return new Response(new ReadableStream({ start(stream) { stream.enqueue(encoded('data: first\n\n')); } }), { headers: { 'content-type': 'text/event-stream' } });
  } });
  const response = await afterHeaders(request());
  await assert.rejects(response.text(), /interrupted/); assert.equal(signal.aborted, true);
});

test('stalled request uploads time out and already-cancelled requests never fetch', async () => {
  let cancelled = false;
  let calls = 0;
  const relay = createChatRelay({ keys, headerTimeoutMs: 5, fetcher: async () => { calls++; throw new Error('Must not fetch.'); } });
  const upload = new Request(`${origin}/api/ai/chat/completions`, Object.assign({ method: 'POST',
    headers: { 'content-type': 'application/json' }, body: new ReadableStream({ cancel() { cancelled = true; } }) }, { duplex: 'half' }));
  assert.equal((await relay(upload)).status, 504); assert.equal(cancelled, true);
  const controller = new AbortController(); controller.abort();
  assert.equal((await relay(new Request(`${origin}/api/ai/models`, { signal: controller.signal }))).status, 200);
  assert.equal((await relay(request(input, {}, controller.signal))).status, 499);
  assert.equal(calls, 0);
});
