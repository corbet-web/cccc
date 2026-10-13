import {error} from '@sveltejs/kit';
import {catalogueCheckedAt, seoCatalogue} from '../../../seo.server.ts';

export const prerender = true;
export const csr = false;
// Canonical URLs end in a slash; the static adapter then writes <path>/index.html.
export const trailingSlash = 'always';

export async function entries() {
  const data = await seoCatalogue();
  return data.devices.map(device => ({id: device.id}));
}

export async function load({params}: {params: {id: string}}) {
  const data = await seoCatalogue();
  const device = data.devices.find(entry => entry.id === params.id);
  if (!device) throw error(404, 'Unknown device');
  return {device, checkedAt: catalogueCheckedAt(data)};
}
