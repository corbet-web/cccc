import {existsSync, readFileSync} from 'node:fs';
import {loadCatalogue} from '../core/load.ts';
import {buildIndex, type CatalogueIndex, type Manifest} from '../slim.ts';
import {previewOf} from '../preview.ts';

/** The index scripts/build.ts published (the explorer reads the same file in the browser); built in memory when absent, e.g. under `vite dev`. */
async function publishedIndex(catalogue: Awaited<ReturnType<typeof loadCatalogue>>['data']): Promise<{index: CatalogueIndex; url: string | null}> {
  const manifestPath = 'static/api/v1/manifest.json';
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest, file = `static${manifest.index_url}`;
    if (existsSync(file)) return {index: JSON.parse(readFileSync(file, 'utf8')) as CatalogueIndex, url: manifest.index_url};
  }
  return {index: buildIndex(catalogue, ''), url: null};
}

/**
 * Prerendered once: the headline numbers, the filter choices and the head of the default list. The rest of the
 * catalogue loads in the browser from /api/v1 (compact index, then one file per opened device).
 */
export async function load() {
  const catalogue = (await loadCatalogue('data')).data;
  const {devices, metadata} = catalogue;
  const {index, url} = await publishedIndex(catalogue);
  return {
    /** The hashed index URL of this build, so the browser can fetch it in parallel with the manifest. */
    indexUrl: url,
    summary: {records: devices.length, sources: new Set(devices.flatMap(device => device.sources.map(source => source.url))).size, checkedAt: String(metadata.checked_at ?? '')},
    preview: previewOf(index),
  };
}
