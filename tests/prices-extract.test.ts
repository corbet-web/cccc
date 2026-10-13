import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {aja, blackmagic, clearclick, extraPages, iodata} from '../prices/brands.ts';
import {allMoney, jsonLdCandidates, labelledTextCandidates, metaCandidates, moneyAt, parseAmount, visibleText} from '../prices/extract.ts';
import {brandRelated, findListPrice, identifiesDevice, listIndicator, manufacturerHost, matchOnOwnSite, pageCandidates} from '../prices/listing.ts';
import type {DeviceRef} from '../prices/match.ts';
import {quoteEvidence} from '../prices/quote.ts';
import {validateIndicator} from '../src/indicators.ts';

const page = (url: string, body: string) => ({url, body});
const jsonld = (value: unknown) => `<html><head><script type="application/ld+json">${JSON.stringify(value)}</script></head><body></body></html>`;

test('amounts accept US and European separators and refuse ambiguous or fractional-cent text', () => {
  assert.equal(parseAmount('17,999'), 17999);
  assert.equal(parseAmount('1,299.00'), 1299);
  assert.equal(parseAmount('1.299,00'), 1299);
  assert.equal(parseAmount('129,90'), 129.9);
  assert.equal(parseAmount('2.999'), 2999);
  assert.equal(parseAmount('249.99'), 249.99);
  assert.equal(parseAmount('12 500'), 12500);
  assert.equal(parseAmount('3.5877'), null);
  assert.equal(parseAmount('0'), null);
  assert.equal(parseAmount('abc'), null);
});
test('price tokens carry their own currency; a bare dollar sign needs the caller to resolve it', () => {
  assert.deepEqual(moneyAt('US$ 495 plus tax', 'USD'), {amount: 495, currency: 'USD', end: 7});
  assert.equal(moneyAt('$495')?.currency, undefined);
  assert.equal(moneyAt('$495', 'USD')?.currency, 'USD');
  assert.equal(moneyAt('€ 1.299,00')?.currency, 'EUR');
  assert.equal(moneyAt('129,90 €')?.amount, 129.9);
  assert.equal(moneyAt('NT$ 3,200')?.currency, 'TWD');
  assert.equal(moneyAt('CHF 84')?.currency, 'CHF');
  assert.equal(moneyAt('3 Gbps'), null);
  assert.deepEqual(allMoney('$17,999 BRIDGE LIVE 12G-4, $20,519 BRIDGE LIVE 3G-8 US MSRP', 'USD').map(m => [m.amount, m.currency]), [[17999, 'USD'], [20519, 'USD']]);
  assert.deepEqual(allMoney('4x 12Gbps, 100 m, 3.5 mm'), []);
});
test('visible text drops scripts and markup and decodes entities', () => {
  assert.equal(visibleText('<p>Price&nbsp;<b>$&#49;99</b></p><script>var price="$5"</script><style>.x{}</style>'), 'Price $199');
});

const bm = `<div class="techspecs active" data-id="W-DLK-33"><div class="title-text"><h1>DeckLink Mini Recorder 4K</h1></div><p class="ts-price-value">  $235  </p></div>
<div class="techspecs" data-id="W-DLK-39"><div class="title-text"><h1>DeckLink Mini Recorder HD</h1></div><p class="ts-price-value">$149</p></div>
<div class="techspecs" data-id="W-X"><div class="title-text"><h1>No price model</h1></div><p class="ts-price-value"></p></div>
<div class="techspecs" data-id="W-Y"><h1>Odd</h1><p class="ts-price-value">$10 per month</p></div>`;
test('Blackmagic technical-specification blocks give one USD price per named model', () => {
  const found = blackmagic(page('https://www.blackmagicdesign.com/products/decklink/techspecs', bm));
  assert.deepEqual(found.map(c => [c.name, c.sku, c.amount, c.currency]), [['DeckLink Mini Recorder 4K', 'W-DLK-33', 235, 'USD'], ['DeckLink Mini Recorder HD', 'W-DLK-39', 149, 'USD']]);
});
const ajaPage = (msrp: string) => `<h2 class="h1">BRIDGE LIVE</h2><div class="pricing"><p class="msrp">${msrp}</p></div>`;
test('AJA MSRP paragraphs: one price for the family, a named price per model, and no per-unit or "from" prices', () => {
  const url = 'https://www.aja.com/products/bridge-live';
  assert.deepEqual(aja(page(url, ajaPage('$17,999 US MSRP*'))).map(c => [c.name, c.amount, c.region]), [['BRIDGE LIVE', 17999, 'US']]);
  assert.deepEqual(aja(page(url, ajaPage('$17,999 BRIDGE LIVE 12G-4, $20,519 BRIDGE LIVE 3G-8 US MSRP*'))).map(c => [c.name, c.amount]), [['BRIDGE LIVE 12G-4', 17999], ['BRIDGE LIVE 3G-8', 20519]]);
  assert.deepEqual(aja(page(url, ajaPage('$1,619 US MSRP per HD channel'))), []);
  assert.deepEqual(aja(page(url, ajaPage('From $499 US MSRP'))), []);
  assert.deepEqual(aja(page(url, '<h2 class="h1">X</h2><p>no price</p>')), []);
});
const iodataFixture = readFileSync(new URL('./fixtures/prices/iodata-hdrec.html', import.meta.url), 'utf8');
test('I-O DATA spec tables give one tax-included yen price per named model', () => {
  const url = 'https://www.iodata.jp/product/av/capture/gv-hdrec/';
  assert.deepEqual(iodata(page(url, iodataFixture)).map(c => [c.name, c.sku, c.amount, c.currency, c.region, c.tax, c.method]),
    [['GV-HDREC', '4957180123684', 20570, 'JPY', 'JP', 'included', 'html-text']]);
  assert.deepEqual(iodata(page(url, '<html><body><table><tr><td>GV-HDREC</td><td class="number">no price</td></tr></table></body></html>')), []);
  assert.deepEqual(iodata(page(url, iodataFixture.replace('￥20,570<br /><font size="1">（税抜￥18,700）</font>', '価格未定'))), []);
});
const clearclickFixture = readFileSync(new URL('./fixtures/prices/clearclick-hdbox.html', import.meta.url), 'utf8');
test('ClearClick names the product before the tagline and prices it from meta tags', () => {
  const url = 'https://www.clearclick.com/products/hd-capture-box';
  assert.deepEqual(clearclick(page(url, clearclickFixture)).map(c => [c.name, c.amount, c.currency, c.method]),
    [['HD Capture Box', 127, 'USD', 'meta']]);
  const edition = clearclickFixture.replace('HD Capture Box™ |', '4K HD Video Capture Box 2.0 (Second Generation) |').replace('127.00', '186.00');
  assert.deepEqual(clearclick(page(url, edition)).map(c => c.name), ['4K HD Video Capture Box 2.0 Second Generation']);
  const amp = clearclickFixture.replace('HD Capture Box™ | Capture HD Video From Gaming Systems &amp; HDMI Video Sources', 'VHS to DVD Kit For PC &amp; Mac | Convert Any Video Tape To Digital Format');
  assert.deepEqual(clearclick(page(url, amp)).map(c => c.name), ['VHS to DVD Kit For PC and Mac']);
  assert.deepEqual(clearclick(page(url, '<html><head></head><body><h1>No price here</h1></body></html>')), []);
});
const teradekFixture = readFileSync(new URL('./fixtures/prices/teradek-ace-750.html', import.meta.url), 'utf8');
test('Teradek overviews map to their canonical shop product page, which the strict matcher accepts', () => {
  assert.deepEqual(extraPages('https://teradek.com/pages/ace'), ['https://teradek.com/products/ace-750']);
  assert.deepEqual(extraPages('https://teradek.com/pages/rf-x'), ['https://teradek.com/products/rf-x']);
  assert.deepEqual(extraPages('https://teradek.com/pages/prism-jetpack'), ['https://teradek.com/products/prism-jetpack-bonded-video-system']);
  assert.deepEqual(extraPages('https://teradek.com/pages/bolt-6'), []);
  assert.deepEqual(extraPages('https://teradek.com/products/ace-750'), []);
  const device = {id: 'teradek-ace-750', brand: 'Teradek', model: 'Ace 750', manufacturer_url: 'https://teradek.com/pages/ace'};
  const peers = [device, {id: 'teradek-ace-micro', brand: 'Teradek', model: 'Ace Micro TX 10-2246'}];
  const found = findListPrice(device, peers, [page('https://teradek.com/products/ace-750', teradekFixture)]);
  assert.ok('candidate' in found && found.candidate.amount === 999 && found.candidate.currency === 'USD', JSON.stringify(found));
});
const elgatoFixture = readFileSync(new URL('./fixtures/prices/elgato-cam-link-pro.html', import.meta.url), 'utf8');
test('Elgato help-centre tech specs map to the matching shop product page, and only those', () => {
  const help = 'https://help.elgato.com/hc/en-us/articles/360059496591-Cam-Link-Pro-Technical-Specifications';
  assert.deepEqual(extraPages(help), ['https://www.elgato.com/us/en/p/cam-link-pro']);
  assert.deepEqual(extraPages('https://help.elgato.com/hc/en-us/articles/23710571317517-Elgato-Game-Capture-4K-Pro-Technical-Specifications'), ['https://www.elgato.com/us/en/p/game-capture-4k-pro']);
  assert.deepEqual(extraPages('https://help.elgato.com/hc/en-us/articles/360028241211-Compare-Elgato-Game-Capture-HD60-to-original-Elgato'), []);
  assert.deepEqual(extraPages('https://www.elgato.com/us/en/p/cam-link-pro'), []);
  const device = {id: 'elgato-cam-link-pro', brand: 'Elgato', model: 'Cam Link Pro', manufacturer_url: help};
  const peers = [device, {id: 'elgato-cam-link', brand: 'Elgato', model: 'Cam Link'}];
  const found = findListPrice(device, peers, [page('https://www.elgato.com/us/en/p/cam-link-pro', elgatoFixture)]);
  assert.ok('candidate' in found && found.candidate.amount === 299.99 && found.candidate.currency === 'USD', JSON.stringify(found));
  const sibling = findListPrice(peers[1], peers, [page('https://www.elgato.com/us/en/p/cam-link-pro', elgatoFixture)]);
  assert.ok('reason' in sibling, 'Cam Link Pro page must not price the base Cam Link');
});

const product = (changes: Record<string, unknown> = {}, offer: Record<string, unknown> = {}) => ({'@type': 'Product', name: 'Acme Grabber XC100', sku: 'XC100', brand: {'@type': 'Brand', name: 'Acme'},
  offers: {'@type': 'Offer', price: '149.00', priceCurrency: 'EUR', ...offer}, ...changes});
test('JSON-LD gives one exact price per product and ignores used goods and conflicting offers', () => {
  const url = 'https://acme.example/products/xc100';
  assert.deepEqual(jsonLdCandidates(page(url, jsonld(product()))).map(c => [c.amount, c.currency, c.sku, c.method]), [[149, 'EUR', 'XC100', 'json-ld']]);
  assert.deepEqual(jsonLdCandidates(page(url, jsonld(product({}, {itemCondition: 'https://schema.org/UsedCondition'})))), []);
  assert.deepEqual(jsonLdCandidates(page(url, jsonld(product({offers: [{'@type': 'Offer', price: '10', priceCurrency: 'EUR'}, {'@type': 'Offer', price: '20', priceCurrency: 'EUR'}]})))), []);
  assert.equal(jsonLdCandidates(page(url, jsonld(product({offers: [{'@type': 'Offer', price: '10', priceCurrency: 'EUR'}, {'@type': 'Offer', price: '10', priceCurrency: 'EUR'}]})))).length, 1);
  assert.deepEqual(jsonLdCandidates(page(url, jsonld(product({}, {price: '149', priceCurrency: 'euro'})))), []);
  assert.deepEqual(jsonLdCandidates(page(url, '<script type="application/ld+json">{broken</script>')), []);
  assert.deepEqual(jsonLdCandidates(page(url, jsonld(product({offers: {'@type': 'AggregateOffer', lowPrice: '249', highPrice: '1800', priceCurrency: 'USD'}})))), [], 'a price range is not one device price');
  assert.equal(jsonLdCandidates(page(url, jsonld(product({offers: {'@type': 'AggregateOffer', lowPrice: '249', highPrice: '249', priceCurrency: 'USD'}})))).length, 1);
  assert.equal(jsonLdCandidates(page(url, jsonld(product({}, {price: undefined, priceSpecification: {price: '5.00', priceCurrency: 'USD', valueAddedTaxIncluded: false}})))).at(0)?.tax, 'excluded');
});
test('meta price tags give a price only with a currency', () => {
  const html = (amount: string, currency: string) => `<html><head><title>Acme XC100</title><meta property="product:price:amount" content="${amount}"><meta property="product:price:currency" content="${currency}"></head></html>`;
  assert.deepEqual(metaCandidates(page('https://acme.example/xc100', html('60.00', 'USD'))).map(c => [c.amount, c.currency, c.method]), [[60, 'USD', 'meta']]);
  assert.deepEqual(metaCandidates(page('https://acme.example/xc100', html('60.00', ''))), []);
});
test('labelled text prices need exactly one distinct figure per currency and never guess a dollar', () => {
  const body = (text: string) => `<html><head><title>Acme XC100</title></head><body><h1>Acme XC100</h1><p>${text}</p></body></html>`;
  const one = labelledTextCandidates(page('https://acme.com/xc100', body('MSRP: $249.99. Ships worldwide.')));
  assert.deepEqual(one.map(c => [c.amount, c.currency]), [[249.99, 'USD']]);
  assert.deepEqual(labelledTextCandidates(page('https://acme.com/xc100', body('MSRP $249.99, now only $199.99'))), []);
  assert.equal(labelledTextCandidates(page('https://acme.com/xc100', body('Price: $249.99 CAD'))).length, 0);
  assert.equal(labelledTextCandidates(page('https://acme.de/xc100', body('Price: $249.99'))).length, 0);
  assert.deepEqual(labelledTextCandidates(page('https://acme.de/xc100', body('Preis: Price 129,90 €'))).map(c => [c.amount, c.currency]), [[129.9, 'EUR']]);
  assert.deepEqual(labelledTextCandidates(page('https://acme.com/xc100', body('Free shipping over $50'))), []);
});

const peers: DeviceRef[] = [
  {id: 'aja-ki-pro-go2', brand: 'AJA Video Systems', model: 'Ki Pro GO2'}, {id: 'aja-ki-pro-go', brand: 'AJA Video Systems', model: 'Ki Pro GO'},
  {id: 'aja-udc', brand: 'AJA Video Systems', model: 'UDC'}, {id: 'bm-mini-hd', brand: 'Blackmagic Design', model: 'DeckLink Mini Recorder HD'},
  {id: 'bm-mini-4k', brand: 'Blackmagic Design', model: 'DeckLink Mini Recorder 4K'}, {id: 'lcsc-chip', brand: 'Lontium', model: 'LT6911C'},
];
const byId = (id: string) => peers.find(device => device.id === id)!;
test('manufacturer hosts are brand-named domains or the recorded site, never a distributor', () => {
  assert.equal(brandRelated('AJA Video Systems', 'www.aja.com'), true);
  assert.equal(brandRelated('Blackmagic Design', 'www.blackmagicdesign.com'), true);
  assert.equal(brandRelated('ClonerAlliance', 'cloner-alliance.com'), true);
  assert.equal(brandRelated('AJA Video Systems', 'www.bhphotovideo.com'), false);
  const lontium = {...byId('lcsc-chip'), manufacturer_url: 'https://www.lcsc.com/product-detail/C2149630.html'};
  assert.equal(manufacturerHost(lontium, 'https://www.lcsc.com/product-detail/C2149630.html'), false);
  assert.equal(manufacturerHost({...lontium, manufacturer_url: 'https://www.szuray.com/x'}, 'https://www.szuray.com/y'), true);
  assert.equal(manufacturerHost({...lontium, manufacturer_url: 'https://www.amazon.com/dp/B0'}, 'https://www.amazon.com/dp/B0'), false);
});
test('a list price needs the exact model; family pages and sibling models make no statement', () => {
  const url = 'https://www.blackmagicdesign.com/products/decklink/techspecs', pages = [page(url, bm)];
  const hd = findListPrice({...byId('bm-mini-hd'), manufacturer_url: url}, peers, pages);
  assert.ok('candidate' in hd && hd.candidate.amount === 149);
  const fourK = findListPrice({...byId('bm-mini-4k'), manufacturer_url: url}, peers, pages);
  assert.ok('candidate' in fourK && fourK.candidate.amount === 235);
  const absent = findListPrice({id: 'bm-ultra', brand: 'Blackmagic Design', model: 'DeckLink Ultra', manufacturer_url: url}, peers, pages);
  assert.ok('reason' in absent && absent.reason === 'model-not-evidenced');
  const ambiguous = findListPrice(byId('aja-ki-pro-go2'), peers, [page('https://www.aja.com/a', ajaPage('$1 US MSRP').replace('BRIDGE LIVE', 'Ki Pro GO2')), page('https://www.aja.com/b', ajaPage('$2 US MSRP').replace('BRIDGE LIVE', 'Ki Pro GO2'))]);
  assert.ok('reason' in ambiguous && ambiguous.reason === 'conflicting-prices');
  const generic = findListPrice({...byId('aja-udc'), manufacturer_url: 'https://www.aja.com/x'}, peers, [page('https://www.aja.com/x', ajaPage('$989 US MSRP').replace('BRIDGE LIVE', 'UDC'))]);
  assert.ok('reason' in generic && generic.reason === 'model-too-generic');
});
test('the recorded manufacturer site vouches for the brand when the domain does not carry it', () => {
  const device = {...byId('aja-ki-pro-go2'), brand: 'Acme Video Systems', manufacturer_url: 'https://www.acme-av.example/products/ki-pro-go2'};
  const html = jsonld(product({name: 'Ki Pro GO2', sku: 'KIPRO-GO2', brand: undefined}, {price: '5330.00', priceCurrency: 'USD'}));
  const found = findListPrice(device, [device], [page('https://www.acme-av.example/products/ki-pro-go2', html)]);
  assert.ok('candidate' in found, JSON.stringify(found));
  const indicator = listIndicator(device, found as Exclude<typeof found, {reason: string}>, '2026-10-12');
  validateIndicator(indicator, 0, '2026-10-12');
  assert.deepEqual([indicator.kind, indicator.amount, indicator.currency, indicator.method, indicator.observed_at, indicator.source_url], ['list', 5330, 'USD', 'json-ld', '2026-10-12', 'https://www.acme-av.example/products/ki-pro-go2']);
  const elsewhere = findListPrice(device, [device], [page('https://shop.example/products/ki-pro-go2', html)]);
  assert.ok('reason' in elsewhere && elsewhere.reason === 'brand-not-evidenced');
  assert.equal(pageCandidates(page('https://www.acme-av.example/p', '<p>nothing</p>')).length, 0);
});

test('quote evidence needs dealer or quote wording, not a generic contact link', () => {
  const cases: [string, string | null][] = [
    ['<a>Where to Buy</a>', 'Where to Buy'], ['<p>Request a quote today</p>', 'Request a quote'], ['<p>Please contact our sales team for pricing.</p>', 'contact our sales team'],
    ['<p>Find a Reseller near you</p>', 'Find a Reseller'], ['<button>Inquiry Now</button>', 'Inquiry Now'], ['<p>Price on request</p>', 'Price on request'],
    ['<footer><a>Contact us</a> <a>Support</a></footer>', null], ['<ul><li>Home</li><li>Inquiry</li><li>Contact Us</li></ul>', 'Inquiry'], ['<p>Frequently asked inquiry about warranty</p>', null], ['<a>Talk To Sales</a>', 'Talk To Sales'],
    ['<a>Find a Channel</a>', 'Find a Channel'], ['<a>Purchase form</a>', 'Purchase form'], ['<a>Distributor &amp; Reseller</a>', 'Distributor & Reseller'], ['<p>Mail sales@haivision.com or call</p>', 'sales@haivision.com'], ['<p>Mail info@example.com</p>', null], ['<p>Buy now</p><p>Add to cart</p>', null], ['<script>var s="where to buy"</script>', null],
  ];
  for (const [html, expected] of cases) assert.equal(quoteEvidence(html)?.phrase ?? null, expected, html);
});
test('a page identifies a device by title, by named model text, or as the recorded product page', () => {
  const device = {...byId('aja-ki-pro-go2'), manufacturer_url: 'https://www.aja.com/products/ki-pro-go2'};
  const titled = identifiesDevice(device, peers, page('https://www.aja.com/products/ki-pro-go2', '<html><head><title>Ki Pro GO2</title></head><body><h1>Ki Pro GO2</h1></body></html>'));
  assert.equal(titled?.level, 'title');
  const family = identifiesDevice(device, peers, page('https://www.aja.com/products/ki-pro', '<html><head><title>Ki Pro family</title></head><body><h1>Ki Pro</h1><p>Compare the Ki Pro GO2 and Ki Pro Ultra.</p></body></html>'));
  assert.equal(family?.level, 'text');
  const recorded = identifiesDevice({...device, model: 'UDC', id: 'x'}, peers, page('https://www.aja.com/products/ki-pro-go2', '<html><head><title>Something</title></head><body><h1>Converters</h1></body></html>'));
  assert.equal(recorded?.level, 'recorded');
  assert.equal(identifiesDevice({...device, manufacturer_url: 'https://www.aja.com/'}, peers, page('https://www.aja.com/', '<html><body><h1>AJA</h1></body></html>')), null);
});

test('a bare part number is named by the product SKU on the manufacturer site, and only there', () => {
  const parts: DeviceRef[] = [{id: 'io-ghdmdpf', brand: 'IOGEAR', model: 'GHDMDPF'}, {id: 'io-ghdmdpfb', brand: 'IOGEAR', model: 'GHDMDPFB'}, {id: 'io-dup-a', brand: 'IOGEAR', model: 'GDUP'}, {id: 'io-dup-b', brand: 'IOGEAR', model: 'GDUP'}];
  const candidate = {name: 'HDMI to DisplayPort Adapter', sku: 'GHDMDPF', amount: 29.95, currency: 'USD', method: 'json-ld'};
  const own = 'https://www.iogear.com/product/ghdmdpf';
  assert.ok(matchOnOwnSite(parts[0], parts, own, candidate).ok);
  assert.equal(matchOnOwnSite(parts[1], parts, own, candidate).ok, false, 'the sibling SKU is another device');
  assert.equal(matchOnOwnSite(parts[0], parts, 'https://shop.example/ghdmdpf', candidate).ok, false, 'retailers do not vouch for a bare part number');
  assert.equal(matchOnOwnSite(parts[2], parts, 'https://www.iogear.com/product/gdup', {...candidate, sku: 'GDUP'}).ok, false, 'twin models stay ambiguous');
});
