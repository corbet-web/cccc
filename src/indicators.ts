import {iso31661} from 'iso-3166';

/**
 * Static price indicators: dated research data reviewed through Git, separate from live merchant observations.
 *  - `list`: a price the manufacturer publishes on its own site (list price / MSRP).
 *  - `archived`: a price read from an Internet Archive capture; historical, never current.
 *  - `quote`: no public price; the manufacturer documents dealer or quote sales.
 *  - `unknown`: nothing could be established, with the reason.
 */
export type IndicatorKind = 'list' | 'archived' | 'quote' | 'unknown';
export interface Indicator {
  kind: IndicatorKind;
  device_id?: string;
  amount?: number;
  amount_max?: number;
  currency?: string;
  /** Storefront market (ISO 3166 alpha-2), only when the page states it. */
  region?: string;
  variant?: string;
  source_url?: string;
  /** Archived indicators: the live page that was captured. */
  original_url?: string;
  observed_at?: string;
  captured_at?: string;
  method?: string;
  tax?: string;
  /** Quote indicators: the wording found on the page. */
  evidence?: string;
  /** Unknown indicators: why nothing could be established. */
  reason?: string;
  notes?: string;
  /** Compact form only: the capture date for archived indicators, otherwise the observation date. */
  date?: string;
}
export interface IndicatorFile {schema_version: 1; indicators: Indicator[]}

export const INDICATOR_KINDS: readonly IndicatorKind[] = ['list', 'archived', 'quote', 'unknown'];
const KEYS = ['device_id', 'kind', 'amount', 'amount_max', 'currency', 'region', 'variant', 'source_url', 'original_url', 'observed_at', 'captured_at', 'method', 'tax', 'evidence', 'reason', 'notes'];
export const INDICATOR_KEYS: readonly string[] = KEYS;
export const INDICATOR_METHODS = ['json-ld', 'meta', 'html-text', 'embedded-json', 'pdf-text', 'wayback-json-ld', 'wayback-meta', 'wayback-html', 'wayback-embedded-json', 'page-text', 'manual'] as const;
const countries = new Set(iso31661.map(country => country.alpha2));

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function line(value: unknown, max: number): value is string {return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max && !/[\n\r\t]/.test(value);}
export function isoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
function plainURL(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 700) return false;
  try {const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && !u.hash;} catch {return false;}
}

/** `https://web.archive.org/web/20250304102233/https://example.com/p` -> its 14-digit timestamp and original URL. */
export function parseArchiveURL(url: string): {timestamp: string; date: string; original: string} | null {
  const match = /^https?:\/\/web\.archive\.org\/web\/(\d{14})(?:[a-z]{2}_)?\/(https?:\/\/.+)$/.exec(url);
  if (!match) return null;
  const date = `${match[1].slice(0, 4)}-${match[1].slice(4, 6)}-${match[1].slice(6, 8)}`;
  return isoDate(date) ? {timestamp: match[1], date, original: match[2]} : null;
}
/** The user-facing capture URL (no `id_` raw modifier), so the page opens with the archive's banner. */
export function archiveURL(timestamp: string, original: string): string {return `https://web.archive.org/web/${timestamp}/${original}`;}

/** Strict load-time validation shared by the YAML tooling, the build and the tests. `today` bounds observation dates. */
export function validateIndicator(value: unknown, index = 0, today = new Date().toISOString().slice(0, 10)): asserts value is Indicator & {device_id: string} {
  const at = `Indicator ${index}`;
  if (!object(value)) throw new Error(`${at} must be an object`);
  for (const key of Object.keys(value)) if (!KEYS.includes(key)) throw new Error(`${at} has unknown field ${key}`);
  const name = `${at} (${String(value.device_id)}, ${String(value.kind)})`;
  if (typeof value.device_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/.test(value.device_id)) throw new Error(`${at} needs a catalogue device_id`);
  if (!INDICATOR_KINDS.includes(value.kind as IndicatorKind)) throw new Error(`${name} has an unknown kind`);
  const kind = value.kind as IndicatorKind;
  const priced = kind === 'list' || kind === 'archived';
  for (const key of ['amount', 'amount_max'] as const) {
    if (value[key] == null) continue;
    if (!priced) throw new Error(`${name} must not carry ${key}`);
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || (value[key] as number) <= 0 || Math.abs((value[key] as number) * 100 - Math.round((value[key] as number) * 100)) > 1e-6) throw new Error(`${name} has an invalid ${key}`);
  }
  if (priced) {
    if (value.amount == null) throw new Error(`${name} needs an amount`);
    if (value.amount_max != null && (value.amount_max as number) <= (value.amount as number)) throw new Error(`${name} has an invalid price range`);
    if (typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency)) throw new Error(`${name} needs an ISO 4217 currency`);
    if (!INDICATOR_METHODS.includes(value.method as typeof INDICATOR_METHODS[number])) throw new Error(`${name} needs a known method`);
  } else for (const key of ['currency', 'tax', 'region'] as const) if (value[key] != null) throw new Error(`${name} must not carry ${key}`);
  if (value.region != null && (typeof value.region !== 'string' || !countries.has(value.region))) throw new Error(`${name} needs an ISO 3166 alpha-2 region or none`);
  if (value.variant != null && !line(value.variant, 120)) throw new Error(`${name} has an invalid variant`);
  if (value.tax != null && !['included', 'excluded', 'unspecified'].includes(value.tax as string)) throw new Error(`${name} has an invalid tax statement`);
  for (const key of ['notes', 'evidence', 'reason'] as const) if (value[key] != null && !line(value[key], 400)) throw new Error(`${name} has an invalid ${key}`);
  for (const key of ['source_url', 'original_url'] as const) if (value[key] != null && !plainURL(value[key])) throw new Error(`${name} has an invalid ${key}`);
  for (const key of ['observed_at', 'captured_at'] as const) if (value[key] != null && (!isoDate(value[key]) || (value[key] as string) > today)) throw new Error(`${name} has an invalid ${key}`);
  if (kind === 'archived') {
    const archive = typeof value.source_url === 'string' ? parseArchiveURL(value.source_url) : null;
    if (!archive) throw new Error(`${name} needs a web.archive.org capture URL as source_url`);
    if (value.captured_at !== archive.date) throw new Error(`${name}: captured_at must equal the capture date in the URL`);
    if (value.original_url !== archive.original) throw new Error(`${name}: original_url must be the URL inside the capture URL`);
    if (value.observed_at != null) throw new Error(`${name}: archived indicators carry captured_at only`);
    if (typeof value.method !== 'string' || !value.method.startsWith('wayback-')) throw new Error(`${name}: archived indicators use a wayback method`);
  } else {
    if (value.captured_at != null || value.original_url != null) throw new Error(`${name} must not carry capture fields`);
    if (!isoDate(value.observed_at)) throw new Error(`${name} needs an observed_at date`);
    if (typeof value.source_url === 'string' && parseArchiveURL(value.source_url)) throw new Error(`${name}: web archive sources are archived indicators`);
    if (priced && typeof value.method === 'string' && value.method.startsWith('wayback-')) throw new Error(`${name}: wayback methods are archived indicators`);
  }
  if (kind !== 'archived' && kind !== 'unknown' && value.source_url == null) throw new Error(`${name} needs a source_url`);
  if (kind === 'quote' && !line(value.evidence, 300)) throw new Error(`${name} needs the quoted evidence`);
  if (kind === 'unknown' && !line(value.reason, 300)) throw new Error(`${name} needs a reason`);
  if (kind !== 'quote' && kind !== 'unknown' && (value.evidence != null || value.reason != null)) throw new Error(`${name} must not carry evidence or reason text`);
  if (kind === 'quote' && value.reason != null || kind === 'unknown' && value.evidence != null) throw new Error(`${name} carries the wrong explanation field`);
}
/** One indicator of a kind per device, market, currency, variant and source; the file is the reviewed list. */
export function indicatorKey(i: Indicator): string {return JSON.stringify([i.device_id, i.kind, i.currency ?? null, i.region ?? null, i.variant ?? null, i.source_url ?? null]);}
export function validateIndicatorFile(value: unknown, deviceIds?: ReadonlySet<string>, today?: string): IndicatorFile {
  if (!object(value) || value.schema_version !== 1 || !Array.isArray(value.indicators) || Object.keys(value).length !== 2) throw new Error('Invalid indicator file');
  const seen = new Set<string>();
  value.indicators.forEach((entry, index) => {
    validateIndicator(entry, index, today);
    if (deviceIds && !deviceIds.has(entry.device_id)) throw new Error(`Indicator ${index} names unknown device ${entry.device_id}`);
    const key = indicatorKey(entry);
    if (seen.has(key)) throw new Error(`Indicator ${index} duplicates ${entry.device_id} ${entry.kind}`);
    seen.add(key);
  });
  return {schema_version: 1, indicators: value.indicators as Indicator[]};
}

export const indicatorDate = (i: Indicator): string | undefined => i.captured_at ?? i.observed_at ?? i.date;
/** What the compact catalogue index carries: kind, amount, currency, market and one date. */
export function compactIndicator(i: Indicator): Indicator {
  const date = indicatorDate(i);
  return {kind: i.kind, ...(i.amount != null ? {amount: i.amount} : {}), ...(i.amount_max != null ? {amount_max: i.amount_max} : {}), ...(i.currency ? {currency: i.currency} : {}),
    ...(i.region ? {region: i.region} : {}), ...(date ? {date} : {}), ...(i.kind === 'unknown' && i.reason ? {reason: i.reason} : {})};
}
export function indicatorsByDevice(file: IndicatorFile): Map<string, Indicator[]> {
  const rank = {list: 0, archived: 1, quote: 2, unknown: 3};
  const map = new Map<string, Indicator[]>();
  for (const i of file.indicators) {const list = map.get(i.device_id!) ?? []; list.push(i); map.set(i.device_id!, list);}
  for (const list of map.values()) list.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.currency ?? '').localeCompare(b.currency ?? '') || (a.region ?? '').localeCompare(b.region ?? '') || (indicatorDate(b) ?? '').localeCompare(indicatorDate(a) ?? ''));
  return map;
}
/** Dates are shown as the month: precise enough for a price, short enough for a table cell. */
export const monthOf = (date: string | undefined): string => date ? date.slice(0, 7) : 'date unknown';
