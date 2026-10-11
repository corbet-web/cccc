import {comparePriceVersions, offerIdentity, publicObservation, validateObservation, validatePriceSnapshot, type PriceObservation, type PriceSnapshot} from '../src/prices.ts';
import {ObservationConflict, observationJSON, type PriceRepository} from './store.ts';

/** All reads must be strong; conditional writes are atomic for one key, never across keys. */
export interface PriceBlobs {
  get(key: string): Promise<{value: unknown; etag: string} | null>;
  put(key: string, value: unknown, condition: {onlyIfNew: true} | {onlyIfMatch: string}): Promise<boolean>;
  delete(key: string): Promise<void>;
  list(prefix: string): AsyncIterable<string>;
}
interface Version {
  observation_id: string;
  offer_id: string;
  device_id: string;
  origin: PriceObservation['origin'];
  observed_at: string;
}
interface Entry extends Version {observation?: PriceObservation}
interface Projection {schema_version: 1; entries: Entry[]}
const PROJECTION = 'latest-v1';
const HISTORY_WINDOW = 100;
function chronological(a: PriceObservation, b: PriceObservation): number {
  return Date.parse(a.observed_at) - Date.parse(b.observed_at) || (a.observation_id < b.observation_id ? -1 : a.observation_id > b.observation_id ? 1 : 0);
}
function readHistory(value: unknown, deviceId: string): PriceSnapshot {
  validatePriceSnapshot(value);
  if (value.observations.length > HISTORY_WINDOW || value.observations.some(o => o.device_id !== deviceId)) throw new Error('Invalid price history window');
  return value;
}
function version(o: PriceObservation): Version {
  return {observation_id: o.observation_id, offer_id: o.offer_id, device_id: o.device_id, origin: o.origin, observed_at: o.observed_at};
}
function expired(o: PriceObservation, now: number): boolean {
  return !!o.source_policy?.expires_at && now >= Date.parse(o.source_policy.expires_at);
}
function transient(o: PriceObservation): boolean {
  return o.source_policy?.history_allowed === false || o.source_policy?.expires_at != null;
}
async function hash(value: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function observationKey(o: PriceObservation): Promise<string> {
  return `${transient(o) ? 'transient' : 'history'}/${await hash(o.device_id)}/${await hash(o.observation_id)}`;
}
function readProjection(value: unknown): Projection {
  if (!value || typeof value !== 'object' || !('schema_version' in value) || value.schema_version !== 1 || !('entries' in value) || !Array.isArray(value.entries)) throw new Error('Invalid price projection');
  const seen = new Set<string>();
  for (const entry of value.entries) {
    if (!entry || typeof entry !== 'object' || !['offer_id', 'device_id', 'observation_id'].every(key => typeof entry[key] === 'string' && /^[a-zA-Z0-9:_./-]{1,240}$/.test(entry[key])) ||
        !['live', 'historical'].includes(entry.origin) || typeof entry.observed_at !== 'string' || !Number.isFinite(Date.parse(entry.observed_at)) || seen.has(entry.offer_id)) throw new Error('Invalid price projection entry');
    seen.add(entry.offer_id);
    if (entry.observation) {
      validateObservation(entry.observation);
      if (JSON.stringify(version(entry.observation)) !== JSON.stringify({observation_id: entry.observation_id, offer_id: entry.offer_id, device_id: entry.device_id, origin: entry.origin, observed_at: entry.observed_at})) throw new Error('Price projection identity mismatch');
    }
  }
  return value as Projection;
}

/** Private store. Permanent history and deletable quotes have distinct prefixes. */
export class BlobPriceStore implements PriceRepository {
  readonly historyWindow: number = HISTORY_WINDOW;
  constructor(private blobs: PriceBlobs, private options: {context?: string; now?: () => Date} = {}) {}
  private time(): number {return (this.options.now ?? (() => new Date()))().getTime();}
  private writer(): void {if (this.options.context !== 'production') throw new Error('Price writes require the production collector');}
  async append(observation: PriceObservation): Promise<boolean> {return (await this.appendBatch([observation])) > 0;}
  async appendBatch(observations: PriceObservation[]): Promise<number> {
    this.writer();
    let created = 0;
    for (const observation of observations) {
      validateObservation(observation);
      const json = observationJSON(observation);
      if (new TextEncoder().encode(json).length > 65536 || Date.parse(observation.observed_at) > this.time()) throw new Error('Invalid observation size or future date');
      const eventKey = `event/${await hash(observation.observation_id)}`, fingerprint = await hash(json);
      if (!await this.blobs.put(eventKey, fingerprint, {onlyIfNew: true}) && (await this.blobs.get(eventKey))?.value !== fingerprint) throw new ObservationConflict('An observation ID cannot be reused for changed evidence');
      const identityKey = `identity/${await hash(observation.offer_id)}`, identity = offerIdentity(observation);
      if (!await this.blobs.put(identityKey, identity, {onlyIfNew: true})) {
        if ((await this.blobs.get(identityKey))?.value !== identity) throw new ObservationConflict('Seller, variant, currency, region and merchant listing require distinct offer IDs');
      }
      // Expired retries retain only a watermark, preventing resurrection of older prices.
      if (!expired(observation, this.time())) {
        const key = await observationKey(observation);
        if (await this.blobs.put(key, JSON.parse(json), {onlyIfNew: true})) created++;
        else {
          const existing = await this.blobs.get(key);
          if (!existing || observationJSON(existing.value as PriceObservation) !== json) throw new ObservationConflict('An observation ID cannot be reused for changed evidence');
        }
      }
    }
    // A failed projection publication leaves observations repairable; retries still publish.
    await this.publish(observations);
    await this.publishHistories(observations);
    await this.purgeExpired();
    return created;
  }
  private async publish(observations: PriceObservation[]): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const current = await this.blobs.get(PROJECTION), state = current ? readProjection(current.value) : {schema_version: 1 as const, entries: []};
      const entries = new Map(state.entries.map(entry => [entry.offer_id, entry]));
      for (const o of observations) {
        const old = entries.get(o.offer_id);
        if (old && old.device_id !== o.device_id) throw new ObservationConflict('Offer identity cannot cross devices');
        if (!old || comparePriceVersions(o, old) > 0 || comparePriceVersions(o, old) === 0 && old.observation) entries.set(o.offer_id, {...version(o), ...(!expired(o, this.time()) ? {observation: o} : {})});
      }
      // Expiry redacts the compact copy first. The non-price watermark deliberately remains.
      for (const [id, entry] of entries) if (entry.observation && expired(entry.observation, this.time())) entries.set(id, version(entry.observation));
      const next: Projection = {schema_version: 1, entries: [...entries.values()].sort((a, b) => a.offer_id < b.offer_id ? -1 : a.offer_id > b.offer_id ? 1 : 0)};
      if (current && JSON.stringify(state) === JSON.stringify(next)) return;
      if (await this.blobs.put(PROJECTION, next, current ? {onlyIfMatch: current.etag} : {onlyIfNew: true})) return;
    }
    throw new Error('Price projection publication conflicted; retry or repair required');
  }
  async latest(): Promise<PriceObservation[]> {
    const current = await this.blobs.get(PROJECTION);
    return current ? readProjection(current.value).entries.flatMap(entry => entry.observation ? [entry.observation] : []) : [];
  }
  async history(deviceId: string): Promise<PriceObservation[]> {
    const cached = await this.blobs.get(`history-window-v1/${await hash(deviceId)}`);
    return cached ? readHistory(cached.value, deviceId).observations.filter(o => publicObservation(o, this.time(), true)) : [];
  }
  private async publishHistories(observations: PriceObservation[], devices: string[] = []): Promise<void> {
    for (const deviceId of new Set([...devices, ...observations.map(o => o.device_id)])) {
      const key = `history-window-v1/${await hash(deviceId)}`;
      let published = false;
      for (let attempt = 0; attempt < 6; attempt++) {
        const current = await this.blobs.get(key), previous = current ? readHistory(current.value, deviceId).observations : [];
        const merged = new Map([...previous, ...observations.filter(o => o.device_id === deviceId)].map(o => [o.observation_id, o]));
        const window = [...merged.values()].filter(o => publicObservation(o, this.time(), true)).sort(chronological).slice(-HISTORY_WINDOW);
        if ((!current && !window.length) || previous.map(observationJSON).join('\n') === window.map(observationJSON).join('\n')) {published = true; break;}
        const next: PriceSnapshot = {schema_version: 1, generated_at: new Date(this.time()).toISOString(), observations: window};
        if (await this.blobs.put(key, next, current ? {onlyIfMatch: current.etag} : {onlyIfNew: true})) {published = true; break;}
      }
      if (!published) throw new Error('Price history publication conflicted; retry or repair required');
    }
  }
  async purgeExpired(): Promise<number> {
    this.writer();
    const quotes: {key: string; observation: PriceObservation}[] = [];
    for await (const key of this.blobs.list('transient/')) {
      const stored = await this.blobs.get(key);
      if (!stored) continue;
      validateObservation(stored.value);
      quotes.push({key, observation: stored.value});
    }
    // An expired orphan must advance the watermark before deletion, even if a prior
    // invocation persisted its quote but died before publishing the latest copy.
    await this.publish(quotes.map(quote => quote.observation));
    const current = await this.blobs.get(PROJECTION), latest = new Map(current ? readProjection(current.value).entries.map(entry => [entry.offer_id, entry]) : []);
    await this.publishHistories(quotes.map(quote => quote.observation), [...latest.values()].map(entry => entry.device_id));
    let removed = 0;
    for (const {key, observation: o} of quotes) {
      const newest = latest.get(o.offer_id);
      if (expired(o, this.time()) || o.source_policy?.history_allowed === false && newest && comparePriceVersions(newest, o) > 0) {await this.blobs.delete(key); removed++;}
    }
    return removed;
  }
  /** Use only after interrupted writes or migration; public latest reads never scan history. */
  async repair(): Promise<void> {
    this.writer();
    const values: PriceObservation[] = [];
    for (const prefix of ['history/', 'transient/']) for await (const key of this.blobs.list(prefix)) {
      const stored = await this.blobs.get(key);
      if (!stored) continue;
      validateObservation(stored.value);
      values.push(stored.value);
    }
    await this.publish(values);
    await this.publishHistories(values);
    await this.purgeExpired();
  }
}
