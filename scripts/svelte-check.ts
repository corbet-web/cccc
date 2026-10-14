/**
 * Runs svelte-check and fails on every diagnostic except one known upstream error.
 *
 * @corbet-labs/ccht 0.3.2 ships `src/history.ts` with `globalThis as { document?: DownloadDocument }`, which TypeScript
 * rejects when the DOM library is loaded (as it is here). AssistantPanel imports that file, so every app that uses the
 * panel sees the error. Remove this wrapper (and call svelte-check directly again) once a ccht release fixes the cast.
 */
import { spawnSync } from 'node:child_process';
import process from 'node:process';

const tolerated = (line: string) =>
  / ERROR "[^"]*node_modules[^"]*@corbet-labs\/ccht\/src\/history\.ts" 158:/.test(line);

const run = spawnSync(process.execPath, ['run', '-A', 'npm:svelte-check', '--tsconfig', './tsconfig.json', '--output', 'machine'],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
const lines = String(run.stdout ?? '').split('\n').filter(Boolean);
const skipped = lines.filter(line => / ERROR /.test(line) && tolerated(line));
const errors = lines.filter(line => / ERROR /.test(line) && !tolerated(line));
for (const line of lines.filter(line => !skipped.includes(line))) console.log(line);
if (skipped.length) console.log(`Tolerated ${skipped.length} known upstream ccht 0.3.2 type error (history.ts:158).`);
if (!lines.some(line => / COMPLETED /.test(line))) { console.error('svelte-check did not finish.'); process.exit(1); }
process.exit(errors.length ? 1 : 0);
