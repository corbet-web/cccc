import {parseHTML} from 'linkedom';
import {validateObservation, type PriceObservation} from '../src/prices.ts';
import {type AffiliateConfig, type MerchantConfig, type MerchantSource, MERCHANTS, MERCHANT_SOURCES, rotationOrder, sourceHost} from './sources.ts';
import {ObservationConflict} from './store.ts';
import {HostScheduler, batchQuota, planWindow, runWindow} from './batch.ts';

export const COLLECTOR_AGENT = 'cccc-price-collector/1.0 (+https://cccc.corbet.ch)';
const MAX_BODY = 2 * 1024 * 1024;
const MAX_ROBOTS = 256 * 1024;

export function record(value: unknown): value is Record<string, unknown> {return !!value && typeof value === 'object' && !Array.isArray(value);}
function type(value: Record<string, unknown>, name: string): boolean {return value['@type'] === name || Array.isArray(value['@type']) && value['@type'].includes(name);}
function productURL(value: unknown, source: Pick<MerchantSource, 'url'>): boolean {
  if (typeof value !== 'string') return false;
  try {const a = new URL(value, source.url), b = new URL(source.url); return a.protocol === 'https:' && !a.username && !a.password && a.origin === b.origin && a.pathname.replace(/\/$/, '') === b.pathname.replace(/\/$/, '');} catch {return false;}
}
function amount(value: unknown): number {
  if (!(typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value) || typeof value === 'number' && Number.isFinite(value))) throw new Error('Missing exact numeric price');
  const n = Number(value);
  if (!Number.isSafeInteger(Math.round(n * 100)) || n <= 0 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw new Error('Invalid native price');
  return n;
}
function identifier(value: unknown): string | null {return typeof value === 'string' || typeof value === 'number' ? String(value) : null;}
function markupJSON(text: string): unknown {
  // Some Shopify themes emit literal line breaks in product descriptions. Escape
  // those characters only inside strings; never alter structure or price text.
  let normalized = '', quoted = false, escaped = false;
  for (const character of text) {
    if (quoted && !escaped && /[\n\r\t]/.test(character)) normalized += JSON.stringify(character).slice(1, -1);
    else normalized += character;
    if (escaped) escaped = false;
    else if (quoted && character === '\\') escaped = true;
    else if (character === '"') quoted = !quoted;
  }
  return JSON.parse(normalized);
}
/** Inert schema.org Product nodes of a page; no merchant script ever executes. Malformed blocks fail closed. */
export function productMarkup(html: string): {document: Document; products: Record<string, unknown>[]} {
  const {document} = parseHTML(html), products: Record<string, unknown>[] = [];
  let nodes = 0;
  function visit(value: unknown, depth = 0): void {
    if (++nodes > 10000 || depth > 50) throw new Error('Product markup exceeds parsing limits');
    if (Array.isArray(value)) {for (const item of value) visit(item, depth + 1); return;}
    if (!record(value)) return;
    if (type(value, 'Product')) products.push(value);
    for (const item of Object.values(value)) if (record(item) || Array.isArray(item)) visit(item, depth + 1);
  }
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) visit(markupJSON(script.textContent ?? ''));
  return {document, products};
}
const AVAILABLE = /^(?:https?:\/\/schema\.org\/)?(?:InStock|OnlineOnly|LimitedAvailability)$/, UNAVAILABLE = /^(?:https?:\/\/schema\.org\/)?(?:OutOfStock|SoldOut|Discontinued)$/;
interface Quote {
  price: number; currency: string; availability: PriceObservation['availability']; stock: string; tax: string; validUntil?: string; evidenceURL: string;
  /** What the merchant text says about the product, kept separate from collection time. */
  note: string;
}
function variantLabel(source: MerchantSource): string {
  return [source.sku && `SKU ${source.sku}`, source.product_id && `product ${source.product_id}`, source.variant_id && `variant ${source.variant_id}`].filter(Boolean).join('; ');
}
function quoteObservation(source: MerchantSource, quote: Quote, observedAt: Date): PriceObservation {
  const observation: PriceObservation = {
    observation_id: `public:${source.id}:${observedAt.toISOString().replace(/[^0-9TZ]/g, '')}`,
    offer_id: `public:${source.id}:${source.variant_id ?? source.sku ?? source.product_id}:${source.currency}`,
    device_id: source.device_id, observed_at: observedAt.toISOString(), origin: 'live', access: 'public', availability: quote.availability,
    source_url: source.url, merchant_url: source.url, ...(source.region ? {region: source.region} : {}),
    source_policy: {public_display_allowed: true, history_allowed: true, expires_at: null},
    offer: {seller: source.seller, amount: quote.price, currency: source.currency, price_type: 'fixed',
      stock: quote.stock, url: source.url, checked_at: observedAt.toISOString().slice(0, 10),
      variant: variantLabel(source),
      shipping: 'Destination eligibility and fees unverified', tax: quote.tax,
      notes: quote.note,
      ...(quote.validUntil != null ? {merchant_price_valid_until: quote.validUntil} : {}),
    },
  };
  validateObservation(observation); return observation;
}
const PUBLIC_NOTE = 'Public merchant product markup; stock is the merchant claim, not destination delivery. Before any coupon.';
/** Parse only inert product JSON-LD and HTML identity attributes; never execute merchant scripts. */
export function merchantObservation(source: MerchantSource, html: string, observedAt: Date): PriceObservation {
  if (!Number.isFinite(observedAt.getTime())) throw new Error('An actual observation time is required');
  if (source.method === 'woocommerce') throw new Error('WooCommerce sources use the Store API');
  const {document, products} = productMarkup(html);
  const shopify = source.method === 'shopify';
  const matches = products.filter(product => {
    if (!shopify && !(identifier(product.sku) === source.sku || identifier(product.mpn) === source.sku)) return false;
    const urls = [product.url, record(product.mainEntityOfPage) ? product.mainEntityOfPage['@id'] : undefined].filter(value => value != null);
    return urls.length ? urls.some(value => productURL(value, source)) : !shopify;
  });
  if (!matches.length) throw new Error('Product SKU or merchant URL is missing or ambiguous');
  if (source.method === 'json-ld' && source.product_id) {
    const roots = [...document.querySelectorAll(`[data-product-id="${source.product_id}"], [data-productid="${source.product_id}"]`)];
    if (!roots.length) throw new Error('Exact product ID not present in product markup');
    const variants = roots.flatMap(root => [...root.querySelectorAll('input[name="id"]')].map(input => input.getAttribute('value')));
    if (!variants.length || variants.some(id => id !== source.variant_id)) throw new Error('Exact selected variant ID not present in product markup');
  }
  // Themes and apps often emit the same product twice. Duplicates may only be merged when they agree on the quote.
  let quotes: Quote[];
  if (matches.length === 1) quotes = [productQuote(source, matches[0], observedAt)];
  else {
    try {quotes = matches.map(product => productQuote(source, product, observedAt));} catch {throw new Error('Product SKU or merchant URL is missing or ambiguous');}
    const agreed = new Set(quotes.map(quote => JSON.stringify([quote.price, quote.currency, quote.availability])));
    if (agreed.size !== 1) throw new Error('Product SKU or merchant URL is missing or ambiguous');
  }
  return quoteObservation(source, quotes[0], observedAt);
}
function productQuote(source: MerchantSource, product: Record<string, unknown>, observedAt: Date): Quote {
  if (source.product_id && product.productID != null && String(product.productID) !== source.product_id) throw new Error('Product ID mismatch');
  const shopify = source.method === 'shopify';
  const allOffers = Array.isArray(product.offers) ? product.offers : [product.offers];
  const offers = allOffers.filter((offer): offer is Record<string, unknown> => {
    if (!record(offer) || !type(offer, 'Offer')) return false;
    if (offer.url == null) return !shopify;
    if (!productURL(offer.url, source)) return false;
    const variant = new URL(offer.url as string, source.url).searchParams.get('variant');
    return source.variant_id ? variant === source.variant_id || variant === null && allOffers.length === 1 : variant === null;
  });
  if (offers.length !== 1) throw new Error('Exact variant offer is missing or ambiguous');
  const offer = offers[0], specification = record(offer.priceSpecification) ? offer.priceSpecification : undefined;
  if (source.sku && offer.sku != null && identifier(offer.sku) !== source.sku) throw new Error('Offer SKU mismatch');
  if (offer.itemCondition != null && !/NewCondition$/.test(String(offer.itemCondition))) throw new Error('Only new items are collected');
  const currency = offer.priceCurrency ?? specification?.priceCurrency;
  if (currency !== source.currency) throw new Error('Native currency mismatch or unknown');
  const price = amount(offer.price ?? specification?.price);
  if (specification && (specification.priceCurrency != null && specification.priceCurrency !== source.currency ||
      specification.price != null && amount(specification.price) !== price)) throw new Error('Contradictory price specification');
  const availability = offer.availability;
  if (availability != null && (typeof availability !== 'string' || !AVAILABLE.test(availability) && !UNAVAILABLE.test(availability))) throw new Error('Stock state is unknown or unsupported');
  if (offer.priceValidUntil != null && (typeof offer.priceValidUntil !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(offer.priceValidUntil) ||
      !Number.isFinite(Date.parse(offer.priceValidUntil)) || new Date(offer.priceValidUntil).toISOString().slice(0, 10) !== offer.priceValidUntil || offer.priceValidUntil < observedAt.toISOString().slice(0, 10))) throw new Error('Merchant price validity is invalid or expired');
  const tax = specification?.valueAddedTaxIncluded;
  return {price, currency: source.currency, evidenceURL: source.url, note: PUBLIC_NOTE,
    availability: availability == null ? 'unknown' : UNAVAILABLE.test(availability as string) ? 'unavailable' : 'available',
    stock: (availability as string | undefined) ?? 'Not stated by the merchant',
    tax: tax === false || tax === 'false' ? 'Excluded' : tax === true || tax === 'true' ? 'Included' : 'Unspecified',
    ...(offer.priceValidUntil != null ? {validUntil: offer.priceValidUntil as string} : {})};
}
/** The public WooCommerce Store API location for one product ID on the source's origin. */
export function wooAPIURL(source: Pick<MerchantSource, 'url' | 'product_id'>): string {return `${new URL(source.url).origin}/wp-json/wc/store/v1/products/${source.product_id}`;}
/** A simple (non-variable) WooCommerce product from the public Store API: exact ID, permalink, SKU and currency. */
export function wooObservation(source: MerchantSource, value: unknown, observedAt: Date): PriceObservation {
  if (!Number.isFinite(observedAt.getTime())) throw new Error('An actual observation time is required');
  if (source.method !== 'woocommerce' || !record(value) || !record(value.prices)) throw new Error('Unexpected WooCommerce product');
  if (String(value.id) !== source.product_id || !productURL(value.permalink, source) || value.type !== 'simple') throw new Error('WooCommerce product identity mismatch');
  if (source.sku && value.sku !== source.sku) throw new Error('WooCommerce SKU mismatch');
  const prices = value.prices, minor = prices.currency_minor_unit;
  if (prices.currency_code !== source.currency || !Number.isInteger(minor) || (minor as number) < 0 || (minor as number) > 3 || typeof prices.price !== 'string' || !/^\d{1,12}$/.test(prices.price)) throw new Error('Native currency mismatch or unknown price');
  const price = Number(prices.price) / 10 ** (minor as number);
  if (!(price > 0)) throw new Error('Invalid native price');
  if (prices.sale_price !== prices.price && prices.regular_price !== prices.price) throw new Error('Contradictory price fields');
  if (typeof value.is_in_stock !== 'boolean' || value.is_purchasable === false) throw new Error('Stock state is unknown or unsupported');
  const backorder = value.is_on_backorder === true;
  return quoteObservation(source, {price, currency: source.currency, evidenceURL: source.url, availability: backorder ? 'unknown' : value.is_in_stock ? 'available' : 'unavailable',
    stock: backorder ? 'On backorder' : value.is_in_stock ? 'In stock' : 'Out of stock', tax: 'Unspecified',
    note: 'Public WooCommerce Store API; stock is the merchant claim, not destination delivery. Before any coupon.'}, observedAt);
}
export function affiliateLink(config: AffiliateConfig, url: string): string | null {
  if (!config.enabled || !config.template) return null;
  const link = config.template.replaceAll('{url_encoded}', encodeURIComponent(url)).replaceAll('{url}', url);
  return new URL(link).protocol === 'https:' ? link : null;
}
/** Merchant-specific outbound links are inactive unless the host's slot is explicitly enabled and verified. */
export function withAffiliate(observation: PriceObservation, merchant: MerchantConfig | undefined): PriceObservation {
  const config = merchant?.affiliate, link = config ? affiliateLink(config, observation.merchant_url ?? observation.offer.url!) : null;
  if (!config || !link) return observation;
  const value: PriceObservation = {...observation, affiliate: {outbound_url: link, network: config.network!, region: config.region!, participation_verified_at: config.participation_verified_at!}};
  validateObservation(value); return value;
}

async function boundedBody(response: Response, limit = MAX_BODY): Promise<string> {
  if (!response.body) throw new Error('Empty merchant response');
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {const {done, value} = await reader.read(); if (done) break; size += value.length;
      if (size > limit) {await reader.cancel(); throw new Error('Merchant page exceeds collection limit');} chunks.push(value);}
  } finally {reader.releaseLock();}
  const all = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) {all.set(chunk, offset); offset += chunk.length;}
  return new TextDecoder().decode(all);
}
/** Minimal robots.txt group evaluation for our agent token, longest matching rule wins, Allow wins ties. */
export function robotsAllows(text: string, path: string, agent = 'cccc-price-collector'): boolean {
  const groups: {agents: string[]; rules: {allow: boolean; pattern: string}[]}[] = [];
  let group: (typeof groups)[number] | null = null, collecting = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(), at = line.indexOf(':');
    if (at < 0) continue;
    const field = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim();
    if (field === 'user-agent') {
      if (!collecting || !group) {group = {agents: [], rules: []}; groups.push(group);}
      group.agents.push(value.toLowerCase()); collecting = true;
    } else if ((field === 'allow' || field === 'disallow') && group) {
      collecting = false;
      if (value) group.rules.push({allow: field === 'allow', pattern: value});
    } else collecting = false;
  }
  const own = groups.filter(g => g.agents.some(a => a !== '*' && agent.startsWith(a))), chosen = own.length ? own : groups.filter(g => g.agents.includes('*'));
  let best: {allow: boolean; length: number} | null = null;
  for (const rule of chosen.flatMap(g => g.rules)) {
    const anchored = rule.pattern.endsWith('$'), body = anchored ? rule.pattern.slice(0, -1) : rule.pattern;
    const expression = new RegExp('^' + body.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + (anchored ? '$' : ''));
    if (expression.test(path) && (!best || rule.pattern.length > best.length || rule.pattern.length === best.length && rule.allow)) best = {allow: rule.allow, length: rule.pattern.length};
  }
  return best ? best.allow : true;
}

export interface CollectionResult {
  skipped: boolean; collected: number; created: number; failed: string[];
  /** Sources attempted in this run (cursor advance) and the list size. */
  attempted?: number; total?: number; refreshed?: number; cursor?: number;
}
export interface CursorState {schema_version: 1; position: number; updated_at: string}
export interface CollectionOptions {
  context?: string;
  enabled?: boolean;
  deviceIds: ReadonlySet<string>;
  store: {
    appendBatch(observations: PriceObservation[]): Promise<number>;
    purgeExpired(): Promise<number>;
    /** Latest copies, used to archive only changed evidence; absent means every observation is archived. */
    latest?(): Promise<PriceObservation[]>;
    /** Advance only the latest copy of unchanged quotes. */
    refreshBatch?(observations: PriceObservation[]): Promise<number>;
    readCursor?(): Promise<CursorState | null>;
    writeCursor?(cursor: CursorState): Promise<boolean>;
  };
  fetcher?: typeof fetch;
  now?: () => Date;
  sources?: readonly MerchantSource[];
  merchants?: Readonly<Record<string, MerchantConfig>>;
  signal?: AbortSignal;
  /** Monotonic milliseconds, injectable for the time-budget tests. */
  clock?: () => number;
  /** No new source starts after this many ms; in-flight requests finish within their own deadlines. */
  dispatchMs?: number;
  concurrency?: number;
  hostGapMs?: number;
  requestMs?: number;
  /** Sleep used between requests to one host. */
  sleep?: (ms: number) => Promise<void>;
}
/** Unchanged price and stock evidence; time, observation IDs and notes naturally differ between runs. */
export function materialKey(o: PriceObservation): string {
  return JSON.stringify([o.device_id, o.offer_id, o.offer.seller, o.availability, o.region ?? null, o.merchant_url ?? null, o.offer.amount ?? null, o.offer.amount_max ?? null, o.offer.currency ?? null,
    o.offer.price_type ?? null, o.offer.stock ?? null, o.offer.variant ?? null, o.offer.tax ?? null, o.offer.merchant_price_valid_until ?? null]);
}
/** Unchanged quotes still get a permanent record once a week, on a day spread by source. */
export function heartbeatDue(sourceId: string, at: Date): boolean {
  let hash = 0;
  for (const character of sourceId) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return (Math.floor(at.getTime() / 86400000) + hash) % 7 === 0;
}
/**
 * One production scheduled writer. A rotating window of the source list is collected per run under a time budget;
 * the cursor advances over the sources actually attempted. Failures are recorded, never turned into unavailable quotes.
 */
export async function collectPrices(options: CollectionOptions): Promise<CollectionResult> {
  if (options.context !== 'production' || options.enabled !== true) return {skipped: true, collected: 0, created: 0, failed: []};
  const clock = options.clock ?? (() => performance.now()), began = clock();
  const deadline = options.signal ?? AbortSignal.timeout(25000), fetcher = options.fetcher ?? fetch, now = options.now ?? (() => new Date());
  const merchants = options.merchants ?? MERCHANTS, ordered = rotationOrder(options.sources ?? MERCHANT_SOURCES), total = ordered.length;
  const cursor = total ? await options.store.readCursor?.() ?? null : null, position = cursor?.position ?? 0;
  const window = planWindow(ordered, position, batchQuota(total));
  const scheduler = new HostScheduler(options.hostGapMs ?? 1000, options.sleep, clock), robots = new Map<string, Promise<string | null>>();
  const requestMs = options.requestMs ?? 5000;
  const request = (url: string, accept: string) => fetcher(url, {headers: {Accept: accept, 'User-Agent': COLLECTOR_AGENT}, redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(requestMs)])});
  /** Per run and host; an unreachable or erroring robots.txt blocks the host, a missing one allows it. Inside the host's serial slot. */
  const robotsText = (origin: string): Promise<string | null> => {
    let text = robots.get(origin);
    if (!text) {
      text = (async () => {
        const response = await request(`${origin}/robots.txt`, 'text/plain');
        if (response.status === 404 || response.status === 410) {await response.body?.cancel(); return '';}
        if (!response.ok) {await response.body?.cancel(); return null;}
        return response.body ? await boundedBody(response, MAX_ROBOTS) : '';
      })().catch(() => null);
      robots.set(origin, text);
    }
    return text;
  };
  const results = await runWindow(window, scheduler, {concurrency: options.concurrency ?? 8, stop: () => clock() - began >= (options.dispatchMs ?? 14000) || deadline.aborted,
    host: source => sourceHost(source.url), task: async source => {
      try {
        if (!options.deviceIds.has(source.device_id)) throw new Error('Unknown source device');
        const url = new URL(source.url), robotsBody = await robotsText(url.origin);
        if (robotsBody === null || !robotsAllows(robotsBody, url.pathname + url.search)) throw new Error('robots.txt does not allow collection');
        const api = source.method === 'woocommerce';
        const response = await request(api ? wooAPIURL(source) : source.url, api ? 'application/json' : 'text/html');
        if (!response.ok || response.url && response.url !== (api ? wooAPIURL(source) : source.url)) throw new Error('Unexpected merchant response');
        const kind = response.headers.get('content-type') ?? '';
        if (!(api ? /^application\/json(?:;|$)/i : /^text\/html(?:;|$)/i).test(kind)) throw new Error('Unexpected merchant response');
        const body = await boundedBody(response), at = now();
        return withAffiliate(api ? wooObservation(source, JSON.parse(body), at) : merchantObservation(source, body, at), merchants[sourceHost(source.url)]);
      } catch {return null;}
    }});
  const attempted = results.attempted, failed: string[] = window.slice(0, attempted).filter((_, index) => !results.values[index]).map(source => source.id);
  const observations = results.values.flatMap(value => value ? [value] : []);
  // Detect an unchanged quote against the latest copies; any problem reading them archives everything instead.
  let changed = observations, unchanged: PriceObservation[] = [];
  if (observations.length && options.store.latest && options.store.refreshBatch) {
    const previous = new Map((await options.store.latest()).map(o => [o.offer_id, o]));
    changed = []; unchanged = [];
    for (const o of observations) {
      const old = previous.get(o.offer_id);
      (old && old.origin === 'live' && materialKey(old) === materialKey(o) && !heartbeatDue(o.offer_id, new Date(o.observed_at)) && Date.parse(old.observed_at) < Date.parse(o.observed_at) ? unchanged : changed).push(o);
    }
  }
  let created = 0;
  try {created = changed.length ? await options.store.appendBatch(changed) : 0;}
  catch (error) {
    // One conflicting listing must not stall the rotation: retry individually and report the offenders.
    if (!(error instanceof ObservationConflict)) throw error;
    for (const o of changed) {
      try {created += await options.store.appendBatch([o]);} catch (single) {if (!(single instanceof ObservationConflict)) throw single; failed.push(o.offer_id);}
    }
  }
  const refreshed = unchanged.length ? await options.store.refreshBatch!(unchanged) : 0;
  if (!changed.length) await options.store.purgeExpired();
  if (total && options.store.writeCursor) await options.store.writeCursor({schema_version: 1, position: position + attempted, updated_at: now().toISOString()});
  return {skipped: false, collected: observations.length, created, failed, attempted, total, refreshed, cursor: total ? (position + attempted) % total : 0};
}
