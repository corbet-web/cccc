import {ArchiveClient} from './archive.ts';
import {findArchivedPrice} from './archived.ts';
import {extraPages} from './brands.ts';
import {candidateURLs, type CatalogueDevice} from './candidates.ts';
import {forbiddenHost, Skip, type Page} from './crawl.ts';
import {paginationLinks, type PageInput} from './extract.ts';
import {findListPrice, identifiesDevice, listIndicator, manufacturerHost} from './listing.ts';
import type {DeviceRef} from './match.ts';
import {quoteEvidence} from './quote.ts';
import {parseArchiveURL, validateIndicator, type Indicator} from '../src/indicators.ts';

const NOT_A_PAGE = /\.(?:pdf|zip|exe|msi|dmg|jpe?g|png|gif|webp|svg|mp4|mov|docx?|xlsx?|rar|7z)$/i;
const clip = (text: string, max = 300) => text.length <= max ? text : `${text.slice(0, max - 1)}…`;
/** A candidate the file validator would reject is dropped here, so one bad reading never aborts a crawl. */
function accepted(indicator: Indicator, today: string): string | null {
  try {validateIndicator(indicator, 0, today); return null;} catch (error) {return error instanceof Error ? error.message.replace(/^Indicator 0 \([^)]*\) /, '') : 'invalid';}
}
const reasonOf = (error: unknown) => error instanceof Skip ? error.reason : error instanceof Error ? error.message : String(error);

/** Every page the record names for archive lookups: live URLs and recorded captures, minus marketplaces and non-pages. */
export function archiveURLs(device: CatalogueDevice): string[] {
  const raw = [device.manufacturer_url, ...(device.sources ?? []).filter(source => ['manufacturer', 'seller', 'store'].includes(source.kind ?? '')).map(source => source.url), ...(device.offers ?? []).map(offer => offer.url)];
  const urls = new Set<string>();
  for (const value of raw) {
    if (typeof value !== 'string' || !value) continue;
    try {
      // A record may link a capture by a partial timestamp ("web/2024id_/<url>"): that is the live page, looked up in the index.
      const partial = /^https?:\/\/web\.archive\.org\/web\/\d{1,13}(?:[a-z]{2}_)?\/(https?:\/\/.+)$/.exec(value);
      const archive = parseArchiveURL(value), u = new URL(archive ? archive.original : partial ? partial[1] : value);
      if (!['https:', 'http:'].includes(u.protocol) || forbiddenHost(u.hostname) && u.hostname !== 'web.archive.org' || NOT_A_PAGE.test(u.pathname) || u.pathname === '/' && !u.search) continue;
      urls.add(archive ? value : u.href.replace(/#.*$/, ''));
    } catch {/* Malformed record URLs are research debt, not indicator input. */}
  }
  return [...urls];
}
export interface LadderEnv {
  /** Polite, cached page fetch; throws Skip for anything unusable. */
  get(url: string): Promise<Pick<Page, 'url' | 'contentType' | 'body'>>;
  /** The Internet Archive client, or null to skip the archived step. */
  archive: ArchiveClient | null;
  /** Today's date, `YYYY-MM-DD`. */
  today: string;
}
export interface Established {indicator: Indicator; how: string[]}

/**
 * One indicator for a device without a live source: the manufacturer's list price, else an archived price, else dealer or
 * quote evidence on the device's own page, else an explicit unknown with the reason.
 */
export async function establishIndicator(device: CatalogueDevice, peers: readonly DeviceRef[], env: LadderEnv): Promise<Established> {
  const result = await establish(device, peers, env), invalid = accepted(result.indicator, env.today);
  if (!invalid) return result;
  return {indicator: {device_id: device.id, kind: 'unknown', observed_at: env.today, reason: clip(`Rejected ${result.indicator.kind} reading: ${invalid}`)}, how: [...result.how, 'rejected']};
}
async function establish(device: CatalogueDevice, peers: readonly DeviceRef[], env: LadderEnv): Promise<Established> {
  const how: string[] = [], urls = candidateURLs(device).urls;
  for (const url of [...urls]) for (const extra of extraPages(url)) if (!urls.includes(extra)) urls.push(extra);
  const pages: PageInput[] = [], failures = new Map<string, number>();
  const fetchInto = async (url: string, quiet = false) => {
    try {
      const page = await env.get(url);
      if (/^(?:text\/html|application\/xhtml\+xml)/i.test(page.contentType)) pages.push({url: page.url, body: page.body});
      else if (!quiet) failures.set('not-html', (failures.get('not-html') ?? 0) + 1);
    } catch (error) {if (!quiet) failures.set(reasonOf(error), (failures.get(reasonOf(error)) ?? 0) + 1);}
  };
  for (const url of urls) await fetchInto(url);
  // A manufacturer's WooCommerce site lists its whole range in /shop/, even when the record links the home page.
  for (const page of [...pages]) {
    if (!manufacturerHost(device, page.url) || !/wp-content\/plugins\/woocommerce|woocommerce-page/.test(page.body)) continue;
    const shop = `${new URL(page.url).origin}/shop/`;
    if (!pages.some(known => known.url === shop)) await fetchInto(shop, true);
  }
  // Shop listings continue on further pages; each is fetched once for all devices of the brand.
  for (const page of [...pages]) {
    if (!manufacturerHost(device, page.url)) continue;
    for (const link of paginationLinks(page)) if (!pages.some(known => known.url === link)) await fetchInto(link, true);
  }
  const own = pages.filter(page => manufacturerHost(device, page.url));
  const listed = findListPrice(device, peers, own);
  if ('candidate' in listed) {
    const indicator = listIndicator(device, listed, env.today), invalid = accepted(indicator, env.today);
    if (!invalid) return {indicator, how: [...how, 'list']};
    how.push(`list: rejected, ${invalid}`);
  } else how.push(`list: ${listed.reason}${listed.detail ? ` (${listed.detail})` : ""}`);
  if (env.archive) {
    const result = await findArchivedPrice(device, peers, archiveURLs(device), env.archive);
    const invalid = result.found && accepted(result.found.indicator, env.today);
    if (result.found && !invalid) return {indicator: result.found.indicator, how: [...how, 'archived']};
    if (invalid) how.push(`archived: rejected, ${invalid}`);
    else how.push(`archived: ${result.captured} captures read${result.notes.length ? `; ${result.notes.slice(0, 2).join('; ')}` : ''}`);
  }
  let identified = 0;
  for (const page of own) {
    const identity = identifiesDevice(device, peers, page);
    if (!identity) continue;
    identified++;
    const quote = quoteEvidence(page.body);
    if (quote) {
      return {indicator: {device_id: device.id, kind: 'quote', source_url: page.url, observed_at: env.today, method: 'page-text', evidence: clip(quote.kind === 'contact' ? `Page shows no price; lists a sales contact (${quote.phrase})` : `Page shows no price; offers "${quote.phrase}"`),
        ...(identity.level === 'text' ? {notes: 'Family or comparison page that names this model'} : {})}, how: [...how, `quote (${identity.level})`]};
    }
  }
  const failed = [...failures].map(([reason, n]) => `${reason}${n > 1 ? ` x${n}` : ''}`).join(', ');
  const why = !urls.length ? (archiveURLs(device).length ? 'No live manufacturer page is recorded' : 'No manufacturer or shop page is recorded')
    : !pages.length ? `Manufacturer page not retrievable (${failed || 'no page'})`
    : !own.length ? 'Recorded pages are not on a manufacturer site'
    : identified ? 'Manufacturer page shows no price and no dealer or quote wording'
    : 'Recorded manufacturer page does not identify this model';
  const suffix = env.archive ? '; no archived price found' : '';
  return {indicator: {device_id: device.id, kind: 'unknown', ...(own[0] ? {source_url: own[0].url} : {}), observed_at: env.today, reason: clip(`${why}${suffix}`)}, how: [...how, 'unknown']};
}
