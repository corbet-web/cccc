import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createConversation } from '@corbet-labs/ccht';
import { browserTransport } from '../src/chat/browser.ts';
import { ChatController, configurationStep, chatMessages } from '../src/chat/state.ts';
import { createChatTools } from '../src/chat/tools.ts';
import { createChatRelay } from '../src/server/chat-relay.ts';
import { exhaustedMessage, unavailableMessage } from '../src/chat/provider.ts';
import type { ToolSet } from 'ai';
import type { PriceSnapshot, PriceObservation } from '../src/prices.ts';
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
const context: ChatContext = { filters: {}, visible_device_ids: ['test-card'], selected_device_ids: ['test-card'], catalogue_checked_at: '2026-10-11', country: 'CH', language: 'de-CH' };
function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}
function sse(parts: unknown[]): Response {
  return new Response(parts.map(part => `data: ${JSON.stringify(part)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
}
const chunk = (delta: unknown, finish_reason: string | null = null) => ({ id: 'fixture', model: 'openai/gpt-oss-120b', created: 1, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] });
const groqKey = 'gsk_fixture_key';
function models(): Response { return Response.json({ data: [{ id: 'auto' }, { id: 'openai/gpt-oss-120b' }, { id: 'paid-model' }], inference_available: true }); }

async function invoke<T>(tools: ToolSet, name: string, input: unknown): Promise<T> {
  const execute = tools[name]?.execute;
  assert.ok(execute);
  return await execute(input, { toolCallId: 'test-call', messages: [], context: {} }) as T;
}

test('browser tools share mode, offer and contribution rules without changing the catalogue', async () => {
  const tools = createChatTools(catalogue, context);
  assert.equal((await invoke<{ total: number }>(tools, 'catalogue_filter', { filters: { resolution: '2160', fps: '60' } })).total, 0);
  assert.equal((await invoke<{ total: number }>(tools, 'catalogue_filter', { filters: { currency: 'EUR', maxPrice: '50' } })).total, 0);
  assert.equal((await invoke<{ observations: PriceObservation[] }>(tools, 'get_prices', { device_ids: ['test-card'] })).observations[1].origin, 'historical');
  assert.deepEqual((await invoke<{ device: unknown }>(tools, 'get_device', { device_id: 'test-card' })).device, catalogue.devices[0]);
  await assert.rejects(invoke(tools, 'get_device', { device_id: 'unknown' }));
  await assert.rejects(invoke(tools, 'catalogue_filter', { filters: { unknownFilter: true } }));
  const original = JSON.stringify(catalogue);
  const corrected = structuredClone(catalogue.devices[0]); corrected.notes.push('Check the exact variant.');
  const proposal = await invoke<{ valid: boolean; yaml: string; diff: string }>(tools, 'draft_contribution', { device: corrected });
  assert.equal(proposal.valid, true);
  assert.match(proposal.diff, /Check the exact variant/);
  assert.equal((await invoke<{ valid: boolean }>(tools, 'validate_contribution', { yaml_text: proposal.yaml })).valid, true);
  assert.equal(JSON.stringify(catalogue), original);
  assert.equal((await invoke<{ valid: boolean }>(tools, 'validate_contribution', { yaml_text: 'id: incomplete' })).valid, false);
});

test('default browser streaming passes through the relay, executes a real tool and replays persisted ccht events', async () => {
  const store = storage();
  let requests = 0;
  const upstream: typeof fetch = async (url, init) => {
    assert.equal(String(url), 'https://api.groq.com/openai/v1/chat/completions');
    const input = JSON.parse(String(init?.body));
    assert.ok(input.messages.some((message: { content?: unknown }) => typeof message.content === 'string' &&
      message.content.includes('"language":"de-CH"') && message.content.includes('"country":"CH"')));
    assert.equal(input.model, 'openai/gpt-oss-120b');
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${groqKey}`);
    assert.equal(init?.credentials, 'omit');
    requests++;
    if (requests === 1) return sse([
      chunk({ tool_calls: [{ index: 0, id: 'tool1', type: 'function', function: { name: 'get_device', arguments: '{"device_id":"test-card"}' } }] }),
      chunk({}, 'tool_calls'),
    ]);
    assert.ok(input.messages.some((message: { role: string; content: unknown }) => message.role === 'tool'));
    return sse([chunk({ content: `The record lists 4K30 [source](${source}).` }), chunk({}, 'stop'),
      { ...chunk({}), choices: [], usage: { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 } }]);
  };
  const relay = createChatRelay({ keys: { groq: groqKey }, fetcher: upstream });
  const fetcher: typeof fetch = async (url, init) => {
    assert.ok(String(url).startsWith('https://localhost/api/ai/'));
    assert.equal(new Headers(init?.headers).has('authorization'), false);
    return await relay(new Request(url, init));
  };
  const transport = browserTransport({ catalogue: () => catalogue, createModel: factory, storage: store, fetcher });
  const controller = new ChatController(transport, factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.ready, true);
  assert.deepEqual(configurationStep(controller.view.configuration, false, controller.view.host).modelOptions.map(model => model.value),
    ['auto', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
  assert.equal(controller.view.configuration.options[0].type === 'select' && controller.view.configuration.options[0].currentValue, 'auto');
  await assert.rejects(transport.configure(controller.view.sessionId!, 'model', 'paid-model'));
  await assert.rejects(transport.configure(controller.view.sessionId!, 'model', 'nvidia/nemotron-3-super-120b-a12b:free'));
  await controller.send('Inspect this card.', context);
  assert.equal(requests, 2);
  const snapshot = controller.view.snapshot!;
  assert.equal(snapshot.turns[0].status, 'completed');
  assert.equal(snapshot.turns[0].tools.tool1.status, 'completed');
  assert.deepEqual((snapshot.turns[0].tools.tool1.rawOutput as { device: unknown }).device, catalogue.devices[0]);
  assert.equal(chatMessages(snapshot)[0].content, 'Inspect this card.');
  assert.match(snapshot.turns[0].text, /4K30/);
  assert.deepEqual((snapshot.turns[0].updates.session_info_update as { _meta: Record<string, unknown> })._meta['cccc/served'], ['Groq · GPT-OSS 120B']);
  assert.equal(JSON.stringify(store.getItem('cccc.chat.v1')).includes(groqKey), false);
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

test('an unreachable shared relay is explicit and never sends an inference request', async () => {
  let requests = 0;
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory,
    fetcher: async () => { requests++; throw new TypeError('Failed to fetch'); } }), factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.ready, false);
  assert.equal(controller.view.host?.connected, false);
  assert.match(controller.view.host?.message ?? '', /could not be reached/);
  await assert.rejects(controller.send('Do not silently choose another provider.', context));
  assert.equal(requests, 1);
  controller.dispose();
});

test('unconfigured relay disables sending, offers own-account sign-in and preserves storage warnings without trusting remote reason text', async () => {
  const store = storage(); store.setItem('cccc.chat.v1', 'invalid history');
  let calls = 0;
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory, storage: store,
    fetcher: async () => { calls++; return Response.json({ data: [], inference_available: false, reason: 'untrusted private detail' }); },
  }), factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.ready, false);
  assert.match(controller.view.host?.message ?? '', new RegExp(unavailableMessage.slice(0, 20)));
  assert.match(controller.view.host?.message ?? '', /Saved history could not be read/);
  assert.doesNotMatch(controller.view.host?.message ?? '', /untrusted private detail/);
  await assert.rejects(controller.send('This must not send an inference request.', context));
  assert.equal(calls, 1); controller.dispose();
});

test('exhausted shared capacity becomes a failed ccht turn that offers own-account sign-in, with no retry in the browser', async () => {
  let calls = 0;
  const relay = createChatRelay({ keys: { groq: groqKey }, fetcher: async () => { calls++; return Response.json({ error: { message: 'secret detail' } }, { status: 429 }); } });
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory,
    fetcher: async (url, init) => await relay(new Request(url, init)),
  }), factory, () => {});
  await controller.connect(); await controller.send('A fixture request.', context);
  assert.equal(controller.view.snapshot!.turns[0].status, 'failed');
  assert.equal(controller.view.error, exhaustedMessage);
  assert.equal(controller.view.errorCode, 'free_capacity_exhausted');
  assert.equal(controller.view.host?.connected, false);
  assert.equal(calls, 3, 'one relay request walked the three Groq models; the browser did not repeat it');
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

test('a generic provider error becomes a failed ccht turn with no automatic retry or paid fallback', async () => {
  let calls = 0;
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory,
    fetcher: async (url) => { if (String(url).endsWith('/models')) return models(); calls++; return Response.json({ error: { message: 'Rate limited', type: 'rate_limit', code: 'rate_limit' } }, { status: 429 }); } }), factory, () => {});
  await controller.connect();
  await controller.send('Check failure behavior.', context);
  assert.equal(controller.view.snapshot!.turns[0].status, 'failed');
  assert.match(controller.view.error, /free providers failed/i);
  assert.equal(calls, 1);
  assert.equal(controller.view.busy, false);
  controller.dispose();
});

function restrictedPrices() {
  const policies = [
    { public_display_allowed: false, history_allowed: true, expires_at: null },
    { public_display_allowed: true, history_allowed: false, expires_at: null },
    { public_display_allowed: true, history_allowed: true, expires_at: '2026-10-12T12:00:00Z' },
    { public_display_allowed: true, history_allowed: true, expires_at: '2026-10-10T12:00:00Z' },
    { public_display_allowed: true, history_allowed: true, expires_at: null },
  ];
  const observations: PriceObservation[] = policies.map((source_policy, index) => ({
    observation_id: `observation-${index}`, offer_id: `offer-${index}`, device_id: 'test-card',
    observed_at: '2026-10-10', origin: 'live', availability: 'available', access: 'licensed_feed', source_policy,
    offer: { seller: 'Licensed fixture', amount: 99901 + index, currency: 'EUR', price_type: 'fixed',
      checked_at: '2026-10-10', url: source, price_history: [{ amount: 99901 + index, date: '2026-10-09' }] },
  }));
  const snapshot: PriceSnapshot = { schema_version: 1, generated_at: '2026-10-11', observations };
  const data = structuredClone(catalogue);
  data.devices[0].offers = observations.map(observation => ({ ...observation.offer, price_observation: observation }));
  return { data, snapshot };
}

test('all browser tool returns exclude prices that deny display or history or have an expiry', async () => {
  const { data, snapshot } = restrictedPrices();
  const original = JSON.stringify({ data, snapshot });
  const tools = createChatTools(data, context, snapshot, data, () => Date.parse('2026-10-11T12:00:00Z'));
  const requests: [string, unknown][] = [
    ['get_device', { device_id: 'test-card' }], ['compare_devices', { device_ids: ['test-card'] }],
    ['search_devices', { query: '@' }], ['get_prices', { device_ids: ['test-card'] }],
    ['catalogue_filter', { filters: {} }], ['catalogue_view', {}],
    ['draft_contribution', { device: data.devices[0] }],
    ['validate_contribution', { yaml_text: JSON.stringify(data.devices[0]) }],
  ];
  for (const [name, input] of requests) {
    const result = JSON.stringify(await invoke(tools, name, input));
    for (const forbidden of [99901, 99902, 99903, 99904]) assert.doesNotMatch(result, new RegExp(String(forbidden)), name);
    assert.match(result, /99905/, name);
  }
  assert.equal(JSON.stringify({ data, snapshot }), original);
});

test('restricted prices cannot enter provider tool context or persisted ccht tool events', async () => {
  const { data, snapshot } = restrictedPrices();
  const store = storage();
  let calls = 0;
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url).endsWith('/models')) return models();
    calls++;
    if (calls === 1) return sse([
      chunk({ tool_calls: [{ index: 0, id: 'prices', type: 'function', function: { name: 'get_prices', arguments: '{"device_ids":["test-card"]}' } }] }),
      chunk({}, 'tool_calls'),
    ]);
    for (const forbidden of [99901, 99902, 99903, 99904]) assert.doesNotMatch(String(init?.body), new RegExp(String(forbidden)));
    return sse([chunk({ content: 'The permitted observation records EUR 99905.' }), chunk({}, 'stop')]);
  };
  const controller = new ChatController(browserTransport({ catalogue: () => data, prices: () => snapshot,
    createModel: factory, fetcher, storage: store }), factory, () => {});
  await controller.connect(); await controller.send('Read permitted price evidence.', context);
  assert.equal(controller.view.snapshot!.turns[0].status, 'completed');
  assert.equal(calls, 2);
  const saved = store.getItem('cccc.chat.v1')!;
  for (const forbidden of [99901, 99902, 99903, 99904]) assert.doesNotMatch(saved, new RegExp(String(forbidden)));
  assert.match(saved, /99905/);
  controller.dispose();
});

test('contribution drafts use authoritative records while structured filters use the displayed overlay', async () => {
  const displayed = structuredClone(catalogue);
  displayed.devices[0].offers[0].amount = 4321;
  displayed.devices[0].offers[0].price_type = 'historic';
  const tools = createChatTools(catalogue, context, null, displayed);
  const filtered = await invoke<{ records: { offers: { amount: number }[] }[] }>(tools, 'catalogue_filter', {});
  assert.equal(filtered.records[0].offers[0].amount, 4321);
  const draft = await invoke<{ yaml: string; diff: string }>(tools, 'draft_contribution', { device: catalogue.devices[0] });
  assert.doesNotMatch(draft.yaml, /4321/);
  assert.equal(draft.diff.includes('@@'), false);
});
