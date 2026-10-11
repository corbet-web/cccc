import assert from 'node:assert/strict';
import {test} from 'node:test';
import location from '../netlify/edge-functions/location.ts';
import type {Context} from '@netlify/edge-functions';

test('location endpoint exposes only a validated country and cannot be publicly cached', async () => {
  const context = {geo: {country: {code: 'CH', name: 'Switzerland'}, city: 'Private city', latitude: 1, longitude: 2}, ip: '192.0.2.1'} as unknown as Context;
  const response = location(new Request('https://example.org/api/v1/location'), context);
  assert.deepEqual(await response.json(), {country: 'CH'});
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('netlify-cdn-cache-control'), 'no-store');
  const missing = location(new Request('https://example.org/api/v1/location'), {geo: {country: {code: 'XX'}}} as Context);
  assert.deepEqual(await missing.json(), {country: null});
  const rejected = location(new Request('https://example.org/api/v1/location', {method: 'POST'}), context);
  assert.equal(rejected.status, 405);
  assert.equal(rejected.headers.get('allow'), 'GET, HEAD');
});
