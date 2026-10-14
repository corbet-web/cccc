import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {test} from 'node:test';
import {loadCatalogue} from '../src/core/load.ts';
import {groups} from '../src/controls.ts';
import {defaults, matchEntry, prepare, query, type State} from '../src/filters.ts';
import {compactIndicator, type Indicator} from '../src/indicators.ts';
import {bestPerCurrency, compareChoices, priceChoices} from '../src/price-rank.ts';
import {rowView} from '../src/rows.ts';
import {indicatorCard, indicatorTitle, offerCards, priceSummary as summary} from '../src/render.ts';
const priceSummary = summary;
import type {Dataset, Device, Offer} from '../src/model.ts';
import type {PricedOffer} from '../src/prices.ts';
import {buildIndex, entriesFromIndex, type CatalogueIndex} from '../src/slim.ts';
import {attachIndicators, readIndicatorFile} from '../prices/indicators-file.ts';

const list = (amount: number, currency = 'USD', extra: Partial<Indicator> = {}): Indicator => ({kind: 'list', amount, currency, source_url: 'https://acme.example/p', observed_at: '2026-10-12', method: 'html-text', ...extra});
const archived = (amount: number, currency = 'USD', date = '2025-03-04'): Indicator => ({kind: 'archived', amount, currency, captured_at: date, original_url: 'https://acme.example/p',
  source_url: `https://web.archive.org/web/${date.replaceAll('-', '')}102233/https://acme.example/p`, method: 'wayback-html'});
const quote: Indicator = {kind: 'quote', source_url: 'https://acme.example/p', observed_at: '2026-10-12', evidence: 'Where to buy', method: 'page-text'};
const unknown: Indicator = {kind: 'unknown', observed_at: '2026-10-12', reason: 'Manufacturer page not retrievable; no archived price found'};
const offer = (status: PricedOffer['price_status'], amount: number, currency = 'USD', seller = 'Shop'): PricedOffer => ({seller, amount, currency, price_type: status === 'historical' ? 'historic' : 'fixed', checked_at: '2026-10-11', price_status: status, offer_id: `o:${seller}:${amount}`});

test('the price column prefers fresh live, then list, stale live, archived or historical, then a quote', () => {
  const rank = (offers: Offer[], indicators: Indicator[]) => bestPerCurrency(priceChoices(offers, indicators))[0];
  assert.equal(rank([offer('current', 300)], [list(250), archived(100)]).amount, 300);
  assert.equal(rank([offer('stale', 150)], [list(250), archived(100)]).amount, 250);
  assert.equal(rank([offer('stale', 150)], [archived(100)]).amount, 150);
  const old = {...offer('historical', 90), checked_at: '2019-01-01'};
  assert.equal(rank([old], [archived(100, 'USD', '2020-01-01')]).amount, 100, 'the newer dated price wins among dated history');
  assert.equal(rank([offer('historical', 90)], [archived(100, 'USD', '2020-01-01')]).amount, 90);
  assert.equal(rank([], [list(250), archived(100)]).amount, 250);
  assert.equal(rank([], [quote, unknown]), undefined);
  assert.equal(priceChoices([offer('unavailable', 5)], []).length, 0, 'an unavailable offer is never a price');
  assert.ok(compareChoices(priceChoices([offer('current', 5)])[0], priceChoices([], [list(1)])[0]) < 0);
});
test('currencies are never mixed: each shows its own best choice', () => {
  const html = priceSummary([offer('current', 189, 'USD'), offer('stale', 170, 'EUR')], 'en', [list(139, 'EUR'), list(500, 'CHF'), archived(10, 'GBP')]);
  assert.match(html, /USD 189/);
  assert.match(html, /EUR 139/);
  assert.doesNotMatch(html, /EUR 170/);
  assert.match(html, /\+2 currencies/);
});
test('labels say what the number is and when it is from', () => {
  const priceSummary = (offers: Offer[], indicators: Indicator[] = []) => summary(offers, 'en', indicators);
  assert.match(priceSummary([offer('current', 249.99)]), /USD 249\.99<\/strong><span>Observed · Shop/);
  assert.match(priceSummary([], [list(495, 'USD', {observed_at: '2026-10-12'})]), /USD 495<\/strong><span>List price · 2026-10<\/span>/);
  assert.match(priceSummary([], [list(495, 'USD', {region: 'US'})]), /List price · US · 2026-10/);
  assert.match(priceSummary([], [archived(129)]), /USD 129<\/strong><span>Archived 2025-03<\/span>/);
  assert.match(priceSummary([], [quote]), /<strong>Dealer quote<\/strong><span>No public price · 2026-10<\/span>/);
  assert.match(priceSummary([offer('stale', 5)]), /Stale/);
  assert.match(priceSummary([offer('historical', 5)]), /Historical/);
  assert.match(priceSummary([{seller: 'Shop', amount: null, price_type: 'quote'}]), /Request quote/);
  assert.match(priceSummary([], [unknown]), /class="unk" title="Price unknown: Manufacturer page not retrievable/);
  assert.match(priceSummary([], []), /No offer recorded/);
  assert.doesNotMatch(priceSummary([], [archived(129)]), /Observed/);
  assert.match(priceSummary([offer('unavailable', 5)].map(o => ({...o, amount: null}))), /Unavailable/);
});
test('hover text and cards state source, date and the historical nature of an archive price', () => {
  assert.match(indicatorTitle(list(5)), /Manufacturer list price · acme\.example · observed 2026-10-12/);
  assert.match(indicatorTitle(archived(5)), /Internet Archive capture of acme\.example on 2025-03-04 · historical, not a current price/);
  assert.match(indicatorTitle(quote), /No public price: Where to buy · acme\.example/);
  const card = indicatorCard(archived(129));
  assert.match(card, /Internet Archive capture ↗/);
  assert.match(card, /web\.archive\.org\/web\/20250304102233\//);
  assert.match(card, /Captured<\/dt><dd>2025-03-04/);
  assert.match(card, /not a current price/);
  assert.match(indicatorCard(quote), /Dealer quote/);
  assert.match(indicatorCard(unknown), /Reason<\/dt><dd>Manufacturer page not retrievable/);
  assert.match(indicatorCard({...quote, evidence: '<script>alert(1)</script>'}), /&lt;script&gt;/);
});

const base: Device = {id: 'acme-xc100', brand: 'Acme', model: 'XC100', category: 'usb_capture', specs: {capture_modes: []}, offers: [], sources: [], notes: [], hdcp_claims: [], chipset_claims: [], research_status: 'documented'};
const withIndicators = (id: string, indicators: Indicator[], offers: Offer[] = []): Device => ({...base, id, model: id, offers, indicators});
const entries = prepare([
  withIndicators('listed-usd', [list(250), archived(80)]), withIndicators('listed-eur', [list(200, 'EUR')]), withIndicators('archived-usd', [archived(100)]),
  withIndicators('quote-only', [quote]), withIndicators('unknown-only', [unknown]), withIndicators('live-usd', [list(999)], [offer('current', 300) as Offer]),
]);
const ids = (state: Partial<State>) => query(entries, {...defaults, ...state}).map(match => match.entry.device.id).sort();

test('list and archived prices join the price filter only when the price type names them, and never across currencies', () => {
  assert.deepEqual(ids({priceType: 'list', currency: 'USD'}), ['listed-usd', 'live-usd']);
  assert.deepEqual(ids({priceType: 'list', currency: 'EUR'}), ['listed-eur']);
  assert.deepEqual(ids({priceType: 'list', currency: 'USD', maxPrice: '260'}), ['listed-usd']);
  assert.deepEqual(ids({priceType: 'list', currency: 'USD', minPrice: '900'}), ['live-usd']);
  assert.deepEqual(ids({priceType: 'archived', currency: 'USD'}), ['archived-usd', 'listed-usd']);
  assert.deepEqual(ids({priceType: 'archived', currency: 'USD', maxPrice: '90'}), ['listed-usd']);
  assert.deepEqual(ids({priceType: 'list'}), ['listed-eur', 'listed-usd', 'live-usd']);
  // Untyped price constraints still see offers only: a list or archive price never satisfies a budget silently.
  assert.deepEqual(ids({currency: 'USD', maxPrice: '400'}), ['live-usd']);
  assert.deepEqual(ids({priceType: 'observed'}), ['live-usd']);
  assert.deepEqual(ids({priceType: 'quote'}), []);
  assert.equal(ids({}).length, 6);
});
test('the price sort works within a typed currency and keeps devices without a price last', () => {
  const sorted = query(entries, {...defaults, priceType: 'list', currency: 'USD', sort: 'price'}).map(match => match.entry.device.id);
  assert.deepEqual(sorted, ['listed-usd', 'live-usd']);
  const match = matchEntry(entries[0], {...defaults, priceType: 'list', currency: 'USD'})!;
  assert.deepEqual(match.matchingIndicators.map(i => i.kind), ['list']);
  assert.deepEqual(match.matchingOffers, []);
  const price = JSON.stringify(rowView(match, false).price);
  assert.match(price, /USD 250/);
  assert.doesNotMatch(price, /Archived/);
});
test('detail cards list offers and indicators together, with the empty message only when there is neither', () => {
  const html = offerCards(entries[5]);
  assert.match(html, /List price/);
  assert.match(html, /Dealer quote|USD 999/);
  assert.match(offerCards(prepare([{...base, indicators: []}])[0]), /No seller offer recorded/);
  assert.match(offerCards(prepare([{...base, indicators: [unknown]}])[0]), /Price unknown/);
});
test('the price-type control offers list and archived next to the existing options', () => {
  const control = groups([base]).flatMap(group => group.controls).find(c => c.key === 'priceType')!;
  assert.deepEqual(control.options!.map(option => option[0]), ['', 'numeric', 'observed', 'list', 'archived', 'historic', 'unverified', 'quote', 'missing']);
});

const {data} = await loadCatalogue('data');
const ledger = readIndicatorFile(new Set(data.devices.map(device => device.id)));
test('the index carries compact indicators for every device and stays under the gzip budget', () => {
  const dataset = attachIndicators(data as Dataset, ledger);
  const before = JSON.stringify(buildIndex(data as Dataset, '0'.repeat(64))), after = JSON.stringify(buildIndex(dataset, '0'.repeat(64)));
  const gzipBefore = gzipSync(before).length, gzipAfter = gzipSync(after).length;
  console.log(`index: ${before.length} -> ${after.length} bytes, gzip ${gzipBefore} -> ${gzipAfter}; ${ledger.indicators.length} indicators`);
  assert.ok(gzipAfter < 250_000, `index gzip ${gzipAfter}`);
  const index = JSON.parse(after) as CatalogueIndex;
  for (const record of index.devices) for (const entry of record.indicators ?? []) {
    assert.ok(['list', 'archived', 'quote', 'unknown'].includes(entry.kind));
    for (const key of Object.keys(entry)) assert.ok(['kind', 'amount', 'amount_max', 'currency', 'region', 'date', 'reason'].includes(key), key);
    assert.ok(!('source_url' in entry) && !('notes' in entry) && !('evidence' in entry));
  }
  const slim = entriesFromIndex(index), full = prepare(dataset.devices);
  assert.deepEqual(slim.map(entry => entry.device.indicators ?? null), full.map(entry => entry.device.indicators?.map(compactIndicator) ?? null));
});
test('every committed price indicator renders in the price column without leaking an observed label', () => {
  const dataset = attachIndicators(data as Dataset, ledger);
  for (const device of dataset.devices.filter(d => d.indicators?.some(i => i.kind === 'archived') && !d.offers.length).slice(0, 50)) {
    const html = summary([], 'en', device.indicators!.map(compactIndicator));
    assert.doesNotMatch(html, /Observed/, device.id);
  }
});
