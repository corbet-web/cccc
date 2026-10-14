import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createConversation } from '@corbet-labs/ccht';
import { browserTransport } from '../src/chat/browser.ts';
import { ChatController, chatMessages } from '../src/chat/state.ts';
import { createChatTools } from '../src/chat/tools.ts';
import type { LocalTool } from '../src/vendor/ccht/tools/local.ts';
import type { PriceSnapshot, PriceObservation } from '../src/prices.ts';
import type { ChatContext } from '../src/chat/transport.ts';
import type { Dataset, Device } from '../src/model.ts';
import { buildIndex, entriesFromIndex, indexDataset, type CatalogueIndex } from '../src/slim.ts';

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
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
}
function sse(parts: unknown[]): Response {
  return new Response(parts.map(part => `data: ${JSON.stringify(part)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
}
const chunk = (delta: unknown, finish_reason: string | null = null, usage?: unknown) => ({ id: 'fixture', model: 'openai/gpt-oss-20b', created: 1, object: 'chat.completion.chunk',
  ...(usage ? { usage } : {}), choices: [{ index: 0, delta, finish_reason }] });
const pollinationsModels = [{ name: 'openai/gpt-oss-20b', description: 'GPT-OSS 20B', tier: 'anonymous', tools: true }];
const openrouterKey = 'sk-or-v1-visitor-secret';

function baseFetcher(overrides: { chat?: (url: string, init?: RequestInit) => Response | Promise<Response> } = {}): { fetcher: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const target = String(url);
    calls.push(target);
    if (target === 'https://text.pollinations.ai/models') return Response.json(pollinationsModels);
    if (target === 'https://openrouter.ai/api/v1/models') return Response.json({ data: [] });
    if (target === 'https://localhost/api/ai/models') return Response.json({ data: [], inference_available: false });
    if (target === 'https://text.pollinations.ai/openai' && overrides.chat) return await overrides.chat(target, init);
    if (target === 'https://localhost/api/ai/chat/completions' && overrides.chat) return await overrides.chat(target, init);
    throw new Error(`Unexpected fetch: ${target}`);
  };
  return { fetcher, calls };
}

async function invoke<T>(tools: LocalTool[], name: string, input: unknown): Promise<T> {
  const tool = tools.find(item => item.name === name);
  assert.ok(tool);
  return await tool.handler(input, { signal: new AbortController().signal }) as T;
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

test('index-backed tools answer like the full-snapshot tools and fetch only single device files', async () => {
  const index = JSON.parse(JSON.stringify(buildIndex(catalogue, '0'.repeat(64)))) as CatalogueIndex;
  const requested: string[] = [];
  const loadDevice = async (id: string): Promise<Device> => {
    requested.push(id);
    const record = catalogue.devices.find(device => device.id === id);
    if (!record) throw new Error('HTTP 404');
    return structuredClone(record);
  };
  const full = createChatTools(catalogue, context);
  const slim = createChatTools(indexDataset(index), context, null, undefined, undefined, { entries: () => entriesFromIndex(index), loadDevice });
  for (const filters of [{}, { resolution: '2160', fps: '60' }, { resolution: '2160', fps: '30' }, { currency: 'EUR', maxPrice: '150' }, { search: 'test' }, { encoding: 'h264' }]) {
    assert.deepEqual(await invoke(slim, 'catalogue_filter', { filters }), await invoke(full, 'catalogue_filter', { filters }), JSON.stringify(filters));
  }
  assert.deepEqual(requested, ['test-card', 'test-card', 'test-card', 'test-card'], 'only matched records fetch their own device file; two filters match nothing');
  requested.length = 0;
  const info = await invoke<{ records: number }>(slim, 'catalogue_info', {});
  assert.equal(info.records, 1);
  const view = await invoke<{ selected_records: Device[] }>(slim, 'catalogue_view', {});
  assert.deepEqual(view.selected_records, [catalogue.devices[0]]);
  requested.length = 0;
  assert.match(slim.find(tool => tool.name === 'search_devices')!.description, /compact index/);
  // Full evidence (sources, notes) comes from the single device file, never from the slim index record.
  const { device } = await invoke<{ device: Device }>(slim, 'get_device', { device_id: 'test-card' });
  assert.deepEqual(requested, ['test-card']);
  assert.deepEqual(device, catalogue.devices[0]);
  assert.equal(indexDataset(index).devices[0].notes.length, 0);
  const compared = await invoke<{ devices: Device[] }>(slim, 'compare_devices', { device_ids: ['test-card', 'test-card'] });
  assert.equal(compared.devices.length, 2);
  await assert.rejects(invoke(slim, 'get_device', { device_id: 'unknown' }), /Unknown device id: unknown/);
  await assert.rejects(invoke(slim, 'compare_devices', { device_ids: Array.from({ length: 11 }, () => 'test-card') }), /1 to 10/);
  // A correction diffs against the complete original, so only the added note differs.
  const corrected = structuredClone(catalogue.devices[0]); corrected.notes.push('Check the exact variant.');
  const draft = await invoke<{ valid: boolean; operation: string; diff: string }>(slim, 'draft_contribution', { device: corrected });
  assert.equal(draft.valid, true);
  assert.equal(draft.operation, 'replace');
  assert.match(draft.diff, /^\+.*Check the exact variant/m);
  assert.equal(draft.diff.split('\n').filter(line => /^[-+]/.test(line) && !/^(---|\+\+\+)/.test(line)).length, 1);
  const added = await invoke<{ operation: string }>(slim, 'draft_contribution', { device: { ...corrected, id: 'brand-new' } });
  assert.equal(added.operation, 'add');
  // Device loading is by single id only (the injected loader has no way to ask for the snapshot).
  assert(requested.every(id => typeof id === 'string' && /^[a-z-]+$/.test(id)));
});

test('pollinations is the default provider; streaming executes a real tool and replays persisted ccht events', async () => {
  const store = storage();
  let requests = 0;
  const { fetcher } = baseFetcher({ chat: async (_url, init) => {
    const input = JSON.parse(String((init as { body?: unknown })?.body));
    requests++;
    if (requests === 1) {
      assert.ok(input.messages.some((message: { content?: unknown }) => typeof message.content === 'string' && message.content.includes('de-CH')));
      assert.equal(input.model, 'openai/gpt-oss-20b');
      return sse([
        chunk({ tool_calls: [{ index: 0, id: 'tool1', type: 'function', function: { name: 'get_device', arguments: '{"device_id":"test-card"}' } }] }),
        chunk({}, 'tool_calls'),
      ]);
    }
    assert.ok(input.messages.some((message: { role: string }) => message.role === 'tool'));
    return sse([chunk({ content: `The record lists 4K30 [source](${source}).` }), chunk({}, 'stop',
      { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 })]);
  } });
  const transport = browserTransport({ catalogue: () => catalogue, createModel: factory, storage: store, fetcher });
  const controller = new ChatController(transport, factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.ready, true);
  assert.equal(controller.view.host?.selectedId, 'pollinations');
  assert.equal(controller.view.host?.model, 'openai/gpt-oss-20b');
  await assert.rejects(transport.selectModel(controller.view.sessionId!, 'no-such-model'));
  await controller.send('Inspect this card.', context);
  assert.equal(requests, 2);
  const snapshot = controller.view.snapshot!;
  assert.equal(snapshot.turns[0].status, 'completed');
  assert.equal(snapshot.turns[0].tools.tool1.status, 'completed');
  assert.deepEqual((snapshot.turns[0].tools.tool1.rawOutput as { structuredContent: { device: unknown } }).structuredContent.device, catalogue.devices[0]);
  assert.equal(chatMessages(snapshot)[0].content, 'Inspect this card.');
  assert.match(snapshot.turns[0].text, /4K30/);
  assert.deepEqual((snapshot.turns[0].updates.session_info_update as { _meta: Record<string, unknown> })._meta['ccht/served'], ['Pollinations · GPT-OSS 20B']);
  assert.equal(typeof (snapshot.turns[0].updates.session_info_update as { _meta: Record<string, unknown> })._meta['ccht/token_usage'], 'object');
  assert.equal(JSON.stringify(store.getItem('cccc.chat.v1')).includes('sk-or'), false);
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
  const { fetcher: base, calls } = baseFetcher();
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url) === 'https://text.pollinations.ai/openai') {
      requests++;
      return new Response(new ReadableStream({ start(stream) {
        stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk({ content: 'Partial' }))}\n\n`));
        init?.signal?.addEventListener('abort', () => stream.error(new DOMException('Aborted', 'AbortError')), { once: true });
        started();
      } }), { headers: { 'content-type': 'text/event-stream' } });
    }
    return base(url, init);
  };
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory, fetcher }), factory, () => {});
  await controller.connect();
  const sending = controller.send('Start a response.', context);
  await running; await controller.stop(); await sending;
  assert.equal(controller.view.snapshot!.turns[0].status, 'cancelled');
  assert.equal(controller.view.busy, false);
  assert.equal(requests, 1);
  assert.ok(calls.every(url => !url.endsWith('/chat/completions')));
  controller.dispose();
});

test('an unreachable provider is explicit and never sends an inference request', async () => {
  let requests = 0;
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory,
    fetcher: async (url) => { requests++; throw new TypeError('Failed to fetch'); } }), factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.ready, false);
  assert.match(controller.view.host?.message ?? '', /Pollinations|not configured|available/i);
  await assert.rejects(controller.send('Do not silently choose another provider.', context));
  assert.ok(requests >= 1);
  controller.dispose();
});

test('relay without free capacity stays excluded and preserves storage warnings', async () => {
  const store = storage(); store.setItem('cccc.chat.v1', 'invalid history');
  let calls = 0;
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory, storage: store,
    fetcher: async (url) => {
      calls++;
      if (String(url) === 'https://text.pollinations.ai/models') return Response.json([]);
      if (String(url) === 'https://localhost/api/ai/models') return Response.json({ data: [], inference_available: false });
      return Response.json({ data: [] });
    },
  }), factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.ready, false);
  assert.ok(!(controller.view.host?.entries ?? []).some(entry => entry.id === 'cccc-relay'));
  assert.match(controller.view.host?.message ?? '', /Saved history could not be read/);
  await assert.rejects(controller.send('This must not send an inference request.', context));
  assert.equal(calls, 3); controller.dispose();
});

test('rate_limited from Pollinations is retried on Pollinations only, then ends the turn without another provider', async () => {
  let calls = 0;
  const { fetcher } = baseFetcher({ chat: async () => { calls++; return Response.json({ error: { message: 'slow down' } }, { status: 429 }); } });
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory, fetcher, rateLimitPauseMs: 1 }), factory, () => {});
  await controller.connect(); await controller.send('A fixture request.', context);
  assert.equal(controller.view.snapshot!.turns[0].status, 'failed');
  assert.equal(controller.view.errorCode, 'rate_limited');
  assert.equal(calls, 3, 'two same-provider retries, no fallback to another provider');
  controller.dispose();
});

test('Stop during local preparation prevents inference and persists cancellation', async () => {
  let calls = 0;
  const { fetcher: base } = baseFetcher();
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url) === 'https://text.pollinations.ai/openai') { calls++; throw new Error('No inference should start.'); }
    return base(url, init);
  };
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory, fetcher }), factory, () => {});
  await controller.connect();
  const sending = controller.send('Cancel immediately.', context);
  await controller.stop(); await sending;
  assert.equal(controller.view.snapshot!.turns[0].status, 'cancelled');
  assert.equal(calls, 0);
  controller.dispose();
});

test('a generic provider error becomes a failed ccht turn with no automatic retry', async () => {
  let calls = 0;
  const { fetcher } = baseFetcher({ chat: async () => { calls++; return Response.json({ error: { message: 'broken' } }, { status: 500 }); } });
  const controller = new ChatController(browserTransport({ catalogue: () => catalogue, createModel: factory, fetcher }), factory, () => {});
  await controller.connect(); await controller.send('Check failure behavior.', context);
  assert.equal(controller.view.snapshot!.turns[0].status, 'failed');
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
  const { fetcher: base } = baseFetcher();
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url) === 'https://text.pollinations.ai/openai') {
      calls++;
      const input = JSON.parse(String((init as { body?: unknown })?.body));
      if (calls === 1) {
        assert.ok(input.messages.some((message: { content?: unknown }) => typeof message.content === 'string'));
        return sse([
          chunk({ tool_calls: [{ index: 0, id: 'prices', type: 'function', function: { name: 'get_prices', arguments: '{"device_ids":["test-card"]}' } }] }),
          chunk({}, 'tool_calls'),
        ]);
      }
      for (const forbidden of [99901, 99902, 99903, 99904]) assert.doesNotMatch(String((init as { body?: unknown })?.body), new RegExp(String(forbidden)));
      return sse([chunk({ content: 'The permitted observation records EUR 99905.' }), chunk({}, 'stop')]);
    }
    return base(url, init);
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

test('a stored OpenRouter key keeps working under the old storage keys and never reaches this site', async () => {
  const local = storage();
  local.setItem('cccc.chat.openrouter.v1', openrouterKey);
  const requests: Array<{ url: string; authorization: string | null; model?: string }> = [];
  const fetcher: typeof fetch = async (url, init) => {
    const target = String(url);
    if (target === 'https://text.pollinations.ai/models') return Response.json(pollinationsModels);
    if (target === 'https://localhost/api/ai/models') return Response.json({ data: [], inference_available: false });
    if (target === 'https://openrouter.ai/api/v1/models') return Response.json({ data: [
      { id: 'vendor/paid-model', name: 'Paid', supported_parameters: ['tools'] },
      { id: 'vendor/no-tools:free', name: 'No tools', supported_parameters: [] },
      { id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B', supported_parameters: ['tools'] },
      { id: 'other/free-one:free', name: 'Free One', supported_parameters: ['tools'] }] });
    assert.equal(target, 'https://openrouter.ai/api/v1/chat/completions');
    const body = JSON.parse(String((init as { body?: unknown })?.body));
    requests.push({ url: target, authorization: new Headers(init?.headers).get('authorization'), model: body.model });
    return sse([chunk({ content: 'Direct answer.' }, 'stop')]);
  };
  const transport = browserTransport({ catalogue: () => catalogue, createModel: factory, storage: local, fetcher });
  const controller = new ChatController(transport, factory, () => {});
  await controller.connect();
  assert.equal(controller.view.host?.connected, true);
  assert.equal(controller.view.host?.selectedId, 'pollinations');
  await controller.selectProvider('openrouter');
  assert.equal(controller.view.host?.selectedId, 'openrouter');
  assert.deepEqual(controller.view.host?.entries.find(entry => entry.id === 'openrouter')?.models.map(model => model.value),
    ['google/gemma-4-31b-it:free', 'other/free-one:free']);
  await assert.rejects(transport.selectModel(controller.view.sessionId!, 'vendor/paid-model'));
  await controller.send('Hello.', context);
  assert.equal(controller.view.snapshot!.turns[0].text, 'Direct answer.');
  assert.deepEqual((controller.view.snapshot!.turns[0].updates.session_info_update as { _meta: Record<string, unknown> })._meta['ccht/served'], ['OpenRouter · Gemma 4 31B (free)']);
  const chat = requests.find(request => request.url.endsWith('/chat/completions'))!;
  assert.deepEqual([chat.authorization, chat.model], [`Bearer ${openrouterKey}`, 'google/gemma-4-31b-it:free']);
  assert.equal(requests.every(request => request.url.startsWith('https://openrouter.ai/')), true);
  await controller.setAllowPaid(true);
  await transport.selectModel(controller.view.sessionId!, 'vendor/paid-model');
  await controller.send('Again.', context);
  assert.equal(requests.at(-1)!.model, 'vendor/paid-model');
  assert.equal(JSON.stringify(controller.view.snapshot).includes(openrouterKey), false);
  assert.equal(local.getItem('cccc.chat.v1')!.includes(openrouterKey), false);
  await controller.signOut();
  assert.equal(local.getItem('cccc.chat.openrouter.v1'), null);
  assert.equal(controller.view.host?.connected, false);
  assert.equal(controller.view.host?.selectedId, 'pollinations');
  controller.dispose();
});
