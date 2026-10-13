import {presets} from '../../controls.ts';
import {categoryLabels} from '../../model.ts';
import {catalogueCheckedAt, comparePairs, seoCatalogue} from '../../seo.server.ts';
import {SITE_URL} from '../../strings.ts';

export const prerender = true;

/** All pages with lastmod from the catalogue check date. Markdown variants are
 * alternate formats of the device pages, so only the canonical HTML URLs are listed. */
export async function GET() {
  const data = await seoCatalogue();
  const lastmod = catalogueCheckedAt(data);
  const urls = [
    '/',
    ...data.devices.map(device => `/d/${device.id}/`),
    ...Object.keys(categoryLabels).map(category => `/c/${category}/`),
    ...presets.filter(preset => preset.id !== 'all').map(preset => `/best/${preset.id}/`),
    ...comparePairs().map(entry => `/compare/${entry.pair}/`),
    '/llms.txt',
    '/llms-full.txt',
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
    urls.map(path => `  <url><loc>${SITE_URL}${path}</loc><lastmod>${lastmod}</lastmod></url>`).join('\n')
  }\n</urlset>\n`;
  return new Response(body, {headers: {'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600'}});
}
