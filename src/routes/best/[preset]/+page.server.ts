import {error} from '@sveltejs/kit';
import {presets} from '../../../controls.ts';
import {defaults, prepare, query} from '../../../filters.ts';
import {modeLabel} from '../../../model.ts';
import {catalogueCheckedAt, seoCatalogue} from '../../../seo.server.ts';
import {peakFps, presetHash, presetIntro, priceLine} from '../../../seo.ts';

export const prerender = true;
export const csr = false;
// Canonical URLs end in a slash; the static adapter then writes <path>/index.html.
export const trailingSlash = 'always';

const pages = presets.filter(preset => preset.id !== 'all');

export function entries() {
  return pages.map(preset => ({preset: preset.id}));
}

export async function load({params}: {params: {preset: string}}) {
  const preset = pages.find(entry => entry.id === params.preset);
  if (!preset) throw error(404, 'Unknown preset');
  const data = await seoCatalogue();
  const checkedAt = catalogueCheckedAt(data);
  const matches = query(prepare(data.devices), {...defaults, ...preset.changes});
  return {
    preset: preset.id,
    label: preset.label,
    hash: presetHash(preset.changes as Record<string, unknown>, defaults as unknown as Record<string, unknown>),
    intro: presetIntro(preset.label, preset.changes as Record<string, unknown>, matches.length, checkedAt),
    checkedAt,
    devices: matches.map(match => ({
      id: match.entry.device.id,
      brand: match.entry.device.brand,
      model: match.entry.device.model,
      peak: peakFps(match.entry.device),
      price: priceLine(match.entry.device),
      modes: match.matchingModes.slice(0, 3).map(mode => modeLabel(mode)),
    })),
  };
}
