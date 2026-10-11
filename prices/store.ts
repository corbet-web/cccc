import {offerIdentity, validateObservation, type PriceObservation} from '../src/prices.ts';

export interface PriceStatement {
  bind(...values: (string | number | null)[]): PriceStatement;
  run(): Promise<{meta: {changes: number}}>;
  all<T>(): Promise<{results: T[]}>;
}
/** A prepared-statement boundary only; adapters own credentials and connection lifecycle. */
export interface PriceDatabase {prepare(sql: string): PriceStatement}
export interface PriceRepository {
  readonly historyWindow?: number;
  append(observation: PriceObservation): Promise<boolean>;
  latest(): Promise<PriceObservation[]>;
  history(deviceId: string): Promise<PriceObservation[]>;
}
export class ObservationConflict extends Error {}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]));
  return value;
}
export function observationJSON(value: PriceObservation): string {return JSON.stringify(canonical(value));}
export class PriceStore {
  constructor(database: PriceDatabase) {this.database = database;}
  private database: PriceDatabase;
  async append(observation: PriceObservation): Promise<boolean> {
    validateObservation(observation);
    const json = observationJSON(observation);
    const {meta} = await this.database.prepare(`INSERT INTO price_observations
      (observation_id, offer_id, device_id, observed_at, origin, offer_identity, observation_json) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(observation_id) DO NOTHING`).bind(observation.observation_id, observation.offer_id, observation.device_id, observation.observed_at, observation.origin, offerIdentity(observation), json).run()
      .catch(error => {if (String(error).includes('offer identity cannot change')) throw new ObservationConflict('Seller, variant, currency, region and merchant listing require distinct offer IDs'); throw error;});
    if (meta.changes) return true;
    const {results} = await this.database.prepare('SELECT observation_json FROM price_observations WHERE observation_id = ?').bind(observation.observation_id).all<{observation_json: string}>();
    if (results[0]?.observation_json !== json) throw new ObservationConflict('An observation ID cannot be reused for changed evidence');
    return false;
  }
  async latest(): Promise<PriceObservation[]> {
    return this.read(`SELECT observation_json FROM (
      SELECT device_id, offer_id, observation_json, ROW_NUMBER() OVER (
        PARTITION BY device_id, offer_id ORDER BY (origin = 'live') DESC, julianday(observed_at) DESC, observation_id COLLATE BINARY DESC
      ) AS rank FROM price_observations
    ) WHERE rank = 1 ORDER BY device_id COLLATE BINARY, offer_id COLLATE BINARY`);
  }
  async history(deviceId: string): Promise<PriceObservation[]> {
    return this.read('SELECT observation_json FROM price_observations WHERE device_id = ? ORDER BY julianday(observed_at), observation_id COLLATE BINARY', deviceId);
  }
  private async read(sql: string, ...values: string[]): Promise<PriceObservation[]> {
    const {results} = await this.database.prepare(sql).bind(...values).all<{observation_json: string}>();
    return results.map(row => {const value: unknown = JSON.parse(row.observation_json); validateObservation(value); return value;});
  }
}
