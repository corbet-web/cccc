import assert from 'node:assert/strict';
import {test} from 'node:test';
import prices, {config as priceConfig, createPriceReader} from '../netlify/edge-functions/prices.ts';
import collect, {config} from '../netlify/functions/collect-prices.ts';

test('deployed price edge refuses every write method and the legacy write path', async () => {
  for (const [path, method] of [['/api/v1/prices', 'POST'], ['/api/v1/prices/history', 'DELETE'], ['/api/v1/prices/observations', 'GET']]) {
    const response = await prices(new Request(`https://example.org${path}`, {method}));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('netlify-cdn-cache-control'), 'no-store');
  }
});
test('price edge opts into manual CDN caching for exactly its two read routes', () => {
  assert.equal(priceConfig.cache, 'manual');
  assert.deepEqual(priceConfig.path, ['/api/v1/prices', '/api/v1/prices/history']);
});
test('a storage failure answers 503 that the CDN must not keep', async () => {
  const reader = createPriceReader(() => ({async append() {return false;}, async history() {return [];}, async latest() {throw new Error('down');}}));
  const response = await reader(new Request('https://example.org/api/v1/prices'));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('netlify-cdn-cache-control'), 'no-store');
});
test('scheduled entry is hourly UTC and preview/disabled calls never initialize private storage', async () => {
  assert.equal(config.schedule, '0 * * * *');
  const priorContext = process.env.CCCC_PRICE_CONTEXT, priorEnabled = process.env.PRICE_COLLECTION_ENABLED;
  try {
    process.env.CCCC_PRICE_CONTEXT = 'deploy-preview'; process.env.PRICE_COLLECTION_ENABLED = 'true';
    assert.deepEqual(await (await collect()).json(), {skipped: true});
    process.env.CCCC_PRICE_CONTEXT = 'production'; process.env.PRICE_COLLECTION_ENABLED = 'false';
    assert.deepEqual(await (await collect()).json(), {skipped: true});
  } finally {
    if (priorContext === undefined) delete process.env.CCCC_PRICE_CONTEXT; else process.env.CCCC_PRICE_CONTEXT = priorContext;
    if (priorEnabled === undefined) delete process.env.PRICE_COLLECTION_ENABLED; else process.env.PRICE_COLLECTION_ENABLED = priorEnabled;
  }
});
test('price reads cancel upstream storage when the caller disconnects', async () => {
  let observed: AbortSignal | undefined;
  const reader = createPriceReader(signal => ({async append() {return false;}, async history() {return [];},
    async latest() {observed = signal; signal.throwIfAborted(); return await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), {once: true}));}}));
  const controller = new AbortController();
  const response = reader(new Request('https://example.org/api/v1/prices', {signal: controller.signal}));
  controller.abort();
  assert.equal((await response).status, 503);
  assert.equal(observed?.aborted, true);
});
test('price reads have an overall four-second deadline', async () => {
  const start = performance.now();
  const reader = createPriceReader(signal => ({async append() {return false;}, async history() {return [];},
    async latest() {return await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), {once: true}));}}));
  assert.equal((await reader(new Request('https://example.org/api/v1/prices'))).status, 503);
  const elapsed = performance.now() - start;
  assert.ok(elapsed >= 3900 && elapsed < 5000, `Read completed after ${elapsed}ms`);
});
