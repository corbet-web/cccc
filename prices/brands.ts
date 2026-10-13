import {parseHTML} from 'linkedom';
import {allMoney, moneyAt, pageTitle, textOf, type Extractor, type PageInput, type PriceCandidate} from './extract.ts';

/**
 * Per-brand readers for manufacturer pages whose prices are plain HTML. Each states only what the page itself prints for a
 * named product; identity (is that product this catalogue device?) is decided afterwards by the shared strict matcher.
 */

/** Blackmagic Design technical-specification pages: one block per model with its price in US dollars. */
export const blackmagic: Extractor = page => {
  const {document} = parseHTML(page.body), out: PriceCandidate[] = [];
  for (const block of document.querySelectorAll('div.techspecs[data-id]')) {
    const name = textOf(block.querySelector('h1')), price = textOf(block.querySelector('.ts-price-value')), money = moneyAt(price, 'USD');
    if (!name || !money || money.end !== price.length) continue;
    out.push({name, sku: block.getAttribute('data-id') ?? undefined, brand: 'Blackmagic Design', amount: money.amount, currency: 'USD', tax: 'unspecified', method: 'html-text'});
  }
  return out;
};

/** AJA product pages print "$X US MSRP*" (US only, plus tariffs) under the product name, or "$X Name, $Y Name" for several models. */
export const aja: Extractor = page => {
  const {document} = parseHTML(page.body), out: PriceCandidate[] = [];
  const family = textOf(document.querySelector('h2.h1')) || pageTitle(page.body);
  for (const element of document.querySelectorAll('.pricing .msrp')) {
    const text = textOf(element).replace(/\*+/g, '').trim();
    if (!/\bUS MSRP\b/i.test(text) || /\bper\b|\bfrom\b|\bstarting\b/i.test(text)) continue;
    const body = text.replace(/\s*US MSRP\s*$/i, '');
    const monies = allMoney(body, 'USD');
    if (!monies.length) continue;
    if (monies.length === 1 && body.slice(monies[0].at + monies[0].end).trim() === '' && body.slice(0, monies[0].at).trim() === '') {
      out.push({name: family, brand: 'AJA', amount: monies[0].amount, currency: 'USD', region: 'US', tax: 'unspecified', method: 'html-text', note: 'US MSRP, plus any applicable tariffs'});
      continue;
    }
    monies.forEach((money, index) => {
      const next = monies[index + 1]?.at ?? body.length, label = body.slice(money.at + money.end, next).replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, '').replace(/\band\s*$/i, '').trim();
      if (label) out.push({name: label, brand: 'AJA', amount: money.amount, currency: 'USD', region: 'US', tax: 'unspecified', method: 'html-text', note: 'US MSRP, plus any applicable tariffs'});
    });
  }
  return out;
};

export interface BrandExtractor {host: RegExp; extract: Extractor}
/** Brand readers by page host. Generic JSON-LD and meta readers run on every manufacturer page in addition. */
export const BRAND_EXTRACTORS: BrandExtractor[] = [
  {host: /(?:^|\.)blackmagicdesign\.com$/, extract: blackmagic},
  {host: /(?:^|\.)aja\.com$/, extract: aja},
];
export function brandExtractor(url: string): Extractor | null {
  const host = new URL(url).hostname;
  return BRAND_EXTRACTORS.find(entry => entry.host.test(host))?.extract ?? null;
}
export type {PageInput};

/** Pages of the same manufacturer that carry the price when the catalogue links the product overview instead. */
export function extraPages(url: string): string[] {
  const u = new URL(url);
  if (/(?:^|\.)blackmagicdesign\.com$/.test(u.hostname) && /^\/products\/[^/]+\/?$/.test(u.pathname)) return [`${u.origin}${u.pathname.replace(/\/$/, '')}/techspecs`];
  return [];
}
