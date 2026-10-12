import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {loadCatalogue, loadPrices} from '../src/core/load.ts';
import {publicDatasetPrices, publicPricesSnapshot} from '../src/core/prices.ts';
import type {Dataset} from '../src/model.ts';
import type {PriceObservation, PriceSnapshot} from '../src/prices.ts';
import {VERSION} from '../src/version.ts';
import {currentSnapshot, originalCatalogue} from './snapshots.ts';


test('local catalogue loading preserves evidence and reports unknown provenance honestly', async t => {
  const {data: expected} = await currentSnapshot(), loaded = await loadCatalogue('data');
  assert.deepEqual(loaded.data, expected);
  const ids = new Set(loaded.data.devices.map(d => d.id));
  for (const d of originalCatalogue().devices) assert.ok(ids.has(d.id), `original record ${d.id} is missing`);
  assert.equal(loaded.provenance.source_revision, null);
  assert.equal(loaded.provenance.dataset_sha256, null);
  assert.match(loaded.provenance.content_sha256!, /^[a-f0-9]{64}$/);
  const directory = mkdtempSync(join(tmpdir(), 'cccc-core-load-')); t.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, 'catalogue.json'), raw = JSON.stringify(expected) + '\n'; writeFileSync(path, raw);
  const local = await loadCatalogue(path);
  assert.deepEqual(local.data, expected);
  assert.equal(local.provenance.dataset_sha256, createHash('sha256').update(raw).digest('hex'));
  assert.equal(local.provenance.content_sha256, loaded.provenance.content_sha256);
  await assert.rejects(loadCatalogue(directory), /devices directory is missing/);
  mkdirSync(join(directory, 'devices'));
  writeFileSync(join(directory, 'devices/wrong.yaml'), readFileSync('data/devices/ezcap-401.yaml'));
  await assert.rejects(loadCatalogue(directory), /filename must match/);
});

test('manifest and pinned reads verify exact bytes, same origin and complete provenance', async () => {
  const expected = originalCatalogue(), raw = JSON.stringify(expected) + '\n', digest = createHash('sha256').update(raw).digest('hex');
  const site = 'https://catalogue.example', snapshotURL = `${site}/api/v1/snapshots/${digest}.json`;
  const manifest = {schema_version: 1, dataset_sha256: digest, source_revision: 'abc123', source_dirty: false, dataset_url: `/api/v1/snapshots/${digest}.json`};
  const requests: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input); requests.push(url);
    assert.equal(new Headers(init?.headers).get('user-agent'), `cccc/${VERSION}`);
    return url.endsWith('/manifest.json') ? Response.json(manifest) : new Response(raw);
  };
  for (const source of [site, `${site}/api/v1/manifest.json`, snapshotURL]) {
    const loaded = await loadCatalogue(source, {fetcher}); assert.deepEqual(loaded.data, expected);
    assert.equal(loaded.provenance.dataset_sha256, digest);
    assert.equal(loaded.provenance.dataset_url, snapshotURL);
    assert.equal(loaded.provenance.source_revision, source === snapshotURL ? null : 'abc123');
  }
  assert.equal(requests.length, 5);
  const corrupted: typeof fetch = async input => String(input).endsWith('/manifest.json') ? Response.json(manifest) : new Response(raw + ' ');
  await assert.rejects(loadCatalogue(site, {fetcher: corrupted}), /SHA-256/);
  await assert.rejects(loadCatalogue(snapshotURL, {fetcher: corrupted}), /SHA-256/);
  await assert.rejects(loadCatalogue(site, {fetcher: async () => Response.json({...manifest, dataset_url: 'https://outside.example/data.json'})}), /origin/);
  await assert.rejects(loadCatalogue(site, {fetcher: async () => Response.json({...manifest, schema_version: true})}));
});

test('remote failures and unsafe JSON never become repaired catalogue data', async () => {
  await assert.rejects(loadCatalogue('https://catalogue.example/data.json', {fetcher: async () => new Response('Unavailable', {status: 503})}), /503/);
  const data = originalCatalogue(); data.devices[0].unsafe = 9007199254740992;
  await assert.rejects(loadCatalogue('https://catalogue.example/data.json', {fetcher: async () => Response.json(data)}), /unsafe/);
  await assert.rejects(loadCatalogue('https://catalogue.example/data.json', {fetcher: async () => new Response('DO_NOT_PUBLISH')}), error => {
    assert.equal(String(error).includes('DO_NOT_PUBLISH'), false); return true;
  });
});

test('price loading shares strict known-ID, latest-only and source permission rules', async t => {
  const card = originalCatalogue().devices.find(d => d.id === 'ezcap-401')!;
  const observation: PriceObservation = {observation_id: 'one', offer_id: 'ezcap-401:legacy:1', device_id: card.id, observed_at: '2026-10-10', origin: 'live', availability: 'unknown', offer: {...card.offers[0]}};
  const snapshot: PriceSnapshot = {schema_version: 1, generated_at: '2026-10-11T00:00:00Z', observations: [observation]};
  const known = new Set([card.id]), now = Date.parse('2026-10-11T12:00:00Z');
  assert.deepEqual(publicPricesSnapshot(snapshot, known, now), snapshot);
  assert.throws(() => publicPricesSnapshot(snapshot, new Set(), now), /Unknown device/);
  assert.throws(() => publicPricesSnapshot({...snapshot, observations: [observation, {...observation, observation_id: 'two'}]}, known, now), /one observation per offer/);
  const directory = mkdtempSync(join(tmpdir(), 'cccc-core-prices-')); t.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, 'prices.json'); writeFileSync(path, JSON.stringify(snapshot));
  assert.deepEqual(await loadPrices(path, known, {now}), snapshot);
  const restricted: PriceObservation = {...observation, access: 'authenticated_api', source_policy: {public_display_allowed: false, history_allowed: false, expires_at: null}, offer: {...observation.offer, price_history: ['DO_NOT_PUBLISH']}};
  assert.deepEqual(publicPricesSnapshot({...snapshot, observations: [restricted]}, known, now).observations, []);
  assert.throws(() => publicPricesSnapshot({...snapshot, observations: [{...restricted, source_policy: undefined}]}, known, now));
});

test('browser tool projections remove private nested observations without mutating raw data', () => {
  const data = originalCatalogue(), card = data.devices.find(d => d.id === 'ezcap-401')!;
  const observation: PriceObservation = {observation_id: 'private', offer_id: 'ezcap-401:legacy:1', device_id: card.id, observed_at: '2026-10-10', origin: 'live', availability: 'unknown', offer: {...card.offers[0]}, access: 'authenticated_api', source_policy: {public_display_allowed: false, history_allowed: false, expires_at: null}};
  Object.assign(card.offers[0], {price_observation: observation});
  const before = JSON.stringify(data), projected = publicDatasetPrices(data, Date.parse('2026-10-11'));
  assert.equal(projected.devices.find(d => d.id === card.id)!.offers.length, 0);
  assert.equal(JSON.stringify(data), before);
});

test('persistent consumer projection excludes even currently valid expiring quotes and forbidden history', () => {
  const data = originalCatalogue(), card = data.devices.find(d => d.id === 'ezcap-401')!, now = Date.parse('2026-10-11T12:00:00Z');
  const observation: PriceObservation = {observation_id: 'expiring', offer_id: 'ezcap-401:legacy:1', device_id: card.id, observed_at: '2026-10-11',
    origin: 'live', availability: 'available', offer: {...card.offers[0]}, access: 'authenticated_api',
    source_policy: {public_display_allowed: true, history_allowed: true, expires_at: '2026-10-12T00:00:00Z'}};
  const snapshot: PriceSnapshot = {schema_version: 1, generated_at: '2026-10-11T12:00:00Z', observations: [observation]};
  Object.assign(card.offers[0], {price_observation: observation});
  assert.equal(publicPricesSnapshot(snapshot, new Set([card.id]), now).observations.length, 1);
  assert.equal(publicPricesSnapshot(snapshot, new Set([card.id]), now, true).observations.length, 0);
  assert.equal(publicDatasetPrices(data, now).devices.find(d => d.id === card.id)!.offers.length, 1);
  assert.equal(publicDatasetPrices(data, now, true).devices.find(d => d.id === card.id)!.offers.length, 0);
  const noHistory = {...observation, source_policy: {public_display_allowed: true, history_allowed: false, expires_at: null}};
  assert.equal(publicPricesSnapshot({...snapshot, observations: [noHistory]}, new Set([card.id]), now, true).observations.length, 0);
  assert.equal(publicPricesSnapshot({...snapshot, observations: [noHistory]}, new Set([card.id]), now).observations.length, 1);
});

test('embedded price observations cannot join another device or offer to its hardware', () => {
  const data = originalCatalogue(), card = data.devices.find(d => d.id === 'ezcap-401')!;
  const observation: PriceObservation = {observation_id: 'mismatch', offer_id: 'merchant:one', device_id: 'ezcap-406',
    observed_at: '2026-10-10', origin: 'live', availability: 'available', offer: {...card.offers[0]}};
  Object.assign(card.offers[0], {price_observation: observation});
  assert.throws(() => publicDatasetPrices(data, Date.parse('2026-10-11')), /different device/);
  observation.device_id = card.id;
  Object.assign(card.offers[0], {offer_id: 'merchant:two'});
  assert.throws(() => publicDatasetPrices(data, Date.parse('2026-10-11')), /different offer/);
  Object.assign(card.offers[0], {offer_id: observation.offer_id});
  assert.equal(publicDatasetPrices(data, Date.parse('2026-10-11')).devices.find(d => d.id === card.id)!.offers.length, card.offers.length);
});
