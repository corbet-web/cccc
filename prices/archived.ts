import {ArchiveClient, ArchiveError, pickCaptures, readerCaptureURL, type Capture} from './archive.ts';
import {matchOnOwnSite, pageCandidates} from './listing.ts';
import type {DeviceRef} from './match.ts';
import type {PageInput, PriceCandidate} from './extract.ts';
import {parseArchiveURL, type Indicator} from '../src/indicators.ts';

export interface ArchiveLimits {urls: number; capturesPerUrl: number}
export const DEFAULT_LIMITS: ArchiveLimits = {urls: 2, capturesPerUrl: 3};
export interface ArchivedFound {indicator: Indicator; evidence: string}
export interface ArchivedResult {found: ArchivedFound | null; notes: string[]; captured: number}

/** A capture the record already links (a `web.archive.org/web/<timestamp>/<url>` source), or null for an ordinary URL. */
export function knownCapture(url: string): Capture | null {
  const parsed = parseArchiveURL(url);
  return parsed ? {timestamp: parsed.timestamp, original: parsed.original, statuscode: '200', mimetype: 'text/html', digest: parsed.timestamp} : null;
}
export function archivedIndicator(device: DeviceRef, capture: Capture, candidate: PriceCandidate): Indicator {
  return {device_id: device.id, kind: 'archived', amount: candidate.amount, ...(candidate.amount_max != null ? {amount_max: candidate.amount_max} : {}), currency: candidate.currency,
    ...(candidate.region ? {region: candidate.region} : {}), ...(candidate.variant ? {variant: candidate.variant} : {}), source_url: readerCaptureURL(capture), original_url: capture.original,
    captured_at: `${capture.timestamp.slice(0, 4)}-${capture.timestamp.slice(4, 6)}-${capture.timestamp.slice(6, 8)}`, method: candidate.method === 'html-text' ? 'wayback-html' : `wayback-${candidate.method}`,
    ...(candidate.tax && candidate.tax !== 'unspecified' ? {tax: candidate.tax} : {}), ...(candidate.note ? {notes: candidate.note} : {})};
}
/** The price a captured page states for exactly this device, by the same strict matcher as live pages. Null when it states none. */
export function priceInCapture(device: DeviceRef & {manufacturer_url?: string}, peers: readonly DeviceRef[], capture: Capture, body: string): {candidate: PriceCandidate; evidence: string} | null {
  const page: PageInput = {url: capture.original, body};
  const accepted: {candidate: PriceCandidate; evidence: string}[] = [];
  for (const candidate of pageCandidates(page)) {
    const match = matchOnOwnSite(device, peers, capture.original, candidate);
    if (match.ok) accepted.push({candidate, evidence: match.evidence});
  }
  if (!accepted.length) return null;
  const distinct = new Set(accepted.map(item => JSON.stringify([item.candidate.amount, item.candidate.amount_max ?? null, item.candidate.currency])));
  return distinct.size === 1 ? accepted[0] : null;
}
/**
 * The newest archived capture of any of the device's own pages that states a price for exactly this device. Known captures in
 * the record come first (one request each); otherwise the CDX index lists captures per URL, newest first and spread over
 * the years, and the first one with a parseable price wins. An unreachable archive is reported, never read as "no capture".
 */
export async function findArchivedPrice(device: DeviceRef & {manufacturer_url?: string}, peers: readonly DeviceRef[], urls: string[], archive: ArchiveClient, limits: ArchiveLimits = DEFAULT_LIMITS): Promise<ArchivedResult> {
  const notes: string[] = [];
  let captured = 0;
  const candidates: {url: string; captures: Capture[]}[] = [];
  const direct = urls.map(knownCapture).filter((capture): capture is Capture => !!capture);
  if (direct.length) candidates.push({url: 'record', captures: direct.slice(0, limits.urls)});
  for (const url of urls.filter(value => !parseArchiveURL(value)).slice(0, limits.urls)) {
    try {
      const captures = pickCaptures(await archive.captures(url), limits.capturesPerUrl);
      if (captures.length) candidates.push({url, captures}); else notes.push(`archive: no captures of ${url}`);
    } catch (error) {notes.push(`archive: ${url}: ${error instanceof ArchiveError ? error.message : String(error)}`);}
  }
  for (const {captures} of candidates) {
    for (const capture of captures) {
      try {
        const page = await archive.page(capture);
        captured++;
        const price = priceInCapture(device, peers, capture, page.body);
        if (price) return {found: {indicator: archivedIndicator(device, capture, price.candidate), evidence: price.evidence}, notes, captured};
      } catch (error) {notes.push(`archive: capture ${capture.timestamp} ${capture.original}: ${error instanceof ArchiveError ? error.message : String(error)}`);}
    }
  }
  return {found: null, notes, captured};
}
