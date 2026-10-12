import {loadCatalogue} from '../core/load.ts';

/** Only the headline numbers are prerendered; the catalogue itself loads from /api/v1 in the browser. */
export async function load() {
  const {devices, metadata} = (await loadCatalogue('data')).data;
  return {summary: {records: devices.length, sources: new Set(devices.flatMap(device => device.sources.map(source => source.url))).size, checkedAt: String(metadata.checked_at ?? '')}};
}
