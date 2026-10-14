import assert from 'node:assert/strict';
import {test} from 'node:test';
import {countryCode, countryOptions, defaultPreferences, detectCountryHint, loadPreferences, regionFromLanguages, resolveCountryHint, savePreferences, resolvePreferences, offersForCountry} from '../src/preferences.ts';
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

test('country hint resolves time zone first, then the language region, else unknown, without any network', async () => {
  const table: Record<string, string> = {'Europe/Zurich': 'CH', 'America/New_York': 'US'};
  const lookup = (zone: string) => table[zone] ?? null;
  assert.equal(resolveCountryHint({timeZone: 'Europe/Zurich', languages: ['en-US'], lookup}), 'CH');
  assert.equal(resolveCountryHint({timeZone: 'Europe/Zurich', languages: [], lookup}), 'CH');
  // Zones without a country (UTC, unknown names) fall back to the language region.
  assert.equal(resolveCountryHint({timeZone: 'UTC', languages: ['de-AT', 'en-US'], lookup}), 'AT');
  assert.equal(resolveCountryHint({timeZone: null, languages: ['fr'], lookup}), null, 'a bare language implies no market');
  assert.equal(resolveCountryHint({timeZone: 'Nowhere/Land', languages: ['bad_locale', 'ja', 'ja-JP'], lookup}), 'JP');
  // Neither source yields a country: unknown, which means no market filter.
  assert.equal(resolveCountryHint({timeZone: 'UTC', languages: [], lookup}), null);
  assert.equal(resolveCountryHint({timeZone: 'UTC', languages: ['bad_locale'], lookup}), null);
  // A lookup that throws or returns something that is not an ISO country never wins.
  assert.equal(resolveCountryHint({timeZone: 'x', languages: ['pt-BR'], lookup: () => {throw new Error('table missing');}}), 'BR');
  assert.equal(resolveCountryHint({timeZone: 'x', languages: [], lookup: () => 'XX'}), null);
  assert.equal(regionFromLanguages(['en-GB', 'de']), 'GB');
  assert.equal(regionFromLanguages(['en', 'de']), null);
});

test('the shipped time zone table maps real zones, and the detector never throws', async () => {
  assert.equal(await detectCountryHint('Europe/Zurich', ['en-US']), 'CH');
  assert.equal(await detectCountryHint('Asia/Kolkata', []), 'IN');
  assert.equal(await detectCountryHint('UTC', ['es-MX']), 'MX');
  assert.equal(await detectCountryHint(null, []), null);
});
