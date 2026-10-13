import type { Config } from '@netlify/edge-functions';
import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { VERSION } from '../../src/version.ts';
import { createCatalogueTools } from '../../src/core/tools.ts';
import type { Dataset } from '../../src/model.ts';
import type { CatalogueIndex, Manifest } from '../../src/slim.ts';

const maxBodyBytes = 64 * 1024;
const maxResultChars = 100_000;
const readTools = ['catalogue_info', 'search_devices', 'get_device', 'compare_devices', 'get_prices'];
const deviceIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

let cached: { origin: string; manifest: Manifest; index: CatalogueIndex } | undefined;

function corsHeaders(): Record<string, string> {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, GET, OPTIONS',
    'access-control-allow-headers': '*',
    'access-control-expose-headers': 'Mcp-Session-Id, mcp-protocol-version',
  };
}
function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders())) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function loadData(origin: string, fetcher: typeof fetch): Promise<{ manifest: Manifest; index: CatalogueIndex }> {
  if (cached && cached.origin === origin) return cached;
  const manifestResponse = await fetcher(`${origin}/api/v1/manifest.json`, { headers: { accept: 'application/json' } });
  if (!manifestResponse.ok) throw new Error(`Manifest unavailable: HTTP ${manifestResponse.status}`);
  const manifest = await manifestResponse.json() as Manifest;
  if (typeof manifest.index_url !== 'string' || typeof manifest.devices_url !== 'string') throw new Error('Invalid manifest.');
  const indexResponse = await fetcher(new URL(manifest.index_url, origin).href, { headers: { accept: 'application/json' } });
  if (!indexResponse.ok) throw new Error(`Index unavailable: HTTP ${indexResponse.status}`);
  const index = await indexResponse.json() as CatalogueIndex;
  if (!Array.isArray(index.devices)) throw new Error('Invalid index.');
  cached = { origin, manifest, index };
  return cached;
}

function indexDataset(index: CatalogueIndex): Dataset {
  return {
    metadata: { checked_at: index.checked_at },
    suppliers: [],
    search_log: [],
    devices: index.devices.map(record => ({
      id: record.id,
      brand: record.brand,
      model: record.model,
      category: record.category,
      research_status: record.research_status,
      ...(record.manufacturer_url ? { manufacturer_url: record.manufacturer_url } : {}),
      specs: { capture_modes: record.modes, ...(record.passthrough ? { passthrough: record.passthrough } : {}) },
      offers: record.offers ?? [],
      ...(record.indicators?.length ? { indicators: record.indicators } : {}),
      sources: [],
      notes: [],
      hdcp_claims: [],
      chipset_claims: [],
    })),
  } as Dataset;
}

function bound(value: Record<string, unknown>): Record<string, unknown> {
  if (JSON.stringify(value).length <= maxResultChars) return value;
  const out: Record<string, unknown> = { ...value };
  for (const key of ['result', 'devices', 'observations']) {
    const items = out[key];
    if (Array.isArray(items)) {
      const kept = [...items];
      while (kept.length > 1 && JSON.stringify({ ...out, [key]: kept }).length > maxResultChars) kept.pop();
      out[key] = kept;
      out.truncated = true;
      out.note = 'Result truncated to fit the response budget.';
      if (JSON.stringify(out).length <= maxResultChars) return out;
    }
  }
  const text = JSON.stringify(out);
  return { truncated: true, note: 'Result truncated to fit the response budget.', preview: text.slice(0, maxResultChars) };
}

type Prepared = { manifest: Manifest; definitions: ReturnType<typeof createCatalogueTools>; provenance: Record<string, unknown> };
let preparedCache: { key: string; value: Prepared } | undefined;
/** The dataset view and tool definitions are built once per isolate and dataset; requests only run tools. */
async function prepared(origin: string, fetcher: typeof fetch): Promise<Prepared> {
  const { manifest, index } = await loadData(origin, fetcher);
  const key = `${origin} ${manifest.dataset_sha256}`;
  if (preparedCache?.key === key) return preparedCache.value;
  const provenance = {
    source: origin,
    source_revision: typeof (manifest as { source_revision?: unknown }).source_revision === 'string'
      ? (manifest as { source_revision?: string }).source_revision as string : null,
    source_dirty: typeof (manifest as { source_dirty?: unknown }).source_dirty === 'boolean'
      ? (manifest as { source_dirty?: boolean }).source_dirty as boolean : null,
    dataset_url: new URL(manifest.dataset_url, origin).href,
    dataset_sha256: manifest.dataset_sha256,
    content_sha256: manifest.dataset_sha256,
  };
  const definitions = createCatalogueTools(indexDataset(index), provenance, { historySafe: true })
    .filter(tool => readTools.includes(tool.name));
  preparedCache = { key, value: { manifest, definitions, provenance } };
  return preparedCache.value;
}

/** Stateless public MCP boundary: read-only catalogue tools over the compact index. */
export function createMcpFetch(fetcher: typeof fetch = fetch): (request: Request) => Promise<Response> {
  return async (input: Request): Promise<Response> => {
    const url = new URL(input.url);
    if (url.pathname !== '/mcp') return withCors(new Response('Not found', { status: 404 }));
    if (input.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...corsHeaders(), allow: 'POST, GET, OPTIONS' } });
    }
    if (input.method !== 'POST' && input.method !== 'GET') {
      return withCors(new Response('Method not allowed', { status: 405, headers: { allow: 'POST, GET, OPTIONS' } }));
    }
    let request = input;
    if (request.method === 'POST') {
      const declared = Number(request.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > maxBodyBytes) {
        return withCors(Response.json({ error: 'The request is too large.' }, { status: 413 }));
      }
      let body: ArrayBuffer;
      try { body = await request.arrayBuffer(); }
      catch { return withCors(Response.json({ error: 'The request could not be read.' }, { status: 400 })); }
      if (body.byteLength > maxBodyBytes) {
        return withCors(Response.json({ error: 'The request is too large.' }, { status: 413 }));
      }
      request = new Request(request.url, { method: request.method, headers: request.headers, body, redirect: 'manual', signal: request.signal });
    }
    try {
      const origin = url.origin;
      const { manifest, definitions, provenance } = await prepared(origin, fetcher);
      const devicesUrl = new URL(manifest.devices_url, origin).href;
      const fetchDevice = async (id: unknown): Promise<Record<string, unknown>> => {
        if (typeof id !== 'string' || !deviceIdPattern.test(id)) throw new Error('Unknown device.');
        const response = await fetcher(`${devicesUrl}${id}.json`, { headers: { accept: 'application/json' } });
        if (!response.ok) throw new Error('Unknown device.');
        return await response.json() as Record<string, unknown>;
      };
      const server = new McpServer({ name: 'cccc', version: VERSION }, { instructions:
        'Capture hardware evidence catalogue. Cite source URLs, observation dates and provenance. Unknown is not unsupported; claims are not measurements. Keep all capture constraints in one mode and price constraints in one offer. Historical prices are not live inventory.' });
      for (const tool of definitions) {
        server.registerTool(tool.name, { description: tool.description, inputSchema: tool.inputSchema,
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } }, async input => {
          try {
            let value: Record<string, unknown>;
            if (tool.name === 'get_device') {
              const device = await fetchDevice((input as { device_id?: unknown })?.device_id);
              value = { device, provenance };
            } else if (tool.name === 'compare_devices') {
              const ids = (input as { device_ids?: unknown })?.device_ids;
              if (!Array.isArray(ids) || !ids.length || ids.length > 10) throw new Error('Provide 1 to 10 device ids.');
              value = { devices: await Promise.all(ids.map(fetchDevice)), provenance };
            } else {
              value = await tool.execute(input);
            }
            value = bound(value);
            return { structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
          } catch (error) {
            return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] };
          }
        });
      }
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await server.connect(transport);
      return withCors(await transport.handleRequest(request));
    } catch {
      return withCors(Response.json({ error: 'Catalogue MCP is temporarily unavailable.' }, { status: 503 }));
    }
  };
}

export default createMcpFetch();
export const config: Config = {
  path: '/mcp',
  rateLimit: { windowLimit: 100, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
