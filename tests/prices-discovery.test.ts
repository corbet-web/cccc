import assert from 'node:assert/strict';
import {test} from 'node:test';
import {candidateURLs} from '../prices/candidates.ts';
import {Crawler, Skip, forbiddenHost} from '../prices/crawl.ts';
import {discoverListing, sourceId, type DiscoveryEnv, type Outcome} from '../prices/discovery.ts';
import {inferRegion, isCode, matchDevice, normalize, tokens, type DeviceRef} from '../prices/match.ts';
import {merchantObservation} from '../prices/collect.ts';

const NOW = new Date('2026-10-12T10:00:00.000Z');
const devices: DeviceRef[] = [
  {id: 'acme-xc100', brand: 'Acme', model: 'Grabber XC100'}, {id: 'acme-xc100-plus', brand: 'Acme', model: 'Grabber XC100 Plus'},
  {id: 'acme-xc100-copy', brand: 'Acme', model: 'XC100 Grabber'}, {id: 'acme-xc200', brand: 'Acme', model: 'Grabber XC200'},
  {id: 'acme-cam-link', brand: 'Acme', model: 'Cam Link 4K'}, {id: 'acme-hdmi-box', brand: 'Acme', model: 'HDMI Box'},
  {id: 'acme-pro', brand: 'Acme', model: 'Pro'}, {id: 'other-xc100', brand: 'Other Brand', model: 'XC100'},
];
const byId = (id: string) => devices.find(device => device.id === id)!;
function jsonld(products: unknown[]): string {return `<html><head><script type="application/ld+json">${JSON.stringify(products)}</script></head><body></body></html>`;}
const product = (changes: Record<string, unknown> = {}, offer: Record<string, unknown> = {}) => ({'@type': 'Product', name: 'Acme Grabber XC100 HDMI Capture Card', sku: 'XC100', brand: {'@type': 'Brand', name: 'Acme'},
  offers: {'@type': 'Offer', price: '149.00', priceCurrency: 'EUR', availability: 'https://schema.org/InStock', ...offer}, ...changes});
function environment(pages: Record<string, string> = {}): DiscoveryEnv & {requested: string[]} {
  const requested: string[] = [];
  return {requested, peers: device => devices.filter(other => normalize(other.brand) === normalize(device.brand)), now: () => NOW,
    async get(url) {requested.push(url); if (!(url in pages)) throw new Skip('http-404'); return {url, body: pages[url]};}};
}
const page = (url: string, body: string) => ({url, body});
const accepted = (outcome: Outcome) => {assert.ok('source' in outcome, JSON.stringify(outcome)); return outcome.source;};
const rejected = (outcome: Outcome) => {assert.ok('skip' in outcome, JSON.stringify(outcome)); return outcome.skip.reason;};

test('model codes are distinctive tokens, never resolutions or interface names', () => {
  for (const code of ['xc100', 'gc573', 'ac2584', 'st121hd20l', '2584']) assert.equal(isCode(code), true, code);
  for (const generic of ['4k', '4k60', '1080p', 'hdmi', 'hdmi2', 'usb3', '1080', '2160', 'pcie', 'live', '60hz', 'h265']) assert.equal(isCode(generic), false, generic);
  assert.deepEqual(tokens('Pro Capture HDMI 4K+ (LL) Ünïcode'), ['pro', 'capture', 'hdmi', '4k', 'll', 'unicode']);
});
test('brand and model evidence must both appear and the match must be the most specific catalogue device', () => {
  const host = 'www.example-shop.de';
  const ok = matchDevice(byId('acme-xc200'), devices, {name: 'Acme Grabber XC200 HDMI Capture Card', sku: 'XC200', brand: 'Acme', host});
  assert.ok(ok.ok && /model tokens grabber xc200 in product text; SKU\/MPN equals the model/.test(ok.evidence), JSON.stringify(ok));
  const reason = (device: string, candidate: Partial<Parameters<typeof matchDevice>[2]>) => {const m = matchDevice(byId(device), devices, {host, ...candidate}); return m.ok ? 'accepted' : m.reason;};
  assert.equal(reason('acme-xc100', {name: 'Grabber XC100 capture card'}), 'brand-not-evidenced');
  assert.equal(reason('acme-xc100', {name: 'Acme Grabber XC200', sku: 'XC200', brand: 'Acme'}), 'model-not-evidenced');
  assert.equal(reason('acme-xc100', {name: 'Acme Grabber XC100 Plus', sku: 'XC100P', brand: 'Acme'}), 'more-specific-device-matches');
  assert.equal(reason('acme-xc100-plus', {name: 'Acme Grabber XC100 Plus', brand: 'Acme'}), 'accepted');
  assert.equal(reason('acme-xc100', {name: 'Acme Grabber XC100', brand: 'Acme'}), 'ambiguous-duplicate-model');
  assert.equal(reason('acme-xc200', {name: 'Acme Grabber XC200', brand: 'Acme'}), 'accepted');
  assert.equal(reason('other-xc100', {name: 'Acme Grabber XC100', brand: 'Acme'}), 'brand-not-evidenced');
  assert.equal(reason('acme-pro', {name: 'Acme Pro', brand: 'Acme'}), 'model-too-generic');
  assert.equal(reason('acme-hdmi-box', {name: 'Acme HDMI Box', brand: 'Acme'}), 'accepted');
  assert.equal(reason('acme-hdmi-box', {name: 'Acme HDMI Box Pro 4K Switcher', brand: 'Acme'}), 'model-not-evidenced');
  assert.equal(reason('acme-cam-link', {name: 'Acme Cam Link 4K USB capture', brand: 'Acme'}), 'model-not-evidenced');
  assert.equal(reason('acme-cam-link', {name: 'Acme Cam Link 4K - USB capture', brand: 'Acme'}), 'accepted');
  assert.equal(reason('acme-cam-link', {name: 'Acme Cam 4K Link', brand: 'Acme'}), 'model-not-evidenced');
  assert.equal(reason('acme-xc200', {name: 'Acme Grabber XC200 Bundle with cable', brand: 'Acme'}), 'bundle-or-condition');
  assert.equal(reason('acme-xc200', {name: 'Acme Grabber XC200 (refurbished)', brand: 'Acme'}), 'bundle-or-condition');
  assert.equal(reason('acme-xc200', {name: 'Grabber XC200', brand: 'Other', host: 'www.acme.com'}), 'accepted');
});
test('country storefronts are inferred only from explicit evidence', () => {
  assert.deepEqual(inferRegion('https://shop-us.avermedia.com/products/x', 'USD'), {region: 'US', basis: 'country storefront subdomain shop-us'});
  assert.equal(inferRegion('https://www.startech.com/en-gb/audio-video-products/x', 'GBP')?.region, 'GB');
  assert.equal(inferRegion('https://www.startech.com/en-us/x', 'USD')?.region, 'US');
  assert.equal(inferRegion('https://www.shop.example.de/p', 'EUR')?.region, 'DE');
  assert.equal(inferRegion('https://www.shop.example.ch/p', 'CHF')?.region, 'CH');
  assert.equal(inferRegion('https://uk.example.com/p', 'GBP')?.region, 'GB');
  assert.equal(inferRegion('https://www.shop.example.de/p', 'USD'), null, 'a country-code domain quoting another currency makes no claim');
  assert.equal(inferRegion('https://www.example.com/p', 'USD'), null);
  assert.equal(inferRegion('https://www.example.tv/p', 'USD'), null);
  assert.equal(inferRegion('https://en.example.com/p', 'USD'), null);
  assert.equal(inferRegion('https://www.example.com/de/p', 'EUR'), null, 'a language path is not a country');
});
test('JSON-LD listings become sources only when the collector accepts them end to end', async () => {
  const url = 'https://www.acme-shop.de/produkt/xc200', body = jsonld([product({url})]);
  const source = accepted(await discoverListing(byId('acme-xc200'), page(url, jsonld([product({url, name: 'Acme Grabber XC200', sku: 'XC200'})])), environment()));
  assert.equal(source.method, 'json-ld'); assert.equal(source.sku, 'XC200'); assert.equal(source.currency, 'EUR');
  assert.equal(source.region, 'DE'); assert.match(source.region_basis!, /\.de/); assert.equal(source.discovered_at, '2026-10-12');
  assert.match(source.evidence, /brand Acme in product brand/); assert.equal(source.id, 'acme-xc200.acme-shop-de');
  assert.equal(merchantObservation(source, jsonld([product({url, name: 'Acme Grabber XC200', sku: 'XC200'})]), NOW).offer.amount, 149);
  // The same markup (an XC100 product on an XC200 page) identifies nothing: the catalogue holds a duplicate XC100 record.
  assert.equal(rejected(await discoverListing(byId('acme-xc100'), page(url, body), environment())), 'ambiguous-duplicate-model');
  assert.ok(await discoverListing(byId('other-xc100'), page(url, jsonld([product({url, name: 'Other Brand XC100', brand: 'Other Brand'})])), environment()));
});
test('ambiguous or incomplete JSON-LD is skipped with a reason, never guessed', async () => {
  const url = 'https://www.example.com/p/xc200', xc200 = (changes: Record<string, unknown> = {}, offer: Record<string, unknown> = {}) => product({url, name: 'Acme Grabber XC200', sku: 'XC200', ...changes}, offer);
  const reason = async (html: string, target = 'acme-xc200') => rejected(await discoverListing(byId(target), page(url, html), environment()));
  assert.ok('source' in await discoverListing(byId('acme-xc200'), page(url, jsonld([xc200(), xc200()])), environment()), 'identical duplicate nodes merge');
  assert.equal(await reason(jsonld([xc200(), xc200({}, {price: '150.00'})])), 'collector-rejected');
  assert.equal(await reason(jsonld([xc200(), xc200({sku: 'XC200B'})])), 'ambiguous-product-nodes');
  assert.equal(await reason(jsonld([xc200({sku: undefined})])), 'no-product-identifier');
  assert.equal(await reason(jsonld([xc200({offers: undefined})])), 'no-offer-markup');
  assert.equal(await reason(jsonld([xc200({}, {priceCurrency: undefined})])), 'no-currency-evidence');
  assert.equal(await reason(jsonld([xc200({offers: [{'@type': 'Offer', price: '1', priceCurrency: 'EUR'}, {'@type': 'Offer', price: '2', priceCurrency: 'USD'}]})])), 'no-currency-evidence');
  assert.equal(await reason(jsonld([xc200({offers: [{'@type': 'Offer', price: '1', priceCurrency: 'EUR', availability: 'https://schema.org/InStock'}, {'@type': 'Offer', price: '2', priceCurrency: 'EUR', availability: 'https://schema.org/InStock'}]})])), 'collector-rejected');
  assert.equal(await reason(jsonld([xc200({}, {price: '149.00-199.00'})])), 'collector-rejected');
  assert.equal(await reason(jsonld([xc200({}, {availability: 'https://schema.org/PreOrder'})])), 'collector-rejected');
  assert.equal(await reason(jsonld([xc200({}, {itemCondition: 'https://schema.org/UsedCondition'})])), 'collector-rejected');
  assert.equal(await reason(jsonld([xc200({url: 'https://www.example.com/p/other'})])), 'collector-rejected');
  assert.equal(await reason('<html><body>no markup</body></html>'), 'no-product-markup');
  assert.equal(await reason('<script type="application/ld+json">{broken</script>'), 'invalid-json-ld');
  assert.equal(await reason(jsonld([xc200({name: 'Acme Grabber XC200 Kit', sku: 'XC200-KIT'})])), 'bundle-or-condition');
  assert.ok('source' in await discoverListing(byId('acme-xc200'), page(url, jsonld([xc200({name: 'Acme Grabber XC200 Extender Kit'})])), environment()), 'a kit whose SKU is the catalogued model is the device');
  assert.ok('source' in await discoverListing(byId('acme-xc200'), page(url, jsonld([xc200({}, {availability: 'OutOfStock'})])), environment()), 'bare schema.org availability names are accepted');
  assert.equal(await reason(jsonld([xc200({brand: undefined, name: 'Grabber XC200'})])), 'brand-not-evidenced');
});
function shopifyPage(variants: number, extra = ''): string {
  const url = 'https://store.acme-shop.com/products/grabber-xc200';
  const offers = Array.from({length: variants}, (_, index) => ({'@type': 'Offer', url: `${url}?variant=${100 + index}`, price: '99.00', priceCurrency: 'USD', availability: 'https://schema.org/InStock'}));
  return `<html><head><link href="https://cdn.shopify.com/s/x.css">${extra}<script type="application/ld+json">${JSON.stringify(product({'@type': 'Product', name: 'Acme Grabber XC200', sku: 'XC200', url, offers}))}</script></head></html>`;
}
const shopifyJSON = (variants: Record<string, unknown>[], handle = 'grabber-xc200') => JSON.stringify({id: 555, title: 'Acme Grabber XC200', handle, vendor: 'Acme', variants});
const variantPage = (id: number, price = '99.00') => `<script type="application/ld+json">${JSON.stringify(product({name: 'Acme Grabber XC200', sku: 'XC200', url: 'https://store.acme-shop.com/products/grabber-xc200',
  offers: [{'@type': 'Offer', url: `https://store.acme-shop.com/products/grabber-xc200?variant=${id}`, price, priceCurrency: 'USD', availability: 'https://schema.org/InStock'}]}))}</script>`;
test('Shopify listings need an exact variant from product JSON confirmed by the collector parser', async () => {
  const url = 'https://store.acme-shop.com/products/grabber-xc200', json = `${url}.js`;
  const single = shopifyJSON([{id: 100, title: 'Default Title', sku: 'XC200', price: 9900, available: true}]);
  const env = environment({[json]: single, [`${url}?variant=100`]: variantPage(100)});
  const source = accepted(await discoverListing(byId('acme-xc200'), page(url, shopifyPage(1)), env));
  assert.equal(source.method, 'shopify'); assert.equal(source.url, `${url}?variant=100`); assert.equal(source.product_id, '555'); assert.equal(source.variant_id, '100'); assert.equal(source.sku, 'XC200');
  assert.equal(source.currency, 'USD'); assert.equal(source.region, undefined); assert.match(source.evidence, /the only variant 100/);
  // Several variants: only the bare device is chosen, by a SKU that equals the model code.
  const several = shopifyJSON([{id: 100, title: 'XC200', sku: 'XC200', price: 9900}, {id: 101, title: 'XC200 with cable', sku: 'XC200-CABLE', price: 11900}]);
  const chosen = accepted(await discoverListing(byId('acme-xc200'), page(url, shopifyPage(2)), environment({[json]: several, [`${url}?variant=100`]: variantPage(100)})));
  assert.equal(chosen.variant_id, '100'); assert.match(chosen.evidence, /SKU equals the model code/);
  const reason = async (env: DiscoveryEnv, html = shopifyPage(1)) => rejected(await discoverListing(byId('acme-xc200'), page(url, html), env));
  const ambiguous = shopifyJSON([{id: 100, title: 'XC200 black', sku: 'XC200-B', price: 9900}, {id: 101, title: 'XC200 white', sku: 'XC200-W', price: 9900}]);
  assert.equal(await reason(environment({[json]: ambiguous}), shopifyPage(2)), 'ambiguous-variants');
  assert.equal(await reason(environment({[json]: shopifyJSON([{id: 100, title: 'Red', sku: 'A', price: 1}, {id: 101, title: 'Blue', sku: 'B', price: 1}])}), shopifyPage(2)), 'ambiguous-variants');
  // Without product JSON (blocked by robots.txt or absent) the page's own single offer pins the variant, if the variant page confirms it.
  const noJSON = accepted(await discoverListing(byId('acme-xc200'), page(url, shopifyPage(1)), environment({[`${url}?variant=100`]: variantPage(100)})));
  assert.equal(noJSON.method, 'json-ld'); assert.equal(noJSON.variant_id, '100'); assert.equal(noJSON.url, `${url}?variant=100`); assert.equal(noJSON.sku, 'XC200');
  assert.equal(await reason(environment({})), 'collector-rejected');
  assert.equal(await reason(environment({}), shopifyPage(2)), 'collector-rejected');
  assert.equal(await reason(environment({[json]: shopifyJSON([], 'grabber-xc200')})), 'shopify-no-variants');
  assert.equal(await reason(environment({[json]: shopifyJSON([{id: 100, price: 9900}], 'another-handle')})), 'shopify-json-unexpected');
  assert.equal(await reason(environment({[json]: single})), 'variant-page-unavailable');
  assert.equal(await reason(environment({[json]: single, [`${url}?variant=100`]: variantPage(100, '89.00')})), 'price-disagrees-with-product-json');
  assert.equal(await reason(environment({[json]: single, [`${url}?variant=100`]: variantPage(999)})), 'collector-rejected');
  assert.equal(await reason(environment({[json]: single}), shopifyPage(1).replace('"priceCurrency":"USD",', '')), 'no-currency-evidence');
});
test('WooCommerce Store API products are used only when unique, simple and verified by the collector parser', async () => {
  const url = 'https://shop.acme.example/product/grabber-xc200/', api = 'https://shop.acme.example/wp-json/wc/store/v1/products';
  const wooHTML = '<html><head><link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/x.css"></head><body class="woocommerce"></body></html>';
  const item = (changes: Record<string, unknown> = {}) => ({id: 31, name: 'Acme Grabber XC200', slug: 'grabber-xc200', permalink: url, sku: 'XC200', type: 'simple', is_purchasable: true, is_in_stock: true, is_on_backorder: false,
    prices: {price: '9900', regular_price: '9900', sale_price: '9900', currency_code: 'GBP', currency_minor_unit: 2}, ...changes});
  const env = (list: unknown[], single: unknown = item()) => environment({[`${api}?slug=grabber-xc200`]: JSON.stringify(list), [`${api}/31`]: JSON.stringify(single)});
  const source = accepted(await discoverListing(byId('acme-xc200'), page(url, wooHTML), env([item()])));
  assert.equal(source.method, 'woocommerce'); assert.equal(source.product_id, '31'); assert.equal(source.currency, 'GBP'); assert.equal(source.url, url); assert.equal(source.sku, 'XC200');
  const reason = async (e: DiscoveryEnv, html = wooHTML) => rejected(await discoverListing(byId('acme-xc200'), page(url, html), e));
  assert.equal(await reason(env([item(), item({id: 32})])), 'woocommerce-no-unique-product');
  assert.equal(await reason(env([])), 'woocommerce-no-unique-product');
  assert.equal(await reason(environment({})), 'woocommerce-api-unavailable');
  assert.equal(await reason(env([item({name: 'Acme Grabber XC100', sku: 'XC100'})])), 'ambiguous-duplicate-model');
  assert.equal(await reason(env([item({type: 'variable'})], item({type: 'variable'}))), 'collector-rejected');
  assert.equal(await reason(env([item()], item({is_in_stock: 'maybe'}))), 'collector-rejected');
  assert.equal(await reason(env([item()]), '<html><body>plain page</body></html>'), 'no-product-markup');
});
test('sources get stable, collision-free IDs and candidate URLs exclude marketplaces and comparison sites', () => {
  assert.equal(sourceId('acme-xc200', 'https://www.Acme-Shop.de/p'), 'acme-xc200.acme-shop-de');
  assert.equal(sourceId('acme-xc200', 'https://www.Acme-Shop.de/p', '4711'), 'acme-xc200.acme-shop-de.4711');
  for (const host of ['www.amazon.com', 'amazon.de', 'www.ebay.co.uk', 'de.aliexpress.com', 'geizhals.eu', 'www.idealo.de', 'web.archive.org', 'pricerunner.com', 'www.newegg.com', 'www.bhphotovideo.com', 'www.adorama.com', 'www.galaxus.ch']) assert.equal(forbiddenHost(host), true, host);
  for (const host of ['www.startech.com', 'shop.acme.example', 'notamazon.example.org', 'amazonia.example']) assert.equal(forbiddenHost(host), false, host);
  const {urls, skips} = candidateURLs({id: 'x', brand: 'Acme', model: 'X1', manufacturer_url: 'https://www.acme.example/x1#specs',
    sources: [{kind: 'manufacturer', url: 'https://www.acme.example/x1'}, {kind: 'seller', url: 'https://www.amazon.com/dp/1'}, {kind: 'manual', url: 'https://www.acme.example/manual'}, {kind: 'seller', url: 'https://shop.example.org/manual.pdf'}],
    offers: [{url: 'https://store.example.org/x1'}, {url: 'ftp://nope'}, {}]});
  assert.deepEqual(urls, ['https://www.acme.example/x1', 'https://store.example.org/x1']);
  assert.deepEqual(skips.map(skip => skip.reason), ['excluded-host', 'not-a-product-page']);
});
test('the crawler obeys robots.txt, spaces requests per host, identifies itself and refuses forbidden hosts', async () => {
  const calls: {url: string; agent: string; at: number}[] = []; let fake = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input); calls.push({url, agent: (init?.headers as Record<string, string>)['User-Agent'], at: fake});
    if (url.endsWith('/robots.txt')) return new Response(url.includes('closed.example') ? 'User-agent: *\nDisallow: /' : url.includes('broken.example') ? '' : 'User-agent: *\nDisallow: /private/', {status: url.includes('broken.example') ? 503 : 200});
    if (url === 'https://open.example/old') return new Response(null, {status: 301, headers: {location: '/new'}});
    return new Response(url.includes('big') ? 'x'.repeat(100) : '<html>ok</html>', {headers: {'content-type': 'text/html'}});
  };
  const crawler = new Crawler({fetcher, gapMs: 1000, maxBytes: 50, clock: () => fake, sleep: async ms => {fake += ms;}});
  assert.equal((await crawler.get('https://open.example/a')).body, '<html>ok</html>');
  assert.equal((await crawler.get('https://open.example/old')).url, 'https://open.example/new');
  const reason = async (url: string) => {try {await crawler.get(url); return 'fetched';} catch (error) {return error instanceof Skip ? error.reason : 'unexpected';}};
  assert.equal(await reason('https://open.example/private/x'), 'robots-disallowed');
  assert.equal(await reason('https://closed.example/a'), 'robots-disallowed');
  assert.equal(await reason('https://broken.example/a'), 'robots-disallowed');
  assert.equal(await reason('https://www.amazon.com/dp/1'), 'excluded-host');
  assert.equal(await reason('https://geizhals.eu/x'), 'excluded-host');
  assert.equal(await reason('https://open.example/big'), 'too-large');
  assert.equal(calls.every(call => call.agent === 'cccc-price-collector/1.0 (+https://cccc.corbet.ch)'), true);
  const open = calls.filter(call => new URL(call.url).host === 'open.example');
  assert.equal(open.filter(call => call.url.endsWith('/robots.txt')).length, 1, 'robots.txt is fetched once per origin');
  for (let index = 1; index < open.length; index++) assert.ok(open[index].at - open[index - 1].at >= 1000, 'at most one request per second to one host');
  assert.equal(calls.some(call => call.url.includes('amazon') || call.url.includes('geizhals')), false);
});
