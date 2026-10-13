import {parseHTML} from 'linkedom';
import {productMarkup, record} from './collect.ts';

/** One price a page states, with the product text that identifies what it is the price of. Matching to a device happens elsewhere. */
export interface PriceCandidate {
  name?: string;
  sku?: string;
  mpn?: string;
  brand?: string;
  /** Last path segment of the listing, a weak identity hint. */
  slug?: string;
  amount: number;
  amount_max?: number;
  currency: string;
  region?: string;
  tax?: 'included' | 'excluded' | 'unspecified';
  variant?: string;
  method: string;
  /** Extra caveat worth keeping in the indicator notes (for example "per channel"). */
  note?: string;
}
export interface PageInput {url: string; body: string}
export type Extractor = (page: PageInput) => PriceCandidate[];

const ENTITIES: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', reg: '®', trade: '™', euro: '€', pound: '£', yen: '¥', copy: '©', times: '×'};
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}
/** Visible text of a page: scripts, styles and markup removed, entities decoded, whitespace collapsed. */
export function visibleText(html: string): string {
  return decodeEntities(html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h[1-6]|section|article)>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\r\f\v ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n+/g, '\n').trim();
}
export const textOf = (node: Element | null | undefined): string => decodeEntities((node?.textContent ?? '').replace(/\s+/g, ' ')).trim();

/** A number written with US or European separators. Returns null for anything ambiguous. */
export function parseAmount(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d[\d.,  ]*$/.test(text)) return null;
  const compact = text.replace(/[  ]/g, '');
  const lastDot = compact.lastIndexOf('.'), lastComma = compact.lastIndexOf(',');
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? '.' : ',', thousands = decimal === '.' ? ',' : '.';
    normalized = compact.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma >= 0) {
    const tail = compact.slice(lastComma + 1);
    normalized = compact.split(',').length > 2 || tail.length === 3 ? compact.split(',').join('') : compact.replace(',', '.');
  } else if (lastDot >= 0) {
    const tail = compact.slice(lastDot + 1);
    normalized = compact.split('.').length > 2 || tail.length === 3 && compact.length > 4 ? compact.split('.').join('') : compact;
  } else normalized = compact;
  const value = Number(normalized);
  return Number.isFinite(value) && value > 0 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 ? value : null;
}
const SYMBOLS: [RegExp, string][] = [[/^US\$|^USD/i, 'USD'], [/^NT\$|^TWD/i, 'TWD'], [/^A\$|^AU\$|^AUD/i, 'AUD'], [/^C\$|^CA\$|^CAD/i, 'CAD'], [/^HK\$|^HKD/i, 'HKD'], [/^EUR|^€/i, 'EUR'], [/^GBP|^£/i, 'GBP'], [/^CHF|^Fr\./i, 'CHF'], [/^JPY|^円|^￥/i, 'JPY'], [/^CNY|^RMB|^元/i, 'CNY']];
export interface Money {amount: number; currency: string; end: number}
/** A price token at the start of `text`: a currency marker followed by a number, or a number followed by a currency marker. `dollar` resolves a bare `$`. */
export function moneyAt(text: string, dollar?: string): Money | null {
  const lead = /^(US\$|NT\$|AU\$|CA\$|HK\$|A\$|C\$|USD|EUR|GBP|CHF|TWD|AUD|CAD|HKD|JPY|CNY|RMB|[$€£])\s?(\d[\d.,]*\d|\d)/i.exec(text);
  if (lead) {
    const amount = parseAmount(lead[2]);
    const marker = lead[1];
    const currency = marker === '$' ? dollar : SYMBOLS.find(([re]) => re.test(marker))?.[1];
    return amount != null && currency ? {amount, currency, end: lead[0].length} : null;
  }
  const trail = /^(\d[\d.,]*\d|\d)\s?(€|£|EUR\b|USD\b|GBP\b|CHF\b)/i.exec(text);
  if (trail) {
    const amount = parseAmount(trail[1]), currency = SYMBOLS.find(([re]) => re.test(trail[2]))?.[1];
    return amount != null && currency ? {amount, currency, end: trail[0].length} : null;
  }
  return null;
}
/** Every price token in a text, in order, with its position. */
export function allMoney(text: string, dollar?: string): (Money & {at: number})[] {
  const token = /(?<![\w.,])(?:(?:US|NT|AU|CA|HK|A|C)\$|USD|EUR|GBP|CHF|TWD|AUD|CAD|HKD|JPY|CNY|RMB|[$€£])\s?\d[\d.,]*|(?<![\w.,])\d[\d.,]*\s?(?:€|£|EUR\b|USD\b|GBP\b|CHF\b)/gi;
  const found: (Money & {at: number})[] = [];
  for (const match of text.matchAll(token)) {
    const money = moneyAt(match[0].replace(/[.,]+$/, ''), dollar);
    if (money) found.push({...money, at: match.index});
  }
  return found;
}

function name(value: unknown): string | undefined {return typeof value === 'string' ? value : record(value) && typeof value.name === 'string' ? value.name : undefined;}
function textOrNumber(value: unknown): string | undefined {return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;}
function priceOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  return typeof value === 'string' ? parseAmount(value.trim()) : null;
}
const NEW_OR_UNSTATED = (offer: Record<string, unknown>) => offer.itemCondition == null || /NewCondition$/.test(String(offer.itemCondition));
/** schema.org Product offers: one exact price and currency per product, new condition only. Several different prices make no statement. */
export function jsonLdCandidates(page: PageInput): PriceCandidate[] {
  let products: Record<string, unknown>[];
  try {products = productMarkup(page.body).products;} catch {return [];}
  const u = new URL(page.url), last = u.pathname.split('/').filter(Boolean).pop();
  const out: PriceCandidate[] = [];
  for (const product of products) {
    const offers = (Array.isArray(product.offers) ? product.offers : [product.offers]).filter(record).filter(NEW_OR_UNSTATED);
    const prices = new Map<string, {amount: number; currency: string; tax?: PriceCandidate['tax']}>();
    for (const offer of offers) {
      const specification = record(offer.priceSpecification) ? offer.priceSpecification : undefined;
      const currency = offer.priceCurrency ?? specification?.priceCurrency;
      const low = priceOf(offer.price ?? specification?.price ?? offer.lowPrice), high = priceOf(offer.highPrice);
      // A price range (AggregateOffer over variants or a whole category) is not the price of one device.
      if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || low == null || high != null && high !== low) continue;
      const tax = specification?.valueAddedTaxIncluded;
      prices.set(`${currency} ${low}`, {amount: low, currency, tax: tax === true || tax === 'true' ? 'included' : tax === false || tax === 'false' ? 'excluded' : undefined});
    }
    if (prices.size !== 1) continue;
    const [price] = [...prices.values()];
    out.push({name: name(product.name), sku: textOrNumber(product.sku), mpn: textOrNumber(product.mpn), brand: name(product.brand), slug: last && !/^\d+$/.test(last) ? last.replace(/\.[a-z]{3,4}$/, '') : undefined,
      amount: price.amount, currency: price.currency, tax: price.tax ?? 'unspecified', method: 'json-ld'});
  }
  return out;
}
/** Open Graph / schema.org microdata price metadata of a single-product page. */
export function metaCandidates(page: PageInput): PriceCandidate[] {
  const {document} = parseHTML(page.body);
  const meta = (key: string) => document.querySelector(`meta[property="${key}"], meta[name="${key}"], meta[itemprop="${key}"]`)?.getAttribute('content')?.trim();
  const amount = priceOf(meta('product:price:amount') ?? meta('og:price:amount') ?? meta('price')), currency = meta('product:price:currency') ?? meta('og:price:currency') ?? meta('priceCurrency');
  if (amount == null || !currency || !/^[A-Z]{3}$/.test(currency)) return [];
  const u = new URL(page.url), last = u.pathname.split('/').filter(Boolean).pop();
  return [{name: meta('og:title') ?? document.querySelector('title')?.textContent?.trim(), slug: last && !/^\d+$/.test(last) ? last.replace(/\.[a-z]{3,4}$/, '') : undefined, brand: meta('og:site_name'),
    amount, currency, tax: 'unspecified', method: 'meta'}];
}

/** Product title of a page for identity checks: h1, else og:title, else the document title. */
export function pageTitle(html: string): string {
  const {document} = parseHTML(html);
  return textOf(document.querySelector('h1')) || document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() || textOf(document.querySelector('title'));
}

const LABEL = String.raw`(?:MSRP|M\.S\.R\.P\.?|SRP|list price|retail price|suggested (?:retail )?price|recommended (?:retail )?price|RRP|UVP|our price|price|only|now)`;
const DOLLAR_HOSTS = /\.(?:com|us|net|org|io|tv|co)$/i, OTHER_DOLLARS = /\b(?:CAD|AUD|NZD|HKD|SGD|MXN)\b|\b(?:CA|AU|NZ|HK|NT|S|MX)\$|\bC\$|\bA\$/;
/**
 * A price printed next to a price label ("Price: $249", "MSRP $249.00", "List price: 129 €") on a page that is about one
 * product. Only one distinct labelled price may exist per currency: a second figure (a sale, a bundle, a related product)
 * makes the page ambiguous, never a guess. A bare `$` counts as US dollars only on .com-style hosts without other dollars.
 */
export function labelledTextCandidates(page: PageInput): PriceCandidate[] {
  const text = visibleText(page.body), host = new URL(page.url).hostname;
  const dollar = DOLLAR_HOSTS.test(host) && !OTHER_DOLLARS.test(text) ? 'USD' : undefined;
  const found = new Map<string, Money>();
  const label = new RegExp(`(?<![\\w])${LABEL}\\b\\s*[:：=\\-–]?\\s*(?:from\\s+|starting at\\s+|only\\s+)?`, 'gi');
  for (const match of text.matchAll(label)) {
    const money = moneyAt(text.slice(match.index + match[0].length, match.index + match[0].length + 40), dollar);
    if (money) found.set(`${money.currency} ${money.amount}`, money);
  }
  const currencies = new Set([...found.values()].map(money => money.currency));
  if (found.size === 0 || [...currencies].some(currency => [...found.values()].filter(money => money.currency === currency).length > 1)) return [];
  const [money] = [...found.values()], last = new URL(page.url).pathname.split('/').filter(Boolean).pop();
  return [{name: pageTitle(page.body), slug: last && !/^\d+$/.test(last) ? last.replace(/\.[a-z]{3,4}$/, '') : undefined, amount: money.amount, currency: money.currency, tax: 'unspecified', method: 'html-text'}];
}

/**
 * WooCommerce listing cards (`li.product`): the shop prints name, SKU and one price per product. A card with a struck-through
 * regular price next to a sale price states two prices and is skipped; a bare `$` needs a .com-style host without other dollars.
 */
export function wooCardCandidates(page: PageInput): PriceCandidate[] {
  if (!/class="[^"]*\bproducts\b/.test(page.body) || !/woocommerce-loop-product__title|woocommerce-Price-amount/.test(page.body)) return [];
  const {document} = parseHTML(page.body), host = new URL(page.url).hostname, out: PriceCandidate[] = [];
  const text = document.body?.textContent ?? '';
  const dollar = DOLLAR_HOSTS.test(host) && !OTHER_DOLLARS.test(text) ? 'USD' : undefined;
  for (const card of document.querySelectorAll('li.product, div.product.type-product')) {
    const title = textOf(card.querySelector('.woocommerce-loop-product__title, h2, h3')), price = card.querySelector('.price');
    if (!title || !price || price.querySelector('del')) continue;
    const amounts = new Map<string, Money>();
    for (const node of price.querySelectorAll('.woocommerce-Price-amount')) {
      const money = moneyAt(textOf(node).replace(/\s+/g, ''), dollar);
      if (money) amounts.set(`${money.currency} ${money.amount}`, money);
    }
    if (amounts.size !== 1) continue;
    const [money] = [...amounts.values()], sku = card.querySelector('[data-product_sku]')?.getAttribute('data-product_sku')?.trim();
    const link = card.querySelector('a.woocommerce-LoopProduct-link, a[href]')?.getAttribute('href');
    let slug: string | undefined;
    try {slug = link ? new URL(link, page.url).pathname.split('/').filter(Boolean).pop() : undefined;} catch {/* A malformed card link only loses the slug hint. */}
    out.push({name: title, ...(sku ? {sku} : {}), ...(slug ? {slug} : {}), amount: money.amount, currency: money.currency, tax: 'unspecified', method: 'html-text'});
  }
  return out;
}
/** Further pages of a paginated listing on the same site: `rel=next` and numbered page links that differ only by page number. */
export function paginationLinks(page: PageInput, max = 15): string[] {
  const {document} = parseHTML(page.body), here = new URL(page.url), links = new Set<string>();
  const add = (href: string | null | undefined) => {
    if (!href) return;
    try {
      const u = new URL(href, here); u.hash = '';
      if (u.origin !== here.origin || u.href === here.href) return;
      if (/\/page\/\d+\/?$/.test(u.pathname) || /^(?:paged?|p)=\d+$/.test([...u.searchParams].map(([k, v]) => `${k}=${v}`).join('&'))) links.add(u.href);
    } catch {/* Ignore malformed links. */}
  };
  add(document.querySelector('link[rel="next"]')?.getAttribute('href'));
  for (const link of document.querySelectorAll('a.page-numbers[href], .pagination a[href], nav.woocommerce-pagination a[href]')) add(link.getAttribute('href'));
  return [...links].slice(0, max);
}
