import {brandExtractor} from './brands.ts';
import {forbiddenHost} from './crawl.ts';
import {createHash} from 'node:crypto';
import {parseHTML} from 'linkedom';
import {jsonLdCandidates, labelledTextCandidates, metaCandidates, textOf, visibleText, wooCardCandidates, type PageInput, type PriceCandidate} from './extract.ts';
import {isCode, matchDevice, tokens, type DeviceRef} from './match.ts';
import {parseArchiveURL, type Indicator} from '../src/indicators.ts';

const bareHost = (url: string) => {try {return new URL(url).hostname.toLowerCase().replace(/^www\./, '');} catch {return '';}};
/** The page is on the host the catalogue record names as the manufacturer's site (a recorded archive capture counts as its original host). */
export function onRecordedHost(device: {manufacturer_url?: string}, url: string): boolean {
  const recorded = device.manufacturer_url ?? '', host = bareHost(url), known = bareHost(parseArchiveURL(recorded)?.original ?? recorded);
  return known !== '' && (host === known || host.endsWith(`.${known}`));
}
/** Retailers, distributors and directories that a catalogue record may link as its "manufacturer" page; their prices are not list prices. */
const NOT_MANUFACTURER = /(?:^|\.)(?:lcsc\.com|l2tek\.co\.uk|aviteh\.eu|bhphotovideo\.com|amazon\.[a-z.]+|media-amazon\.com|linkedin\.com|globalpr\.agency|cloudfront\.net|semikey\.com|digikey\.[a-z.]+|mouser\.[a-z.]+|alibaba\.com|aliexpress\.com)$/i;
/** A domain named after the brand, or after its leading words ("aja.com" for "AJA Video Systems"). */
export function brandRelated(brand: string, host: string): boolean {
  const words = tokens(brand), label = host.toLowerCase().replace(/^www\./, '').split('.').slice(0, -1).join('').replace(/[^a-z0-9]/g, '');
  for (let count = words.length; count >= 1; count--) {
    const joined = words.slice(0, count).join('');
    if (joined.length >= 3 && label.includes(joined)) return true;
  }
  return false;
}
/** Whether a page belongs to the manufacturer: a domain named after the brand, or the site the record names unless that is a retailer. */
export function manufacturerHost(device: DeviceRef & {manufacturer_url?: string}, url: string): boolean {
  const host = bareHost(url);
  return brandRelated(device.brand, host) || onRecordedHost(device, url) && !NOT_MANUFACTURER.test(host) && !forbiddenHost(host);
}
export type Skip = {reason: string; detail?: string};
export interface Found {candidate: PriceCandidate; evidence: string; page: PageInput}

function slugOf(url: string): string | undefined {
  const last = new URL(url).pathname.split('/').filter(Boolean).pop();
  return last && !/^\d+$/.test(last) ? last.replace(/\.[a-z]{3,4}$/, '') : undefined;
}
/**
 * The strict matcher, plus one narrow allowance on the manufacturer's own site: a model that is a bare part number with no
 * digit ("GHDMDPF") is "too generic" for free text, but the product's own SKU or MPN equal to it, unique within the brand, names it.
 */
export function matchOnOwnSite(device: DeviceRef, peers: readonly DeviceRef[], url: string, candidate: PriceCandidate & {host?: string}) {
  const trusted = manufacturerHost(device, url);
  const match = matchDevice(device, peers, {name: candidate.name, sku: candidate.sku, mpn: candidate.mpn, brand: trusted ? device.brand : candidate.brand, host: new URL(url).hostname, slug: candidate.slug ?? slugOf(url)});
  if (match.ok || match.reason !== 'model-too-generic' || !trusted) return match;
  const model = modelWords(device).join(' '), ids = [candidate.sku, candidate.mpn].filter((value): value is string => !!value).map(value => tokens(value).join(' '));
  const twins = peers.filter(peer => peer.id !== device.id && tokens(peer.brand).join(' ') === tokens(device.brand).join(' ') && modelWords(peer).join(' ') === model);
  return model && ids.includes(model) && !twins.length ? {ok: true as const, evidence: `part number ${device.model} is the product's SKU on the manufacturer site`} : match;
}
/** Candidates of one page: the brand's own reader first, then schema.org and meta markup. */
export function pageCandidates(page: PageInput): PriceCandidate[] {
  const key = `${page.url}\n${createHash('sha1').update(page.body).digest('hex')}`, hit = memo.get(key);
  if (hit) return hit;
  const brand = brandExtractor(page.url), branded = brand ? brand(page) : [];
  const found = [...branded, ...jsonLdCandidates(page), ...metaCandidates(page), ...wooCardCandidates(page), ...labelledTextCandidates(page)];
  if (memo.size > 2000) memo.clear();
  memo.set(key, found);
  return found;
}
/** Candidates are parsed once per distinct page body: a shop listing is checked against every device of its brand. */
const memo = new Map<string, PriceCandidate[]>();
/**
 * The single price the pages state for exactly this device. Brand and model evidence use the strict matcher the live
 * discovery uses; several different prices for one device make no statement.
 */
export function findListPrice(device: DeviceRef & {manufacturer_url?: string}, peers: readonly DeviceRef[], pages: PageInput[]): Found | Skip {
  const found: Found[] = [];
  let reason: Skip = {reason: 'no-price-markup'};
  for (const page of pages) {
    for (const candidate of pageCandidates(page)) {
      const match = matchOnOwnSite(device, peers, page.url, candidate);
      if (match.ok) found.push({candidate, evidence: match.evidence, page});
      else if (match.reason !== 'brand-not-evidenced' && match.reason !== 'model-not-evidenced') reason = {reason: match.reason, detail: match.detail};
      else if (reason.reason === 'no-price-markup') reason = {reason: match.reason, detail: match.detail};
    }
  }
  if (!found.length) return reason;
  const distinct = new Set(found.map(item => JSON.stringify([item.candidate.amount, item.candidate.amount_max ?? null, item.candidate.currency, item.candidate.variant ?? null])));
  if (distinct.size > 1) return {reason: 'conflicting-prices', detail: [...distinct].slice(0, 3).join(' | ')};
  return found[0];
}
export function listIndicator(device: DeviceRef, found: Found, observedAt: string): Indicator {
  const {candidate, page} = found;
  return {device_id: device.id, kind: 'list', amount: candidate.amount, ...(candidate.amount_max != null ? {amount_max: candidate.amount_max} : {}), currency: candidate.currency,
    ...(candidate.region ? {region: candidate.region} : {}), ...(candidate.variant ? {variant: candidate.variant} : {}), source_url: page.url, observed_at: observedAt, method: candidate.method,
    ...(candidate.tax && candidate.tax !== 'unspecified' ? {tax: candidate.tax} : {}), ...(candidate.note ? {notes: candidate.note} : {})};
}

/** Words of the visible text that name a model, for the looser "the page mentions it" check. */
function modelWords(device: DeviceRef): string[] {
  const brand = tokens(device.brand), model = tokens(device.model);
  return brand.length && brand.every((token, index) => model[index] === token) ? model.slice(brand.length) : model;
}
export type Identity = {level: 'title' | 'text' | 'recorded'; evidence: string};
/**
 * Whether a fetched page is about this device. `title`: the strict matcher accepts the page's own title or heading.
 * `text`: the whole model name appears as consecutive words in the page text (a family or comparison page).
 * `recorded`: the page is exactly the product page the catalogue record links, and is not a site home page.
 */
export function identifiesDevice(device: DeviceRef & {manufacturer_url?: string}, peers: readonly DeviceRef[], page: PageInput): Identity | null {
  const host = bareHost(page.url), trusted = manufacturerHost(device, page.url);
  for (const name of pageNames(page.body)) {
    const match = matchDevice(device, peers, {name, brand: trusted ? device.brand : undefined, host, slug: slugOf(page.url)});
    if (match.ok) return {level: 'title', evidence: match.evidence};
  }
  const words = modelWords(device), text = tokens(visibleText(page.body));
  if (words.length && (words.length > 1 || words.some(isCode))) {
    outer: for (let start = 0; start + words.length <= text.length; start++) {
      for (let index = 0; index < words.length; index++) if (text[start + index] !== words[index]) continue outer;
      if (trusted || tokens(`${pageNames(page.body).join(' ')}`).includes(tokens(device.brand)[0] ?? '')) return {level: 'text', evidence: `model "${device.model}" named in the page text`};
      break;
    }
  }
  const recorded = device.manufacturer_url ? new URL(parseArchiveURL(device.manufacturer_url)?.original ?? device.manufacturer_url) : null;
  const here = new URL(page.url);
  if (recorded && trusted && recorded.hostname === here.hostname && recorded.pathname.replace(/\/$/, '') === here.pathname.replace(/\/$/, '') && here.pathname.length > 1) return {level: 'recorded', evidence: 'the page the catalogue record links as the manufacturer page'};
  return null;
}
function pageNames(html: string): string[] {
  const {document} = parseHTML(html);
  const names = [textOf(document.querySelector('h1')), document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ?? '', textOf(document.querySelector('title'))];
  return [...new Set(names.filter(Boolean))];
}
