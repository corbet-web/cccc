import {iso31661} from 'iso-3166';
import data from './sources.json' with {type: 'json'};

/**
 * How a listing is identified and collected. `json-ld` pins a SKU in schema.org Product markup, `shopify` pins a
 * Shopify product and variant (the page's JSON-LD offer carries the currency that product JSON lacks), and
 * `woocommerce` reads the public Store API for one product ID.
 */
export type SourceMethod = 'json-ld' | 'shopify' | 'woocommerce';
export interface MerchantSource {
  id: string;
  device_id: string;
  seller: string;
  url: string;
  method: SourceMethod;
  sku?: string;
  product_id?: string;
  variant_id?: string;
  currency: string;
  /** A storefront market (ISO 3166 alpha-2), never a claim about destination shipping. Omitted for global stores. */
  region?: string;
  region_basis?: string;
  discovered_at: string;
  /** Why this listing was accepted as the exact device and variant. */
  evidence: string;
}
/** Affiliate link slot per merchant host. Nothing is enabled until programme access is verified and configured. */
export interface AffiliateConfig {
  enabled: boolean;
  network: string | null;
  /** Contains `{url}` (raw) or `{url_encoded}`; the result must be an https URL. */
  template: string | null;
  region: string | null;
  participation_verified_at: string | null;
}
export interface MerchantConfig {affiliate: AffiliateConfig}
export interface SourceFile {schema_version: 1; merchants: Record<string, MerchantConfig>; sources: MerchantSource[]}

const countries = new Set(iso31661.map(country => country.alpha2));
const KEYS = new Set(['id', 'device_id', 'seller', 'url', 'method', 'sku', 'product_id', 'variant_id', 'currency', 'region', 'region_basis', 'discovered_at', 'evidence']);
const AFFILIATE_KEYS = ['enabled', 'network', 'template', 'region', 'participation_verified_at'];
function object(value: unknown): value is Record<string, unknown> {return !!value && typeof value === 'object' && !Array.isArray(value);}
function text(value: unknown, max = 500): value is string {return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max && !/[\n\r\t]/.test(value);}
function date(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(value).toISOString().slice(0, 10) === value;
}
export function sourceHost(url: string): string {return new URL(url).hostname.toLowerCase();}
export function validateSource(value: unknown, index = 0): asserts value is MerchantSource {
  const at = `Source ${index}`;
  if (!object(value)) throw new Error(`${at} must be an object`);
  for (const key of Object.keys(value)) if (!KEYS.has(key)) throw new Error(`${at} has unknown field ${key}`);
  if (typeof value.id !== 'string' || !/^[a-zA-Z0-9_.-]{1,140}$/.test(value.id)) throw new Error(`${at} needs a stable id of letters, digits, dot, dash and underscore`);
  const id = value.id;
  if (typeof value.device_id !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,120}$/.test(value.device_id)) throw new Error(`Source ${id} needs a catalogue device_id`);
  if (!text(value.seller, 80)) throw new Error(`Source ${id} needs a seller`);
  let url: URL;
  try {url = new URL(String(value.url));} catch {throw new Error(`Source ${id} needs an absolute URL`);}
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || String(value.url).length > 600) throw new Error(`Source ${id} needs a plain https URL without credentials or fragment`);
  if (!['json-ld', 'shopify', 'woocommerce'].includes(value.method as string)) throw new Error(`Source ${id} has an unknown method`);
  for (const key of ['sku', 'product_id', 'variant_id'] as const) if (value[key] != null && (typeof value[key] !== 'string' || !/^[^\s][^\n\r\t]{0,79}$/.test(value[key] as string))) throw new Error(`Source ${id} has an invalid ${key}`);
  if (value.method === 'json-ld' && !value.sku) throw new Error(`Source ${id}: json-ld requires the exact SKU`);
  if (value.method === 'shopify' && !(value.product_id && value.variant_id)) throw new Error(`Source ${id}: shopify requires the product and variant IDs`);
  if (value.method === 'woocommerce' && !value.product_id) throw new Error(`Source ${id}: woocommerce requires the product ID`);
  if (value.method !== 'json-ld' && value.method !== 'shopify' && value.variant_id != null) throw new Error(`Source ${id}: only Shopify sources pin a variant`);
  if (typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency)) throw new Error(`Source ${id} needs an ISO 4217 currency`);
  if (value.region != null && (typeof value.region !== 'string' || !countries.has(value.region))) throw new Error(`Source ${id} needs an ISO 3166 alpha-2 region or none`);
  if (value.region_basis != null && (!text(value.region_basis, 200) || value.region == null)) throw new Error(`Source ${id}: region_basis requires a region and short text`);
  if (!date(value.discovered_at)) throw new Error(`Source ${id} needs a discovered_at date`);
  if (!text(value.evidence, 600)) throw new Error(`Source ${id} needs matching evidence`);
}
export function validateAffiliate(host: string, value: unknown): asserts value is AffiliateConfig {
  if (!object(value) || Object.keys(value).some(key => !AFFILIATE_KEYS.includes(key)) || AFFILIATE_KEYS.some(key => !(key in value))) throw new Error(`Merchant ${host} needs the complete affiliate slot`);
  if (typeof value.enabled !== 'boolean') throw new Error(`Merchant ${host}: affiliate.enabled must be a boolean`);
  if (!value.enabled) return;
  if (!text(value.network, 80) || !text(value.template, 600) || !/\{url(?:_encoded)?\}/.test(value.template) || !value.template.startsWith('https://') ||
      typeof value.region !== 'string' || !countries.has(value.region) || !date(value.participation_verified_at)) {
    throw new Error(`Merchant ${host}: an enabled affiliate needs network, https template with {url}, region and dated participation verification`);
  }
}
/** Strict load-time validation shared by the YAML tooling, tests and the scheduled function. */
export function validateSourceFile(value: unknown): SourceFile {
  if (!object(value) || value.schema_version !== 1 || !object(value.merchants) || !Array.isArray(value.sources) || Object.keys(value).length !== 3) throw new Error('Invalid price source file');
  const merchants: Record<string, MerchantConfig> = {};
  for (const [host, merchant] of Object.entries(value.merchants)) {
    if (!/^[a-z0-9.-]+$/.test(host) || !object(merchant) || Object.keys(merchant).join() !== 'affiliate') throw new Error(`Invalid merchant ${host}`);
    validateAffiliate(host, merchant.affiliate);
    merchants[host] = {affiliate: merchant.affiliate};
  }
  const ids = new Set<string>(), listings = new Set<string>();
  value.sources.forEach((source, index) => {
    validateSource(source, index);
    if (ids.has(source.id)) throw new Error(`Duplicate source id ${source.id}`);
    ids.add(source.id);
    const listing = JSON.stringify([source.device_id, source.url, source.variant_id ?? source.sku ?? source.product_id]);
    if (listings.has(listing)) throw new Error(`Source ${source.id} duplicates a listing`);
    listings.add(listing);
    if (!merchants[sourceHost(source.url)]) throw new Error(`Source ${source.id} has no merchant entry for ${sourceHost(source.url)}`);
  });
  return {schema_version: 1, merchants, sources: value.sources};
}
const loaded = validateSourceFile(data);
export const MERCHANT_SOURCES: readonly MerchantSource[] = loaded.sources;
export const MERCHANTS: Readonly<Record<string, MerchantConfig>> = loaded.merchants;
export const DISABLED_AFFILIATE: AffiliateConfig = {enabled: false, network: null, template: null, region: null, participation_verified_at: null};

/** Spread each host evenly across the order so any window of consecutive sources touches many merchants. Stable for a given list. */
export function rotationOrder(sources: readonly MerchantSource[]): MerchantSource[] {
  const byHost = new Map<string, MerchantSource[]>();
  for (const source of [...sources].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    const host = sourceHost(source.url), list = byHost.get(host) ?? [];
    list.push(source); byHost.set(host, list);
  }
  const keyed = [...byHost.entries()].flatMap(([host, list]) => list.map((source, index) => ({source, host, at: (index + 0.5) / list.length})));
  return keyed.sort((a, b) => a.at - b.at || (a.host < b.host ? -1 : a.host > b.host ? 1 : 0)).map(entry => entry.source);
}
