import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ArchiveClient} from '../prices/archive.ts';
import type {CatalogueDevice} from '../prices/candidates.ts';
import {Skip} from '../prices/crawl.ts';
import {archiveURLs, establishIndicator, type LadderEnv} from '../prices/ladder.ts';
import type {DeviceRef} from '../prices/match.ts';
import {validateIndicator} from '../src/indicators.ts';

const TODAY = '2026-10-12';
const device: CatalogueDevice = {id: 'acme-xc100', brand: 'Acme', model: 'Grabber XC100', manufacturer_url: 'https://www.acme.example/products/xc100'};
const peers: DeviceRef[] = [device, {id: 'acme-xc200', brand: 'Acme', model: 'Grabber XC200'}];
const html = (title: string, body = '') => `<html><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
const priced = (price: string) => `<script type="application/ld+json">${JSON.stringify({'@type': 'Product', name: 'Acme Grabber XC100', sku: 'XC100', offers: {'@type': 'Offer', price, priceCurrency: 'EUR'}})}</script>`;
function env(pages: Record<string, string>, archive: ArchiveClient | null = null): LadderEnv & {requested: string[]} {
  const requested: string[] = [];
  return {requested, archive, today: TODAY, async get(url) {
    requested.push(url);
    if (!(url in pages)) throw new Skip('http-404');
    return {url, contentType: 'text/html; charset=utf-8', body: pages[url]};
  }};
}
const noArchive = () => new ArchiveClient({fetcher: async () => new Response('[]'), sleep: async () => {}});
const withCaptures = (stamp: string, body: string) => new ArchiveClient({sleep: async () => {}, fetcher: async input => {
  const url = String(input);
  return url.includes('/cdx/') ? new Response(JSON.stringify([['timestamp', 'original', 'statuscode', 'mimetype', 'digest'], [stamp, device.manufacturer_url, '200', 'text/html', 'A']])) : new Response(body, {headers: {'content-type': 'text/html'}});
}});

test('a price on the manufacturer page wins and is not looked up in the archive', async () => {
  const world = env({[device.manufacturer_url!]: html('Acme Grabber XC100', priced('149.00'))}, noArchive());
  const {indicator, how} = await establishIndicator(device, peers, world);
  validateIndicator(indicator, 0, TODAY);
  assert.deepEqual([indicator.kind, indicator.amount, indicator.currency, indicator.observed_at, indicator.source_url], ['list', 149, 'EUR', TODAY, device.manufacturer_url]);
  assert.deepEqual(how, ['list']);
});
test('without a list price the newest archived capture with a price is the indicator', async () => {
  const world = env({[device.manufacturer_url!]: html('Acme Grabber XC100', '<p>Where to buy</p>')}, withCaptures('20240615120000', html('Acme Grabber XC100', priced('129.00'))));
  const {indicator} = await establishIndicator(device, peers, world);
  validateIndicator(indicator, 0, TODAY);
  assert.deepEqual([indicator.kind, indicator.amount, indicator.captured_at, indicator.original_url], ['archived', 129, '2024-06-15', device.manufacturer_url]);
});
test('a page that names dealers but shows no price, with nothing archived, is a quote with its wording as evidence', async () => {
  const world = env({[device.manufacturer_url!]: html('Acme Grabber XC100', '<a href="/where">Where to buy</a>')}, noArchive());
  const {indicator, how} = await establishIndicator(device, peers, world);
  validateIndicator(indicator, 0, TODAY);
  assert.deepEqual([indicator.kind, indicator.evidence, indicator.source_url], ['quote', 'Page shows no price; offers "Where to buy"', device.manufacturer_url]);
  assert.match(how.join(), /quote \(title\)/);
  const contact = await establishIndicator(device, peers, env({[device.manufacturer_url!]: html('Acme Grabber XC100', '<p>Sales: sales@acme.example</p>')}, noArchive()));
  assert.equal(contact.indicator.evidence, 'Page shows no price; lists a sales contact (sales@acme.example)');
  const overview: CatalogueDevice = {...device, manufacturer_url: 'https://www.acme.example/grabbers'};
  const family = await establishIndicator(overview, peers, env({[overview.manufacturer_url!]: html('Acme grabbers', '<p>Models: Grabber XC100, Grabber XC200</p><a>Request a quote</a>')}, noArchive()));
  assert.equal(family.indicator.kind, 'quote');
  assert.match(family.indicator.notes ?? '', /Family or comparison page/);
});
test('nothing established is an unknown that says why', async () => {
  const reason = async (pages: Record<string, string>, record: CatalogueDevice = device, archive: ArchiveClient | null = noArchive()) => {
    const {indicator} = await establishIndicator(record, peers, env(pages, archive));
    validateIndicator(indicator, 0, TODAY);
    assert.equal(indicator.kind, 'unknown');
    return indicator.reason!;
  };
  assert.equal(await reason({}), 'Manufacturer page not retrievable (http-404); no archived price found');
  assert.equal(await reason({[device.manufacturer_url!]: html('Acme Grabber XC100', '<p>Specifications only.</p>')}), 'Manufacturer page shows no price and no dealer or quote wording; no archived price found');
  const homepage: CatalogueDevice = {...device, manufacturer_url: 'https://www.acme.example/'};
  assert.equal(await reason({[homepage.manufacturer_url!]: html('Something else', '<a>Where to buy</a>')}, homepage), 'Recorded manufacturer page does not identify this model; no archived price found');
  assert.equal(await reason({}, {id: 'x', brand: 'Acme', model: 'Grabber XC100'}), 'No manufacturer or shop page is recorded; no archived price found');
  assert.equal(await reason({[device.manufacturer_url!]: html('Acme Grabber XC100')}, device, null), 'Manufacturer page shows no price and no dealer or quote wording');
  const retailer: CatalogueDevice = {...device, manufacturer_url: 'https://www.lcsc.com/product-detail/C1.html'};
  assert.equal(await reason({[retailer.manufacturer_url!]: html('Acme Grabber XC100', priced('3.58'))}, retailer), 'Recorded pages are not on a manufacturer site; no archived price found');
});
test('a manufacturer shop is read through its listing pages', async () => {
  const card = (name: string, price: string, slug: string) => `<li class="product"><a class="woocommerce-LoopProduct-link" href="/product/${slug}/"><h2 class="woocommerce-loop-product__title">${name}</h2><span class="price"><span class="woocommerce-Price-amount amount"><bdi><span class="woocommerce-Price-currencySymbol">$</span>${price}</bdi></span></span></a></li>`;
  const shop = (cards: string, next = '') => `<html><body class="woocommerce-page"><ul class="products">${cards}</ul>${next}</body></html>`;
  const home = '<html><head><link rel="stylesheet" href="/wp-content/plugins/woocommerce/a.css"></head><body><h1>Acme</h1></body></html>';
  const record: CatalogueDevice = {id: 'acme-ninja-tx', brand: 'Acme', model: 'Ninja TX', manufacturer_url: 'https://www.acme.com/'};
  const world = env({'https://www.acme.com/': home,
    'https://www.acme.com/shop/': shop(card('Other Monitor', '499.00', 'other'), '<a class="page-numbers" href="https://www.acme.com/shop/page/2/">2</a>'),
    'https://www.acme.com/shop/page/2/': shop(card('Ninja TX – 5″ HDMI Monitor-Recorder', '999.00', 'ninja-tx') + card('Ninja TX GO – 5″ Monitor', '799.00', 'ninja-tx-go'))}, noArchive());
  const {indicator} = await establishIndicator(record, [record, {id: 'acme-ninja-tx-go', brand: 'Acme', model: 'Ninja TX GO'}], world);
  validateIndicator(indicator, 0, TODAY);
  assert.deepEqual([indicator.kind, indicator.amount, indicator.currency, indicator.source_url], ['list', 999, 'USD', 'https://www.acme.com/shop/page/2/']);
  assert.ok(world.requested.includes('https://www.acme.com/shop/') && world.requested.includes('https://www.acme.com/shop/page/2/'));
});
test('archive lookups use the record pages, recorded captures and unwrapped partial captures, never marketplaces or documents', () => {
  const record: CatalogueDevice = {id: 'x', brand: 'Acme', model: 'X', manufacturer_url: 'https://web.archive.org/web/20250304102233/https://www.acme.example/p/x', sources: [
    {url: 'https://web.archive.org/web/2024id_/https://www.acme.example/p/y', kind: 'manufacturer'}, {url: 'https://www.amazon.com/dp/B0', kind: 'seller'}, {url: 'https://www.acme.example/manual.pdf', kind: 'manufacturer'},
    {url: 'https://www.acme.example/', kind: 'manufacturer'}, {url: 'https://shop.example/acme-x#reviews', kind: 'seller'}, {url: 'https://forum.example/t/1', kind: 'forum'},
    {url: 'https://web.archive.org/web/20240101000000/https://www.ebay.com/itm/1', kind: 'seller'}], offers: [{url: 'https://www.acme.example/p/y'}]};
  assert.deepEqual(archiveURLs(record), ['https://web.archive.org/web/20250304102233/https://www.acme.example/p/x', 'https://www.acme.example/p/y', 'https://shop.example/acme-x']);
});
