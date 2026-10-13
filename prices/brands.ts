import {parseHTML} from 'linkedom';
import {allMoney, decodeEntities, moneyAt, pageTitle, parseAmount, textOf, type Extractor, type PageInput, type PriceCandidate} from './extract.ts';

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

/** I-O DATA product pages print the model (型番), JAN code and list price (価格, tax included with the tax-excluded figure in parens) in a spec table. */
export const iodata: Extractor = page => {
  const {document} = parseHTML(page.body), out: PriceCandidate[] = [];
  for (const row of document.querySelectorAll('tr')) {
    const cells = [...row.querySelectorAll('td')];
    if (cells.length < 4 || cells[0].getAttribute('id') !== 'firstprod') continue;
    const name = textOf(cells[0]), price = textOf(cells[3]);
    const printed = /￥\s?([\d,]+(?:\.\d+)?)/.exec(price);
    if (!name || !printed) continue;
    const amount = parseAmount(printed[1]);
    if (amount == null) continue;
    const jan = textOf(cells[1]).replace(/\s+/g, '');
    const remarks = cells.length >= 7 ? textOf(cells[6]) : '';
    out.push({name, ...(/^\d{8,13}$/.test(jan) ? {sku: jan} : {}), amount, currency: 'JPY', region: 'JP',
      tax: /税抜/.test(price) ? 'included' : 'unspecified', method: 'html-text', ...(remarks ? {note: remarks} : {}), brand: 'I-O DATA'});
  }
  return out;
};

/** The product name before the tagline: entities decoded, trademark signs and parens dropped (their words stay, so an edition suffix still has to match). */
export function productNameBeforeTagline(raw: string): string {
  return decodeEntities(raw).replace(/&/g, ' and ').split('|')[0].replace(/[™®]/g, '').replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * ClearClick names the product in og:title ("Name™ (Edition) | tagline", entities escaped) with the USD price in price
 * meta tags. The visible page text shows a market-converted figure, so only the meta price counts.
 */
export const clearclick: Extractor = page => {
  const {document} = parseHTML(page.body);
  const meta = (key: string) => document.querySelector(`meta[property="${key}"], meta[name="${key}"], meta[itemprop="${key}"]`)?.getAttribute('content')?.trim();
  const amount = parseAmount(meta('product:price:amount') ?? meta('og:price:amount') ?? meta('price') ?? '');
  const currency = meta('product:price:currency') ?? meta('og:price:currency') ?? meta('priceCurrency');
  if (amount == null || !currency || !/^[A-Z]{3}$/.test(currency)) return [];
  const name = productNameBeforeTagline(meta('og:title') ?? pageTitle(page.body));
  if (!name) return [];
  const u = new URL(page.url), last = u.pathname.split('/').filter(Boolean).pop();
  return [{name, slug: last && !/^\d+$/.test(last) ? last.replace(/\.[a-z]{3,4}$/, '') : undefined, brand: 'ClearClick',
    amount, currency, tax: 'unspecified', method: 'meta'}];
};

export interface BrandExtractor {host: RegExp; extract: Extractor}
/** Brand readers by page host. Generic JSON-LD and meta readers run on every manufacturer page in addition. */
export const BRAND_EXTRACTORS: BrandExtractor[] = [
  {host: /(?:^|\.)blackmagicdesign\.com$/, extract: blackmagic},
  {host: /(?:^|\.)aja\.com$/, extract: aja},
  {host: /(?:^|\.)iodata\.jp$/, extract: iodata},
  {host: /(?:^|\.)clearclick\.com$/, extract: clearclick},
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
  if (/(?:^|\.)teradek\.com$/.test(u.hostname)) {
    // Teradek overviews whose price lives on the canonical shop product page; the strict matcher still has to accept it.
    const product: Record<string, string> = {
      '/pages/ace': '/products/ace-750',
      '/pages/rf-x': '/products/rf-x',
      '/pages/prism-jetpack': '/products/prism-jetpack-bonded-video-system',
    };
    const target = product[u.pathname.replace(/\/$/, '')];
    if (target) return [`${u.origin}${target}`];
  }
  if (/(?:^|\.)help\.elgato\.com$/.test(u.hostname)) {
    // Help-centre tech-spec articles map to the shop product page when the slug names it exactly; comparison articles
    // carry no -Technical-Specifications suffix and never map. The strict matcher still has to accept the shop page.
    const article = /^\/hc\/[^/]+\/articles\/\d+-([A-Za-z0-9-]+)-Technical-Specifications\/?$/.exec(u.pathname);
    const slug = article?.[1].replace(/^Elgato-/i, '').toLowerCase();
    if (slug && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return [`https://www.elgato.com/us/en/p/${slug}`];
  }
  return [];
}
