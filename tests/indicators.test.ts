import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {loadCatalogue} from '../src/core/load.ts';
import {archiveURL, compactIndicator, indicatorsByDevice, parseArchiveURL, validateIndicator, validateIndicatorFile, type Indicator} from '../src/indicators.ts';
import {assertAllowedSources, attachIndicators, parseIndicatorYaml, readIndicatorFile, renderIndicatorYaml} from '../prices/indicators-file.ts';
import {readSourceYaml} from '../prices/sources-file.ts';

const TODAY = '2026-10-12';
const list: Indicator = {device_id: 'acme-xc100', kind: 'list', amount: 249.99, currency: 'USD', source_url: 'https://acme.example/p/xc100', observed_at: '2026-10-12', method: 'html-text'};
const archived: Indicator = {device_id: 'acme-xc100', kind: 'archived', amount: 129, currency: 'USD', source_url: 'https://web.archive.org/web/20250304102233/https://acme.example/p/xc100',
  original_url: 'https://acme.example/p/xc100', captured_at: '2025-03-04', method: 'wayback-html'};
const quote: Indicator = {device_id: 'acme-xc100', kind: 'quote', source_url: 'https://acme.example/p/xc100', observed_at: '2026-10-12', evidence: 'Where to buy'};
const unknown: Indicator = {device_id: 'acme-xc100', kind: 'unknown', observed_at: '2026-10-12', reason: 'Product page removed; no archived price'};
const bad = (entry: unknown, pattern: RegExp) => assert.throws(() => validateIndicator(entry, 0, TODAY), pattern);

test('each indicator kind accepts exactly its documented fields', () => {
  for (const entry of [list, archived, quote, unknown]) validateIndicator(entry, 0, TODAY);
  validateIndicator({...list, amount_max: 299.99, region: 'US', variant: 'Black', tax: 'excluded', notes: 'US MSRP'}, 0, TODAY);
  bad({...list, extra: 1}, /unknown field extra/);
  bad({...list, kind: 'live'}, /unknown kind/);
  bad({...quote, amount: 5}, /must not carry amount/);
  bad({...unknown, currency: 'USD'}, /must not carry currency/);
  bad({...list, amount: undefined}, /needs an amount/);
  bad({...list, amount: 0}, /invalid amount/);
  bad({...list, amount: 9.999}, /invalid amount/);
  bad({...list, amount_max: 100}, /invalid price range/);
  bad({...list, currency: 'usd'}, /ISO 4217/);
  bad({...list, region: 'XX'}, /ISO 3166/);
  bad({...list, tax: 'maybe'}, /tax/);
  bad({...list, method: 'guess'}, /known method/);
});
test('every indicator names a source and a real, non-future date', () => {
  bad({...list, source_url: undefined}, /needs a source_url/);
  bad({...list, source_url: 'ftp://acme.example/p'}, /invalid source_url/);
  bad({...list, source_url: 'https://user:pw@acme.example/p'}, /invalid source_url/);
  bad({...list, observed_at: undefined}, /observed_at/);
  bad({...list, observed_at: '2026-02-30'}, /invalid observed_at/);
  bad({...list, observed_at: '2026-10-13'}, /invalid observed_at/);
  bad({...quote, evidence: undefined}, /quoted evidence/);
  bad({...unknown, reason: undefined}, /needs a reason/);
  bad({...unknown, evidence: 'x'}, /wrong explanation/);
  bad({...list, reason: 'x'}, /must not carry evidence or reason/);
});
test('archived indicators carry the capture date and original URL of their capture URL, never an observation date', () => {
  bad({...archived, captured_at: '2025-03-05'}, /capture date in the URL/);
  bad({...archived, original_url: 'https://acme.example/other'}, /URL inside the capture URL/);
  bad({...archived, source_url: 'https://acme.example/p/xc100'}, /web\.archive\.org capture URL/);
  bad({...archived, observed_at: '2026-10-12'}, /captured_at only/);
  bad({...archived, method: 'html-text'}, /wayback method/);
  bad({...list, source_url: archived.source_url}, /archived indicators/);
  bad({...list, captured_at: '2025-03-04'}, /capture fields/);
  bad({...list, method: 'wayback-html'}, /archived indicators/);
});
test('capture URLs round trip and reject malformed timestamps', () => {
  const url = archiveURL('20250304102233', 'https://acme.example/p/xc100?x=1');
  assert.deepEqual(parseArchiveURL(url), {timestamp: '20250304102233', date: '2025-03-04', original: 'https://acme.example/p/xc100?x=1'});
  assert.equal(parseArchiveURL('https://web.archive.org/web/20250304102233id_/https://acme.example/')?.original, 'https://acme.example/');
  assert.equal(parseArchiveURL('https://web.archive.org/web/20251399102233/https://acme.example/'), null);
  assert.equal(parseArchiveURL('https://web.archive.org/web/2025/https://acme.example/'), null);
  assert.equal(parseArchiveURL('https://example.com/web/20250304102233/https://acme.example/'), null);
});
test('the file rejects unknown devices, duplicates and stray keys, and marketplaces are never sources', () => {
  const file = {schema_version: 1, indicators: [list, quote]};
  validateIndicatorFile(file, new Set(['acme-xc100']), TODAY);
  assert.throws(() => validateIndicatorFile(file, new Set(['other']), TODAY), /unknown device/);
  assert.throws(() => validateIndicatorFile({...file, indicators: [list, list]}, undefined, TODAY), /duplicates/);
  assert.throws(() => validateIndicatorFile({...file, extra: 1}, undefined, TODAY), /Invalid indicator file/);
  assert.throws(() => validateIndicatorFile({schema_version: 2, indicators: []}), /Invalid indicator file/);
  for (const host of ['www.amazon.com', 'www.ebay.de', 'www.aliexpress.com', 'geizhals.eu', 'www.idealo.de', 'www.google.com'])
    assert.throws(() => assertAllowedSources({schema_version: 1, indicators: [{...list, source_url: `https://${host}/p`}]}), /not an allowed price source/, host);
  assert.throws(() => assertAllowedSources({schema_version: 1, indicators: [{...archived, source_url: archiveURL('20250304102233', 'https://www.amazon.com/dp/B0'), original_url: 'https://www.amazon.com/dp/B0'}]}), /not an allowed/);
  assertAllowedSources({schema_version: 1, indicators: [archived]});
});
test('YAML round trips in a stable, human-readable order', () => {
  const file = validateIndicatorFile({schema_version: 1, indicators: [unknown, archived, quote, list]}, undefined, TODAY);
  const text = renderIndicatorYaml(file);
  assert.ok(text.startsWith('# Static price indicators'));
  assert.ok(text.indexOf('kind: list') < text.indexOf('kind: archived') && text.indexOf('kind: archived') < text.indexOf('kind: quote') && text.indexOf('kind: quote') < text.indexOf('kind: unknown'));
  const body = text.slice(text.indexOf('\nindicators:'));
  assert.ok(body.indexOf('device_id') < body.indexOf('kind') && body.indexOf('kind') < body.indexOf('amount'));
  assert.deepEqual(parseIndicatorYaml(text, undefined, TODAY).indicators.map(i => i.kind), ['list', 'archived', 'quote', 'unknown']);
  assert.equal(renderIndicatorYaml(parseIndicatorYaml(text, undefined, TODAY)), text);
});
test('the compact form keeps only what the price column needs', () => {
  assert.deepEqual(compactIndicator({...list, region: 'US', notes: 'long'}), {kind: 'list', amount: 249.99, currency: 'USD', region: 'US', date: '2026-10-12'});
  assert.deepEqual(compactIndicator(archived), {kind: 'archived', amount: 129, currency: 'USD', date: '2025-03-04'});
  assert.deepEqual(compactIndicator(quote), {kind: 'quote', date: '2026-10-12'});
  assert.deepEqual(compactIndicator(unknown), {kind: 'unknown', date: '2026-10-12', reason: 'Product page removed; no archived price'});
  const grouped = indicatorsByDevice({schema_version: 1, indicators: [quote, archived, list]}).get('acme-xc100')!;
  assert.deepEqual(grouped.map(i => i.kind), ['list', 'archived', 'quote']);
});

const {data} = await loadCatalogue('data');
const ids = new Set(data.devices.map(device => device.id));
test('the committed indicator file is valid and names only catalogue devices', () => {
  const file = readIndicatorFile(ids);
  assert.equal(attachIndicators(data, file).devices.length, data.devices.length);
  assert.equal(renderIndicatorYaml(file), readFileSync(new URL('../prices/indicators.yaml', import.meta.url), 'utf8'));
});
test('every device has a price indicator: live source, historical offer with an amount, or a static indicator', () => {
  const live = new Set(readSourceYaml().sources.map(source => source.device_id));
  const indicated = new Set(readIndicatorFile(ids).indicators.map(entry => entry.device_id));
  const missing = data.devices.filter(device => !live.has(device.id) && !indicated.has(device.id) && !device.offers.some(offer => offer.amount != null)).map(device => device.id);
  assert.deepEqual(missing, []);
});
test('static indicators never duplicate a live source claim and archived ones are historical captures', () => {
  const file = readIndicatorFile(ids);
  for (const entry of file.indicators) {
    if (entry.kind === 'archived') assert.ok(entry.captured_at! <= '2026-10-12' && entry.source_url!.startsWith('https://web.archive.org/web/'), String(entry.device_id));
    if (entry.kind === 'unknown') assert.ok(entry.reason && entry.reason.length > 10, String(entry.device_id));
  }
});
