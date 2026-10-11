import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {collectPrices, merchantObservation} from '../prices/collect.ts';
import {MERCHANT_SOURCES} from '../prices/sources.ts';
import type {PriceObservation} from '../src/prices.ts';
const NOW = new Date('2026-10-11T13:00:00.000Z');
const fixtures = ['acasis', 'avermedia', 'zowietek'].map(name => readFileSync(new URL(`./fixtures/prices/${name}.html`, import.meta.url), 'utf8'));
test('public HTML observations bind exact SKU, product/selected variant, native currency and merchant stock', () => {
  const values = MERCHANT_SOURCES.map((source, index) => merchantObservation(source, fixtures[index], NOW));
  assert.deepEqual(values.map(o => o.offer.amount), [189, 199.99, 399]);
  assert.deepEqual(values.map(o => o.availability), ['unavailable', 'available', 'available']);
  assert.deepEqual(values.map(o => o.region), [undefined, 'US', undefined]);
  assert.deepEqual(values.map(o => o.offer.tax), ['Unspecified', 'Unspecified', 'Excluded']);
  assert.equal(values.every(o => o.origin === 'live' && o.observed_at === NOW.toISOString() && o.access === 'public' && !o.affiliate), true);
  assert.equal(values.every(o => o.offer.shipping === 'Destination eligibility and fees unverified'), true);
  assert.match(values[0].offer.variant as string, /43794572345573/);
  assert.equal(values[2].offer.merchant_price_valid_until, '2027-12-31');
  assert.equal(values[2].source_policy!.expires_at, null);
});
test('variant, SKU, currency, stock, URL, product ID and price ambiguity all fail closed', () => {
  const source = MERCHANT_SOURCES[1], html = fixtures[1];
  for (const changed of [
    html.replace('value="47369084469540"', 'value="999"'),
    html.replace('variant=47369084469540', 'variant=999'),
    html.replace('"sku":"GC575"', '"sku":"GC571"'),
    html.replace('"USD"', '"EUR"'),
    html.replace('schema.org/InStock', 'schema.org/PreOrder'),
    html.replace('"price":"199.99"', '"price":"199-299"'),
    html.replace('data-product-id="8847796044068"', 'data-product-id="other"'),
    html.replaceAll('shop-us.avermedia.com', 'different.example.org'),
    html.replace('"offers":[', '"offers":[{"@type":"Offer","price":"1.00","priceCurrency":"USD","availability":"http://schema.org/InStock","url":"https://shop-us.avermedia.com/products/avermedia-live-gamer-4k-2-1-gc575?variant=47369084469540"},'),
    html.replace('"price":"199.99"', '"price":null'),
    html.replace('"price":"199.99"', '"price":"199.\n99"'),
    html.replace('"priceCurrency":"USD"', '"priceCurrency":"U\nSD"'),
    html.replace('"price":"199.99"', '"price":"199.99",'),
  ]) assert.throws(() => merchantObservation(source, changed, NOW));
  assert.throws(() => merchantObservation(MERCHANT_SOURCES[2], fixtures[2].replace('"399"', '"499"'), NOW), /Contradictory/);
  assert.throws(() => merchantObservation(MERCHANT_SOURCES[0], fixtures[0].replace('2027-10-11', '2026-10-10'), NOW), /expired/);
});
test('collector publishes successes after partial source failure without manufacturing unavailable records', async () => {
  const writes: PriceObservation[][] = [], urls: string[] = [];
  const result = await collectPrices({context: 'production', enabled: true, deviceIds: new Set(MERCHANT_SOURCES.map(s => s.device_id)), now: () => NOW,
    store: {async appendBatch(values) {writes.push(values); return values.length;}, async purgeExpired() {throw new Error('Unexpected separate purge');}},
    fetcher: async (input, init) => {
      const url = String(input); urls.push(url);
      assert.equal(init?.redirect, 'error'); assert.ok(init?.signal);
      const index = MERCHANT_SOURCES.findIndex(s => s.url === url);
      return new Response(index === 1 ? 'Temporarily unavailable' : fixtures[index], {status: index === 1 ? 503 : 200, headers: {'content-type': 'text/html; charset=utf-8'}});
    },
  });
  assert.deepEqual(result, {skipped: false, collected: 2, created: 2, failed: ['avermedia-gc575-us']});
  assert.deepEqual(writes[0].map(o => o.device_id), [MERCHANT_SOURCES[0].device_id, MERCHANT_SOURCES[2].device_id]);
  assert.equal(urls.some(url => url.includes('cart.js') || url.endsWith('.js')), false);
});
test('preview/disabled collection performs no network or writes', async () => {
  for (const settings of [{context: 'deploy-preview', enabled: true}, {context: 'production', enabled: false}, {context: undefined, enabled: true}]) {
    const result = await collectPrices({...settings, deviceIds: new Set(),
      store: {async appendBatch() {throw new Error('Unexpected write');}, async purgeExpired() {throw new Error('Unexpected purge');}},
      fetcher: async () => {throw new Error('Unexpected network');}});
    assert.deepEqual(result, {skipped: true, collected: 0, created: 0, failed: []});
  }
});
test('unknown devices, non-HTML, oversized pages and aborted HTTP produce no quotes', async () => {
  for (const failure of ['unknown', 'json', 'oversized', 'abort']) {
    let purges = 0;
    const result = await collectPrices({context: 'production', enabled: true, sources: [MERCHANT_SOURCES[0]], now: () => NOW,
      deviceIds: new Set(failure === 'unknown' ? [] : [MERCHANT_SOURCES[0].device_id]),
      store: {async appendBatch() {throw new Error('Unexpected write');}, async purgeExpired() {purges++; return 0;}},
      fetcher: async () => {
        if (failure === 'unknown') throw new Error('Unknown device must not be fetched');
        if (failure === 'abort') throw new DOMException('Aborted', 'AbortError');
        return new Response(failure === 'oversized' ? 'x'.repeat(2 * 1024 * 1024 + 1) : '{}', {headers: {'content-type': failure === 'json' ? 'application/json' : 'text/html'}});
      }});
    assert.equal(result.collected, 0); assert.equal(purges, 1); assert.deepEqual(result.failed, [MERCHANT_SOURCES[0].id]);
  }
});
