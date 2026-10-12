// Find buyable, machine-readable merchant listings for catalogue devices and record them in prices/sources.yaml.
// Polite by construction: robots.txt, one request per second per host, timeouts, response cache in .cache/.
// Usage: deno task discover-offers [--device=id,id] [--brand=name] [--limit=N] [--concurrency=N] [--dry-run] [--no-cache]
import {readdir, readFile, writeFile} from 'node:fs/promises';
import process from 'node:process';
import {parse} from 'yaml';
import {candidateURLs, type CatalogueDevice} from '../prices/candidates.ts';
import {Crawler, Skip} from '../prices/crawl.ts';
import {discoverListing, sourceId, type DiscoveryEnv} from '../prices/discovery.ts';
import {normalize, type DeviceRef} from '../prices/match.ts';
import {DISABLED_AFFILIATE, sourceHost, type MerchantSource, type SourceFile} from '../prices/sources.ts';
import {readSourceYaml, writeSourceFiles} from '../prices/sources-file.ts';

const SKIP_LOG = new URL('../prices/discovery-skips.jsonl', import.meta.url);
const args = process.argv.slice(2);
const argument = (name: string) => args.find((value: string) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string) => args.includes(`--${name}`);

async function loadDevices(): Promise<CatalogueDevice[]> {
  const dir = new URL('../data/devices/', import.meta.url), names = (await readdir(dir)).filter(name => name.endsWith('.yaml')).sort();
  return await Promise.all(names.map(async name => parse(await readFile(new URL(name, dir), 'utf8')) as CatalogueDevice));
}
/** Spread tasks so workers are not all queued behind one host's one-per-second limit. */
function spread<T>(items: T[], host: (item: T) => string): T[] {
  const counts = new Map<string, number>(), seen = new Map<string, number>();
  for (const item of items) counts.set(host(item), (counts.get(host(item)) ?? 0) + 1);
  return items.map(item => {const h = host(item), index = seen.get(h) ?? 0; seen.set(h, index + 1); return {item, at: (index + 0.5) / counts.get(h)!};}).sort((a, b) => a.at - b.at).map(entry => entry.item);
}
function bump(map: Map<string, number>, key: string): void {map.set(key, (map.get(key) ?? 0) + 1);}
function table(title: string, map: Map<string, number>, limit = 100): void {
  console.log(`\n${title}`);
  for (const [key, count] of [...map].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, limit)) console.log(`  ${String(count).padStart(5)}  ${key}`);
}

const catalogue = await loadDevices();
const refs: DeviceRef[] = catalogue.map(({id, brand, model}) => ({id, brand, model}));
const byBrand = new Map<string, DeviceRef[]>();
for (const ref of refs) {const key = normalize(ref.brand), list = byBrand.get(key) ?? []; list.push(ref); byBrand.set(key, list);}
const only = argument('device')?.split(','), brand = argument('brand') && normalize(argument('brand')!), limit = Number(argument('limit') ?? Infinity);
const selected = catalogue.filter(device => (!only || only.includes(device.id)) && (!brand || normalize(device.brand) === brand)).slice(0, limit);
const crawler = new Crawler({cacheDir: flag('no-cache') ? undefined : new URL('../.cache/discover-offers', import.meta.url).pathname});
const env: DiscoveryEnv = {peers: device => byBrand.get(normalize(device.brand)) ?? [], now: () => new Date(),
  async get(url, accept = 'text/html') {const page = await crawler.get(url, accept); return {url: page.url, body: page.body};}};

const skips: {device_id: string; url?: string; reason: string; detail?: string}[] = [], found: MerchantSource[] = [];
const tasks = spread(selected.map(device => ({device, ...candidateURLs(device)})), task => task.urls[0] ? new URL(task.urls[0]).hostname : '');
let next = 0, finished = 0;
async function worker(): Promise<void> {
  while (next < tasks.length) {
    const {device, urls, skips: rejected} = tasks[next++];
    for (const entry of rejected) skips.push({device_id: device.id, ...entry});
    if (!urls.length && !rejected.length) skips.push({device_id: device.id, reason: 'no-candidate-url'});
    for (const url of urls) {
      try {
        const page = await crawler.get(url);
        if (!/^(?:text\/html|application\/xhtml\+xml)/i.test(page.contentType)) throw new Skip('not-html', page.contentType);
        const outcome = await discoverListing(device, {url: page.url, body: page.body}, env);
        if ('source' in outcome) found.push(outcome.source); else skips.push({device_id: device.id, url, ...outcome.skip});
      } catch (error) {
        const reason = error instanceof Skip ? error : new Skip('unexpected-error', error instanceof Error ? error.message : String(error));
        skips.push({device_id: device.id, url, reason: reason.reason, ...(reason.detail ? {detail: reason.detail} : {})});
      }
    }
    if (++finished % 100 === 0) console.error(`${finished}/${tasks.length} devices, ${found.length} sources, ${crawler.requests.network} requests (${crawler.requests.cache} cached)`);
  }
}
await Promise.all(Array.from({length: Number(argument('concurrency') ?? 24)}, worker));

// Merge into the reviewed file. Existing entries are never removed by a failed discovery; a repeated listing keeps its first entry.
const existing = readSourceYaml(), merchants = {...existing.merchants}, sources = [...existing.sources];
const listing = (source: MerchantSource) => JSON.stringify([source.device_id, source.url, source.variant_id ?? source.sku ?? source.product_id]);
const listings = new Set(sources.map(listing)), ids = new Set(sources.map(source => source.id));
let added = 0;
for (const source of found.sort((a, b) => a.device_id < b.device_id ? -1 : a.device_id > b.device_id ? 1 : a.url < b.url ? -1 : 1)) {
  if (listings.has(listing(source))) continue;
  let id = source.id;
  for (const suffix of [source.variant_id, source.sku, source.product_id, new URL(source.url).pathname.split('/').filter(Boolean).pop()]) {
    if (!ids.has(id)) break;
    id = sourceId(source.device_id, source.url, suffix);
  }
  if (ids.has(id)) continue;
  ids.add(id); listings.add(listing(source)); added++;
  sources.push({...source, id}); merchants[sourceHost(source.url)] ??= {affiliate: {...DISABLED_AFFILIATE}};
}
const file: SourceFile = {schema_version: 1, merchants, sources};
if (!flag('dry-run')) {
  writeSourceFiles(file);
  const rows = skips.sort((a, b) => a.device_id < b.device_id ? -1 : a.device_id > b.device_id ? 1 : (a.url ?? '') < (b.url ?? '') ? -1 : 1);
  if (!argument('device') && !argument('brand') && !argument('limit')) await writeFile(SKIP_LOG, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
}

const live = new Set(sources.map(source => source.device_id)), brandOf = new Map(catalogue.map(device => [device.id, device.brand]));
const byBrandCount = new Map<string, number>(), byCurrency = new Map<string, number>(), byRegion = new Map<string, number>(), byMethod = new Map<string, number>(), reasons = new Map<string, number>();
for (const id of live) bump(byBrandCount, brandOf.get(id) ?? '?');
for (const source of sources) {bump(byCurrency, source.currency); bump(byRegion, source.region ?? 'unscoped'); bump(byMethod, source.method);}
for (const entry of skips) bump(reasons, entry.reason);
if (flag('show')) {
  for (const source of found) console.log(`FOUND ${source.device_id} ${source.method} ${source.currency} ${source.region ?? '-'} ${source.url}\n      ${source.evidence}`);
  for (const entry of skips) if (entry.url) console.log(`SKIP ${entry.device_id} ${entry.reason} ${entry.detail ?? ''} ${entry.url}`);
}
console.log(`\nDevices examined: ${selected.length} of ${catalogue.length}; found ${found.length}, new sources ${added}; total sources ${sources.length} on ${live.size} devices (${new Set(sources.map(source => sourceHost(source.url))).size} hosts)`);
console.log(`Requests: ${crawler.requests.network} network, ${crawler.requests.cache} cache hits`);
table('Devices with a live source, by brand', byBrandCount); table('Sources by currency', byCurrency); table('Sources by region', byRegion); table('Sources by method', byMethod); table('Skip reasons (device/URL attempts)', reasons);
