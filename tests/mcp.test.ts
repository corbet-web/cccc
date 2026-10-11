import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm, unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
import {parse} from 'yaml';

const root = resolve(import.meta.dirname, '..');
const source = resolve(root, 'data');
async function connect(extra: string[] = []): Promise<Client> {
  const client = new Client({name: 'cccc-transport-tests', version: '1.0.0'});
  const transport = new StdioClientTransport({command: 'deno', cwd: root, stderr: 'pipe',
    args: ['run', '--allow-read', '--allow-net', '--allow-env', 'cli/main.ts', 'mcp', '--source', source, ...extra]});
  try {await client.connect(transport); return client;}
  catch (error) {await transport.close(); throw error;}
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const result = await client.callTool({name, arguments: args});
  assert.ok(!result.isError, JSON.stringify(result.content));
  assert.ok(result.structuredContent && typeof result.structuredContent === 'object');
  return result.structuredContent as Record<string, unknown>;
}

test('Deno stdio MCP exposes seven read-only tools and preserves evidence in queries and drafts', async () => {
  const original = await readFile(resolve(source, 'devices/ezcap-401.yaml'), 'utf8');
  const expected = parse(original);
  const client = await connect();
  try {
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['catalogue_info', 'compare_devices', 'draft_contribution',
      'get_device', 'get_prices', 'search_devices', 'validate_contribution']);
    assert.ok(tools.every(tool => tool.annotations?.readOnlyHint));
    const info = await call(client, 'catalogue_info');
    assert.ok(typeof info.records === 'number' && info.records > 100);
    assert.equal((info.provenance as Record<string, unknown>).source_revision, null);
    assert.deepEqual((await call(client, 'get_device', {device_id: 'ezcap-401'})).device, expected);
    const compared = await call(client, 'compare_devices', {device_ids: ['ezcap-406', 'ezcap-401']});
    assert.deepEqual((compared.devices as {id: string}[]).map(device => device.id), ['ezcap-406', 'ezcap-401']);
    assert.deepEqual((await call(client, 'search_devices', {query:
      "[?id=='ezcap-401'].specs.capture_modes[] | [?fps >= `60` && format=='P010']"})).result, []);
    const prices = await call(client, 'get_prices', {device_ids: ['ezcap-401']});
    assert.equal(prices.live_prices_available, false);
    assert.deepEqual((prices.observations as {offer: unknown; origin: string}[]).map(item => item.offer), expected.offers);
    assert.ok((prices.observations as {origin: string}[]).every(item => item.origin === 'historical'));
    const candidate = structuredClone(expected);
    candidate.notes.push('Preserve existing unknown values and every cited mode.');
    const draft = await call(client, 'draft_contribution', {device: candidate});
    assert.equal(draft.path, 'data/devices/ezcap-401.yaml');
    assert.match(String(draft.diff), /Preserve existing unknown/);
    const checked = await call(client, 'validate_contribution', {yaml_text: draft.yaml});
    assert.equal(checked.valid, true);
    assert.deepEqual(checked.device, candidate);
    candidate.offers[0].url = 'https://example.com/uncited';
    assert.ok((await client.callTool({name: 'draft_contribution', arguments: {device: candidate}})).isError);
    for (const yaml_text of ['id: one\nid: two\n', 'id: &value one\nmodel: *value\n', '!!python/object:builtins.str {}']) {
      assert.equal((await call(client, 'validate_contribution', {yaml_text})).valid, false);
    }
    for (const [name, args] of [['get_device', {device_id: 'missing'}], ['compare_devices', {device_ids: ['missing']}],
      ['search_devices', {query: '[?'}], ['get_prices', {device_ids: []}]] as const) {
      assert.ok((await client.callTool({name, arguments: args})).isError);
    }
    assert.deepEqual((await call(client, 'get_device', {device_id: 'ezcap-401'})).device, expected);
  } finally {await client.close();}
  assert.equal(await readFile(resolve(source, 'devices/ezcap-401.yaml'), 'utf8'), original);
});

test('Deno MCP price reads preserve ranges and source-only URLs, enforce rights, and report historical fallback', async () => {
  const expected = parse(await readFile(resolve(source, 'devices/ezcap-401.yaml'), 'utf8'));
  const directory = await mkdtemp(resolve(tmpdir(), 'cccc-mcp-'));
  const path = resolve(directory, 'prices.json');
  const offer = structuredClone(expected.offers[0]);
  const evidence = offer.url; delete offer.url;
  offer.amount = 200; offer.amount_max = 300; offer.price_type = 'range';
  const observation = {observation_id: 'fixture-observation', offer_id: 'fixture-offer', device_id: expected.id,
    observed_at: '2026-10-10', origin: 'live', availability: 'unknown', source_url: evidence, offer,
    access: 'authenticated_api', source_policy: {public_display_allowed: true, history_allowed: true, expires_at: null as string | null}};
  const snapshot = {schema_version: 1, generated_at: '2026-10-11T00:00:00Z', observations: [observation]};
  await writeFile(path, JSON.stringify(snapshot));
  const client = await connect(['--prices-source', path]);
  try {
    let prices = await call(client, 'get_prices', {device_ids: [expected.id]});
    assert.equal(prices.price_service_available, true);
    assert.equal(prices.generated_at, snapshot.generated_at);
    assert.deepEqual(prices.observations, [observation]);
    offer.price_history = ['DO_NOT_PUBLISH'];
    observation.source_policy.history_allowed = false;
    await writeFile(path, JSON.stringify(snapshot));
    prices = await call(client, 'get_prices', {device_ids: [expected.id]});
    assert.equal(prices.price_service_available, true);
    assert.deepEqual(prices.observations, []);
    assert.doesNotMatch(JSON.stringify(prices), /DO_NOT_PUBLISH/);
    for (const policy of [
      {...observation.source_policy, public_display_allowed: false},
      {...observation.source_policy, expires_at: '2000-01-01T00:00:00Z'},
      {...observation.source_policy, history_allowed: true, expires_at: '2099-01-01T00:00:00Z'},
    ]) {
      observation.source_policy = policy; await writeFile(path, JSON.stringify(snapshot));
      prices = await call(client, 'get_prices', {device_ids: [expected.id]});
      assert.equal(prices.price_service_available, true);
      assert.deepEqual(prices.observations, []);
    }
    snapshot.schema_version = 2; await writeFile(path, JSON.stringify(snapshot));
    prices = await call(client, 'get_prices', {device_ids: [expected.id]});
    assert.equal(prices.price_service_available, false);
    assert.doesNotMatch(JSON.stringify(prices), /DO_NOT_PUBLISH/);
    await unlink(path);
    prices = await call(client, 'get_prices', {device_ids: [expected.id]});
    assert.equal(prices.price_service_available, false);
    assert.equal(prices.live_prices_available, false);
    assert.deepEqual((prices.observations as {offer: unknown}[]).map(item => item.offer), expected.offers);
  } finally {await client.close(); await rm(directory, {recursive: true});}
});
