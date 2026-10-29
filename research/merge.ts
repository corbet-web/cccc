// Merge one research batch into the main checkout.
// Usage: deno run -A --no-config --no-lock merge.ts <batch> [--dry-run] [--exclude=id,id]
// Requires check.ts to pass. Device files are normalized to the repository's YAML style, offers are
// kept as they were (prices are out of scope), undated sources get the research date, and a file
// that changed in the main checkout since the agent started is refused.
import {parse} from 'npm:yaml@2.9.1';
import {isDeepStrictEqual} from 'node:util';
import {styled} from './style.ts';

const here = new URL('.', import.meta.url).pathname;
const RESEARCH_DATE = '2026-10-11';
const [batch, ...flags] = Deno.args, dry = flags.includes('--dry-run');
const excluded = new Set(flags.filter(f => f.startsWith('--exclude=')).flatMap(f => f.slice(10).split(',')).filter(Boolean));
const wt = `${here}wt/${batch}`, repo = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const read = (p: string) => {try {return Deno.readTextFileSync(p);} catch {return null;}};

const check = new Deno.Command('deno', {args: ['run', '-A', '--no-config', '--no-lock', `${here}check.ts`, wt, repo],
  env: {CHECK_EXCLUDE: [...excluded].join(',')}}).outputSync();
console.log(new TextDecoder().decode(check.stdout).trim().split('\n').filter(l => !l.startsWith('warn')).join('\n'));
if (!check.success) {console.log('\nNot merged: check failed.'); Deno.exit(1);}

// One merge at a time: concurrent batches append to the same search log.
const lock = `${here}.merge.lock`;
for (let i = 0; ; i++) {
  try {Deno.mkdirSync(lock); break;} catch {if (i > 900) throw new Error('merge lock held for 15 minutes'); await new Promise(r => setTimeout(r, 1000));}
}
addEventListener('unload', () => {try {Deno.removeSync(lock);} catch { /* already gone */ }});

// Search log: the yaml block after "## Search log" in the agent's reply, parsed entry by entry.
const reply = read(`${here}out/${batch}.reply.md`) ?? '';
const block = reply.split(/^## Search log/m)[1]?.match(/```ya?ml\n([\s\S]*?)```/)?.[1] ?? '';
const entries: Record<string, unknown>[] = [];
let malformed = 0;
for (const chunk of block.split(/^(?=- )/m).filter(c => c.trim())) {
  try {entries.push(...((parse(chunk) ?? []) as Record<string, unknown>[]));} catch {malformed++;}
}

const merged: string[] = [], refused: string[] = [], offersKept: string[] = [];
for (const f of Deno.readDirSync(`${wt}/data/devices`)) {
  if (!f.name.endsWith('.yaml')) continue;
  const id = f.name.slice(0, -5), now = read(`${wt}/data/devices/${f.name}`)!, before = read(`${wt}/.baseline/${f.name}`);
  if (now === before || excluded.has(id)) continue;
  const record = parse(now), baseOffers = before ? parse(before).offers ?? [] : [];
  if (!isDeepStrictEqual(record.offers ?? [], baseOffers)) {record.offers = baseOffers; offersKept.push(id);}
  // Every pre-research source carries a date, so an undated source comes from today's research.
  for (const source of record.sources ?? []) if (!source.checked_at) source.checked_at = RESEARCH_DATE;
  const inMain = read(`${repo}/data/devices/${f.name}`), normalized = styled(record);
  if (inMain === normalized) continue;
  if (inMain !== null && inMain !== before) {refused.push(id); continue;}
  if (!dry) Deno.writeTextFileSync(`${repo}/data/devices/${f.name}`, normalized);
  merged.push(id);
}

let added = 0;
if (entries.length) {
  const logPath = `${repo}/data/search-log.yaml`, log = parse(Deno.readTextFileSync(logPath)) as Record<string, unknown>[];
  const seen = new Set(log.map(e => `${e.query}|${e.platform}`));
  const fresh = entries.filter(e => e && typeof e.query === 'string' && typeof e.outcome === 'string' && !seen.has(`${e.query}|${e.platform}`))
    .map(e => ({query: e.query, platform: e.platform ?? null, outcome: e.outcome, research_group: e.research_group ?? null}));
  added = fresh.length;
  if (!dry && fresh.length) Deno.writeTextFileSync(logPath, styled([...log, ...fresh]));
}

console.log(`\n${dry ? 'Would merge' : 'Merged'} ${merged.length} device file(s): ${merged.join(' ') || '-'}`);
console.log(`${dry ? 'Would append' : 'Appended'} ${added} search-log entr${added === 1 ? 'y' : 'ies'}`);
if (malformed) console.log(`Skipped ${malformed} malformed search-log entr${malformed === 1 ? 'y' : 'ies'}`);
if (offersKept.length) console.log(`Offers kept unchanged (agent edits discarded): ${offersKept.join(' ')}`);
if (refused.length) console.log(`Refused (changed in main since the agent started): ${refused.join(' ')}`);
