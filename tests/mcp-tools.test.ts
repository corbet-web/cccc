import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {stringify} from 'yaml';
import {loadCatalogue} from '../src/core/load.ts';
import {createCatalogueTools} from '../src/core/tools.ts';
import type {PriceObservation, PriceSnapshot} from '../src/prices.ts';

test('shared tools exclude persistent-chat restricted quotes from reads, drafts and validation', async () => {
  const {data, provenance} = await loadCatalogue(resolve(import.meta.dirname, '../data'));
  const device = structuredClone(data.devices.find(record => record.id === 'ezcap-401')!);
  const observation: PriceObservation = {observation_id: 'restricted-test', offer_id: 'restricted-offer', device_id: device.id,
    observed_at: '2026-10-10', origin: 'live', availability: 'available', access: 'authenticated_api',
    source_policy: {public_display_allowed: true, history_allowed: false, expires_at: null},
    offer: {...device.offers[0], amount: 97654321, price_history: ['PRIVATE_HISTORY_MARKER']}};
  const pricedOffer = {...observation.offer, price_observation: observation};
  device.offers = [pricedOffer];
  const snapshot: PriceSnapshot = {schema_version: 1, generated_at: '2026-10-11T00:00:00Z', observations: [observation]};
  const fixture = {...data, devices: [device]};
  const tools = createCatalogueTools(fixture, provenance, {historySafe: true, now: () => Date.parse('2026-10-11T12:00:00Z'),
    readPrices: async () => snapshot});
  for (const [name, input] of [
    ['get_device', {device_id: device.id}], ['compare_devices', {device_ids: [device.id]}],
    ['search_devices', {query: '@'}], ['get_prices', {device_ids: [device.id]}],
    ['draft_contribution', {device}], ['validate_contribution', {yaml_text: stringify(device)}],
  ] as const) {
    const output = await tools.find(tool => tool.name === name)!.execute(input);
    assert.doesNotMatch(JSON.stringify(output), /97654321|PRIVATE_HISTORY_MARKER/, name);
  }
  assert.equal(device.offers[0].amount, 97654321);
  observation.source_policy!.history_allowed = true;
  observation.source_policy!.expires_at = '2030-01-01T00:00:00Z';
  const prices = await tools.find(tool => tool.name === 'get_prices')!.execute({device_ids: [device.id]});
  assert.deepEqual(prices.observations, []);
});

test('shared price fallback retains a permitted cached observation identity and evidence date', async () => {
  const {data, provenance} = await loadCatalogue(resolve(import.meta.dirname, '../data'));
  const device = structuredClone(data.devices.find(record => record.id === 'ezcap-401')!);
  const observation: PriceObservation = {observation_id: 'cached-evidence', offer_id: 'merchant:variant:USD', device_id: device.id,
    observed_at: '2026-10-10', origin: 'live', availability: 'unknown', offer: {...device.offers[0]}};
  const pricedOffer = {...observation.offer, offer_id: observation.offer_id, price_observation: observation};
  device.offers = [pricedOffer];
  const tools = createCatalogueTools({...data, devices: [device]}, provenance, {readPrices: async () => {throw new Error('Service unavailable');}});
  const output = await tools.find(tool => tool.name === 'get_prices')!.execute({device_ids: [device.id]});
  assert.equal(output.price_service_available, false);
  assert.deepEqual(output.observations, [observation]);
});
