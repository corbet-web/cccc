import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {loadCatalogue} from '../src/core/load.ts';
import type {Dataset} from '../src/model.ts';

/** The first published cccc catalogue. Its records must remain in every later revision. */
export function originalCatalogue(): Dataset {
  return JSON.parse(readFileSync(new URL('../snapshots/07f49fd5d6ea4777f6ffc36d235cf8336f52b9e532e037d7e8d49781c601f0e2.json', import.meta.url), 'utf8'));
}

/** The archived snapshot of the current data directory, as `deno task build` writes it. */
export async function currentSnapshot(): Promise<{data: Dataset; raw: string; path: string}> {
  const {data} = await loadCatalogue('data');
  const raw = JSON.stringify(data, null, 2) + '\n', digest = createHash('sha256').update(raw).digest('hex');
  const path = `snapshots/${digest}.json`;
  assert.ok(existsSync(path), `The current data has no archived snapshot (${digest.slice(0, 12)}). Run \`deno task build\` and commit ${path} with the YAML changes.`);
  return {data: JSON.parse(readFileSync(path, 'utf8')), raw, path};
}
