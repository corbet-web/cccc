import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMcpFetch } from '../netlify/edge-functions/mcp.ts';

const origin = 'https://example.org';
const manifest = {
  schema_version: 1,
  dataset_sha256: 'a'.repeat(64),
  dataset_url: '/api/v1/snapshots/ffff.json',
  index_sha256: 'b'.repeat(64),
  index_url: '/api/v1/index/bbbb.json',
  devices_url: '/api/v1/devices/ffff/',
  records: 2,
  research_checked_at: '2026-10-11',
};
const index = {
  schema_version: 1,
  dataset_sha256: 'a'.repeat(64),
  checked_at: '2026-10-11',
  source_count: 1,
  devices: [
    { id: 'card-a', brand: 'Test', model: 'A', category: 'usb_capture', research_status: 'documented',
      facets: { hostOS: [], inputs: [], encodingPaths: [], uvc: false }, modes: [{ width: 1920, height: 1080, fps: 60 }],
      offers: [{ seller: 'Shop', amount: 100, currency: 'EUR', price_type: 'fixed', checked_at: '2026-10-10', url: 'https://example.org/a' }] },
    { id: 'card-b', brand: 'Test', model: 'B', category: 'usb_capture', research_status: 'documented',
      facets: { hostOS: [], inputs: [], encodingPaths: [], uvc: false }, modes: [{ width: 3840, height: 2160, fps: 30 }],
      offers: [{ seller: 'Shop', amount: 200, currency: 'EUR', price_type: 'fixed', checked_at: '2026-10-10', url: 'https://example.org/b' }] },
  ],
};
const devices: Record<string, unknown> = {
  'card-a': { id: 'card-a', brand: 'Test', model: 'A', category: 'usb_capture', research_status: 'documented',
    specs: { capture_modes: [{ width: 1920, height: 1080, fps: 60 }] },
    offers: [{ seller: 'Shop', amount: 100, currency: 'EUR', price_type: 'fixed', checked_at: '2026-10-10', url: 'https://example.org/a' }],
    sources: [{ url: 'https://example.org/a', checked_at: '2026-10-10' }], notes: [], hdcp_claims: [], chipset_claims: [] },
  'card-b': { id: 'card-b', brand: 'Test', model: 'B', category: 'usb_capture', research_status: 'documented',
    specs: { capture_modes: [{ width: 3840, height: 2160, fps: 30 }] },
    offers: [{ seller: 'Shop', amount: 200, currency: 'EUR', price_type: 'fixed', checked_at: '2026-10-10', url: 'https://example.org/b' }],
    sources: [{ url: 'https://example.org/b', checked_at: '2026-10-10' }], notes: [], hdcp_claims: [], chipset_claims: [] },
};

function fixtureFetch(): typeof globalThis.fetch {
  return (async (url) => {
    const target = String(url);
    if (target === `${origin}/api/v1/manifest.json`) return Response.json(manifest);
    if (target === `${origin}/api/v1/index/bbbb.json`) return Response.json(index);
    const match = /^https:\/\/example\.org\/api\/v1\/devices\/ffff\/([A-Za-z0-9._-]+)\.json$/.exec(target);
    if (match && devices[match[1]]) return Response.json(devices[match[1]]);
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;
}

async function rpc(send: typeof globalThis.fetch, method: string, params?: unknown): Promise<{ response: Response; body: string }> {
  const payload = { jsonrpc: '2.0', id: 1, method, ...(params !== undefined ? { params } : {}) };
  const response = await createMcpFetch(send)(new Request(`${origin}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(payload),
  }));
  const body = await response.text();
  const json = body.startsWith('event:') || body.includes('"result"') ? body : body;
  void json;
  return { response, body };
}

function resultText(body: string): Record<string, unknown> {
  const match = /data:\s*(\{.*\})\s*$/m.exec(body) ?? [null, body];
  const payload = JSON.parse(match[1]!) as { result?: { content?: Array<{ text?: string }> } };
  assert.ok(payload.result?.content?.[0]?.text);
  return JSON.parse(payload.result.content[0].text!) as Record<string, unknown>;
}

test('tools/list returns only read tools', async () => {
  const { response, body } = await rpc(fixtureFetch(), 'tools/list');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const payload = JSON.parse(/data:\s*(\{.*\})\s*$/m.exec(body)![1]!) as { result: { tools: { name: string }[] } };
  assert.deepEqual(payload.result.tools.map(tool => tool.name).sort(),
    ['catalogue_info', 'compare_devices', 'get_device', 'get_prices', 'search_devices']);
});

test('a search call returns devices from the fixture index', async () => {
  const { body } = await rpc(fixtureFetch(), 'tools/call', { name: 'search_devices', arguments: { query: '@' } });
  const value = resultText(body);
  assert.ok(Array.isArray(value.result));
  assert.equal((value.result as { id: string }[]).length, 2);
});

test('get_device fetches one device file and unknown ids fail without a snapshot load', async () => {
  const seen: string[] = [];
  const fetcher = (async (url, init) => {
    seen.push(String(url));
    return await fixtureFetch()(url, init);
  }) as typeof fetch;
  const { body } = await rpc(fetcher, 'tools/call', { name: 'get_device', arguments: { device_id: 'card-a' } });
  assert.equal((resultText(body).device as { id: string }).id, 'card-a');
  assert.ok(seen.some(url => url.endsWith('/devices/ffff/card-a.json')));
  assert.ok(!seen.some(url => url.includes('/snapshots/')));
  const failed = await rpc(fixtureFetch(), 'tools/call', { name: 'get_device', arguments: { device_id: 'missing' } });
  assert.match(failed.body, /Unknown device/);
});

test('CORS preflight allows any origin', async () => {
  const response = await createMcpFetch(fixtureFetch())(new Request(`${origin}/mcp`, {
    method: 'OPTIONS', headers: { origin: 'https://client.example', 'access-control-request-method': 'POST' },
  }));
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.match(response.headers.get('access-control-allow-methods') ?? '', /POST/);
  assert.match(response.headers.get('access-control-expose-headers') ?? '', /mcp-protocol-version/);
});

test('oversize bodies are rejected', async () => {
  const handler = createMcpFetch(fixtureFetch());
  const big = 'x'.repeat(65 * 1024);
  const response = await handler(new Request(`${origin}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { padding: big } }),
  }));
  assert.equal(response.status, 413);
});
