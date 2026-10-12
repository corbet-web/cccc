import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {batchQuota} from '../prices/batch.ts';
import {affiliateLink, collectPrices, heartbeatDue, materialKey, merchantObservation, robotsAllows, withAffiliate, wooAPIURL, wooObservation, type CursorState} from '../prices/collect.ts';
import {DISABLED_AFFILIATE, MERCHANT_SOURCES, MERCHANTS, rotationOrder, validateAffiliate, type MerchantSource} from '../prices/sources.ts';
import {ObservationConflict} from '../prices/store.ts';
import type {PriceObservation} from '../src/prices.ts';
const NOW = new Date('2026-10-11T13:00:00.000Z');
const ORIGINAL = ['acasis-ac2584', 'avermedia-gc575-us', 'zowietek-zowiebox-pro'].map(id => MERCHANT_SOURCES.find(source => source.id === id)!);
const fixtures = ['acasis', 'avermedia', 'zowietek'].map(name => readFileSync(new URL(`./fixtures/prices/${name}.html`, import.meta.url), 'utf8'));
test('public HTML observations bind exact SKU, product/selected variant, native currency and merchant stock', () => {
  const values = ORIGINAL.map((source, index) => merchantObservation(source, fixtures[index], NOW));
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
  const source = ORIGINAL[1], html = fixtures[1];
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
  assert.throws(() => merchantObservation(ORIGINAL[2], fixtures[2].replace('"399"', '"499"'), NOW), /Contradictory/);
  assert.throws(() => merchantObservation(ORIGINAL[0], fixtures[0].replace('2027-10-11', '2026-10-10'), NOW), /expired/);
});
const noRobots = (input: RequestInfo | URL) => String(input).endsWith('/robots.txt') ? new Response('', {status: 404}) : null;
function memoryStore(overrides: Record<string, unknown> = {}) {
  const writes: PriceObservation[][] = [], refreshes: PriceObservation[][] = [], cursors: CursorState[] = []; let purges = 0, cursor: CursorState | null = null;
  return {writes, refreshes, cursors, get purges() {return purges;}, store: {
    async appendBatch(values: PriceObservation[]) {writes.push(values); return values.length;}, async purgeExpired() {purges++; return 0;},
    async readCursor() {return cursor;}, async writeCursor(value: CursorState) {cursors.push(value); cursor = value; return true;},
    ...overrides}};
}
/** Synthetic JSON-LD listing for a generated source: SKU, no variant, native price keyed to the SKU. */
function listing(source: MerchantSource, price = 10): string {
  return `<script type="application/ld+json">${JSON.stringify({'@type': 'Product', name: source.sku, sku: source.sku, url: source.url,
    offers: {'@type': 'Offer', price: String(price), priceCurrency: source.currency, availability: 'https://schema.org/InStock'}})}</script>`;
}
function synthetic(count: number): MerchantSource[] {
  return Array.from({length: count}, (_, index) => ({id: `s${String(index).padStart(3, '0')}`, device_id: `device-${index}`, seller: 'Shop', url: `https://shop${index % 7}.example.org/p/${index}`,
    method: 'json-ld' as const, sku: `SKU-${index}`, currency: 'EUR', discovered_at: '2026-10-12', evidence: 'test'}));
}
const options = (sources: MerchantSource[], extra: Record<string, unknown> = {}) => ({context: 'production', enabled: true, sources, now: () => NOW, hostGapMs: 0, sleep: async () => {},
  deviceIds: new Set(sources.map(s => s.device_id)), ...extra});
test('collector publishes successes after partial source failure without manufacturing unavailable records', async () => {
  const memory = memoryStore(), urls: string[] = [];
  const result = await collectPrices({...options([...ORIGINAL]), store: memory.store,
    fetcher: async (input, init) => {
      const url = String(input); urls.push(url);
      assert.equal(init?.redirect, 'error'); assert.ok(init?.signal);
      assert.equal((init?.headers as Record<string, string>)['User-Agent'], 'cccc-price-collector/1.0 (+https://cccc.corbet.ch)');
      if (url.endsWith('/robots.txt')) return new Response('', {status: 404});
      const index = ORIGINAL.findIndex(s => s.url === url);
      return new Response(index === 1 ? 'Temporarily unavailable' : fixtures[index], {status: index === 1 ? 503 : 200, headers: {'content-type': 'text/html; charset=utf-8'}});
    },
  });
  assert.deepEqual(result, {skipped: false, collected: 2, created: 2, failed: ['avermedia-gc575-us'], attempted: 3, total: 3, refreshed: 0, cursor: 0});
  assert.deepEqual(memory.writes[0].map(o => o.device_id), [ORIGINAL[0].device_id, ORIGINAL[2].device_id]);
  assert.equal(urls.some(url => url.includes('cart.js') || url.endsWith('.js')), false);
  assert.equal(memory.purges, 0);
});
test('preview/disabled collection performs no network or writes', async () => {
  for (const settings of [{context: 'deploy-preview', enabled: true}, {context: 'production', enabled: false}, {context: undefined, enabled: true}]) {
    const result = await collectPrices({...settings, deviceIds: new Set(),
      store: {async appendBatch() {throw new Error('Unexpected write');}, async purgeExpired() {throw new Error('Unexpected purge');}},
      fetcher: async () => {throw new Error('Unexpected network');}});
    assert.deepEqual(result, {skipped: true, collected: 0, created: 0, failed: []});
  }
});
test('unknown devices, non-HTML, oversized pages, aborted HTTP and robots refusals produce no quotes', async () => {
  for (const failure of ['unknown', 'json', 'oversized', 'abort', 'robots', 'robots-error']) {
    const memory = memoryStore();
    const result = await collectPrices({...options([ORIGINAL[0]], {deviceIds: new Set(failure === 'unknown' ? [] : [ORIGINAL[0].device_id])}), store: memory.store,
      fetcher: async input => {
        if (failure === 'unknown') throw new Error('Unknown device must not be fetched');
        if (String(input).endsWith('/robots.txt')) return failure === 'robots' ? new Response('User-agent: *\nDisallow: /products/', {status: 200}) : failure === 'robots-error' ? new Response('', {status: 503}) : new Response('', {status: 404});
        if (failure === 'robots' || failure === 'robots-error') throw new Error('Disallowed page must not be fetched');
        if (failure === 'abort') throw new DOMException('Aborted', 'AbortError');
        return new Response(failure === 'oversized' ? 'x'.repeat(2 * 1024 * 1024 + 1) : '{}', {headers: {'content-type': failure === 'json' ? 'application/json' : 'text/html'}});
      }});
    assert.equal(result.collected, 0); assert.equal(memory.purges, 1); assert.deepEqual(result.failed, [ORIGINAL[0].id]); assert.equal(memory.writes.length, 0);
  }
});
test('robots.txt evaluation honours our token, wildcards, anchors and longest match', () => {
  assert.equal(robotsAllows('', '/anything'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /', '/p'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /\n\nUser-agent: cccc-price-collector\nAllow: /', '/p'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /shop/\nAllow: /shop/public/', '/shop/public/x'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /shop/\nAllow: /shop/public/', '/shop/private'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*?variant=', '/p?variant=1'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*.json$', '/a.json'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*.json$', '/a.json5'), true);
  assert.equal(robotsAllows('User-agent: a\nUser-agent: *\nDisallow: /x # comment', '/x/y'), false);
});
test('the rotation order spreads every host evenly and is stable', () => {
  const sources = [...synthetic(21), ...synthetic(3).map((s, i) => ({...s, id: `big${i}`, url: `https://big.example.org/${i}`}))];
  const order = rotationOrder(sources);
  assert.deepEqual(order.map(s => s.id), rotationOrder([...sources].reverse()).map(s => s.id));
  assert.equal(order.length, 24);
  const hosts = order.slice(0, 8).map(s => new URL(s.url).host);
  assert.equal(new Set(hosts).size, 8);
});
test('hourly windows rotate through the whole list, wrap, and persist the cursor', async () => {
  const sources = synthetic(30), memory = memoryStore(), seen: string[] = [];
  const fetcher = async (input: RequestInfo | URL) => {
    const url = String(input), robots = noRobots(input); if (robots) return robots;
    seen.push(url); const source = sources.find(s => s.url === url)!;
    return new Response(listing(source), {headers: {'content-type': 'text/html'}});
  };
  const results = [];
  for (let run = 0; run < 11; run++) results.push(await collectPrices({...options(sources, {fetcher}), store: memory.store}));
  const order = rotationOrder(sources);
  assert.deepEqual(results.map(r => r.attempted), Array(11).fill(3));
  assert.deepEqual(memory.cursors.map(c => c.position), Array.from({length: 11}, (_, i) => (i + 1) * 3));
  assert.deepEqual(results.map(r => r.cursor), Array.from({length: 11}, (_, i) => ((i + 1) * 3) % 30));
  assert.deepEqual(seen.slice(0, 3), order.slice(0, 3).map(s => s.url));
  assert.deepEqual(seen.slice(27, 33), [...order.slice(27, 30), ...order.slice(0, 3)].map(s => s.url));
  assert.equal(new Set(seen.slice(0, 30)).size, 30);
  assert.equal(memory.writes.length, 11);
});
test('a list change cannot strand the cursor and a large list still refreshes within a day', async () => {
  const sources = synthetic(40), memory = memoryStore();
  await memory.store.writeCursor({schema_version: 1, position: 10_000, updated_at: NOW.toISOString()});
  const result = await collectPrices({...options(sources, {fetcher: async (input: RequestInfo | URL) => noRobots(input) ?? new Response(listing(sources.find(s => s.url === String(input))!), {headers: {'content-type': 'text/html'}})}), store: memory.store});
  assert.equal(result.attempted, 4); assert.equal(result.cursor, (10_000 + 4) % 40);
  // Hourly quota is ceil(total / 12): every source is attempted twice a day when each run's budget allows it.
  assert.deepEqual([0, 1, 3, 30, 100, 1000, 3000].map(total => batchQuota(total)), [0, 1, 3, 3, 9, 84, 250]);
  for (const total of [30, 100, 1000, 3000]) assert.ok(batchQuota(total) * 24 >= total * 2);
});
test('the time budget stops new sources, finishes in-flight ones and advances the cursor only over attempted sources', async () => {
  const sources = synthetic(120), memory = memoryStore(); let fake = 0;
  const fetcher = async (input: RequestInfo | URL) => {
    fake += 1000; const robots = noRobots(input); if (robots) return robots;
    return new Response(listing(sources.find(s => s.url === String(input))!), {headers: {'content-type': 'text/html'}});
  };
  const result = await collectPrices({...options(sources, {fetcher, clock: () => fake, dispatchMs: 6000, concurrency: 1}), store: memory.store});
  // Each source on a new host costs a robots request and a page request (2 s); the third source ends at 6 s.
  assert.equal(result.attempted, 3); assert.equal(memory.cursors[0].position, 3); assert.equal(result.collected, 3);
  const second = await collectPrices({...options(sources, {fetcher, clock: () => fake, dispatchMs: 0, concurrency: 1}), store: memory.store});
  assert.equal(second.attempted, 0); assert.equal(memory.cursors[1].position, 3);
});
test('one request per host at a time and a minimum gap between requests to the same host', async () => {
  const sources = synthetic(14).map((s, i) => ({...s, url: `https://one.example.org/p/${i}`})), starts: number[] = []; let active = 0, peak = 0, fake = 0;
  const sleeps: number[] = [];
  const fetcher = async (input: RequestInfo | URL) => {
    const robots = noRobots(input); if (robots) return robots;
    active++; peak = Math.max(peak, active); starts.push(fake);
    await Promise.resolve(); active--;
    return new Response(listing(sources.find(s => s.url === String(input))!), {headers: {'content-type': 'text/html'}});
  };
  await collectPrices({...options(sources, {fetcher, hostGapMs: 1000, concurrency: 8, clock: () => fake, sleep: async (ms: number) => {sleeps.push(ms); fake += ms;}}), store: memoryStore().store});
  assert.equal(peak, 1); assert.ok(sleeps.length >= 1 && sleeps.every(ms => ms > 0 && ms <= 1000));
});
test('unchanged quotes only refresh the latest copy; changes and the weekly heartbeat are archived', async () => {
  const sources = synthetic(3), first = merchantObservation(sources[0], listing(sources[0]), new Date('2026-10-10T10:00:00.000Z'));
  const same = merchantObservation(sources[0], listing(sources[0]), NOW), changed = merchantObservation(sources[0], listing(sources[0], 11), NOW);
  assert.equal(materialKey(first), materialKey(same)); assert.notEqual(materialKey(first), materialKey(changed));
  const fetcherFor = (price: number) => async (input: RequestInfo | URL) => noRobots(input) ?? new Response(listing(sources.find(s => s.url === String(input))!, price), {headers: {'content-type': 'text/html'}});
  let day = new Date('2026-10-12T13:00:00.000Z');
  while (heartbeatDue(first.offer_id, day)) day = new Date(day.getTime() + 86400000);
  const run = async (price: number, at: Date) => {
    const memory = memoryStore({async latest() {return [first];}, async refreshBatch(values: PriceObservation[]) {memory.refreshes.push(values); return values.length;}});
    const result = await collectPrices({...options([sources[0]], {fetcher: fetcherFor(price), now: () => at}), store: memory.store});
    return {memory, result};
  };
  const unchanged = await run(10, day);
  assert.equal(unchanged.memory.refreshes[0].length, 1); assert.equal(unchanged.memory.writes.length, 0); assert.equal(unchanged.result.refreshed, 1); assert.equal(unchanged.memory.purges, 1);
  const priced = await run(11, day);
  assert.equal(priced.memory.writes[0].length, 1); assert.equal(priced.memory.refreshes.length, 0);
  let beat = day; while (!heartbeatDue(first.offer_id, beat)) beat = new Date(beat.getTime() + 86400000);
  const weekly = await run(10, beat);
  assert.equal(weekly.memory.writes.length, 1); assert.equal(weekly.memory.refreshes.length, 0);
});
test('an identity conflict in one listing does not stall the rest of the batch', async () => {
  const sources = synthetic(3), memory = memoryStore({async appendBatch(values: PriceObservation[]) {
    if (values.length > 1) throw new ObservationConflict('conflict');
    if (values[0].device_id === 'device-1') throw new ObservationConflict('conflict');
    memory.writes.push(values); return 1;
  }});
  const result = await collectPrices({...options(sources, {fetcher: async (input: RequestInfo | URL) => noRobots(input) ?? new Response(listing(sources.find(s => s.url === String(input))!), {headers: {'content-type': 'text/html'}})}), store: memory.store});
  assert.equal(result.created, 2); assert.equal(result.failed.length, 1); assert.equal(memory.cursors.length, 1);
});
const wooSource: MerchantSource = {id: 'acme-woo', device_id: 'acme-xc100', seller: 'Acme Shop', url: 'https://shop.acme.example/product/xc100/', method: 'woocommerce', sku: 'XC100', product_id: '77', currency: 'EUR', discovered_at: '2026-10-12', evidence: 'test'};
const wooProduct = (changes: Record<string, unknown> = {}, prices: Record<string, unknown> = {}) => ({id: 77, name: 'Acme XC100', slug: 'xc100', permalink: 'https://shop.acme.example/product/xc100/', sku: 'XC100', type: 'simple',
  is_purchasable: true, is_in_stock: true, is_on_backorder: false, prices: {price: '12950', regular_price: '12950', sale_price: '12950', currency_code: 'EUR', currency_minor_unit: 2, ...prices}, ...changes});
test('WooCommerce Store API sources bind product ID, permalink, SKU, currency and minor units', async () => {
  const observation = wooObservation(wooSource, wooProduct(), NOW);
  assert.equal(observation.offer.amount, 129.5); assert.equal(observation.offer.currency, 'EUR'); assert.equal(observation.availability, 'available');
  assert.equal(observation.offer_id, 'public:acme-woo:XC100:EUR'); assert.match(observation.offer.variant as string, /SKU XC100; product 77/);
  assert.equal(wooObservation(wooSource, wooProduct({is_in_stock: false}), NOW).availability, 'unavailable');
  assert.equal(wooObservation(wooSource, wooProduct({is_on_backorder: true}), NOW).availability, 'unknown');
  assert.equal(wooObservation({...wooSource, currency: 'JPY'}, wooProduct({}, {currency_code: 'JPY', currency_minor_unit: 0, price: '19800', regular_price: '19800', sale_price: '19800'}), NOW).offer.amount, 19800);
  for (const changed of [wooProduct({id: 78}), wooProduct({sku: 'OTHER'}), wooProduct({type: 'variable'}), wooProduct({permalink: 'https://shop.acme.example/product/other/'}), wooProduct({is_purchasable: false}),
      wooProduct({}, {currency_code: 'USD'}), wooProduct({}, {price: '12.95'}), wooProduct({}, {price: '100', regular_price: '200', sale_price: '300'}), wooProduct({is_in_stock: undefined}), null, []]) {
    assert.throws(() => wooObservation(wooSource, changed, NOW));
  }
  assert.equal(wooAPIURL(wooSource), 'https://shop.acme.example/wp-json/wc/store/v1/products/77');
  const memory = memoryStore(), urls: string[] = [];
  const result = await collectPrices({...options([wooSource]), store: memory.store, fetcher: async (input, init) => {
    const url = String(input); urls.push(url); if (url.endsWith('/robots.txt')) return new Response('', {status: 404});
    assert.equal((init?.headers as Record<string, string>).Accept, 'application/json');
    return Response.json(wooProduct(), {headers: {'content-type': 'application/json; charset=UTF-8'}});
  }});
  assert.equal(result.collected, 1); assert.deepEqual(urls, ['https://shop.acme.example/robots.txt', 'https://shop.acme.example/wp-json/wc/store/v1/products/77']);
});
test('live observations carry the storefront region and affiliate links stay inactive unless a slot is fully enabled', () => {
  const regional = ORIGINAL.map((source, index) => merchantObservation(source, fixtures[index], NOW));
  assert.equal(regional[1].region, 'US'); assert.equal(regional[0].region, undefined);
  assert.equal(Object.values(MERCHANTS).every(merchant => merchant.affiliate.enabled === false), true);
  assert.equal(regional.every(o => withAffiliate(o, MERCHANTS[new URL(o.merchant_url!).hostname]).affiliate === undefined), true);
  const enabled = {affiliate: {enabled: true, network: 'Example Network', template: 'https://track.example.org/go?u={url_encoded}&c=cccc', region: 'US', participation_verified_at: '2026-10-12'}};
  validateAffiliate('shop-us.avermedia.com', enabled.affiliate);
  const linked = withAffiliate(regional[1], enabled);
  assert.equal(linked.affiliate!.outbound_url, `https://track.example.org/go?u=${encodeURIComponent(regional[1].merchant_url!)}&c=cccc`);
  assert.equal(linked.offer.url, regional[1].offer.url); assert.equal(linked.merchant_url, regional[1].merchant_url);
  assert.equal(affiliateLink(DISABLED_AFFILIATE, 'https://x.example.org/'), null);
  for (const broken of [{...enabled.affiliate, template: 'https://track.example.org/go'}, {...enabled.affiliate, template: 'http://track.example.org/{url}'}, {...enabled.affiliate, network: null},
      {...enabled.affiliate, region: 'ZZ'}, {...enabled.affiliate, participation_verified_at: null}, {enabled: true}, {...DISABLED_AFFILIATE, extra: 1}]) assert.throws(() => validateAffiliate('h', broken));
});
test('duplicate Product nodes merge only when they agree, and bare schema.org availability names are understood', () => {
  const source = synthetic(1)[0], node = (price: string, availability = 'https://schema.org/InStock', extra: Record<string, unknown> = {}) => ({'@type': 'Product', sku: source.sku, url: source.url,
    offers: {'@type': 'Offer', price, priceCurrency: source.currency, availability, ...extra}});
  const page = (...nodes: unknown[]) => `<script type="application/ld+json">${JSON.stringify(nodes)}</script>`;
  assert.equal(merchantObservation(source, page(node('10.00'), node('10', 'http://schema.org/InStock', {priceValidUntil: '2027-01-01'})), NOW).offer.amount, 10);
  assert.throws(() => merchantObservation(source, page(node('10.00'), node('11.00')), NOW), /ambiguous/);
  assert.throws(() => merchantObservation(source, page(node('10.00'), node('10.00', 'https://schema.org/OutOfStock')), NOW), /ambiguous/);
  assert.throws(() => merchantObservation(source, page(node('10.00'), node('abc')), NOW), /ambiguous/);
  assert.equal(merchantObservation(source, page(node('10.00', 'OutOfStock')), NOW).availability, 'unavailable');
  assert.equal(merchantObservation(source, page(node('10.00', 'InStock')), NOW).availability, 'available');
  assert.equal(merchantObservation(source, page({...node('10.00'), offers: {'@type': 'Offer', price: '10.00', priceCurrency: source.currency}}), NOW).availability, 'unknown');
  assert.throws(() => merchantObservation(source, page(node('10.00', 'https://schema.org/PreOrder')), NOW), /Stock/);
});
