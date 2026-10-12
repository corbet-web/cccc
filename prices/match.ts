import {iso31661} from 'iso-3166';

/** The catalogue fields that identify a device; matching never reads specifications. */
export interface DeviceRef {id: string; brand: string; model: string}
export interface Candidate {
  name?: string;
  sku?: string;
  mpn?: string;
  brand?: string;
  /** Host of the page, a weak brand hint for manufacturers selling their own products. */
  host: string;
  /** Last path segment of the listing URL; a merchant-controlled name for the product page itself. */
  slug?: string;
}
export type Match = {ok: true; evidence: string} | {ok: false; reason: string; detail?: string};

export function normalize(value: string): string {
  return value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}
export function tokens(value: string): string[] {return normalize(value).split(' ').filter(Boolean);}
const GENERIC = /^(?:usb|hdmi|sdi|ndi|dp|pcie|pci|rj|rs|gen|cat|ip|poe|wifi|usbc|type|thunderbolt|tb|h|hevc|uhd|fhd|hdr|edid|hdcp|av|vga|dvi|nvme|ssd|sd|mp)\d*[a-z]*$|^\d+(?:k|p|hz|fps|gb|mb|tb|ghz|mhz|w|v|ch|bit|in|m|x\d+)\d*$/;
const RESOLUTION = new Set(['480', '576', '720', '1080', '1440', '2160', '4320', '1920', '2560', '3840', '4096', '240', '144', '120']);
/** A distinctive model code: a mixed letter/digit token or a longer number that is not a resolution or interface name. */
export function isCode(token: string): boolean {
  if (GENERIC.test(token)) return false;
  if (/^\d+$/.test(token)) return token.length >= 3 && !RESOLUTION.has(token);
  return token.length >= 3 && /[a-z]/.test(token) && /\d/.test(token);
}
function modelTokens(device: DeviceRef): string[] {
  const brand = tokens(device.brand), model = tokens(device.model);
  return brand.length && brand.every((token, index) => model[index] === token) ? model.slice(brand.length) : model;
}
function contains(haystack: string[], needle: string[]): boolean {
  if (!needle.length) return false;
  outer: for (let start = 0; start + needle.length <= haystack.length; start++) {
    for (let index = 0; index < needle.length; index++) if (haystack[start + index] !== needle[index]) continue outer;
    return true;
  }
  return false;
}
function brandEvidence(device: DeviceRef, candidate: Candidate): string | null {
  const brand = tokens(device.brand);
  if (!brand.length) return null;
  const compact = brand.join(''), fields = [candidate.brand, candidate.name].filter((value): value is string => !!value);
  for (const field of fields) {
    const text = tokens(field);
    if (contains(text, brand) || text.join('').includes(compact) && compact.length >= 4) return `brand ${device.brand} in ${field === candidate.brand ? 'product brand' : 'product name'}`;
  }
  const host = candidate.host.replace(/^www\./, '').split('.').slice(0, -1).join('');
  if (compact.length >= 4 && host.replace(/[^a-z0-9]/g, '').includes(compact)) return `brand ${device.brand} is the site ${candidate.host}`;
  return null;
}
/** Without a distinctive code the title itself must name the model: brand, then the model words, then the end or a separator. */
function titled(device: DeviceRef, title: string): boolean {
  const brand = tokens(device.brand), model = modelTokens(device), words = (list: string[]) => list.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\W_]*');
  const flat = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  return new RegExp(`^(?:${words(brand)}[\\W_]*)?${words(model)}(?:\\s*[-–—,|(:®™/]|\\s*$)`).test(flat);
}
const CONDITION = /\b(?:bundle|combo|kit|refurbished|renewed|pre owned|used|open box|replacement|spare|demo|\d+ pack|pack of \d+)\b/;
/**
 * Brand and model evidence for one catalogue device against one product's text. Fails closed: the model's distinctive
 * codes must all appear, no other catalogue device of the brand may match as well or more specifically, and
 * bundles, kits and used goods are rejected unless the model itself names them.
 */
export function matchDevice(device: DeviceRef, peers: readonly DeviceRef[], candidate: Candidate): Match {
  const own = modelTokens(device), codes = own.filter(isCode);
  if (!own.length || !codes.length && own.length < 2) return {ok: false, reason: 'model-too-generic', detail: device.model};
  const brand = brandEvidence(device, candidate);
  if (!brand) return {ok: false, reason: 'brand-not-evidenced'};
  const own_ = own.join(' '), exactId = [candidate.sku, candidate.mpn].some(value => !!value && [own_, codes.join(' ')].includes(tokens(value).join(' ')) && tokens(value).length > 0);
  const text = tokens([candidate.name, candidate.sku, candidate.mpn, candidate.slug].filter(Boolean).join(' ')), set = new Set(text);
  const strong = (ref: DeviceRef) => {const need = modelTokens(ref); return need.length > 0 && need.every(token => set.has(token));};
  const weak = codes.length ? codes.every(code => set.has(code)) : exactId || titled(device, candidate.name ?? '');
  if (!weak) return {ok: false, reason: 'model-not-evidenced', detail: codes.length ? `missing ${codes.filter(code => !set.has(code)).join(',')}` : device.model};
  const competitors = peers.filter(peer => peer.id !== device.id && tokens(peer.brand).join(' ') === tokens(device.brand).join(' ') && strong(peer));
  const ownStrong = strong(device);
  // A lone short code (an NDI "HX2" feature name) is not an identity; the whole model, an exact SKU or a long code is.
  if (codes.length && !ownStrong && !exactId && !codes.some(code => code.length >= 5)) return {ok: false, reason: 'model-weakly-evidenced', detail: codes.join(',')};
  if (!ownStrong && competitors.length) return {ok: false, reason: 'another-device-matches', detail: competitors[0].id};
  if (ownStrong) {
    const better = competitors.find(peer => modelTokens(peer).length >= own.length);
    if (better) return {ok: false, reason: modelTokens(better).length > own.length ? 'more-specific-device-matches' : 'ambiguous-duplicate-model', detail: better.id};
  }
  // The product is the catalogued SKU itself when the SKU says so; otherwise bundles, kits and used goods are other products.
  const condition = normalize(`${candidate.name ?? ''} ${candidate.sku ?? ''}`), word = exactId ? undefined : CONDITION.exec(condition)?.[0];
  if (word && !tokens(device.model).join(' ').includes(word)) return {ok: false, reason: 'bundle-or-condition', detail: word};
  const inName = new Set(tokens([candidate.name, candidate.sku, candidate.mpn].filter(Boolean).join(' '))), viaSlug = (ownStrong ? own : codes).some(token => !inName.has(token));
  return {ok: true, evidence: `${brand}; model ${ownStrong ? 'tokens' : 'codes'} ${(ownStrong ? own : codes).join(' ')} in ${viaSlug ? 'product text and listing URL' : 'product text'}${exactId ? '; SKU/MPN equals the model' : ''}`};
}

const CURRENCY_COUNTRY: Record<string, string> = {de: 'EUR', fr: 'EUR', it: 'EUR', es: 'EUR', nl: 'EUR', be: 'EUR', at: 'EUR', ie: 'EUR', fi: 'EUR', pt: 'EUR', gr: 'EUR', lu: 'EUR',
  ch: 'CHF', uk: 'GBP', gb: 'GBP', jp: 'JPY', cn: 'CNY', au: 'AUD', ca: 'CAD', se: 'SEK', no: 'NOK', dk: 'DKK', pl: 'PLN', cz: 'CZK', tw: 'TWD', kr: 'KRW', in: 'INR', nz: 'NZD', hk: 'HKD', sg: 'SGD', us: 'USD'};
const countries = new Set(iso31661.map(country => country.alpha2));
function iso(code: string): string | null {const upper = code === 'uk' ? 'GB' : code.toUpperCase(); return countries.has(upper) ? upper : null;}
/**
 * A storefront's country only from explicit evidence: a country subdomain or path locale, or a country-code domain
 * quoting that country's currency. A global `.com` store gets no region; the market filter must never hide it.
 */
export function inferRegion(url: string, currency: string): {region: string; basis: string} | null {
  const u = new URL(url), labels = u.hostname.toLowerCase().split('.');
  const prefixed = /^(?:shop|store|buy)[-_]([a-z]{2})$/.exec(labels[0]), plain = labels.length > 2 && /^[a-z]{2}$/.test(labels[0]) ? labels[0] : null;
  if (prefixed && iso(prefixed[1])) return {region: iso(prefixed[1])!, basis: `country storefront subdomain ${labels[0]}`};
  if (plain && iso(plain) && CURRENCY_COUNTRY[plain] === currency) return {region: iso(plain)!, basis: `country subdomain ${labels[0]} with ${currency} prices`};
  const segment = u.pathname.split('/')[1]?.toLowerCase() ?? '', locale = /^[a-z]{2}[-_]([a-z]{2})$/.exec(segment);
  if (locale && iso(locale[1])) return {region: iso(locale[1])!, basis: `storefront locale path /${segment}/`};
  if (['us', 'uk', 'gb', 'ca', 'au'].includes(segment)) return {region: iso(segment)!, basis: `storefront country path /${segment}/`};
  const tld = labels[labels.length - 1];
  if (tld.length === 2 && iso(tld) && CURRENCY_COUNTRY[tld] === currency) return {region: iso(tld)!, basis: `country-code domain .${tld} with ${currency} prices`};
  return null;
}
