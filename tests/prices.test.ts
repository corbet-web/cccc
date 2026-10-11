import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fetchPrices, overlayPrices, publicObservation, validateObservation, validatePriceSnapshot, type PriceObservation, type PriceSnapshot} from '../src/prices.ts';
import type {Device} from '../src/model.ts';

const now = Date.parse('2026-10-11T12:00:00.000Z');
const age = 24 * 60 * 60 * 1000;
const card = {id: 'card', offers: [{seller: 'Shop', amount: 50, currency: 'USD', price_type: 'fixed', checked_at: '2026-10-10', url: 'https://example.org/card', variant: 'HDMI'}]} as unknown as Device;
function observation(overrides: Partial<PriceObservation> = {}): PriceObservation {
  return {observation_id: 'observation-1', offer_id: 'card:legacy:1', device_id: 'card', observed_at: '2026-10-11T11:00:00.000Z', origin: 'live', availability: 'available', offer: {...card.offers[0], amount: 70}, ...overrides};
}
function snapshot(observations: PriceObservation[]): PriceSnapshot {
  return {schema_version: 1, generated_at: '2026-10-11T12:00:00.000Z', observations};
}

test('live prices replace only the same offer without mutating specs or dropping variants', () => {
  const baseline = JSON.stringify(card);
  const other = observation({observation_id: 'observation-2', offer_id: 'card:other', offer: {...card.offers[0], currency: 'EUR', amount: 90, variant: 'SDI'}});
  const [result] = overlayPrices([card], snapshot([observation(), other]), now, age);
  assert.equal(JSON.stringify(card), baseline);
  assert.deepEqual(result.offers.map(o => [o.amount, o.currency, o.price_status]), [[70, 'USD', 'current'], [90, 'EUR', 'current']]);
  assert.equal((result.offers[1] as unknown as {variant: string}).variant, 'SDI');
});

test('newer unavailable observations do not revive an older available price', () => {
  const unavailable = observation({observation_id: 'observation-2', observed_at: '2026-10-11T11:30:00.000Z', availability: 'unavailable'});
  const [result] = overlayPrices([card], snapshot([unavailable, observation()]), now, age);
  assert.equal(result.offers.length, 1);
  assert.equal(result.offers[0].price_status, 'unavailable');
  assert.equal(result.offers[0].amount, null);
  assert.equal(result.offers[0].price_observation?.offer.amount, 70);
});

test('stale, historical and unavailable service states remain explicit', () => {
  const stale = observation({observed_at: '2026-10-09'});
  assert.equal(overlayPrices([card], snapshot([stale]), now, age)[0].offers[0].price_status, 'stale');
  const old = observation({origin: 'historical'});
  const historical = overlayPrices([card], snapshot([old]), now, age)[0].offers[0];
  assert.equal(historical.price_status, 'historical');
  assert.equal(historical.price_type, 'historic');
  assert.equal(historical.price_observation?.offer.price_type, 'fixed');
  const fallback = overlayPrices([card], null, now, age)[0].offers[0];
  assert.equal(fallback.price_status, 'historical');
  assert.equal(fallback.amount, 50);
});

test('historical imports never supersede live observations and ties are deterministic', () => {
  const historical = observation({observation_id: 'historical', origin: 'historical', observed_at: '2026-10-11T11:59:00.000Z', offer: {...card.offers[0], amount: 1}});
  const tied = observation({observation_id: 'observation-2', offer: {...card.offers[0], amount: 80}});
  const a = overlayPrices([card], snapshot([observation(), historical, tied]), now, age);
  const b = overlayPrices([card], snapshot([tied, historical, observation()]), now, age);
  assert.deepEqual(a, b);
  assert.equal(a[0].offers[0].amount, 80);
});

test('a fresh historic or unverified reference is never promoted into a current offer', () => {
  for (const price_type of ['historic', 'unverified']) {
    const [result] = overlayPrices([card], snapshot([observation({offer: {...card.offers[0], price_type}})]), now, age);
    assert.equal(result.offers[0].price_status, price_type === 'historic' ? 'historical' : 'unverified');
  }
});

test('missing amounts stay unknown and future observations do not appear current', () => {
  const quote = observation({offer: {...card.offers[0], amount: null, price_type: 'quote'}});
  assert.equal(overlayPrices([card], snapshot([quote]), now, age)[0].offers[0].price_status, 'unknown');
  const future = observation({observed_at: '2026-10-12'});
  assert.equal(overlayPrices([card], snapshot([future]), now, age)[0].offers[0].price_status, 'unknown');
});

test('validation rejects malformed dates, missing sources, invalid ranges and unsafe numbers', () => {
  assert.doesNotThrow(() => validateObservation(observation()));
  for (const value of [
    observation({observed_at: '2026-02-30'}), observation({observed_at: 'yesterday'}),
    observation({offer_id: ''}), observation({availability: 'maybe' as never}),
    observation({offer: {...card.offers[0], amount: Number.NaN}}),
    observation({offer: {...card.offers[0], amount: -1}}),
    observation({offer: {...card.offers[0], amount_max: 20}}),
    observation({offer: {...card.offers[0], url: 'javascript:alert(1)'}}),
    observation({offer: {...card.offers[0], currency: undefined}}),
    observation({offer: {...card.offers[0], extra: {value: Infinity}}} as never),
  ]) assert.throws(() => validateObservation(value));
  assert.throws(() => validatePriceSnapshot({...snapshot([]), schema_version: 2}));
  assert.throws(() => validatePriceSnapshot(snapshot([observation(), observation()])));
});

test('affiliate outbound links stay separate from evidence and require verification metadata', () => {
  const value = observation({source_url: 'https://example.org/evidence', merchant_url: 'https://example.org/card', region: 'DE', access: 'authenticated_api',
    source_policy: {public_display_allowed: true, history_allowed: true, expires_at: null}, affiliate: {
    outbound_url: 'https://example.org/approved-outbound', network: 'Fixture programme', region: 'DE', participation_verified_at: '2026-10-11',
  }});
  assert.doesNotThrow(() => validateObservation(value));
  assert.throws(() => validateObservation({...value, affiliate: {...value.affiliate, network: ''}}));
  const result = overlayPrices([card], snapshot([value]), now, age)[0].offers[0];
  assert.equal(result.url, 'https://example.org/card');
  assert.equal(result.price_observation?.source_url, 'https://example.org/evidence');
  assert.equal(result.price_observation?.affiliate?.outbound_url, 'https://example.org/approved-outbound');
});

test('public price reads validate payloads and treat network or service failures as unavailable', async () => {
  const valid = snapshot([observation()]);
  assert.deepEqual(await fetchPrices('/api/v1/prices', async () => Response.json(valid)), valid);
  for (const fetcher of [
    async () => Response.json(valid, {status: 503}),
    async () => Response.json({...valid, schema_version: 2}),
    async () => Response.json(snapshot([observation(), observation({observation_id: 'other', offer: {...card.offers[0], currency: 'EUR'}})])),
    async () => {throw new Error('Network unavailable');},
  ]) assert.equal(await fetchPrices('/api/v1/prices', fetcher), null);
});

test('licensed and authenticated feed observations require explicit public and history permissions', () => {
  for (const access of ['licensed_feed', 'authenticated_api'] as const) {
    assert.throws(() => validateObservation(observation({access})));
    assert.doesNotThrow(() => validateObservation(observation({access, source_policy: {public_display_allowed: false, history_allowed: false, expires_at: null}})));
  }
  for (const policy of [
    {public_display_allowed: true, history_allowed: true, expires_at: '2026-10-11'},
    {public_display_allowed: 'yes', history_allowed: true, expires_at: null},
    {public_display_allowed: true, history_allowed: true},
  ]) assert.throws(() => validateObservation(observation({source_policy: policy as never})));
});

test('public policy excludes expired or private observations and prevents cached price revival', () => {
  const expire = '2026-10-11T12:00:00.000Z';
  const restricted = observation({access: 'licensed_feed', source_policy: {public_display_allowed: true, history_allowed: false, expires_at: expire}});
  assert.equal(publicObservation(restricted, now - 1), true);
  assert.equal(publicObservation(restricted, now), false);
  assert.equal(publicObservation(restricted, now - 1, true), false);
  assert.equal(publicObservation({...restricted, origin: 'historical'}, now - 1), false);
  assert.equal(publicObservation({...restricted, offer: {...restricted.offer, price_type: 'historic'}}, now - 1), false);
  assert.equal(overlayPrices([card], snapshot([restricted]), now, age)[0].offers.length, 0);
  const privatePrice = {...restricted, source_policy: {...restricted.source_policy!, public_display_allowed: false, expires_at: null}};
  assert.equal(publicObservation(privatePrice, now), false);
  assert.equal(overlayPrices([card], snapshot([privatePrice]), now, age)[0].offers.length, 0);
  assert.equal(publicObservation(observation(), now, true), true);
  const embedded = {...restricted, offer: {...restricted.offer, price_history: [{amount: 10}]}};
  const publicOffer = overlayPrices([card], snapshot([embedded]), now - 1, age)[0].offers[0];
  assert.equal('price_history' in publicOffer.price_observation!.offer, false);
  assert.deepEqual(embedded.offer.price_history, [{amount: 10}]);
});
