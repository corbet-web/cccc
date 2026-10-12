import {forbiddenHost} from './crawl.ts';
import type {DeviceRef} from './match.ts';

export interface CatalogueDevice extends DeviceRef {
  manufacturer_url?: string;
  sources?: {url?: string; kind?: string}[];
  offers?: {url?: string}[];
}
const NOT_A_PAGE = /\.(?:pdf|zip|exe|msi|dmg|jpe?g|png|gif|webp|svg|mp4|mov|docx?|xlsx?|rar|7z)$/i;
/** Candidate pages already named in the record: manufacturer page, seller/manufacturer sources, existing offers. */
export function candidateURLs(device: CatalogueDevice): {urls: string[]; skips: {url: string; reason: string}[]} {
  const raw = [device.manufacturer_url, ...(device.sources ?? []).filter(source => ['manufacturer', 'seller', 'store'].includes(source.kind ?? '')).map(source => source.url), ...(device.offers ?? []).map(offer => offer.url)];
  const urls = new Set<string>(), skips: {url: string; reason: string}[] = [];
  for (const value of raw) {
    if (typeof value !== 'string' || !value) continue;
    try {
      const u = new URL(value); u.hash = '';
      if (!['https:', 'http:'].includes(u.protocol)) continue;
      if (forbiddenHost(u.hostname)) skips.push({url: u.href, reason: 'excluded-host'});
      else if (NOT_A_PAGE.test(u.pathname)) skips.push({url: u.href, reason: 'not-a-product-page'});
      else urls.add(u.href);
    } catch {skips.push({url: value, reason: 'invalid-url'});}
  }
  return {urls: [...urls], skips};
}
