import assert from 'node:assert/strict';
import {test} from 'node:test';
import {countryCode, countryOptions, defaultPreferences, fetchCountryHint, loadPreferences, savePreferences, resolvePreferences, offersForCountry} from '../src/preferences.ts';
import {money} from '../src/model.ts';
import type {Offer} from '../src/model.ts';

test('country and language resolve independently without guessing country from language', () => {
  assert.deepEqual(resolvePreferences(defaultPreferences, ['de-CH'], null), {country: null, language: 'de-CH'});
  assert.deepEqual(resolvePreferences({country: 'US', language: 'fr'}, ['de-CH'], 'CH'), {country: 'US', language: 'fr'});
  assert.deepEqual(resolvePreferences({country: 'all', language: 'auto'}, ['bad_locale', 'da-DK'], 'US'), {country: null, language: 'da-DK'});
  assert.deepEqual(resolvePreferences(defaultPreferences, [], 'XX'), {country: null, language: 'en'});
  assert.equal(countryCode('ch'), 'CH');
  assert.equal(countryCode('EU'), null);
  assert(countryOptions('de').some(option => option.value === 'CH' && option.label.includes('Schweiz')));
});

test('validated overrides persist and damaged or blocked storage does not break the page', () => {
  let value: string | null = null;
  const storage = {getItem: () => value, setItem: (_key: string, next: string) => {value = next;}};
  assert.equal(savePreferences(storage, {country: 'CH', language: 'de-CH'}), true);
  assert.deepEqual(loadPreferences(storage), {country: 'CH', language: 'de-CH'});
  for (const raw of ['{', JSON.stringify({version: 1, country: 'XX', language: 'de'}), JSON.stringify({version: 1, country: 'CH', language: 'invalid_locale'})]) {
    value = raw; assert.deepEqual(loadPreferences(storage), defaultPreferences);
  }
  const blocked = {getItem: () => {throw new Error('blocked');}, setItem: () => {throw new Error('blocked');}};
  assert.deepEqual(loadPreferences(blocked), defaultPreferences);
  assert.equal(savePreferences(blocked, defaultPreferences), false);
});

test('country preference uses only explicit market metadata and retains unknown regions', () => {
  const unknown = {seller: 'Unknown market', seller_country: 'US', currency: 'USD', amount: 5} satisfies Offer;
  const us = {...unknown, seller: 'US market', price_observation: {region: 'US'}};
  const ch = {...unknown, seller: 'Swiss market', price_observation: {region: 'CH'}};
  const broad = {...unknown, seller: 'Unmapped market', price_observation: {region: 'Europe'}};
  const offers = [unknown, us, ch, broad];
  assert.deepEqual(offersForCountry(offers, 'CH'), [unknown, ch, broad]);
  assert.deepEqual(offersForCountry(offers, null), offers);
  assert.equal(offers.length, 4);
  assert.equal(money({seller: 'Shop', amount: 1234.5, currency: 'USD'}, 'de-DE'), 'USD 1.234,50');
});

test('country hint is country-only, uncached, bounded and failure-safe', async () => {
  const fetcher = (async (_input, init) => {
    assert.equal(init?.cache, 'no-store');
    assert(init?.signal);
    return Response.json({country: 'CH', city: 'ignored'});
  }) as typeof fetch;
  assert.equal(await fetchCountryHint(fetcher), 'CH');
  assert.equal(await fetchCountryHint((async () => Response.json({country: 'XX'})) as typeof fetch), null);
  assert.equal(await fetchCountryHint((async () => new Response('unavailable', {status: 503})) as typeof fetch), null);
  assert.equal(await fetchCountryHint((async () => {throw new Error('offline');}) as typeof fetch), null);
});
