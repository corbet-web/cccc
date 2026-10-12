import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BlobPriceStore, type PriceBlobs} from '../prices/blobs.ts';
import {ObservationConflict} from '../prices/store.ts';
import {handlePriceRequest} from '../prices/handler.ts';
import type {PriceObservation} from '../src/prices.ts';

class MemoryBlobs implements PriceBlobs {
  values = new Map<string, {value: unknown; etag: string}>();
  private revision = 0;
  lists = 0;
  gets = 0;
  conflicts = 0;
  historyConflicts = 0;
  beforeProjection?: () => Promise<void>;
  beforeHistory?: () => Promise<void>;
  async get(key: string): Promise<{value: unknown; etag: string} | null> {this.gets++; return structuredClone(this.values.get(key) ?? null);}
  async put(key: string, value: unknown, condition: {onlyIfNew: true} | {onlyIfMatch: string}): Promise<boolean> {
    if (key === 'latest-v1' && this.beforeProjection) {const callback = this.beforeProjection; this.beforeProjection = undefined; await callback();}
    if (key.startsWith('history-window-v1/') && this.beforeHistory) {const callback = this.beforeHistory; this.beforeHistory = undefined; await callback();}
    if (key === 'latest-v1' && this.conflicts > 0) {this.conflicts--; return false;}
    if (key.startsWith('history-window-v1/') && this.historyConflicts > 0) {this.historyConflicts--; return false;}
    const current = this.values.get(key);
    if ('onlyIfNew' in condition ? !!current : current?.etag !== condition.onlyIfMatch) return false;
    this.values.set(key, {value: structuredClone(value), etag: String(++this.revision)}); return true;
  }
  async delete(key: string): Promise<void> {this.values.delete(key);}
  async *list(prefix: string): AsyncIterable<string> {this.lists++; yield* [...this.values.keys()].filter(key => key.startsWith(prefix));}
}
const NOW = '2026-10-11T13:00:00.000Z';
function observation(overrides: Partial<PriceObservation> = {}): PriceObservation {
  return {observation_id: 'first', offer_id: 'card:shop', device_id: 'card', observed_at: '2026-10-11T12:00:00.000Z', origin: 'live', availability: 'available',
    offer: {seller: 'Shop', amount: 50, currency: 'USD', price_type: 'fixed', url: 'https://example.org/card', variant: 'SKU exact'}, ...overrides};
}
function setup(now: () => Date = () => new Date(NOW)): {blobs: MemoryBlobs; store: BlobPriceStore} {
  const blobs = new MemoryBlobs(); return {blobs, store: new BlobPriceStore(blobs, {context: 'production', now})};
}
test('Blobs preserves complete allowed evidence, rejects changed IDs and offer identities', async () => {
  const {blobs, store} = setup(), value = observation();
  value.offer.price_history = [{date: '2025-01-01', amount: 42}];
  assert.equal(await store.append(value), true);
  assert.equal(await store.append({...value, offer: {...value.offer}}), false);
  assert.deepEqual(await store.history('card'), [value]);
  await assert.rejects(store.append({...value, offer: {...value.offer, amount: 90}}), ObservationConflict);
  await assert.rejects(store.append({...value, offer_id: 'other', device_id: 'other'}), ObservationConflict);
  for (const changed of [{device_id: 'other'}, {region: 'US'}, {merchant_url: 'https://example.org/other'}, {offer: {...value.offer, currency: 'EUR'}}, {offer: {...value.offer, variant: 'different'}}]) {
    await assert.rejects(store.append({...value, observation_id: `changed:${Object.keys(changed)[0]}`, ...changed}), ObservationConflict);
  }
  assert.equal([...blobs.values.keys()].filter(key => key.startsWith('history/')).length, 1);
});
test('latest is a bounded projection read and merges concurrent CAS publication without downgrading', async () => {
  const {blobs, store} = setup(), first = observation(), later = observation({observation_id: 'later', observed_at: '2026-10-11T12:30:00.000Z', offer: {...first.offer, amount: 60}});
  await store.append(first);
  const concurrent = new BlobPriceStore(blobs, {context: 'production', now: () => new Date(NOW)});
  blobs.beforeProjection = async () => {await concurrent.append(later);};
  await store.append(observation({observation_id: 'middle', observed_at: '2026-10-11T12:15:00.000Z'}));
  const reads = blobs.lists;
  assert.deepEqual(await store.latest(), [later]);
  assert.equal(blobs.lists, reads);
  await store.append(observation({observation_id: 'historic', origin: 'historical', observed_at: NOW}));
  assert.deepEqual(await store.latest(), [later]);
});
test('an interrupted publication is repairable and retry stays idempotent', async () => {
  const {blobs, store} = setup(), value = observation();
  blobs.conflicts = 6;
  await assert.rejects(store.append(value), /publication conflicted/);
  assert.deepEqual(await store.latest(), []);
  assert.deepEqual(await store.history('card'), []);
  assert.equal([...blobs.values.keys()].filter(key => key.startsWith('history/')).length, 1);
  await store.repair();
  assert.deepEqual(await store.latest(), [value]);
  assert.equal(await store.append(value), false);
  assert.equal((await store.history('card')).length, 1);
});
test('expired restricted quotes are physically removed without deleting permitted history or reviving it', async () => {
  let current = new Date('2026-10-11T12:20:00.000Z');
  const {blobs, store} = setup(() => current), first = observation(), limited = observation({observation_id: 'limited', observed_at: '2026-10-11T12:10:00.000Z', access: 'licensed_feed',
    offer: {...first.offer, amount: 99, price_history: [{date: '2025-01-01', amount: 88}]}, source_policy: {public_display_allowed: true, history_allowed: true, expires_at: '2026-10-11T12:30:00.000Z'}});
  await store.append(first); await store.append(limited);
  assert.deepEqual(await store.history('card'), [first, limited]);
  assert.equal([...blobs.values.keys()].filter(key => key.startsWith('transient/')).length, 1);
  current = new Date(NOW);
  assert.equal(await store.purgeExpired(), 1);
  assert.equal(await store.purgeExpired(), 0);
  assert.deepEqual(await store.latest(), []);
  assert.deepEqual(await store.history('card'), [first]);
  assert.equal(JSON.stringify([...blobs.values.values()]).includes('"amount":99'), false);
  assert.equal(JSON.stringify([...blobs.values.values()]).includes('"amount":88'), false);
  await store.repair(); await store.append(first); await store.append(limited);
  assert.deepEqual(await store.latest(), []);
  await assert.rejects(store.append({...limited, offer: {...limited.offer, amount: 100}}), ObservationConflict);
});
test('expiry after interrupted publication records a watermark before deleting the orphan', async () => {
  let current = new Date('2026-10-11T12:20:00.000Z');
  const {blobs, store} = setup(() => current), first = observation(), limited = observation({observation_id: 'orphan', observed_at: '2026-10-11T12:10:00.000Z',
    source_policy: {public_display_allowed: true, history_allowed: true, expires_at: '2026-10-11T12:30:00.000Z'}});
  await store.append(first); blobs.conflicts = 6;
  await assert.rejects(store.append(limited));
  current = new Date(NOW); await store.purgeExpired(); await store.repair();
  assert.deepEqual(await store.latest(), []);
});
test('superseded no-history quotes disappear; public endpoints omit private/expired prices', async () => {
  const {blobs, store} = setup(), first = observation({access: 'authenticated_api', source_policy: {public_display_allowed: true, history_allowed: false, expires_at: null}});
  await store.append(first);
  const latest = observation({observation_id: 'private', observed_at: '2026-10-11T12:30:00.000Z', access: 'authenticated_api', source_policy: {public_display_allowed: false, history_allowed: false, expires_at: null}});
  await store.append(latest);
  assert.equal([...blobs.values.keys()].filter(key => key.startsWith('transient/')).length, 1);
  const options = {store, deviceIds: new Set(['card']), now: () => new Date(NOW)};
  const response = (await handlePriceRequest(new Request('https://example.org/api/v1/prices'), options))!;
  assert.deepEqual((await response.json()).observations, []);
  const history = (await handlePriceRequest(new Request('https://example.org/api/v1/prices/history?device_id=card'), options))!;
  assert.deepEqual((await history.json()).observations, []);
});
test('preview and read-only contexts cannot append, repair or purge; invalid inputs fail closed', async () => {
  const {blobs, store} = setup();
  for (const context of [undefined, 'deploy-preview', 'branch-deploy']) {
    const preview = new BlobPriceStore(blobs, {context});
    await assert.rejects(preview.append(observation()), /production/);
    await assert.rejects(preview.repair(), /production/);
    await assert.rejects(preview.purgeExpired(), /production/);
  }
  assert.equal(blobs.values.size, 0);
  await assert.rejects(store.append(observation({observed_at: '2026-10-12'})), /future/);
  await assert.rejects(store.append(observation({offer: {...observation().offer, notes: 'x'.repeat(65537)}})), /size/);
  await assert.rejects(store.append(observation({access: 'licensed_feed'})), /policy/);
  assert.equal(blobs.values.size, 0);
});
test('public history reads one cached window of100 while retaining every immutable observation', async () => {
  const {blobs, store} = setup();
  const values = Array.from({length: 110}, (_, i) => observation({observation_id: `sample:${i}`, observed_at: new Date(Date.parse('2026-10-11T12:00:00Z') + i * 1000).toISOString()}));
  await store.appendBatch(values);
  const lists = blobs.lists, gets = blobs.gets;
  assert.deepEqual(await store.history('card'), values.slice(-100));
  assert.equal(blobs.lists, lists);
  assert.equal(blobs.gets - gets, 1);
  assert.equal([...blobs.values.keys()].filter(key => key.startsWith('history/')).length, 110);
  const response = (await handlePriceRequest(new Request('https://example.org/api/v1/prices/history?device_id=card'), {store, deviceIds: new Set(['card']), now: () => new Date(NOW)}))!;
  const body = await response.json();
  assert.deepEqual(body.history_window, {limit: 100, archive_retained: true});
  assert.equal(body.observations.length, 100);
});
test('an interrupted history projection repairs and identical retries do not duplicate the window', async () => {
  const {blobs, store} = setup(), value = observation();
  blobs.historyConflicts = 6;
  await assert.rejects(store.append(value), /history publication conflicted/);
  assert.deepEqual(await store.latest(), [value]);
  assert.deepEqual(await store.history('card'), []);
  await store.repair();
  assert.deepEqual(await store.history('card'), [value]);
  assert.equal(await store.append(value), false);
  assert.deepEqual(await store.history('card'), [value]);
});
test('history CAS merges a concurrent publication instead of losing committed observations', async () => {
  const {blobs, store} = setup(), first = observation();
  await store.append(first);
  const other = new BlobPriceStore(blobs, {context: 'production', now: () => new Date(NOW)});
  const middle = observation({observation_id: 'middle', observed_at: '2026-10-11T12:15:00.000Z'});
  const later = observation({observation_id: 'later', observed_at: '2026-10-11T12:30:00.000Z'});
  blobs.beforeHistory = async () => {await other.append(later);};
  await store.append(middle);
  assert.deepEqual(await store.history('card'), [first, middle, later]);
  assert.deepEqual(await store.latest(), [later]);
});
test('a refresh advances only the latest copy and leaves the permanent archive and history windows untouched', async () => {
  const {blobs, store} = setup(), first = observation();
  await store.append(first);
  const archive = () => [...blobs.values.keys()].filter(key => /^(history|event|history-window-v1)\//.test(key)).sort();
  const before = archive(), refreshed = observation({observation_id: 'refresh', observed_at: '2026-10-11T12:45:00.000Z'});
  assert.equal(await store.refreshBatch([refreshed]), 1);
  assert.deepEqual(await store.latest(), [refreshed]);
  assert.deepEqual(archive(), before);
  assert.deepEqual(await store.history('card'), [first]);
  await store.repair();
  assert.deepEqual(await store.latest(), [refreshed], 'repair only merges newer archive entries and never downgrades the latest copy');
  await assert.rejects(store.refreshBatch([observation({observation_id: 'x', offer_id: 'card:unknown', observed_at: '2026-10-11T12:50:00.000Z'})]), ObservationConflict);
  await assert.rejects(store.refreshBatch([observation({observation_id: 'y', observed_at: '2026-10-11T12:50:00.000Z', region: 'US'})]), ObservationConflict);
  await assert.rejects(store.refreshBatch([observation({observation_id: 'z', observed_at: '2026-10-12'})]), /future/);
  await assert.rejects(store.refreshBatch([observation({observation_id: 'r', observed_at: '2026-10-11T12:50:00.000Z', source_policy: {public_display_allowed: true, history_allowed: false, expires_at: null}})]), /permanent/);
  await assert.rejects(new BlobPriceStore(blobs, {context: 'deploy-preview'}).refreshBatch([refreshed]), /production/);
});
test('the rotation cursor is stored with compare-and-set and ignores malformed state', async () => {
  const {blobs, store} = setup();
  assert.equal(await store.readCursor(), null);
  const first = {schema_version: 1 as const, position: 7, updated_at: NOW};
  assert.equal(await store.writeCursor(first), true);
  assert.deepEqual(await store.readCursor(), first);
  assert.equal(await store.writeCursor({...first, position: 12}), true);
  assert.equal((await store.readCursor())!.position, 12);
  blobs.values.set('collector-cursor-v1', {value: {schema_version: 1, position: -1, updated_at: NOW}, etag: 'bad'});
  assert.equal(await store.readCursor(), null);
  await assert.rejects(new BlobPriceStore(blobs, {context: undefined}).writeCursor(first), /production/);
});
test('cleanup after a batch of permanent quotes does not read every device window', async () => {
  const {blobs, store} = setup();
  await store.appendBatch(Array.from({length: 40}, (_, i) => observation({observation_id: `o${i}`, offer_id: `d${i}:shop`, device_id: `d${i}`})));
  const gets = blobs.gets;
  await store.purgeExpired();
  assert.ok(blobs.gets - gets <= 4, `purge read ${blobs.gets - gets} blobs`);
  await store.appendBatch([observation({observation_id: 'again', offer_id: 'd1:shop', device_id: 'd1', observed_at: '2026-10-11T12:30:00.000Z'})]);
  assert.equal((await store.history('d1')).length, 2);
});
