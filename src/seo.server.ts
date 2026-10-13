import {loadCatalogue} from './core/load.ts';
import {attachIndicators, readIndicatorFile} from '../prices/indicators-file.ts';
import {parse} from 'yaml';
import {readFileSync} from 'node:fs';
import type {Dataset} from './model.ts';

/** Server-only catalogue access for the static SEO pages. The promise is cached so
 * prerendering thousands of pages reads the YAML sources only once per build. */
let cached: Promise<Dataset> | null = null;

export function seoCatalogue(): Promise<Dataset> {
  cached ??= (async () => {
    const {data} = await loadCatalogue('data');
    // Paths are relative to the repository root (the build and prerender working directory),
    // never to import.meta.url: the Vite SSR bundle relocates modules into .svelte-kit.
    return attachIndicators(data, readIndicatorFile(new Set(data.devices.map(device => device.id)), 'prices/indicators.yaml'));
  })();
  return cached;
}

export function catalogueCheckedAt(data: Dataset): string {
  return String(data.metadata.checked_at ?? '');
}

export interface ComparePair {
  pair: string;
  a: string;
  b: string;
  note?: string;
}

export function comparePairs(): ComparePair[] {
  const raw = parse(readFileSync('data/compare-pairs.yaml', 'utf8')) as unknown;
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as {pairs?: unknown}).pairs)) {
    throw new Error('data/compare-pairs.yaml must contain a pairs list');
  }
  return (raw as {pairs: ComparePair[]}).pairs.map(entry => {
    if (!entry || typeof entry.pair !== 'string' || typeof entry.a !== 'string' || typeof entry.b !== 'string') {
      throw new Error('Each compare pair needs pair, a and b ids');
    }
    return entry;
  });
}
