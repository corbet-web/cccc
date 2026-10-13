import type {Config} from '@netlify/edge-functions';
import snapshot from '../../snapshots/07f49fd5d6ea4777f6ffc36d235cf8336f52b9e532e037d7e8d49781c601f0e2.json' with {type: 'json'};
import {handlePriceRequest} from '../../prices/handler.ts';
import {netlifyPriceStore} from '../../prices/netlify.ts';
import type {PriceRepository} from '../../prices/store.ts';

const deviceIds = new Set(snapshot.devices.map(device => device.id));
/** Read-only deployed boundary; the scheduled collector is the sole writer. */
export function createPriceReader(storeFactory: (signal: AbortSignal) => PriceRepository): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
  const path = new URL(request.url).pathname;
  if (!['/api/v1/prices', '/api/v1/prices/history'].includes(path) || request.method !== 'GET') return new Response('Method not allowed', {status: 405, headers: {allow: 'GET', 'cache-control': 'no-store', 'netlify-cdn-cache-control': 'no-store'}});
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(4000)]);
    return (await handlePriceRequest(request, {store: storeFactory(signal), deviceIds})) ?? new Response('Not found', {status: 404});
  } catch {
    return Response.json({error: 'Price service temporarily unavailable'}, {status: 503, headers: {'cache-control': 'no-store', 'netlify-cdn-cache-control': 'no-store', 'access-control-allow-origin': '*'}});
  }
  };
}
export default createPriceReader(signal => netlifyPriceStore(undefined, signal));
/**
 * `cache: 'manual'` lets the Netlify CDN store the function's responses under the `Netlify-CDN-Cache-Control` headers set
 * by the price handler (15 minutes fresh, one hour stale-while-revalidate). A CDN hit never invokes this function;
 * a new deploy discards the cache. Error responses are `no-store`.
 */
export const config: Config = {cache: 'manual', path: ['/api/v1/prices', '/api/v1/prices/history']};
