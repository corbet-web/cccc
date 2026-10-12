import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {HostScheduler} from './batch.ts';
import {COLLECTOR_AGENT, robotsAllows} from './collect.ts';

export const CRAWL_AGENT = COLLECTOR_AGENT;
/** Marketplaces, price-comparison sites and large retail chains forbid automated collection in their terms (affiliate or API access comes later); archives and social sites hold no live offers. */
const FORBIDDEN_HOSTS = /(?:^|\.)(?:amazon\.[a-z.]+|amzn\.[a-z]+|ebay\.[a-z.]+|aliexpress\.[a-z.]+|alibaba\.[a-z.]+|1688\.com|taobao\.com|tmall\.com|walmart\.com|etsy\.com|temu\.com|dhgate\.com|made-in-china\.com|mercari\.[a-z.]+|rakuten\.[a-z.]+|newegg\.[a-z.]+|bhphotovideo\.com|adorama\.com|bestbuy\.[a-z.]+|target\.com|costco\.[a-z.]+|microcenter\.com|mediamarkt\.[a-z.]+|saturn\.[a-z.]+|galaxus\.[a-z.]+|digitec\.ch|conrad\.[a-z.]+|alternate\.[a-z.]+|cyberport\.[a-z.]+|notebooksbilliger\.de|currys\.co\.uk|argos\.co\.uk|bol\.com|coolblue\.[a-z.]+|fnac\.[a-z.]+|jbhifi\.com\.au|geizhals\.[a-z.]+|idealo\.[a-z.]+|skinflint\.[a-z.]+|pricerunner\.[a-z.]+|pricespy\.[a-z.]+|prisjakt\.[a-z.]+|kakaku\.com|kelkoo\.[a-z.]+|shopzilla\.com|camelcamelcamel\.com|keepa\.com|web\.archive\.org|archive\.org|archive\.ph|google\.[a-z.]+|youtube\.com|facebook\.com|reddit\.com)$/i;
export function forbiddenHost(host: string): boolean {return FORBIDDEN_HOSTS.test(host);}

/** A reason the crawler declined or could not use a URL; recorded in the skip log, never fatal. */
export class Skip extends Error {
  constructor(readonly reason: string, readonly detail?: string) {super(detail ? `${reason}: ${detail}` : reason);}
}
export interface Page {url: string; status: number; contentType: string; body: string}
export interface CrawlerOptions {
  fetcher?: typeof fetch;
  /** Responses are cached here for the run (and resumed runs); gitignored. */
  cacheDir?: string;
  gapMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
  cacheTtlMs?: number;
  maxRedirects?: number;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
}
interface Cached {fetched_at: number; page?: Page; skip?: {reason: string; detail?: string}}

/** Polite fetching: robots.txt, one request at a time per host at most once a second, timeouts, size limits, honest agent. */
export class Crawler {
  readonly requests = {network: 0, cache: 0};
  private scheduler: HostScheduler;
  private robots = new Map<string, Promise<string | null>>();
  /** Consecutive transport failures per host; a persistently failing host is left alone for the rest of the run. */
  private failures = new Map<string, number>();
  private fetcher: typeof fetch;
  constructor(private options: CrawlerOptions = {}) {
    this.fetcher = options.fetcher ?? fetch;
    this.scheduler = new HostScheduler(options.gapMs ?? 1000, options.sleep, options.clock);
  }
  private key(url: string, accept: string): string {return createHash('sha256').update(`${accept}\n${url}`).digest('hex').slice(0, 40);}
  private async cached(key: string): Promise<Cached | null> {
    if (!this.options.cacheDir) return null;
    try {
      const value = JSON.parse(await readFile(`${this.options.cacheDir}/${key}.json`, 'utf8')) as Cached;
      return Date.now() - value.fetched_at < (this.options.cacheTtlMs ?? 12 * 3600 * 1000) ? value : null;
    } catch {return null;}
  }
  private async store(key: string, value: Cached): Promise<void> {
    if (!this.options.cacheDir) return;
    try {await mkdir(this.options.cacheDir, {recursive: true}); await writeFile(`${this.options.cacheDir}/${key}.json`, JSON.stringify(value));} catch {/* The cache is an optimisation. */}
  }
  private async raw(url: string, accept: string): Promise<Response> {
    const host = new URL(url).hostname;
    return await this.scheduler.run(host, async () => {
      this.requests.network++;
      return await this.fetcher(url, {headers: {Accept: accept, 'User-Agent': CRAWL_AGENT}, redirect: 'manual', signal: AbortSignal.timeout(this.options.timeoutMs ?? 15000)});
    });
  }
  private async body(response: Response, limit: number): Promise<string> {
    if (!response.body) return '';
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const {done, value} = await reader.read(); if (done) break;
        size += value.length;
        if (size > limit) {await reader.cancel(); throw new Skip('too-large', `over ${limit} bytes`);}
        chunks.push(value);
      }
    } finally {reader.releaseLock();}
    const all = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) {all.set(chunk, offset); offset += chunk.length;}
    return new TextDecoder().decode(all);
  }
  /** `null` when robots.txt cannot be trusted (server error), which blocks the origin; absent robots.txt allows everything. */
  private robotsText(origin: string): Promise<string | null> {
    let text = this.robots.get(origin);
    if (!text) {
      text = (async () => {
        let url = `${origin}/robots.txt`;
        for (let hop = 0; hop < 3; hop++) {
          const response = await this.raw(url, 'text/plain');
          const location = response.headers.get('location');
          if (response.status >= 300 && response.status < 400 && location) {await response.body?.cancel(); url = new URL(location, url).href; continue;}
          if (response.status >= 500) {await response.body?.cancel(); return null;}
          if (!response.ok) {await response.body?.cancel(); return '';}
          return await this.body(response, 512 * 1024).catch(() => null);
        }
        return null;
      })().catch(() => null);
      this.robots.set(origin, text);
    }
    return text;
  }
  async allowed(url: string): Promise<boolean> {
    const u = new URL(url), robots = await this.robotsText(u.origin);
    return robots !== null && robotsAllows(robots, u.pathname + u.search);
  }
  /** GET a text page or JSON document; throws Skip for anything unusable. Results (and refusals) are cached. */
  async get(start: string, accept = 'text/html'): Promise<Page> {
    const key = this.key(start, accept), hit = await this.cached(key);
    if (hit) {
      this.requests.cache++;
      if (hit.page) return hit.page;
      throw new Skip(hit.skip!.reason, hit.skip!.detail);
    }
    try {
      let url = start;
      for (let hop = 0; hop <= (this.options.maxRedirects ?? 3); hop++) {
        const u = new URL(url);
        if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw new Skip('unsupported-url');
        if (forbiddenHost(u.hostname)) throw new Skip('excluded-host', u.hostname);
        if ((this.failures.get(u.hostname) ?? 0) >= 5) throw new Skip('host-unreachable', u.hostname);
        if (!await this.allowed(url)) throw new Skip('robots-disallowed', u.hostname);
        const response = await this.raw(url, accept), location = response.headers.get('location');
        if (response.status >= 300 && response.status < 400 && location) {await response.body?.cancel(); url = new URL(location, url).href; continue;}
        if (!response.ok) {await response.body?.cancel(); if (response.status >= 500) this.failures.set(u.hostname, (this.failures.get(u.hostname) ?? 0) + 1); throw new Skip(`http-${response.status}`);}
        this.failures.delete(u.hostname);
        const contentType = response.headers.get('content-type') ?? '';
        const page: Page = {url, status: response.status, contentType, body: await this.body(response, this.options.maxBytes ?? 2 * 1024 * 1024)};
        await this.store(key, {fetched_at: Date.now(), page});
        return page;
      }
      throw new Skip('too-many-redirects');
    } catch (error) {
      if (!(error instanceof Skip) && error instanceof Error) {const host = new URL(start).hostname; this.failures.set(host, (this.failures.get(host) ?? 0) + 1);}
      const skip = error instanceof Skip ? error : new Skip(error instanceof DOMException && error.name === 'TimeoutError' ? 'timeout' : 'fetch-error', error instanceof Error ? error.name : undefined);
      if (!['timeout', 'fetch-error'].includes(skip.reason)) await this.store(key, {fetched_at: Date.now(), skip: {reason: skip.reason, detail: skip.detail}});
      throw skip;
    }
  }
}
