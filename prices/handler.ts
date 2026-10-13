import {publicObservation, publicObservationView, validateObservation} from '../src/prices.ts';
import {ObservationConflict, type PriceRepository} from './store.ts';

export interface PriceHandlerOptions {
  store?: PriceRepository;
  writeToken?: string;
  deviceIds: ReadonlySet<string>;
  now?: () => Date;
}
/** Shared (CDN) cache lifetime of public reads: fresh for 15 minutes, then served stale for up to an hour while it refreshes. */
const CDN_FRESH_SECONDS = 900, CDN_STALE_SECONDS = 3600;
/**
 * Errors are never cached. Successful public reads carry a short browser lifetime and a longer CDN lifetime that
 * never outlives the earliest source-policy expiry among the observations in the body (`expirySeconds`).
 */
function response(value: unknown, status = 200, publicRead = false, maxAge = 60, expirySeconds = Infinity): Response {
  const fresh = Math.min(CDN_FRESH_SECONDS, expirySeconds), stale = Math.min(CDN_STALE_SECONDS, Math.max(0, expirySeconds - fresh));
  return Response.json(value, {status, headers: {'cache-control': publicRead ? `public, max-age=${maxAge}` : 'no-store',
    'netlify-cdn-cache-control': publicRead ? `public, s-maxage=${fresh}, stale-while-revalidate=${stale}` : 'no-store',
    ...(publicRead ? {'access-control-allow-origin': '*'} : {})}});
}
async function boundedBody(request: Request): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      const {done, value} = await reader.read(); if (done) break;
      length += value.length;
      if (length > 65536) {await reader.cancel(); return null;}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.length;}
  return new TextDecoder().decode(bytes);
}
/** Hosting integration routes only these paths here and delegates all others to static assets. */
export async function handlePriceRequest(request: Request, options: PriceHandlerOptions): Promise<Response | null> {
  const url = new URL(request.url), path = url.pathname;
  if (!['/api/v1/prices', '/api/v1/prices/history', '/api/v1/prices/observations'].includes(path)) return null;
  const write = path === '/api/v1/prices/observations';
  if (request.method !== (write ? 'POST' : 'GET')) return response({error: 'Method not allowed'}, 405);
  if (write && !options.writeToken) return response({error: 'Price writes are not configured'}, 503);
  if (write && request.headers.get('authorization') !== `Bearer ${options.writeToken}`) return response({error: 'Authentication required'}, 401);
  if (!options.store) return response({error: 'Price service is not configured'}, 503);
  const clock = options.now ?? (() => new Date());
  if (!write) {
    let observations;
    if (path.endsWith('/history')) {
      const device = url.searchParams.get('device_id');
      if (!device || !options.deviceIds.has(device)) return response({error: 'A known device_id is required'}, 400);
      observations = await options.store.history(device);
    } else observations = await options.store.latest();
    const now = clock();
    observations = observations.filter(observation => publicObservation(observation, now.getTime(), path.endsWith('/history'))).map(publicObservationView);
    const expirySeconds = observations.reduce((seconds, observation) => observation.source_policy?.expires_at ?
      Math.min(seconds, Math.max(0, Math.floor((Date.parse(observation.source_policy.expires_at) - now.getTime()) / 1000))) : seconds, Infinity);
    const maxAge = Math.min(60, expirySeconds);
    return response({schema_version: 1, generated_at: now.toISOString(), observations,
      ...(path.endsWith('/history') && options.store.historyWindow ? {history_window: {limit: options.store.historyWindow, archive_retained: true}} : {})}, 200, true, maxAge, expirySeconds);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return response({error: 'application/json is required'}, 415);
  const body = await boundedBody(request);
  if (body === null) return response({error: 'Observation exceeds 64 KiB'}, 413);
  let observation: unknown;
  try {observation = JSON.parse(body); validateObservation(observation);} catch {return response({error: 'Invalid price observation'}, 422);}
  if (!options.deviceIds.has(observation.device_id) || Date.parse(observation.observed_at) > clock().getTime()) return response({error: 'Unknown device or future observation date'}, 422);
  try {
    const created = await options.store.append(observation);
    return response({observation_id: observation.observation_id, created}, created ? 201 : 200);
  } catch (error) {
    if (error instanceof ObservationConflict) return response({error: error.message}, 409);
    throw error;
  }
}
