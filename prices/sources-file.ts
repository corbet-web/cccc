import {readFileSync, writeFileSync} from 'node:fs';
import {parse, stringify} from 'yaml';
import {validateSourceFile, type SourceFile} from './sources.ts';

export const SOURCES_YAML = new URL('./sources.yaml', import.meta.url);
export const SOURCES_JSON = new URL('./sources.json', import.meta.url);
const HEADER = `# Merchant price sources: one entry per device, seller listing and variant. Reviewed data, not code.
# prices/sources.json is the bundled copy of this file for the scheduled function; \`deno task discover-offers\`
# rewrites both and tests fail when they differ. Never add a listing without exact SKU/variant evidence.
# merchants.<host>.affiliate is the inactive slot for affiliate link templates ({url} or {url_encoded}).
`;
function order(file: SourceFile): SourceFile {
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return {schema_version: 1, merchants: Object.fromEntries(Object.entries(file.merchants).sort(([a], [b]) => compare(a, b))),
    sources: [...file.sources].sort((a, b) => compare(a.device_id, b.device_id) || compare(a.id, b.id))};
}
export function readSourceYaml(url: URL = SOURCES_YAML): SourceFile {return validateSourceFile(parse(readFileSync(url, 'utf8')));}
/** Serialize the validated, canonically ordered file; JSON key order matches the YAML so diffs stay readable. */
export function sourceFileText(file: SourceFile): {yaml: string; json: string} {
  const valid = order(validateSourceFile(file));
  return {yaml: HEADER + stringify(valid, {lineWidth: 0, aliasDuplicateObjects: false}),
    json: `{"schema_version":1,\n"merchants":${JSON.stringify(valid.merchants)},\n"sources":[\n${valid.sources.map(source => JSON.stringify(source)).join(',\n')}\n]}\n`};
}
export function writeSourceFiles(file: SourceFile, yamlURL: URL = SOURCES_YAML, jsonURL: URL = SOURCES_JSON): void {
  const text = sourceFileText(file);
  writeFileSync(yamlURL, text.yaml); writeFileSync(jsonURL, text.json);
}
