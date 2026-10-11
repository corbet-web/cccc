import {parseHTML} from 'linkedom';
import {validateObservation, type PriceObservation} from '../src/prices.ts';
import {type MerchantSource, MERCHANT_SOURCES} from './sources.ts';

function record(value: unknown): value is Record<string, unknown> {return !!value && typeof value === 'object' && !Array.isArray(value);}
function type(value: Record<string, unknown>, name: string): boolean {return value['@type'] === name || Array.isArray(value['@type']) && value['@type'].includes(name);}
function productURL(value: unknown, source: MerchantSource): boolean {
  if (typeof value !== 'string') return false;
  try {const a = new URL(value, source.url), b = new URL(source.url); return a.protocol === 'https:' && !a.username && !a.password && a.origin === b.origin && a.pathname.replace(/\/$/, '') === b.pathname.replace(/\/$/, '');} catch {return false;}
}
function amount(value: unknown): number {
  if (!(typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value) || typeof value === 'number' && Number.isFinite(value))) throw new Error('Missing exact numeric price');
  const n = Number(value);
  if (!Number.isSafeInteger(Math.round(n * 100)) || n <= 0 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw new Error('Invalid native price');
  return n;
}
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
/** Parse only inert product JSON-LD and HTML identity attributes; never execute merchant scripts. */
export function merchantObservation(source: MerchantSource, html: string, observedAt: Date): PriceObservation {
  if (!Number.isFinite(observedAt.getTime())) throw new Error('An actual observation time is required');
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
  const matches = products.filter(product => product.sku === source.sku && (productURL(product.url, source) || record(product.mainEntityOfPage) && productURL(product.mainEntityOfPage['@id'], source)));
  if (matches.length !== 1) throw new Error('Product SKU or merchant URL is missing or ambiguous');
  const product = matches[0];
  if (source.product_id) {
    if (product.productID != null && String(product.productID) !== source.product_id) throw new Error('Product ID mismatch');
    const roots = [...document.querySelectorAll(`[data-product-id="${source.product_id}"], [data-productid="${source.product_id}"]`)];
    if (!roots.length) throw new Error('Exact product ID not present in product markup');
    const variants = roots.flatMap(root => [...root.querySelectorAll('input[name="id"]')].map(input => input.getAttribute('value')));
    if (!variants.length || variants.some(id => id !== source.variant_id)) throw new Error('Exact selected variant ID not present in product markup');
  }
  const allOffers = Array.isArray(product.offers) ? product.offers : [product.offers];
  const offers = allOffers.filter((offer): offer is Record<string, unknown> => {
    if (!record(offer) || !type(offer, 'Offer') || !productURL(offer.url, source)) return false;
    const variant = new URL(offer.url as string, source.url).searchParams.get('variant');
    return source.variant_id ? variant === source.variant_id || variant === null && allOffers.length === 1 : variant === null;
  });
  if (offers.length !== 1) throw new Error('Exact variant offer is missing or ambiguous');
  const offer = offers[0];
  if (offer.sku != null && offer.sku !== source.sku) throw new Error('Offer SKU mismatch');
  if (offer.priceCurrency !== source.currency) throw new Error('Native currency mismatch or unknown');
  const price = amount(offer.price);
  if (record(offer.priceSpecification) && (offer.priceSpecification.priceCurrency != null && offer.priceSpecification.priceCurrency !== source.currency ||
      offer.priceSpecification.price != null && amount(offer.priceSpecification.price) !== price)) throw new Error('Contradictory price specification');
  const availability = offer.availability;
  if (typeof availability !== 'string' || !/^https?:\/\/schema\.org\/(?:InStock|OutOfStock|SoldOut)$/.test(availability)) throw new Error('Stock state is unknown or unsupported');
  if (offer.priceValidUntil != null && (typeof offer.priceValidUntil !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(offer.priceValidUntil) ||
      !Number.isFinite(Date.parse(offer.priceValidUntil)) || new Date(offer.priceValidUntil).toISOString().slice(0, 10) !== offer.priceValidUntil || offer.priceValidUntil < observedAt.toISOString().slice(0, 10))) throw new Error('Merchant price validity is invalid or expired');
  const tax = record(offer.priceSpecification) ? offer.priceSpecification.valueAddedTaxIncluded : undefined;
  const observation: PriceObservation = {
    observation_id: `public:${source.id}:${observedAt.toISOString().replace(/[^0-9TZ]/g, '')}`,
    offer_id: `public:${source.id}:${source.variant_id ?? source.sku}:${source.currency}`,
    device_id: source.device_id, observed_at: observedAt.toISOString(), origin: 'live', access: 'public',
    availability: /\/(OutOfStock|SoldOut)$/.test(availability) ? 'unavailable' : 'available',
    source_url: source.url, merchant_url: source.url, ...(source.region ? {region: source.region} : {}),
    source_policy: {public_display_allowed: true, history_allowed: true, expires_at: null},
    offer: {seller: source.seller, amount: price, currency: source.currency, price_type: 'fixed',
      stock: availability, url: source.url, checked_at: observedAt.toISOString().slice(0, 10),
      variant: source.variant_id ? `SKU ${source.sku}; product ${source.product_id}; variant ${source.variant_id}` : `SKU ${source.sku}`,
      shipping: 'Destination eligibility and fees unverified', tax: tax === false || tax === 'false' ? 'Excluded' : tax === true || tax === 'true' ? 'Included' : 'Unspecified',
      notes: 'Public merchant product markup; stock is the merchant claim, not destination delivery. Before any coupon.',
      ...(offer.priceValidUntil != null ? {merchant_price_valid_until: offer.priceValidUntil} : {}),
    },
  };
  validateObservation(observation); return observation;
}

async function boundedHTML(response: Response): Promise<string> {
  if (!response.body) throw new Error('Empty merchant response');
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {const {done, value} = await reader.read(); if (done) break; size += value.length;
      if (size > 2 * 1024 * 1024) {await reader.cancel(); throw new Error('Merchant page exceeds collection limit');} chunks.push(value);}
  } finally {reader.releaseLock();}
  const all = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) {all.set(chunk, offset); offset += chunk.length;}
  return new TextDecoder().decode(all);
}
export interface CollectionResult {skipped: boolean; collected: number; created: number; failed: string[]}
export interface CollectionOptions {
  context?: string;
  enabled?: boolean;
  deviceIds: ReadonlySet<string>;
  store: {appendBatch(observations: PriceObservation[]): Promise<number>; purgeExpired(): Promise<number>};
  fetcher?: typeof fetch;
  now?: () => Date;
  sources?: readonly MerchantSource[];
  signal?: AbortSignal;
}
/** One production scheduled writer. Partial source failure never invents an unavailable quote. */
export async function collectPrices(options: CollectionOptions): Promise<CollectionResult> {
  if (options.context !== 'production' || options.enabled !== true) return {skipped: true, collected: 0, created: 0, failed: []};
  const deadline = options.signal ?? AbortSignal.timeout(25000), fetcher = options.fetcher ?? fetch, now = options.now ?? (() => new Date());
  const results = await Promise.all((options.sources ?? MERCHANT_SOURCES).map(async source => {
    try {
      if (!options.deviceIds.has(source.device_id)) throw new Error('Unknown source device');
      const response = await fetcher(source.url, {headers: {Accept: 'text/html', 'User-Agent': 'cccc-price-observer/0.3 (+https://cccc.corbet.ch)'},
        redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(6000)])});
      if (!response.ok || !/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '') || response.url && response.url !== source.url) throw new Error('Unexpected merchant response');
      return {source, observation: merchantObservation(source, await boundedHTML(response), now())};
    } catch {return {source, observation: null};}
  }));
  const observations = results.flatMap(result => result.observation ? [result.observation] : []);
  const created = observations.length ? await options.store.appendBatch(observations) : 0;
  if (!observations.length) await options.store.purgeExpired();
  return {skipped: false, collected: observations.length, created, failed: results.filter(result => !result.observation).map(result => result.source.id)};
}
