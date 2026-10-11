import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createConversation } from '@corbet-labs/ccht';
import { browserTransport } from '../src/chat/browser.ts';
import { ChatController, configurationStep, chatMessages } from '../src/chat/state.ts';
import { catalogueTools } from '../src/chat/tools.ts';
import type { ChatContext } from '../src/chat/transport.ts';
import type { Dataset } from '../src/model.ts';

const wasm = readFileSync(new URL('../node_modules/@corbet-labs/ccht/wasm/ccht_bg.wasm', import.meta.url));
const factory = (id: string) => createConversation(id, { wasm });
const source = 'https://example.org/test-source';
const catalogue: Dataset = { metadata: { checked_at: '2026-10-11' }, suppliers: [], search_log: [], devices: [{
  id: 'test-card', brand: 'Test', model: 'Card', category: 'usb_capture',
  specs: { capture_modes: [
    { width: 3840, height: 2160, fps: 30, format: 'NV12', source_url: source },
    { width: 1920, height: 1080, fps: 60, format: 'NV12', source_url: source },
  ] },
  offers: [
    { seller: 'Observed', amount: 100, currency: 'EUR', price_type: 'fixed', checked_at: '2026-10-10', url: source },
    { seller: 'Historical', amount: 20, currency: 'USD', price_type: 'historic', checked_at: '2025-01-01', url: source },
  ], sources: [{ url: source, checked_at: '2026-10-10' }], notes: ['An unmeasured fixture.'], hdcp_claims: [], chipset_claims: [], research_status: 'documented',
}] };
const context: ChatContext = { filters: {}, visible_device_ids: ['test-card'], selected_device_ids: ['test-card'], catalogue_checked_at: '2026-10-11' };
function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}
function sse(parts: unknown[]): Response {
  return new Response(parts.map(part => `data: ${JSON.stringify(part)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
}
const chunk = (delta: unknown, finish_reason: string | null = null) => ({ id: 'fixture', model: 'space-bunny-free', created: 1, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] });
function models(): Response { return Response.json({ data: [{ id: 'space-bunny-free' }, { id: 'paid-model' }] }); }

test('browser catalogue tools keep modes, prices, unknowns and correction proposals intact', () => {
  const tools = catalogueTools(catalogue, context);
  assert.equal(tools.search({ resolution: '2160', fps: '60' }).total, 0);
  assert.equal(tools.search({ currency: 'EUR', maxPrice: '50' }).total, 0);
  assert.equal(tools.prices('test-card').offers[1].price_type, 'historic');
  assert.deepEqual(tools.inspect('test-card'), catalogue.devices[0]);
  assert.throws(() => tools.inspect('unknown'));
  assert.throws(() => tools.search({ unknownFilter: true } as never));
  const original = JSON.stringify(catalogue);
  const proposal = tools.propose('test-card', 'Check the exact variant.', source);
  assert.equal(proposal.applied, false);
  assert.equal(JSON.stringify(catalogue), original);
  assert.throws(() => tools.propose('test-card', 'Change it', 'javascript:alert(1)'));
});

test('browser streaming executes a real read-only tool and replays persisted ccht events', async () => {
  const store = storage();
  let requests = 0;
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url).endsWith('/models')) return models();
    const input = JSON.parse(String(init?.body));
    assert.equal(input.model, 'space-bunny-free');
    assert.equal(new Headers(init?.headers).has('authorization'), false);
    assert.equal(init?.credentials, 'omit');
    requests++;
    if (requests === 1) return sse([
      chunk({ tool_calls: [{ index: 0, id: 'tool1', type: 'function', function: { name: 'catalogue_inspect', arguments: '{"id":"test-card"}' } }] }),
      chunk({}, 'tool_calls'),
    ]);
    assert.ok(input.messages.some((message: { role: string; content: unknown }) => message.role === 'tool'));
    return sse([chunk({ content: `The record lists 4K30 [source](${source}).` }), chunk({}, 'stop'),
      { ...chunk({}), choices: [], usage: { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 } }]);
  };
  const transport = browserTransport({ catalogue: () => catalogue, createModel: factory, storage: store, fetcher });
  const controller = new ChatController(transport, factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.ready, true);
  assert.equal(configurationStep(controller.view.configuration, false).modelOptions.length, 1);
  await assert.rejects(transport.configure(controller.view.sessionId!, 'model', 'paid-model'));
  await controller.send('Inspect this card.', context);
  assert.equal(requests, 2);
  const snapshot = controller.view.snapshot!;
  assert.equal(snapshot.turns[0].status, 'completed');
  assert.equal(snapshot.turns[0].tools.tool1.status, 'completed');
  assert.deepEqual(snapshot.turns[0].tools.tool1.rawOutput, catalogue.devices[0]);
  assert.equal(chatMessages(snapshot)[0].content, 'Inspect this card.');
  assert.match(snapshot.turns[0].text, /4K30/);
  const reloaded = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory, storage: store, fetcher }), factory, () => {});
  await reloaded.connect();
  assert.equal(reloaded.view.host?.history.length, 1);
  await reloaded.select(controller.view.sessionId!);
  assert.deepEqual(reloaded.view.snapshot, snapshot);
  controller.dispose(); reloaded.dispose();
});

test('cancel stops browser inference and records a cancelled ccht turn without retries', async () => {
  let requests = 0;
  let started!: () => void;
  const running = new Promise<void>(resolve => { started = resolve; });
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url).endsWith('/models')) return models();
    requests++;
    return new Response(new ReadableStream({ start(stream) {
      stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk({ content: 'Partial' }))}\n\n`));
      init?.signal?.addEventListener('abort', () => stream.error(new DOMException('Aborted', 'AbortError')), { once: true });
      started();
    } }), { headers: { 'content-type': 'text/event-stream' } });
  };
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory, fetcher }), factory, () => {});
  await controller.connect();
  const sending = controller.send('Start a response.', context);
  await running; await controller.stop(); await sending;
  assert.equal(controller.view.snapshot!.turns[0].status, 'cancelled');
  assert.equal(controller.view.busy, false);
  assert.equal(requests, 1);
  controller.dispose();
});

test('blocked browser provider access is explicit and never sends an inference request', async () => {
  let requests = 0;
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory,
    fetcher: async () => { requests++; throw new TypeError('Failed to fetch'); } }), factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.ready, false);
  assert.match(controller.view.host?.message ?? '', /CORS/);
  await assert.rejects(controller.send('Do not silently choose another provider.', context));
  assert.equal(requests, 1);
  controller.dispose();
});

test('Stop during local preparation prevents inference and persists cancellation', async () => {
  let calls = 0;
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory,
    fetcher: async (url) => { if (String(url).endsWith('/models')) return models(); calls++; throw new Error('No inference should start.'); } }), factory, () => {});
  await controller.connect();
  const sending = controller.send('Cancel immediately.', context);
  await controller.stop(); await sending;
  assert.equal(controller.view.snapshot!.turns[0].status, 'cancelled');
  assert.equal(calls, 0);
  controller.dispose();
});

test('a Free provider error becomes a failed ccht turn with no automatic retry or paid fallback', async () => {
  let calls = 0;
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory,
    fetcher: async (url) => { if (String(url).endsWith('/models')) return models(); calls++; return Response.json({ error: { message: 'Rate limited', type: 'rate_limit', code: 'rate_limit' } }, { status: 429 }); } }), factory, () => {});
  await controller.connect();
  await controller.send('Check failure behavior.', context);
  assert.equal(controller.view.snapshot!.turns[0].status, 'failed');
  assert.match(controller.view.error, /no other model/i);
  assert.equal(calls, 1);
  assert.equal(controller.view.busy, false);
  controller.dispose();
});
