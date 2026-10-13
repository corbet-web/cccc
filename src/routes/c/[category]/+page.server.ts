import {error} from '@sveltejs/kit';
import {categoryLabels} from '../../../model.ts';
import {defaults, prepare, query} from '../../../filters.ts';
import {catalogueCheckedAt, seoCatalogue} from '../../../seo.server.ts';
import {peakFps, priceLine} from '../../../seo.ts';

export const prerender = true;
export const csr = false;
// Canonical URLs end in a slash; the static adapter then writes <path>/index.html.
export const trailingSlash = 'always';

export function entries() {
  return Object.keys(categoryLabels).map(category => ({category}));
}

export async function load({params}: {params: {category: string}}) {
  const label = categoryLabels[params.category];
  if (!label) throw error(404, 'Unknown category');
  const data = await seoCatalogue();
  const matches = query(prepare(data.devices), {...defaults, category: params.category});
  return {
    category: params.category,
    label,
    checkedAt: catalogueCheckedAt(data),
    devices: matches.map(match => ({
      id: match.entry.device.id,
      brand: match.entry.device.brand,
      model: match.entry.device.model,
      peak: peakFps(match.entry.device),
      price: priceLine(match.entry.device),
    })),
  };
}
