// Netlify vendors installed npm packages; npm: mappings would bypass that step.
// Deno still resolves and locks those dependencies before deployment preparation.
import {readFile, mkdir, writeFile} from 'node:fs/promises';
const config: {imports: Record<string, string>} = JSON.parse(await readFile(new URL('../deno.json', import.meta.url), 'utf8'));
const output = new URL('../.generated/netlify-import-map.json', import.meta.url);
await mkdir(new URL('../.generated/', import.meta.url), {recursive: true});
const imports = Object.fromEntries(Object.entries(config.imports).filter(([, specifier]) => !specifier.startsWith('npm:')));
await writeFile(output, JSON.stringify({imports}, null, 2) + '\n');
console.log('Prepared Netlify import map from deno.json. No deployment performed.');
