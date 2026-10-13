import {catalogueCheckedAt, seoCatalogue} from '../../seo.server.ts';
import {deviceDigest} from '../../seo.ts';
import {SITE_URL} from '../../strings.ts';

export const prerender = true;

export async function GET() {
  const data = await seoCatalogue();
  const checkedAt = catalogueCheckedAt(data);
  const header = [
    '# C4 catalogue digest',
    '',
    `Research checked ${checkedAt}; ${data.devices.length} records. Specifications are attributed claims, not measurements. Unknown values mean not established in the recorded sources.`,
    `Device pages live at ${SITE_URL}/d/<id>/ with a Markdown variant at ${SITE_URL}/d/<id>.md.`,
    '',
  ];
  const body = [...data.devices]
    .sort((a, b) => `${a.brand} ${a.model}`.localeCompare(`${b.brand} ${b.model}`))
    .map(device => deviceDigest(device))
    .join('\n\n');
  return new Response(`${header.join('\n')}${body}\n`, {
    headers: {'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600'},
  });
}
