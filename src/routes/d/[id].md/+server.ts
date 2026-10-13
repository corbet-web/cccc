import {error} from '@sveltejs/kit';
import {seoCatalogue} from '../../../seo.server.ts';
import {deviceMarkdown} from '../../../seo.ts';

export const prerender = true;

export async function entries() {
  const data = await seoCatalogue();
  return data.devices.map(device => ({id: device.id}));
}

export async function GET({params}: {params: {id: string}}) {
  const data = await seoCatalogue();
  const device = data.devices.find(entry => entry.id === params.id);
  if (!device) throw error(404, 'Unknown device');
  return new Response(deviceMarkdown(device), {
    headers: {'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=3600'},
  });
}
