// Establish a static price indicator for every device without a live merchant source, in this order:
//   list      a price the manufacturer prints on its own site
//   archived  a dated price from an Internet Archive capture of the device's own manufacturer or shop page
//   quote     the manufacturer's page shows no price and names dealers or a quote form
//   unknown   nothing established, with the reason
// Polite by construction: robots.txt, one request per second per host (the archive too), timeouts, response caches in .cache/.
// Usage: deno task collect-indicators [--resume] [--device=id,id] [--brand=name] [--limit=N] [--no-archive] [--dry-run] [--show]
// --resume skips devices that already have an entry in prices/indicators.yaml, so an interrupted run continues where it stopped.
import {readdir, readFile} from 'node:fs/promises';
import process from 'node:process';
import {parse} from 'yaml';
import {type CatalogueDevice} from '../prices/candidates.ts';
import {ArchiveClient} from '../prices/archive.ts';
import {Crawler} from '../prices/crawl.ts';
import {establishIndicator} from '../prices/ladder.ts';
import {normalize, type DeviceRef} from '../prices/match.ts';
import {readSourceYaml} from '../prices/sources-file.ts';
import {readIndicatorFile, writeIndicatorFile} from '../prices/indicators-file.ts';
import type {Indicator} from '../src/indicators.ts';

const args = process.argv.slice(2);
const argument = (name: string) => args.find((value: string) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string) => args.includes(`--${name}`);
const today = new Date().toISOString().slice(0, 10);

async function loadDevices(): Promise<CatalogueDevice[]> {
  const dir = new URL('../data/devices/', import.meta.url), names = (await readdir(dir)).filter(name => name.endsWith('.yaml')).sort();
  return await Promise.all(names.map(async name => parse(await readFile(new URL(name, dir), 'utf8')) as CatalogueDevice));
}
const catalogue = await loadDevices();
const live = new Set(readSourceYaml().sources.map(source => source.device_id));
const byBrand = new Map<string, DeviceRef[]>();
for (const device of catalogue) {const key = normalize(device.brand), list = byBrand.get(key) ?? []; list.push(device); byBrand.set(key, list);}
const only = argument('device')?.split(','), brand = argument('brand') && normalize(argument('brand')!), limit = Number(argument('limit') ?? Infinity);
const done = flag('resume') ? new Set(readIndicatorFile().indicators.map(entry => entry.device_id)) : new Set<string | undefined>();
const selected = catalogue.filter(device => !live.has(device.id) && !done.has(device.id) && (!only || only.includes(device.id)) && (!brand || normalize(device.brand) === brand)).slice(0, limit);
const crawler = new Crawler({cacheDir: new URL('../.cache/pages', import.meta.url).pathname, cacheTtlMs: 30 * 86400 * 1000});
const archive = new ArchiveClient({cacheDir: new URL('../.cache/wayback', import.meta.url).pathname});

interface Outcome {device: CatalogueDevice; indicator: Indicator; how: string[]}
const outcomes: Outcome[] = [];
let next = 0, finished = 0;
/** Merge this run's outcomes into the reviewed file; devices not processed keep their entries. Called periodically so a long run is resumable. */
function save(): void {
  if (flag('dry-run')) return;
  const touched = new Set(outcomes.map(outcome => outcome.device.id));
  // Devices that gained a live source since the last run no longer need a static indicator.
  const existing = readIndicatorFile().indicators.filter(entry => !touched.has(entry.device_id!) && !live.has(entry.device_id!));
  writeIndicatorFile({schema_version: 1, indicators: [...existing, ...outcomes.map(outcome => outcome.indicator)]});
}
const env = {
  async get(url: string) {const page = await crawler.get(url); return {url: page.url, contentType: page.contentType, body: page.body};},
  archive: flag('no-archive') ? null : archive, today,
};
async function work(): Promise<void> {
  while (next < selected.length) {
    const device = selected[next++], {indicator, how} = await establishIndicator(device, byBrand.get(normalize(device.brand)) ?? [], env);
    outcomes.push({device, indicator, how});
    if (++finished % 100 === 0) {
      save();
      console.error(`${finished}/${selected.length} devices; ${crawler.requests.network} page and ${archive.requests.network} archive requests (${archive.requests.cache} archive cache hits)`);
    }
  }
}
await Promise.all(Array.from({length: Number(argument('concurrency') ?? 24)}, work));

const kinds = new Map<string, number>(), byKind = new Map<string, Map<string, number>>(), reasons = new Map<string, number>();
for (const {device, indicator} of outcomes) {
  kinds.set(indicator.kind, (kinds.get(indicator.kind) ?? 0) + 1);
  const brands = byKind.get(device.brand) ?? new Map<string, number>(); brands.set(indicator.kind, (brands.get(indicator.kind) ?? 0) + 1); byKind.set(device.brand, brands);
  if (indicator.kind === 'unknown') reasons.set(indicator.reason!.replace(/\(.*?\)/, '(…)'), (reasons.get(indicator.reason!.replace(/\(.*?\)/, '(…)')) ?? 0) + 1);
}
if (flag('show')) for (const {device, indicator, how} of outcomes.sort((a, b) => a.device.id < b.device.id ? -1 : 1)) console.log(device.id, indicator.kind, indicator.currency ?? '', indicator.amount ?? '', '|', how.join(' | '));
save();
console.log(`\nDevices: ${outcomes.length}; ${[...kinds].map(([kind, n]) => `${kind} ${n}`).join(', ')}`);
console.log('\nBy brand (kind counts)');
for (const [name, counts] of [...byKind].sort((a, b) => [...b[1].values()].reduce((x, y) => x + y, 0) - [...a[1].values()].reduce((x, y) => x + y, 0)).slice(0, 40)) console.log(`  ${name.padEnd(28)} ${[...counts].map(([kind, n]) => `${kind} ${n}`).join(', ')}`);
console.log('\nUnknown reasons');
for (const [reason, n] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${reason}`);
console.log(`\nRequests: ${crawler.requests.network} page (${crawler.requests.cache} cached), ${archive.requests.network} archive (${archive.requests.cache} cached)`);
