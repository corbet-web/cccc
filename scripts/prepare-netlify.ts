// Netlify vendors installed npm packages; npm: mappings would bypass that step.
// Deno still resolves and locks those dependencies before deployment preparation.
import {readFile, mkdir, writeFile} from 'node:fs/promises';
const config: {imports: Record<string, string>} = JSON.parse(await readFile(new URL('../deno.json', import.meta.url), 'utf8'));
const output = new URL('../.generated/netlify-import-map.json', import.meta.url);
await mkdir(new URL('../.generated/', import.meta.url), {recursive: true});
const imports: Record<string, string> = Object.fromEntries(Object.entries(config.imports).filter(([, specifier]) => !specifier.startsWith('npm:')));
// Netlify's edge loader cannot read named exports from these CommonJS packages; pinned ESM builds
// (same versions as deno.lock) are bundled in at deploy time instead.
const lock = JSON.parse(await readFile(new URL('../deno.lock', import.meta.url), 'utf8')) as {npm?: Record<string, unknown>};
const pinned = (name: string) => {
  const version = Object.keys(lock.npm ?? {}).map(key => key.match(new RegExp(`^${name}@(\\d+\\.\\d+\\.\\d+)`))?.[1]).find(Boolean);
  if (!version) throw new Error(`deno.lock has no ${name} version`);
  return version;
};
imports['yaml'] = `https://esm.sh/yaml@${pinned('yaml')}`;
imports['ajv/dist/2020.js'] = `https://esm.sh/ajv@${pinned('ajv')}/dist/2020.js`;
await writeFile(output, JSON.stringify({imports}, null, 2) + '\n');
console.log('Prepared Netlify import map from deno.json. No deployment performed.');
