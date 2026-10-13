import {readFileSync, writeFileSync} from 'node:fs';
import {parse, stringify} from 'yaml';
import {forbiddenHost} from './crawl.ts';
import type {Dataset} from '../src/model.ts';
import {INDICATOR_KEYS, indicatorsByDevice, parseArchiveURL, validateIndicatorFile, type Indicator, type IndicatorFile} from '../src/indicators.ts';

export const INDICATOR_PATH = new URL('./indicators.yaml', import.meta.url);
const HEADER = `# Static price indicators: one reviewed entry per device and indicator kind (live merchant prices are in sources.yaml).
#   list      manufacturer-published list price on the manufacturer's own site
#   archived  price read from an Internet Archive capture; historical, never current (captured_at is the capture date)
#   quote     no public price: the manufacturer documents dealer or quote sales (evidence quotes the page)
#   unknown   nothing could be established (reason says why)
# Every entry names its source URL and date. Never guess a price. \`deno task collect-indicators\` rewrites this file.
`;
/** Marketplaces and comparison sites are never a source of indicators; the Internet Archive only for archived entries. */
export function assertAllowedSources(file: IndicatorFile): void {
  for (const entry of file.indicators) {
    for (const url of [entry.source_url, entry.original_url]) {
      if (!url) continue;
      const archive = parseArchiveURL(url), host = new URL(archive ? archive.original : url).hostname;
      if (forbiddenHost(host) && host !== 'web.archive.org') throw new Error(`${entry.device_id}: ${host} is not an allowed price source`);
      if (!archive && host === 'web.archive.org') throw new Error(`${entry.device_id}: malformed archive URL`);
    }
  }
}
export function parseIndicatorYaml(text: string, deviceIds?: ReadonlySet<string>, today?: string): IndicatorFile {
  const file = validateIndicatorFile(parse(text), deviceIds, today);
  assertAllowedSources(file);
  return file;
}
export function readIndicatorFile(deviceIds?: ReadonlySet<string>, path: URL | string = INDICATOR_PATH): IndicatorFile {
  return parseIndicatorYaml(readFileSync(path, 'utf8'), deviceIds);
}
const order = (entry: Indicator) => {const fields = entry as unknown as Record<string, unknown>; return Object.fromEntries(INDICATOR_KEYS.filter(key => fields[key] !== undefined).map(key => [key, fields[key]]));};
export function renderIndicatorYaml(file: IndicatorFile): string {
  const rank = {list: 0, archived: 1, quote: 2, unknown: 3};
  const sorted = [...file.indicators].sort((a, b) => a.device_id! < b.device_id! ? -1 : a.device_id! > b.device_id! ? 1 : rank[a.kind] - rank[b.kind] || (a.currency ?? '').localeCompare(b.currency ?? '') || (a.region ?? '').localeCompare(b.region ?? ''));
  return HEADER + stringify({schema_version: 1, indicators: sorted.map(order)}, {lineWidth: 0});
}
/** Validated before it is written: a collector bug can never leave a file that the build refuses to load. */
export function writeIndicatorFile(file: IndicatorFile, path: URL | string = INDICATOR_PATH): void {
  const text = renderIndicatorYaml(file);
  parseIndicatorYaml(text);
  writeFileSync(path, text);
}
/** The catalogue with each device's indicators attached; devices keep every other field untouched. */
export function attachIndicators(data: Dataset, file: IndicatorFile): Dataset {
  const ids = new Set(data.devices.map(device => device.id));
  for (const entry of file.indicators) if (!ids.has(entry.device_id!)) throw new Error(`Indicator names unknown device ${entry.device_id}`);
  const byDevice = indicatorsByDevice(file);
  return {...data, devices: data.devices.map(device => {
    const list = byDevice.get(device.id);
    return list ? {...device, indicators: list.map(({device_id: _, ...rest}) => rest)} : device;
  })};
}
