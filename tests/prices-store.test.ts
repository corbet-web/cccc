import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {PriceStore, ObservationConflict, type PriceDatabase} from '../prices/store.ts';
import {handlePriceRequest} from '../prices/handler.ts';
import {seedFromCatalogue} from '../prices/migrate.ts';
import {loadCatalogue} from '../src/core/load.ts';
import type {PriceObservation} from '../src/prices.ts';

function fixture(): PriceObservation {
  return {observation_id: 'one', offer_id: 'card:legacy:1', device_id: 'card', observed_at: '2026-10-11', origin: 'live', availability: 'available', offer: {seller: 'Shop', amount: 50, currency: 'USD', price_type: 'fixed', url: 'https://example.org/card', variant: 'exact', price_history: [{amount: 40, date: '2025-01-01'}]}};
}
function database(t: {after: (fn: () => void) => void}) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec(readFileSync(new URL('../prices/schema.sql', import.meta.url), 'utf8'));
  const adapter: PriceDatabase = {prepare(sql) {
    const statement = db.prepare(sql);
    let values: (string | number | null)[] = [];
    return {bind(...args) {values = args; return this;}, async run() {return {meta: {changes: Number(statement.run(...values).changes)}};},
      async all<T>() {return {results: statement.all(...values) as T[]};}};
  }};
  return {db, store: new PriceStore(adapter)};
}

test('SQLite keeps complete observations, rejects mutation and makes retries idempotent', async t => {
  const {db, store} = database(t), value = fixture();
  assert.equal(await store.append(value), true);
  assert.equal(await store.append({...value, offer: {price_history: value.offer.price_history, ...value.offer}}), false);
  assert.deepEqual(await store.history('card'), [value]);
  await assert.rejects(store.append({...value, offer: {...value.offer, amount: 90}}), ObservationConflict);
  assert.throws(() => db.exec("UPDATE price_observations SET observed_at='2020-01-01'"), /append-only/);
  assert.throws(() => db.exec('DELETE FROM price_observations'), /append-only/);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM price_observations').get()!.count, 1);
});

test('SQLite chooses the same latest live observation as the client and retains history', async t => {
  const {store} = database(t), first = fixture();
  await store.append(first);
  await store.append({...first, observation_id: 'later', observed_at: '2026-10-11T12:00:00.000Z', availability: 'unavailable'});
  await store.append({...first, observation_id: 'historic', observed_at: '2026-10-12', origin: 'historical'});
  await store.append({...first, observation_id: 'other', offer_id: 'card:other', offer: {...first.offer, currency: 'EUR'}});
  assert.deepEqual((await store.latest()).map(o => o.observation_id), ['later', 'other']);
  assert.equal((await store.history('card')).length, 4);
  assert.deepEqual(await store.history('missing'), []);
});

test('an offer identity cannot cross devices, sellers, currencies, variants, regions or merchant listings', async t => {
  const {store} = database(t), value = fixture();
  await store.append(value);
  for (const changed of [
    {...value, device_id: 'other'}, {...value, region: 'DE'}, {...value, merchant_url: 'https://example.org/other'},
    {...value, offer: {...value.offer, seller: 'Other'}}, {...value, offer: {...value.offer, currency: 'EUR'}},
    {...value, offer: {...value.offer, variant: 'Other'}},
  ]) await assert.rejects(store.append({...changed, observation_id: 'changed'}), ObservationConflict);
  assert.equal((await store.history('card')).length, 1);
});

test('writes require authentication, a known device, source evidence and bounded JSON', async t => {
  const {store} = database(t);
  const options = {store, writeToken: 'test-only-secret', deviceIds: new Set(['card']), now: () => new Date('2026-10-11T13:00:00.000Z')};
  const post = (body: unknown, token?: string) => new Request('https://example.org/api/v1/prices/observations', {
    method: 'POST', headers: {'content-type': 'application/json', ...(token ? {authorization: `Bearer ${token}`} : {})}, body: JSON.stringify(body),
  });
  assert.equal((await handlePriceRequest(post(fixture()), options))!.status, 401);
  assert.equal((await handlePriceRequest(post(fixture(), 'wrong'), options))!.status, 401);
  assert.equal((await handlePriceRequest(post({...fixture(), device_id: 'missing'}, options.writeToken), options))!.status, 422);
  assert.equal((await handlePriceRequest(post({...fixture(), observed_at: '2026-10-12'}, options.writeToken), options))!.status, 422);
  assert.equal((await handlePriceRequest(post({...fixture(), offer: {...fixture().offer, notes: 'x'.repeat(65537)}}, options.writeToken), options))!.status, 413);
  assert.equal((await handlePriceRequest(post(fixture(), options.writeToken), options))!.status, 201);
  assert.equal((await handlePriceRequest(post(fixture(), options.writeToken), options))!.status, 200);
  assert.equal((await handlePriceRequest(post({...fixture(), availability: 'unavailable'}, options.writeToken), options))!.status, 409);
  const response = (await handlePriceRequest(new Request('https://example.org/api/v1/prices'), options))!;
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const body = await response.text();
  assert.equal(body.includes(options.writeToken), false);
  assert.deepEqual(JSON.parse(body).observations, [fixture()]);
  assert.equal((await handlePriceRequest(new Request('https://example.org/api/v1/prices', {method: 'DELETE'}), options))!.status, 405);
  assert.equal((await handlePriceRequest(new Request('https://example.org/api/v1/prices/history'), options))!.status, 400);
  assert.equal(await handlePriceRequest(new Request('https://example.org/'), options), null);
});

test('unconfigured stores and write authentication fail closed', async t => {
  const {store} = database(t);
  const request = new Request('https://example.org/api/v1/prices');
  assert.equal((await handlePriceRequest(request, {deviceIds: new Set()}))!.status, 503);
  const post = new Request('https://example.org/api/v1/prices/observations', {method: 'POST', body: JSON.stringify(fixture())});
  assert.equal((await handlePriceRequest(post, {store, deviceIds: new Set(['card'])}))!.status, 503);
});

test('public reads enforce feed display, expiry and history policy without deleting stored evidence', async t => {
  const {store} = database(t), value = fixture();
  const options = {store, deviceIds: new Set(['card']), now: () => new Date('2026-10-11T13:00:00.000Z')};
  await store.append(value);
  const restricted: PriceObservation = {...value, observation_id: 'later', observed_at: '2026-10-11T12:00:00.000Z', access: 'licensed_feed',
    source_policy: {public_display_allowed: true, history_allowed: false, expires_at: '2026-10-11T12:30:00.000Z'}};
  await store.append(restricted);
  const latest = (await handlePriceRequest(new Request('https://example.org/api/v1/prices'), options))!;
  assert.deepEqual((await latest.json()).observations, []);
  const history = (await handlePriceRequest(new Request('https://example.org/api/v1/prices/history?device_id=card'), options))!;
  assert.deepEqual((await history.json()).observations, [value]);
  assert.deepEqual(await store.history('card'), [value, restricted]);
  const liveOptions = {...options, now: () => new Date('2026-10-11T12:15:00.000Z')};
  const fresh = (await handlePriceRequest(new Request('https://example.org/api/v1/prices'), liveOptions))!;
  const publicValue = structuredClone(restricted); delete publicValue.offer.price_history;
  assert.deepEqual((await fresh.json()).observations, [publicValue]);
  const lastSeconds = {...options, now: () => new Date('2026-10-11T12:29:40.000Z')};
  const shortCache = (await handlePriceRequest(new Request('https://example.org/api/v1/prices'), lastSeconds))!;
  assert.equal(shortCache.headers.get('cache-control'), 'public, max-age=20');
  // The CDN copy never outlives the source policy: 20 seconds left means a 20 second shared lifetime and no stale window.
  assert.equal(shortCache.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=20, stale-while-revalidate=0');
  await store.append({...restricted, observation_id: 'private', observed_at: '2026-10-11T12:20:00.000Z', source_policy: {...restricted.source_policy!, public_display_allowed: false, expires_at: null}});
  const privateResponse = (await handlePriceRequest(new Request('https://example.org/api/v1/prices'), options))!;
  assert.deepEqual((await privateResponse.json()).observations, []);
  assert.equal((await store.history('card')).length, 3);
});

test('public reads are CDN-cacheable for 15 minutes plus a stale window, and errors never are', async t => {
  const {store} = database(t), options = {store, deviceIds: new Set(['card']), now: () => new Date('2026-10-11T13:00:00.000Z')};
  await store.append(fixture());
  const ok = (await handlePriceRequest(new Request('https://example.org/api/v1/prices'), options))!;
  assert.equal(ok.headers.get('cache-control'), 'public, max-age=60');
  assert.equal(ok.headers.get('netlify-cdn-cache-control'), 'public, s-maxage=900, stale-while-revalidate=3600');
  const unknown = (await handlePriceRequest(new Request('https://example.org/api/v1/prices/history?device_id=nope'), options))!;
  assert.equal(unknown.status, 400);
  assert.equal(unknown.headers.get('cache-control'), 'no-store');
  assert.equal(unknown.headers.get('netlify-cdn-cache-control'), 'no-store');
  const unconfigured = (await handlePriceRequest(new Request('https://example.org/api/v1/prices'), {deviceIds: new Set()}))!;
  assert.equal(unconfigured.headers.get('netlify-cdn-cache-control'), 'no-store');
});
test('migration retains every original offer unchanged and never invents live availability', async () => {
  const data = (await loadCatalogue('data')).data, before = JSON.stringify(data);
  const seed = seedFromCatalogue(data, '8331ec0');
  assert.equal(seed.observations.length, 107);
  const original = data.devices.flatMap(device => device.offers);
  assert.deepEqual(seed.observations.map(o => o.offer), original);
  assert.equal(new Set(seed.observations.map(o => o.offer_id)).size, 107);
  assert.equal(seed.observations.every(o => o.origin === 'historical' && o.availability === 'unknown' && o.observed_at === o.offer.checked_at), true);
  assert.equal(JSON.stringify(data), before);
  assert.deepEqual(seedFromCatalogue(data, '8331ec0'), seed);
});
test('a quote that expires during storage I/O is suppressed using the response-time clock', async () => {
  let now = new Date('2026-10-11T12:00:00.000Z');
  const value = {...fixture(), access: 'licensed_feed' as const,
    source_policy: {public_display_allowed: true, history_allowed: true, expires_at: '2026-10-11T12:00:01.000Z'}};
  const store = {async append() {return false;}, async history() {return [];}, async latest() {now = new Date('2026-10-11T12:00:02.000Z'); return [value];}};
  const response = (await handlePriceRequest(new Request('https://example.org/api/v1/prices'), {store, deviceIds: new Set(['card']), now: () => now}))!;
  assert.deepEqual((await response.json()).observations, []);
});
