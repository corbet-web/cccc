import type {Device, Offer} from './model.ts';

/** Offer payloads retain unknown fields, original stock statements and nested history. */
export interface PriceObservation {
  observation_id: string;
  offer_id: string;
  device_id: string;
  observed_at: string;
  origin: 'live' | 'historical';
  availability: 'available' | 'unavailable' | 'unknown';
  offer: Offer & Record<string, unknown>;
  source_url?: string;
  merchant_url?: string;
  region?: string;
  access?: 'public' | 'licensed_feed' | 'authenticated_api' | 'manual';
  source_policy?: {public_display_allowed: boolean; history_allowed: boolean; expires_at: string | null};
  affiliate?: {outbound_url: string; network: string; region: string; participation_verified_at: string};
}
/** Live quotes are refreshed about every 12 hours and at least daily; older ones are shown as stale. */
export const PRICE_MAX_AGE_MS = 36 * 60 * 60 * 1000;
export interface PriceSnapshot {schema_version: 1; generated_at: string; observations: PriceObservation[]}
export type PriceStatus = 'current' | 'stale' | 'historical' | 'unavailable' | 'unverified' | 'unknown';
export interface PricedOffer extends Offer {
  offer_id: string;
  price_status: PriceStatus;
  price_observation?: PriceObservation;
}
export interface PricedDevice extends Device {offers: PricedOffer[]}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/.test(value)) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value.slice(0, 10);
}
function httpURL(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password;} catch {return false;}
}
function jsonValue(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
  if (Array.isArray(value)) return value.every(jsonValue);
  return object(value) && Object.values(value).every(jsonValue);
}
export function validateObservation(value: unknown): asserts value is PriceObservation {
  if (!object(value) || !['observation_id', 'offer_id', 'device_id'].every(key => typeof value[key] === 'string' && /^[a-zA-Z0-9:_./-]{1,240}$/.test(value[key] as string)) ||
      !validDate(value.observed_at) || !['live', 'historical'].includes(value.origin as string) ||
      !['available', 'unavailable', 'unknown'].includes(value.availability as string) || !object(value.offer)) throw new Error('Invalid price observation identity, date or state');
  const offer = value.offer;
  if (typeof offer.seller !== 'string' || !offer.seller.trim() || !httpURL(value.source_url ?? offer.url)) throw new Error('A seller and source URL are required');
  for (const field of ['url']) if (offer[field] != null && !httpURL(offer[field])) throw new Error('Invalid merchant URL');
  for (const field of ['source_url', 'merchant_url']) if (value[field] != null && !httpURL(value[field])) throw new Error(`Invalid ${field}`);
  for (const field of ['amount', 'amount_max']) if (offer[field] != null && (typeof offer[field] !== 'number' || !Number.isFinite(offer[field]) || (offer[field] as number) <= 0)) throw new Error('Invalid price amount');
  if (offer.amount_max != null && (offer.amount == null || (offer.amount_max as number) < (offer.amount as number))) throw new Error('Invalid price range');
  if (offer.amount != null && (typeof offer.currency !== 'string' || !offer.currency.trim())) throw new Error('A native currency is required for an amount');
  if (offer.checked_at != null && !validDate(offer.checked_at)) throw new Error('Invalid offer observation date');
  if (value.region != null && (typeof value.region !== 'string' || !value.region.trim())) throw new Error('Invalid price region');
  if (value.access != null && !['public', 'licensed_feed', 'authenticated_api', 'manual'].includes(value.access as string)) throw new Error('Invalid source access');
  if (['licensed_feed', 'authenticated_api'].includes(value.access as string) && value.source_policy == null) throw new Error('Feed and API observations require an explicit source policy');
  if (value.source_policy != null) {
    const policy = value.source_policy;
    if (!object(policy) || typeof policy.public_display_allowed !== 'boolean' || typeof policy.history_allowed !== 'boolean' ||
        !(policy.expires_at === null || validDate(policy.expires_at) && policy.expires_at.includes('T'))) throw new Error('Source policy requires display and history permissions and a UTC expiry or null');
  }
  if (value.affiliate != null) {
    const affiliate = value.affiliate;
    if (!object(affiliate) || !httpURL(affiliate.outbound_url) || typeof affiliate.network !== 'string' || !affiliate.network.trim() ||
        typeof affiliate.region !== 'string' || !affiliate.region.trim() || !validDate(affiliate.participation_verified_at)) throw new Error('Affiliate links require a network, region and dated participation verification');
  }
  // Optional undefined properties are harmless; invalid nested JSON must never be silently lost.
  if (!Object.values(value).every(v => v === undefined || jsonValue(v))) throw new Error('Observation must contain safe JSON values');
}
export function validatePriceSnapshot(value: unknown): asserts value is PriceSnapshot {
  if (!object(value) || value.schema_version !== 1 || !validDate(value.generated_at) || !Array.isArray(value.observations)) throw new Error('Invalid price snapshot');
  const seen = new Set<string>();
  const identities = new Map<string, string>();
  for (const observation of value.observations) {
    validateObservation(observation);
    if (seen.has(observation.observation_id)) throw new Error('Duplicate price observation');
    seen.add(observation.observation_id);
    const identity = offerIdentity(observation);
    if (identities.has(observation.offer_id) && identities.get(observation.offer_id) !== identity) throw new Error('Offer identity cannot change between observations');
    identities.set(observation.offer_id, identity);
  }
}
export function legacyOfferId(deviceId: string, index: number): string {return `${deviceId}:legacy:${index + 1}`;}
/** Price, availability and evidence dates change; the listing being compared does not. */
export function offerIdentity(o: PriceObservation): string {
  return JSON.stringify([o.device_id, o.offer.seller, o.offer.currency ?? null, o.merchant_url ?? o.offer.url ?? null, o.region ?? null, o.offer.variant ?? null]);
}
/** Stored evidence is separate from permission to publish it or retain a public cached copy. */
export function publicObservation(o: PriceObservation, now: number, history = false): boolean {
  const policy = o.source_policy;
  if (['licensed_feed', 'authenticated_api'].includes(o.access ?? '') && !policy) return false;
  return !policy || policy.public_display_allowed && (!(history || o.origin === 'historical' || o.offer.price_type === 'historic') || policy.history_allowed) &&
    (policy.expires_at === null || now < Date.parse(policy.expires_at));
}
/** Exclude embedded history when only current display is permitted; storage remains unchanged. */
export function publicObservationView(o: PriceObservation): PriceObservation {
  if (o.source_policy?.history_allowed !== false || !('price_history' in o.offer)) return o;
  const {price_history: _history, ...offer} = o.offer;
  return {...o, offer};
}

/** Latest live observation wins; historical imports cannot turn an old quote into a live one. */
export function comparePriceVersions(a: Pick<PriceObservation, 'origin' | 'observed_at' | 'observation_id'>, b: Pick<PriceObservation, 'origin' | 'observed_at' | 'observation_id'>): number {
  return (Number(a.origin === 'live') - Number(b.origin === 'live')) || (Date.parse(a.observed_at) - Date.parse(b.observed_at)) ||
    (a.observation_id < b.observation_id ? -1 : a.observation_id > b.observation_id ? 1 : 0);
}
export function latestObservations(observations: PriceObservation[]): PriceObservation[] {
  const latest = new Map<string, PriceObservation>();
  const identities = new Map<string, string>();
  for (const o of observations) {
    const identity = offerIdentity(o);
    if (identities.has(o.offer_id) && identities.get(o.offer_id) !== identity) throw new Error('Offer identity cannot change between observations');
    identities.set(o.offer_id, identity);
    const key = JSON.stringify([o.device_id, o.offer_id]), previous = latest.get(key);
    if (!previous || comparePriceVersions(o, previous) > 0) latest.set(key, o);
  }
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return [...latest.values()].sort((a, b) => compare(a.device_id, b.device_id) || compare(a.offer_id, b.offer_id));
}
function priceStatus(o: PriceObservation, now: number, maxAgeMs: number): PriceStatus {
  if (o.origin === 'historical' || o.offer.price_type === 'historic') return 'historical';
  if (o.availability === 'unavailable') return 'unavailable';
  const age = now - Date.parse(o.observed_at);
  if (age < 0) return 'unknown';
  if (age > maxAgeMs) return 'stale';
  if (o.offer.price_type === 'unverified') return 'unverified';
  if (o.offer.amount == null || !['fixed', 'from', 'range'].includes(o.offer.price_type ?? '')) return 'unknown';
  return 'current';
}
/** Validates the snapshot once and returns the per-device overlay; use it to price a few devices without revalidating. */
export function priceOverlay(snapshot: PriceSnapshot | null, now: number, maxAgeMs: number): (device: Device) => PricedDevice {
  if (!Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) throw new Error('Explicit time and nonnegative freshness window are required');
  if (snapshot) validatePriceSnapshot(snapshot);
  const byDevice = new Map<string, PriceObservation[]>();
  for (const observation of latestObservations(snapshot?.observations ?? [])) {
    const list = byDevice.get(observation.device_id) ?? [];
    list.push(observation); byDevice.set(observation.device_id, list);
  }
  return device => {
    const offers = new Map<string, PricedOffer>((device.offers ?? []).map((offer, index) => {
      const offer_id = legacyOfferId(device.id, index);
      return [offer_id, {...offer, offer_id, price_status: 'historical', price_type: 'historic'}];
    }));
    for (const stored of byDevice.get(device.id) ?? []) {
      if (!publicObservation(stored, now)) {offers.delete(stored.offer_id); continue;}
      const observation = publicObservationView(stored);
      const price_status = priceStatus(observation, now, maxAgeMs);
      offers.set(observation.offer_id, {...observation.offer, offer_id: observation.offer_id, price_status, price_observation: observation,
        ...(price_status === 'historical' ? {price_type: 'historic'} : {}),
        ...(price_status === 'unavailable' ? {amount: null, amount_max: null} : {})});
    }
    return {...device, offers: [...offers.values()]};
  };
}
export function overlayPrices(devices: Device[], snapshot: PriceSnapshot | null, now: number, maxAgeMs: number): PricedDevice[] {
  return devices.map(priceOverlay(snapshot, now, maxAgeMs));
}

/** Offline/unconfigured service is represented by null; callers may retain a dated cached snapshot. */
export async function fetchPrices(url: string, fetcher: typeof fetch = fetch): Promise<PriceSnapshot | null> {
  try {
    const response = await fetcher(url, {headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(5000)});
    if (!response.ok) return null;
    const value: unknown = await response.json(); validatePriceSnapshot(value); return value;
  } catch {return null;}
}
