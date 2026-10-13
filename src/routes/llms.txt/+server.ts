import {presets} from '../../controls.ts';
import {categoryLabels} from '../../model.ts';
import {catalogueCheckedAt, comparePairs, seoCatalogue} from '../../seo.server.ts';
import {SITE_URL} from '../../strings.ts';

export const prerender = true;

export async function GET() {
  const data = await seoCatalogue();
  const checkedAt = catalogueCheckedAt(data);
  const lines = [
    '# C4 — Capture Card Comparison Catalogue',
    '',
    'Public, sourced catalogue of video capture hardware: capture modes, passthrough, encoding, HDR, HDCP evidence, chipset claims and dated seller offers.',
    '',
    `Research checked ${checkedAt}; ${data.devices.length} records. Specifications are attributed claims with source URLs and observation dates.`,
    '',
    '## Static pages for search and AI crawlers (no JavaScript)',
    '',
    '- Device pages: /d/<id>/ (full record, schema.org Product JSON-LD) and /d/<id>.md (same facts as Markdown)',
    ...data.devices.slice(0, 3).map(device => `  e.g. ${SITE_URL}/d/${device.id}/ and ${SITE_URL}/d/${device.id}.md`),
    '- Category lists: /c/<category>/ (schema.org ItemList)',
    ...Object.keys(categoryLabels).map(category => `  ${SITE_URL}/c/${category}/`),
    '- Preset lists: /best/<preset>/ (explorer presets with the exact filter applied)',
    ...presets.filter(preset => preset.id !== 'all').map(preset => `  ${SITE_URL}/best/${preset.id}/ (${preset.label})`),
    '- Curated comparisons: /compare/<a>-vs-<b>/',
    ...comparePairs().map(entry => `  ${SITE_URL}/compare/${entry.pair}/`),
    `- Full plain-text digest: ${SITE_URL}/llms-full.txt (one compact block per device)`,
    '',
    '## Data',
    '',
    '- Manifest: https://cccc.corbet.ch/api/v1/manifest.json (revision, hashes, record count; `index_url` and `devices_url` locate the files below)',
    '- Compact index: `index_url` from the manifest (`/api/v1/index/<sha256>.json`; identity, facets, modes, offers, indicators, search text)',
    '- Device files: `devices_url` from the manifest (`/api/v1/devices/<dataset-hash-prefix>/<id>.json`; one full record per file)',
    '- Snapshots: `dataset_url` from the manifest (`/api/v1/snapshots/<sha256>.json`; full catalogue, immutable)',
    '- Schema: https://cccc.corbet.ch/api/v1/schema.json',
    '- Downloads: https://cccc.corbet.ch/devices.json, https://cccc.corbet.ch/devices.sqlite, https://cccc.corbet.ch/overview.csv, https://cccc.corbet.ch/offers.csv, https://cccc.corbet.ch/indicators.csv, https://cccc.corbet.ch/claims.csv',
    '',
    '## MCP endpoint',
    '',
    'https://cccc.corbet.ch/mcp — public read-only Streamable HTTP endpoint (stateless, no key). Tools: `catalogue_info`, `search_devices`, `get_device`, `compare_devices`, `get_prices`. No contribution or write tools.',
    '',
    '## CLI/MCP package',
    '',
    'jsr:@corbet-labs/cccc — Deno CLI and stdio MCP server. `cccc list --query`, `cccc show <id>`, `cccc compare <ids>`, `cccc mcp`. See https://cccc.corbet.ch/docs/mcp for tools. No account or API key required for catalogue reads.',
    '',
    '## Source and contribution',
    '',
    'Canonical: https://git.corbet.ch/corbet-web/cccc — mirror: https://gitlab.com/corbet-web/cccc. Edit `data/devices/<id>.yaml` (one file per device) and submit a pull/merge request. See CONTRIBUTING.md. Interpretation guide: https://git.corbet.ch/corbet-web/cccc/src/branch/main/docs/data.md.',
    '',
    '## License',
    '',
    'Catalogue application: FSL-1.1-ALv2. Chat uses ccht (LGPL-3.0-only WITH LGPL-3.0-linking-exception).',
    '',
  ];
  return new Response(lines.join('\n'), {
    headers: {'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600'},
  });
}
