import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {COLLECTOR_AGENT} from './collect.ts';
import {archiveURL, parseArchiveURL} from '../src/indicators.ts';

/**
 * Internet Archive access for dated price evidence. Deliberately narrow: the CDX index and raw captures of a device's own
 * manufacturer or shop page, one request at a time at most once a second (web.archive.org publishes no robots.txt; its
 * guidance is a polite rate), cached on disk, honest agent. Captures are immutable, so the cache never expires.
 */
export const ARCHIVE_HOST = 'web.archive.org';
export interface Capture {timestamp: string; original: string; statuscode: string; mimetype: string; digest: string}
export interface ArchivePage {capture: Capture; url: string; body: string}

/** CDX lookup for one URL: successful captures, one per month. The scheme is dropped: the index matches host and path. */
export function cdxURL(url: string, limit = 600): string {
  const u = new URL(url);
  u.hash = '';
  const key = `${u.host}${u.pathname}${u.search}`;
  const query = new URLSearchParams({url: key, output: 'json', fl: 'timestamp,original,statuscode,mimetype,digest', filter: 'statuscode:200', collapse: 'timestamp:6', limit: String(limit)});
  return `https://${ARCHIVE_HOST}/cdx/search/cdx?${query}`;
}
/** The CDX JSON body: a header row, then one array per capture. Anything else is an error, never an empty result. */
export function parseCdx(text: string): Capture[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const rows: unknown = JSON.parse(trimmed);
  if (!Array.isArray(rows) || !rows.every(Array.isArray)) throw new Error('Unexpected CDX response');
  const [head, ...body] = rows as string[][];
  if (!head) return [];
  const index = Object.fromEntries(head.map((name, at) => [name, at]));
  for (const name of ['timestamp', 'original', 'statuscode', 'mimetype', 'digest']) if (!(name in index)) throw new Error('CDX response lacks fields');
  return body.map(row => ({timestamp: row[index.timestamp], original: row[index.original], statuscode: row[index.statuscode], mimetype: row[index.mimetype], digest: row[index.digest]}))
    .filter(capture => /^\d{14}$/.test(capture.timestamp) && /^https?:\/\//.test(capture.original));
}
/** Raw capture URL: the original bytes without the archive's banner or rewritten links. */
export function rawCaptureURL(capture: Pick<Capture, 'timestamp' | 'original'>): string {
  return `https://${ARCHIVE_HOST}/web/${capture.timestamp}id_/${capture.original}`;
}
/** The URL a reader opens: the capture with the archive's own banner and date. */
export function readerCaptureURL(capture: Pick<Capture, 'timestamp' | 'original'>): string {return archiveURL(capture.timestamp, capture.original);}
/**
 * Candidate captures to read, newest first: HTML only, one per distinct content digest, and spread over the years so that a
 * price shown only on an older design is still reachable within a small request budget.
 */
export function pickCaptures(captures: Capture[], limit = 4): Capture[] {
  const html = captures.filter(capture => capture.statuscode === '200' && /html|xml/i.test(capture.mimetype)).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const seen = new Set<string>(), years = new Set<string>(), first: Capture[] = [], rest: Capture[] = [];
  for (const capture of html) {
    if (seen.has(capture.digest)) continue;
    seen.add(capture.digest);
    const year = capture.timestamp.slice(0, 4);
    (years.has(year) ? rest : first).push(capture);
    years.add(year);
  }
  return [...first, ...rest].slice(0, limit);
}
/** Charset from the response header or the first KiB of markup, decoded leniently. */
export function decodeBody(bytes: Uint8Array, contentType: string): string {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 2048));
  const label = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';
  try {return new TextDecoder(label.toLowerCase()).decode(bytes);} catch {return new TextDecoder('utf-8').decode(bytes);}
}

export interface ArchiveOptions {
  fetcher?: typeof fetch;
  cacheDir?: string;
  /** Minimum gap between request starts; the default stays above one second. */
  gapMs?: number;
  /** Requests in flight at once; starts are still spaced by `gapMs`. */
  maxInFlight?: number;
  timeoutMs?: number;
  maxBytes?: number;
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
}
/**
 * Start-rate limiter: requests begin at least `gapMs` apart (the archive's polite rate) while a few may be in flight at once,
 * because index queries can take tens of seconds. A throttling answer pushes every later start back.
 */
export class StartLimiter {
  private last = -Infinity;
  private active = 0;
  private queue: (() => void)[] = [];
  constructor(private gapMs: number, private max: number, private sleep: (ms: number) => Promise<void>, private clock: () => number) {}
  private async slot(): Promise<void> {
    if (this.active < this.max) {this.active++; return;}
    await new Promise<void>(resolve => this.queue.push(resolve));
  }
  private release(): void {const next = this.queue.shift(); if (next) next(); else this.active--;}
  /** No request starts before `ms` from now. */
  penalize(ms: number): void {this.last = Math.max(this.last, this.clock() + ms - this.gapMs);}
  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.slot();
    try {
      const now = this.clock(), start = Math.max(now, this.last + this.gapMs);
      this.last = start;
      if (start > now) await this.sleep(start - now);
      return await task();
    } finally {this.release();}
  }
}
export class ArchiveError extends Error {constructor(readonly reason: string, detail?: string) {super(detail ? `${reason}: ${detail}` : reason);}}

export class ArchiveClient {
  readonly requests = {network: 0, cache: 0};
  private limiter: StartLimiter;
  private fetcher: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  constructor(private options: ArchiveOptions = {}) {
    this.fetcher = options.fetcher ?? fetch;
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.limiter = new StartLimiter(options.gapMs ?? 1200, options.maxInFlight ?? 20, this.sleep, options.clock ?? (() => performance.now()));
  }
  private key(kind: string, url: string): string {return createHash('sha256').update(`${kind}\n${url}`).digest('hex').slice(0, 40);}
  private async cached<T>(kind: string, url: string, ttlMs: number): Promise<T | null> {
    if (!this.options.cacheDir) return null;
    try {
      const value = JSON.parse(await readFile(`${this.options.cacheDir}/${this.key(kind, url)}.json`, 'utf8')) as {at: number; value: T};
      return Date.now() - value.at < ttlMs ? value.value : null;
    } catch {return null;}
  }
  private async store(kind: string, url: string, value: unknown): Promise<void> {
    if (!this.options.cacheDir) return;
    try {await mkdir(this.options.cacheDir, {recursive: true}); await writeFile(`${this.options.cacheDir}/${this.key(kind, url)}.json`, JSON.stringify({at: Date.now(), value}));} catch {/* The cache is an optimisation. */}
  }
  /** One archive request with backoff on throttling and server errors; redirects stay inside the archive. */
  private async request(url: string, accept: string): Promise<{status: number; url: string; contentType: string; bytes: Uint8Array}> {
    let target = url;
    for (let attempt = 0, hops = 0;;) {
      if (new URL(target).hostname !== ARCHIVE_HOST) throw new ArchiveError('outside-archive', new URL(target).hostname);
      let response: Response | null = null, failure = '';
      try {
        response = await this.limiter.run(async () => {
          this.requests.network++;
          return await this.fetcher(target, {headers: {Accept: accept, 'User-Agent': COLLECTOR_AGENT}, redirect: 'manual', signal: AbortSignal.timeout(this.options.timeoutMs ?? 90000)});
        });
      } catch (error) {failure = error instanceof Error ? error.name : String(error);}
      if (response) {
        const location = response.headers.get('location');
        if (response.status >= 300 && response.status < 400 && location) {
          await response.body?.cancel();
          if (++hops > 4) throw new ArchiveError('too-many-redirects');
          target = new URL(location, target).href; continue;
        }
        if (response.status === 429 || response.status >= 500) {await response.body?.cancel(); failure = `http-${response.status}`; if (response.status === 429) this.limiter.penalize(60000);}
        else {
          const bytes = await this.read(response);
          return {status: response.status, url: target, contentType: response.headers.get('content-type') ?? '', bytes};
        }
      }
      if (++attempt > (this.options.retries ?? 2)) throw new ArchiveError('unavailable', failure);
      await this.sleep(Math.min(120000, 5000 * 4 ** (attempt - 1)));
    }
  }
  private async read(response: Response): Promise<Uint8Array> {
    const limit = this.options.maxBytes ?? 3 * 1024 * 1024;
    if (!response.body) return new Uint8Array();
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const {done, value} = await reader.read(); if (done) break;
        size += value.length;
        if (size > limit) {await reader.cancel(); throw new ArchiveError('too-large', `over ${limit} bytes`);}
        chunks.push(value);
      }
    } finally {reader.releaseLock();}
    const all = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) {all.set(chunk, offset); offset += chunk.length;}
    return all;
  }
  /** Successful captures of one URL, one per month. An unknown URL is an empty list; an unreachable archive is an error. */
  async captures(url: string, limit = 600): Promise<Capture[]> {
    const lookup = cdxURL(url, limit);
    const hit = await this.cached<Capture[]>('cdx', lookup, 30 * 86400 * 1000);
    if (hit) {this.requests.cache++; return hit;}
    const response = await this.request(lookup, 'application/json');
    if (response.status !== 200) throw new ArchiveError(`http-${response.status}`);
    const captures = parseCdx(new TextDecoder().decode(response.bytes));
    await this.store('cdx', lookup, captures);
    return captures;
  }
  /** The raw HTML of one capture. */
  async page(capture: Capture): Promise<ArchivePage> {
    const url = rawCaptureURL(capture);
    const hit = await this.cached<ArchivePage>('page', url, Infinity);
    if (hit) {this.requests.cache++; return hit;}
    const response = await this.request(url, 'text/html');
    if (response.status !== 200) throw new ArchiveError(`http-${response.status}`);
    const page = {capture, url: readerCaptureURL(capture), body: decodeBody(response.bytes, response.contentType)};
    if (!parseArchiveURL(page.url)) throw new ArchiveError('bad-capture-url');
    await this.store('page', url, page);
    return page;
  }
}
