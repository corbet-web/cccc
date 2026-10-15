import {loadCatalogue} from '../src/core/load.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaults, query, type State} from '../src/filters.ts';
import {groups, presets} from '../src/controls.ts';
import {buildIndex, entriesFromIndex, withDevices, type CatalogueIndex} from '../src/slim.ts';
import {type Dataset} from '../src/model.ts';
import {offersForCountry} from '../src/preferences.ts';
import {overlayPrices, PRICE_MAX_AGE_MS, type PriceObservation, type PriceSnapshot} from '../src/prices.ts';
import {handleRequest, QueryEngine, type QueryResponse} from '../src/query.ts';
import {createQueryClient, inlineTransport, workerTransport} from '../src/query-client.ts';

const data = (await loadCatalogue('data')).data as Dataset;
const indexJson = JSON.stringify(buildIndex(data, '0'.repeat(64)));
const index = JSON.parse(indexJson) as CatalogueIndex;
const slim = entriesFromIndex(index);
const ids = index.devices.map(record => record.id);

/** What the page showed before the worker: the plain query over the index entries with the price overlay and market applied. */
const pageEntries = (prices: PriceSnapshot | null, country: string | null) => withDevices(slim,
  overlayPrices(slim.map(entry => entry.device), prices, NOW, PRICE_MAX_AGE_MS).map(device => ({...device, offers: offersForCountry(device.offers, country)})));
const reference = (state: State, entries = pageEntries(null, null)) => query(entries, state).map(match => ({id: match.entry.device.id, possible: match.possible}));
const answer = (responses: QueryResponse[]) => {
  const result = responses.find(response => response.type === 'result');
  assert(result && result.type === 'result', JSON.stringify(responses));
  return result;
};
const shape = (result: ReturnType<typeof answer>) => result.order.map((position, row) => ({id: ids[position], possible: result.possible[row] === 1}));

const NOW = Date.parse('2026-10-14T02:00:00.000Z');
const states: [string, Partial<State>][] = [
  ['default', {}], ...presets.map(preset => [`preset ${preset.id}`, preset.changes] as [string, Partial<State>]),
  ...['name', 'capture', 'loop', 'encoding'].map(sort => [`sort ${sort}`, {sort}] as [string, Partial<State>]),
  ['search', {search: 'usb capture'}], ['quoted search', {search: '"elgato 4k"'}], ['search + sort', {search: 'elgato', sort: 'name', category: 'usb_capture'}],
  ['nothing', {search: 'zzz unlikely prose phrase'}],
  ['mode filters', {resolution: '2160', fps: '60', format: 'h265', path: 'local'}], ['unknown modes', {resolution: '2160', fps: '60', unknownModes: true}],
  ['loop', {passthrough: '60', unknownLoop: true}], ['matching loop', {matchingLoop: true, unknownLoop: true, resolution: '2160'}],
  ['price', {currency: 'USD', priceType: 'observed', minPrice: '5', maxPrice: '500'}], ['price sort', {currency: 'EUR', sort: 'price'}],
  ['no offer', {priceType: 'missing'}],
];

test('the worker protocol answers exactly what query() answers over the index, in order, with the possible flags', () => {
  const engine = new QueryEngine();
  const [ready] = handleRequest(engine, {type: 'load', index: indexJson});
  assert.equal(ready.type, 'ready');
  assert.equal(ready.type === 'ready' && ready.total, data.devices.length);
  const chips = groups(data.devices).flatMap(group => group.controls).find(control => control.key === 'chip')!.options!.map(([value]) => value).filter(Boolean);
  assert(ready.type === 'ready');
  assert.deepEqual(ready.chips, chips, 'the worker must retain chip choices from the index even though slim devices omit claims');
  assert(ready.chips.includes('MacroSilicon MS2130'));
  for (const [label, change] of states) {
    const state = {...defaults, ...change};
    const result = answer(handleRequest(engine, {type: 'query', seq: 7, state}));
    assert.equal(result.seq, 7);
    assert.deepEqual(shape(result), reference(state), label);
    assert.equal(result.possibleCount, reference(state).filter(row => row.possible).length, label);
    assert.equal(result.total, data.devices.length);
  }
});
test('every control value gives the same rows from the worker as from query()', () => {
  const engine = new QueryEngine(); handleRequest(engine, {type: 'load', index: indexJson});
  let checked = 0;
  for (const control of groups(data.devices).flatMap(group => group.controls)) {
    const values = control.type === 'check' ? [true] : control.type === 'number' ? ['40'] : (control.options ?? []).map(([value]) => value).filter(Boolean);
    for (const value of values) {
      const state = {...defaults, ...(control.type === 'number' ? {currency: 'USD'} : {}), [control.key]: value} as State;
      assert.deepEqual(shape(answer(handleRequest(engine, {type: 'query', seq: 1, state}))), reference(state), `${control.key}=${value}`);
      checked++;
    }
  }
  assert(checked > 80, `only ${checked} control states`);
});

const observation = (device_id: string, extra: Partial<PriceObservation> = {}, offer: Partial<PriceObservation['offer']> = {}): PriceObservation => ({
  observation_id: `${device_id}-live`, offer_id: `${device_id}:live:1`, device_id, observed_at: '2026-10-14T00:00:00.000Z', origin: 'live', availability: 'available',
  offer: {seller: 'Live shop', amount: 19.5, currency: 'CHF', price_type: 'fixed', url: 'https://example.org/live', ...offer}, source_url: 'https://example.org/live', ...extra,
});
const snapshot = (): PriceSnapshot => ({
  schema_version: 1, generated_at: '2026-10-14T01:00:00.000Z',
  observations: [observation(ids[0]), observation(ids[1], {region: 'CH'}), observation(ids[2], {region: 'US'}, {currency: 'USD', amount: 30})],
});

test('live prices and the market filter apply inside the worker exactly as the page applies them', () => {
  const engine = new QueryEngine(); handleRequest(engine, {type: 'load', index: indexJson});
  const prices = snapshot();
  const [choices] = handleRequest(engine, {type: 'prices', snapshot: prices, now: NOW, maxAgeMs: PRICE_MAX_AGE_MS});
  assert.equal(choices.type, 'choices');
  assert(choices.type === 'choices' && choices.currencies.includes('CHF'), 'a live currency joins the choices');
  assert(choices.type === 'choices' && choices.chips.includes('MacroSilicon MS2130'), 'price updates preserve chip choices');
  for (const country of [null, 'CH', 'US', 'DE']) {
    handleRequest(engine, {type: 'market', country});
    const entries = pageEntries(prices, country);
    for (const change of [{}, {currency: 'CHF'}, {currency: 'USD', sort: 'price'}, {currency: 'CHF', maxPrice: '20', priceType: 'observed'}] as Partial<State>[]) {
      const state = {...defaults, ...change};
      assert.deepEqual(shape(answer(handleRequest(engine, {type: 'query', seq: 2, state}))), reference(state, entries), `${country} ${JSON.stringify(change)}`);
    }
  }
  handleRequest(engine, {type: 'market', country: 'CH'});
  const withLive = answer(handleRequest(engine, {type: 'query', seq: 3, state: {...defaults, currency: 'CHF'}}));
  handleRequest(engine, {type: 'market', country: 'US'});
  const us = answer(handleRequest(engine, {type: 'query', seq: 4, state: {...defaults, currency: 'CHF'}}));
  assert(withLive.order.length > 0 && us.order.length < withLive.order.length, 'a CH-only market observation disappears for a US market');
});
test('an invalid price snapshot or index is reported, not thrown, and later queries still work', () => {
  const engine = new QueryEngine(); handleRequest(engine, {type: 'load', index: indexJson});
  const bad = handleRequest(engine, {type: 'prices', snapshot: {schema_version: 1, generated_at: 'x', observations: []} as PriceSnapshot, now: NOW, maxAgeMs: 1});
  assert.equal(bad[0].type, 'error');
  assert.equal(handleRequest(engine, {type: 'load', index: '{'})[0].type, 'error');
  const lost = handleRequest(engine, {type: 'query', seq: 9, state: defaults});
  assert.equal(lost[0].type === 'error' && lost[0].seq, 9);
});

test('the client resolves queries in order and answers superseded ones with null', async () => {
  const client = createQueryClient(inlineTransport());
  try {
    const ready = await client.load(indexJson);
    assert.equal(ready.total, data.devices.length);
    assert(ready.brands.includes('Elgato') && ready.currencies.length > 0);
    client.setMarket('CH');
    const first = client.query({...defaults, search: 'usb'}), second = client.query({...defaults, search: 'usb capture'});
    assert.equal(await first, null);
    const result = (await second)!;
    assert.deepEqual(result.order.map(position => ids[position]), reference({...defaults, search: 'usb capture'}, pageEntries(null, 'CH')).map(row => row.id));
    let choices: unknown = null; client.onChoices = value => {choices = value;};
    client.setPrices(snapshot(), NOW, PRICE_MAX_AGE_MS);
    await client.query(defaults);
    assert(choices && (choices as {currencies: string[]}).currencies.includes('CHF'));
  } finally {client.dispose();}
});

test('the real Web Worker module (query.worker.ts) answers like query()', async () => {
  const worker = new Worker(new URL('../src/query.worker.ts', import.meta.url), {type: 'module'});
  const client = createQueryClient(workerTransport(worker));
  try {
    const ready = await client.load(indexJson);
    assert.equal(ready.total, data.devices.length);
    for (const [label, change] of states.slice(0, 12)) {
      const state = {...defaults, ...change}, result = (await client.query(state))!;
      assert.deepEqual(result.order.map((position, row) => ({id: ids[position], possible: result.possible[row] === 1})), reference(state), label);
    }
  } finally {client.dispose();}
});
