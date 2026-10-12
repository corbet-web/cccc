import {merchantObservation, productMarkup, record, wooAPIURL, wooObservation} from './collect.ts';
import {inferRegion, matchDevice, tokens, isCode, type Candidate, type DeviceRef} from './match.ts';
import {type MerchantSource, validateSource} from './sources.ts';

export interface DiscoveryPage {url: string; body: string}
/** The crawler boundary: polite, cached fetching. It throws on refusal; the discoverer records the reason. */
export interface DiscoveryEnv {
  /** Same-brand catalogue devices, used to reject ambiguous model matches. */
  peers(device: DeviceRef): readonly DeviceRef[];
  get(url: string, accept?: string): Promise<DiscoveryPage>;
  now(): Date;
}
export type Outcome = {source: MerchantSource} | {skip: {reason: string; detail?: string}};
const skip = (reason: string, detail?: string): Outcome => ({skip: {reason, ...(detail ? {detail: detail.slice(0, 200)} : {})}});
const SHOPIFY = /cdn\.shopify\.com|Shopify\.shop\b|shopify-digital-wallet|myshopify\.com/i;
const WOOCOMMERCE = /wp-content\/plugins\/woocommerce|woocommerce-(?:page|js|no-js)|class="[^"]*\bwoocommerce\b/i;

function name(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  return record(value) && typeof value.name === 'string' ? value.name : undefined;
}
function candidate(product: Record<string, unknown>, url: string): Candidate {
  const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
  const u = new URL(url), last = u.pathname.split('/').filter(Boolean).pop();
  return {name: name(product.name), sku: text(product.sku), mpn: text(product.mpn), brand: name(product.brand), host: u.hostname, slug: last && !/^\d+$/.test(last) ? last.replace(/\.[a-z]{3,4}$/, '') : undefined};
}
function messageOf(error: unknown): string {return error instanceof Error ? error.message : String(error);}
function sellerLabel(document: Document, host: string): string {
  const site = document.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.replace(/\s+/g, ' ').trim();
  return site && site.length <= 60 ? site : host.replace(/^www\./, '');
}
function plainURL(url: string): string {const u = new URL(url); u.hash = ''; return u.href;}
function offersOf(product: Record<string, unknown>): Record<string, unknown>[] {
  return (Array.isArray(product.offers) ? product.offers : [product.offers]).filter(record);
}
function currencyOf(offers: Record<string, unknown>[]): string | null {
  const values = new Set(offers.map(offer => offer.priceCurrency ?? (record(offer.priceSpecification) ? offer.priceSpecification.priceCurrency : undefined)));
  const [only] = [...values];
  return values.size === 1 && typeof only === 'string' && /^[A-Z]{3}$/.test(only) ? only : null;
}
function slug(value: string): string {return value.toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');}
/** Stable ID for a device's listing at one host; callers disambiguate collisions with the variant or SKU. */
export function sourceId(deviceId: string, url: string, suffix?: string): string {
  return [deviceId, slug(new URL(url).hostname), suffix && slug(suffix)].filter(Boolean).join('.').slice(0, 140);
}
function finish(base: Omit<MerchantSource, 'id' | 'region' | 'region_basis' | 'discovered_at'> & {id?: string}, device: DeviceRef, env: DiscoveryEnv): MerchantSource {
  const region = inferRegion(base.url, base.currency);
  const clean = (value: string) => value.replace(/\s+/g, ' ').trim();
  const source: MerchantSource = {...base, seller: clean(base.seller), evidence: clean(base.evidence), id: base.id ?? sourceId(device.id, base.url), ...(region ? {region: region.region, region_basis: region.basis} : {}), discovered_at: env.now().toISOString().slice(0, 10)};
  validateSource(source); return source;
}
interface ShopifyVariant {id: number; title?: string; public_title?: string; sku?: string; price?: number; option1?: string; option2?: string; option3?: string}
function chooseVariant(device: DeviceRef, variants: ShopifyVariant[]): {variant: ShopifyVariant; how: string} | {reason: string} {
  if (!variants.length) return {reason: 'shopify-no-variants'};
  if (variants.length === 1) return {variant: variants[0], how: 'the only variant'};
  const codes = tokens(device.model).filter(isCode);
  if (!codes.length) return {reason: 'ambiguous-variants'};
  const hits = variants.filter(variant => {
    const text = new Set(tokens([variant.sku, variant.title, variant.public_title, variant.option1, variant.option2, variant.option3].filter(Boolean).join(' ')));
    return codes.every(code => text.has(code));
  });
  if (hits.length === 1) return {variant: hits[0], how: 'variant SKU/title carries the model code'};
  // Several variants mention the code (bundles, colours): only a variant whose whole SKU is the code is the bare device.
  const exact = hits.filter(variant => variant.sku && tokens(variant.sku).join(' ') === codes.join(' '));
  return exact.length === 1 ? {variant: exact[0], how: 'variant SKU equals the model code'} : {reason: 'ambiguous-variants'};
}
async function viaShopify(device: DeviceRef, page: DiscoveryPage, product: Record<string, unknown>, evidence: string, document: Document, env: DiscoveryEnv): Promise<Outcome> {
  const u = new URL(page.url);
  if (!/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?products\/[^/]+$/i.test(u.pathname)) return skip('shopify-not-a-product-page', u.pathname);
  const currency = currencyOf(offersOf(product));
  if (!currency) return skip('no-currency-evidence', 'JSON-LD offers do not agree on one currency');
  let json: unknown;
  try {json = JSON.parse((await env.get(`${u.origin}${u.pathname}.js`, 'application/json')).body);} catch (error) {return skip('shopify-json-unavailable', messageOf(error));}
  if (!record(json) || !Array.isArray(json.variants) || String(json.handle ?? '') !== u.pathname.split('/').pop()) return skip('shopify-json-unexpected');
  const variants = json.variants.filter(record) as unknown as ShopifyVariant[], chosen = chooseVariant(device, variants);
  if ('reason' in chosen) return skip(chosen.reason, `${variants.length} variants`);
  const {variant} = chosen;
  if (!Number.isInteger(variant.id) || !Number.isInteger(variant.price)) return skip('shopify-json-unexpected', 'variant price or id');
  const url = `${u.origin}${u.pathname}?variant=${variant.id}`, sku = variant.sku?.trim() || undefined;
  const source = finish({device_id: device.id, seller: sellerLabel(document, u.hostname), url, method: 'shopify', ...(sku ? {sku} : {}), product_id: String(json.id), variant_id: String(variant.id), currency,
    evidence: `${evidence}; Shopify product JSON ${json.id}, ${chosen.how} ${variant.id}`}, device, env);
  let pageForVariant: DiscoveryPage;
  try {pageForVariant = await env.get(url);} catch (error) {return skip('variant-page-unavailable', messageOf(error));}
  if (pageForVariant.url !== url) return skip('url-redirects', pageForVariant.url);
  try {
    const observation = merchantObservation(source, pageForVariant.body, env.now());
    if (observation.offer.amount !== variant.price! / 100) return skip('price-disagrees-with-product-json', `${observation.offer.amount} vs ${variant.price! / 100}`);
  } catch (error) {return skip('collector-rejected', messageOf(error));}
  return {source};
}
async function viaWooCommerce(device: DeviceRef, page: DiscoveryPage, document: Document, env: DiscoveryEnv): Promise<Outcome> {
  const u = new URL(page.url), last = u.pathname.split('/').filter(Boolean).pop();
  if (!last) return skip('woocommerce-no-slug');
  let list: unknown;
  try {list = JSON.parse((await env.get(`${u.origin}/wp-json/wc/store/v1/products?slug=${encodeURIComponent(last)}`, 'application/json')).body);} catch (error) {return skip('woocommerce-api-unavailable', messageOf(error));}
  const found = Array.isArray(list) ? list.filter(item => record(item) && item.slug === last) : [];
  if (found.length !== 1 || !record(found[0])) return skip('woocommerce-no-unique-product');
  const product = found[0], sku = typeof product.sku === 'string' && product.sku.trim() ? product.sku.trim() : undefined;
  const match = matchDevice(device, env.peers(device), {name: typeof product.name === 'string' ? product.name.replace(/&amp;|&#038;/g, '&') : undefined, sku, host: u.hostname, slug: last});
  if (!match.ok) return skip(match.reason, match.detail);
  if (!record(product.prices) || typeof product.prices.currency_code !== 'string' || typeof product.permalink !== 'string') return skip('woocommerce-unexpected');
  const source = finish({device_id: device.id, seller: sellerLabel(document, u.hostname), url: plainURL(product.permalink), method: 'woocommerce', ...(sku ? {sku} : {}), product_id: String(product.id),
    currency: product.prices.currency_code, evidence: `${match.evidence}; WooCommerce Store API product ${product.id}`}, device, env);
  try {wooObservation(source, JSON.parse((await env.get(wooAPIURL(source), 'application/json')).body), env.now());} catch (error) {return skip('collector-rejected', messageOf(error));}
  return {source};
}
/**
 * Decide whether one fetched page is a buyable listing of exactly this device. A listing is accepted only when brand and
 * model evidence identify the device, a single exact offer (and variant) exposes a native price, and the production
 * collector's own parser accepts the resulting source. Everything else is a recorded skip.
 */
export async function discoverListing(device: DeviceRef, page: DiscoveryPage, env: DiscoveryEnv): Promise<Outcome> {
  let markup: ReturnType<typeof productMarkup> | null = null, invalid = '';
  try {markup = productMarkup(page.body);} catch (error) {invalid = messageOf(error);}
  const host = new URL(page.url).hostname;
  const document = markup?.document ?? productMarkup('').document;
  const woo = WOOCOMMERCE.test(page.body), shopify = SHOPIFY.test(page.body);
  const fallback = async (outcome: Outcome): Promise<Outcome> => 'source' in outcome || !woo ? outcome : (await viaWooCommerce(device, page, document, env)) ;
  if (!markup) return await fallback(skip('invalid-json-ld', invalid));
  const peers = env.peers(device), checked = markup.products.map(product => ({product, match: matchDevice(device, peers, candidate(product, page.url))}));
  const accepted = checked.filter(item => item.match.ok);
  if (!accepted.length) {
    const reason = checked.find(item => !item.match.ok && item.match.reason !== 'brand-not-evidenced' && item.match.reason !== 'model-not-evidenced') ?? checked[0];
    return await fallback(reason && !reason.match.ok ? skip(reason.match.reason, reason.match.detail) : skip('no-product-markup'));
  }
  // The same product is often emitted twice (theme and app); different SKUs or listings are genuinely ambiguous.
  if (new Set(accepted.map(item => JSON.stringify([item.product.sku ?? item.product.mpn, item.product.url]))).size > 1) return await fallback(skip('ambiguous-product-nodes', `${accepted.length} matching Product nodes`));
  const {product, match} = accepted[0];
  if (!match.ok) return skip('no-product-markup');
  if (!offersOf(product).length) return await fallback(skip('no-offer-markup'));
  if (shopify) {
    const outcome = await viaShopify(device, page, product, match.evidence, document, env);
    // Stores that disallow or lack the product JSON are still readable through the page's own markup below.
    if ('source' in outcome || outcome.skip.reason !== 'shopify-json-unavailable') return await fallback(outcome);
  }
  const sku = [product.sku, product.mpn].map(value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '').find(Boolean);
  if (!sku) return await fallback(skip('no-product-identifier', 'Product has neither sku nor mpn'));
  const currency = currencyOf(offersOf(product));
  if (!currency) return await fallback(skip('no-currency-evidence', 'JSON-LD offers do not agree on one currency'));
  // A single offer for one named variant pins that variant; several offers cannot be told apart and the collector rejects them.
  const offers = offersOf(product), variantOf = (offer: Record<string, unknown>) => typeof offer.url === 'string' ? new URL(offer.url, page.url).searchParams.get('variant') : null;
  const variant = offers.length === 1 ? variantOf(offers[0]) : null, u = new URL(page.url);
  const url = shopify && variant ? `${u.origin}${u.pathname}?variant=${variant}` : plainURL(page.url);
  let source: MerchantSource;
  try {
    source = finish({device_id: device.id, seller: sellerLabel(document, host), url, method: 'json-ld', sku, ...(variant ? {variant_id: variant} : {}), currency,
      evidence: `${match.evidence}; JSON-LD Product "${name(product.name) ?? sku}", SKU ${sku}${variant ? `, variant ${variant}` : ''}`}, device, env);
    let body = page.body;
    if (url !== plainURL(page.url)) {
      const variantPage = await env.get(url);
      if (variantPage.url !== url) return skip('url-redirects', variantPage.url);
      body = variantPage.body;
    }
    merchantObservation(source, body, env.now());
  } catch (error) {return await fallback(skip('collector-rejected', messageOf(error)));}
  return {source};
}
