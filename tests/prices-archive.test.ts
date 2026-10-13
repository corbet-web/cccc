import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ArchiveClient, ArchiveError, StartLimiter, cdxURL, decodeBody, parseCdx, pickCaptures, rawCaptureURL, readerCaptureURL, type Capture} from '../prices/archive.ts';
import {archivedIndicator, findArchivedPrice, knownCapture, priceInCapture} from '../prices/archived.ts';
import {COLLECTOR_AGENT} from '../prices/collect.ts';
import type {DeviceRef} from '../prices/match.ts';
import {validateIndicator} from '../src/indicators.ts';

const row = (timestamp: string, original = 'https://www.acme.example/p/xc100', status = '200', mime = 'text/html', digest = `D${timestamp}`) => [timestamp, original, status, mime, digest];
const HEAD = ['timestamp', 'original', 'statuscode', 'mimetype', 'digest'];
const cdx = (...rows: string[][]) => JSON.stringify([HEAD, ...rows]);
const capture = (timestamp: string, digest = `D${timestamp}`): Capture => ({timestamp, original: 'https://www.acme.example/p/xc100', statuscode: '200', mimetype: 'text/html', digest});

test('the CDX query names host and path, successful captures, one per month, and nothing secret', () => {
  const url = new URL(cdxURL('https://www.acme.example/p/xc100?v=2#frag'));
  assert.equal(url.origin + url.pathname, 'https://web.archive.org/cdx/search/cdx');
  assert.equal(url.searchParams.get('url'), 'www.acme.example/p/xc100?v=2');
  assert.equal(url.searchParams.get('filter'), 'statuscode:200');
  assert.equal(url.searchParams.get('collapse'), 'timestamp:6');
  assert.equal(url.searchParams.get('output'), 'json');
});
test('CDX responses parse into captures; malformed answers are errors, not empty lists', () => {
  assert.deepEqual(parseCdx(''), []);
  assert.deepEqual(parseCdx('[]'), []);
  assert.deepEqual(parseCdx(cdx(row('20250304102233'))), [capture('20250304102233')]);
  assert.deepEqual(parseCdx(cdx(row('2025'), row('20250304102233', 'ftp://x/y'), row('20250304102233'))).map(c => c.timestamp), ['20250304102233']);
  assert.throws(() => parseCdx('<html>rate limited</html>'));
  assert.throws(() => parseCdx('{"a":1}'), /Unexpected CDX/);
  assert.throws(() => parseCdx(JSON.stringify([['timestamp'], ['2025']])), /lacks fields/);
});
test('capture URLs: the raw form for reading, the banner form for people', () => {
  const c = capture('20250304102233');
  assert.equal(rawCaptureURL(c), 'https://web.archive.org/web/20250304102233id_/https://www.acme.example/p/xc100');
  assert.equal(readerCaptureURL(c), 'https://web.archive.org/web/20250304102233/https://www.acme.example/p/xc100');
  assert.deepEqual(knownCapture(readerCaptureURL(c)), {...c, digest: '20250304102233'});
  assert.equal(knownCapture('https://www.acme.example/p/xc100'), null);
});
test('capture choice: newest first, HTML only, distinct content, one per year before more of the same year', () => {
  const picked = pickCaptures([
    {...capture('20260101000000'), digest: 'A'}, {...capture('20260201000000'), digest: 'A'}, {...capture('20260301000000'), digest: 'B'}, {...capture('20240101000000'), digest: 'C'},
    {...capture('20230101000000'), mimetype: 'application/pdf'}, {...capture('20220101000000'), statuscode: '404'}, {...capture('20200101000000'), digest: 'D'},
  ], 3);
  assert.deepEqual(picked.map(c => c.timestamp), ['20260301000000', '20240101000000', '20200101000000']);
  assert.deepEqual(pickCaptures([capture('20260101000000'), capture('20260201000000', 'other')], 5).map(c => c.timestamp), ['20260201000000', '20260101000000']);
  assert.deepEqual(pickCaptures([]), []);
});
test('bodies decode with the declared charset', () => {
  const euro = new Uint8Array([0x50, 0x72, 0x69, 0x63, 0x65, 0x20, 0x80]);
  assert.equal(decodeBody(new TextEncoder().encode('Preis 129 €'), 'text/html; charset=utf-8'), 'Preis 129 €');
  assert.equal(decodeBody(euro, 'text/html; charset=windows-1252'), 'Price €');
  assert.equal(decodeBody(new TextEncoder().encode('<meta charset="utf-8">ä'), ''), '<meta charset="utf-8">ä');
  assert.equal(decodeBody(new TextEncoder().encode('x'), 'text/html; charset=nonsense'), 'x');
});

test('requests start at least a gap apart even when several are in flight, and throttling delays everyone', async () => {
  const limiter = new StartLimiter(40, 3, ms => new Promise(resolve => setTimeout(resolve, ms)), () => performance.now());
  const starts: number[] = [];
  await Promise.all([1, 2, 3, 4].map(() => limiter.run(async () => {starts.push(performance.now()); await new Promise(resolve => setTimeout(resolve, 200));})));
  for (let index = 1; index < starts.length; index++) assert.ok(starts[index] - starts[index - 1] >= 35, `gap ${index}: ${starts[index] - starts[index - 1]}`);
  const before = performance.now();
  limiter.penalize(150);
  await limiter.run(async () => {starts.push(performance.now());});
  assert.ok(starts.at(-1)! - before >= 140);
});

function client(responses: (url: string) => Response | Promise<Response>, options: ConstructorParameters<typeof ArchiveClient>[0] = {}) {
  const calls: {url: string; agent: string | null}[] = [];
  let now = 0;
  const instance = new ArchiveClient({fetcher: async (input, init) => {
    const url = String(input);
    calls.push({url, agent: new Headers(init?.headers).get('user-agent')});
    return await responses(url);
  }, sleep: async ms => {now += ms;}, clock: () => now, ...options});
  return {instance, calls};
}
const html = (body: string) => new Response(body, {headers: {'content-type': 'text/html; charset=utf-8'}});

test('the archive client identifies itself, caches nothing without a directory and retries throttling', async () => {
  let attempts = 0;
  const {instance, calls} = client(url => url.includes('/cdx/') ? (++attempts < 2 ? new Response('slow down', {status: 429}) : new Response(cdx(row('20250304102233')))) : html('<p>x</p>'));
  assert.deepEqual((await instance.captures('https://www.acme.example/p/xc100')).map(c => c.timestamp), ['20250304102233']);
  assert.equal(attempts, 2);
  assert.ok(calls.every(call => call.agent === COLLECTOR_AGENT));
  const page = await instance.page(capture('20250304102233'));
  assert.equal(page.url, 'https://web.archive.org/web/20250304102233/https://www.acme.example/p/xc100');
  assert.equal(page.body, '<p>x</p>');
  assert.equal(calls.at(-1)!.url, rawCaptureURL(capture('20250304102233')));
});
test('an unreachable archive is an error and redirects never leave the archive', async () => {
  const down = client(() => new Response('bad', {status: 503}), {retries: 1});
  await assert.rejects(down.instance.captures('https://www.acme.example/x'), (error: unknown) => error instanceof ArchiveError && /unavailable/.test(error.message));
  const away = client(() => new Response(null, {status: 302, headers: {location: 'https://evil.example/x'}}));
  await assert.rejects(away.instance.page(capture('20250304102233')), /outside-archive/);
  const follow = client(url => url.includes('id_/') && url.includes('20250304102233') ? new Response(null, {status: 302, headers: {location: '/web/20250304102244id_/https://www.acme.example/p/xc100'}}) : html('ok'));
  assert.equal((await follow.instance.page(capture('20250304102233'))).body, 'ok');
  const missing = client(() => new Response('gone', {status: 404}));
  await assert.rejects(missing.instance.page(capture('20250304102233')), /http-404/);
});

const device: DeviceRef & {manufacturer_url: string} = {id: 'acme-xc100', brand: 'Acme', model: 'Grabber XC100', manufacturer_url: 'https://www.acme.example/p/xc100'};
const peers: DeviceRef[] = [device, {id: 'acme-xc100-plus', brand: 'Acme', model: 'Grabber XC100 Plus'}];
const shop = (price: string, name = 'Acme Grabber XC100') => `<html><head><title>${name}</title><script type="application/ld+json">${JSON.stringify({'@type': 'Product', name, sku: 'XC100', offers: {'@type': 'Offer', price, priceCurrency: 'USD'}})}</script></head><body><h1>${name}</h1></body></html>`;

test('an archived page states a price only for exactly the device', () => {
  const c = capture('20250304102233');
  assert.equal(priceInCapture(device, peers, c, shop('129.00'))?.candidate.amount, 129);
  assert.equal(priceInCapture(device, peers, c, shop('129.00', 'Acme Grabber XC100 Plus')), null);
  assert.equal(priceInCapture(device, peers, c, '<html><body><h1>Acme Grabber XC100</h1><p>Contact us.</p></body></html>'), null);
});
test('the newest capture with a parseable price becomes a dated archived indicator', async () => {
  const bodies: Record<string, string> = {'20260201000000': '<html><body><h1>Acme Grabber XC100</h1><p>no price</p></body></html>', '20250304102233': shop('129.00'), '20240101000000': shop('99.00')};
  const {instance, calls} = client(url => {
    if (url.includes('/cdx/')) return new Response(cdx(row('20240101000000', undefined, '200', 'text/html', 'C'), row('20250304102233', undefined, '200', 'text/html', 'B'), row('20260201000000', undefined, '200', 'text/html', 'A')));
    const stamp = /web\/(\d{14})id_/.exec(url)![1];
    return html(bodies[stamp]);
  });
  const result = await findArchivedPrice(device, peers, [device.manufacturer_url], instance);
  assert.ok(result.found);
  const indicator = result.found.indicator;
  validateIndicator(indicator, 0, '2026-10-12');
  assert.deepEqual([indicator.kind, indicator.amount, indicator.currency, indicator.captured_at, indicator.method, indicator.original_url], ['archived', 129, 'USD', '2025-03-04', 'wayback-json-ld', device.manufacturer_url]);
  assert.equal(indicator.source_url, 'https://web.archive.org/web/20250304102233/https://www.acme.example/p/xc100');
  assert.equal(result.captured, 2);
  assert.equal(calls.length, 3);
});
test('a capture linked in the record is read directly and an empty index is reported as such', async () => {
  const record = 'https://web.archive.org/web/20250304102233/https://www.acme.example/p/xc100';
  const direct = client(() => html(shop('129.00')));
  const found = await findArchivedPrice(device, peers, [record], direct.instance);
  assert.equal(found.found?.indicator.captured_at, '2025-03-04');
  assert.equal(direct.calls.length, 1);
  const none = client(() => new Response('[]'));
  const result = await findArchivedPrice(device, peers, [device.manufacturer_url], none.instance);
  assert.equal(result.found, null);
  assert.match(result.notes.join(), /no captures of https:\/\/www\.acme\.example/);
  const down = client(() => new Response('', {status: 503}), {retries: 0});
  assert.match((await findArchivedPrice(device, peers, [device.manufacturer_url], down.instance)).notes.join(), /unavailable/);
  assert.deepEqual(archivedIndicator(device, capture('20250304102233'), {amount: 5, currency: 'EUR', method: 'meta', tax: 'included'}).tax, 'included');
});
