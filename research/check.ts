// Rule check for one research worktree: compares data/devices against the agent's .baseline
// and the main checkout, then runs the catalogue validator.
// Usage: deno run -A --no-config --no-lock check.ts <worktree> [main-repo]
// CHECK_EXCLUDE=id,id skips records the merge leaves out.
import {parse} from 'npm:yaml@2.9.1';
import {isDeepStrictEqual} from 'node:util';

const [wt, repo = new URL('..', import.meta.url).pathname.replace(/\/$/, '')] = Deno.args;
const CATEGORIES = new Set(['usb_capture', 'pcie_capture', 'standalone_recorder', 'thunderbolt_capture', 'ip_encoder', 'ip_decoder', 'converter', 'distribution', 'extender', 'reference_platform', 'hdmi_processor', 'other']);
const STATUSES = new Set(['documented', 'partial', 'unverified_lead']);
const EVIDENCE = new Set(['manufacturer', 'manual', 'seller', 'forum', 'hands_on']);
const KINDS = new Set(['manufacturer', 'manual', 'seller', 'forum']);
const HDCP = new Set(['claimed_blocked', 'claimed_supported', 'mixed', 'unknown']);
const squashed = (s: string) => /[A-Za-z0-9;,.$]{28,}/.test(s.replace(/https?:\/\/\S+/g, ''));

type Rec = Record<string, any>;
const load = (dir: string) => new Map([...Deno.readDirSync(dir)].filter(f => f.name.endsWith('.yaml'))
  .map(f => [f.name, {text: Deno.readTextFileSync(`${dir}/${f.name}`), rec: null as Rec | null}]));
const base = load(`${wt}/.baseline`), cur = load(`${wt}/data/devices`), main = load(`${repo}/data/devices`);
const skip = new Set((Deno.env.get('CHECK_EXCLUDE') ?? '').split(',').filter(Boolean).map(id => `${id}.yaml`));
const errors: string[] = [], warnings: string[] = [], added: string[] = [], modified: string[] = [];
const rec = (e: {text: string; rec: Rec | null}, label: string) => {
  try {return e.rec ??= parse(e.text);} catch (err) {errors.push(`${label}: YAML parse error: ${err}`); return null;}
};
const strings = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach(x => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach(x => strings(x, out));
  return out;
};

for (const name of base.keys()) if (!cur.has(name)) errors.push(`${name}: deleted`);
for (const [name, entry] of cur) {
  if (skip.has(name)) continue;
  const before = base.get(name);
  if (before && before.text === entry.text) continue;
  (before ? modified : added).push(name);
  const d = rec(entry, name);
  if (!d) continue;
  const w = (m: string) => warnings.push(`${name}: ${m}`), e = (m: string) => errors.push(`${name}: ${m}`);
  if (`${d.id}.yaml` !== name) e(`id "${d.id}" does not match filename`);
  if (!before && main.has(name) && main.get(name)!.text !== entry.text) e('new here but already exists in main checkout (another batch?)');
  if (!CATEGORIES.has(d.category)) w(`unusual category "${d.category}"`);
  if (!STATUSES.has(d.research_status)) w(`unusual research_status "${d.research_status}"`);
  if (!Array.isArray(d.specs?.input_interfaces)) w('no input_interfaces');
  const urls = new Set((d.sources ?? []).map((s: Rec) => s.url));
  for (const s of d.sources ?? []) if (s.kind && !KINDS.has(s.kind)) w(`source kind "${s.kind}"`);
  const refs = [...(d.specs?.capture_modes ?? []), ...(d.hdcp_claims ?? []), ...(d.chipset_claims ?? [])];
  for (const r of refs) {
    if (r.source_url && !urls.has(r.source_url)) e(`source_url not listed in sources: ${r.source_url}`);
    if (r.evidence_type && !EVIDENCE.has(r.evidence_type)) w(`evidence_type "${r.evidence_type}"`);
  }
  for (const c of d.hdcp_claims ?? []) if (!HDCP.has(c.status)) w(`hdcp status "${c.status}"`);
  for (const m of d.specs?.capture_modes ?? []) {
    if (m.width && m.height && m.width < m.height) w(`mode ${m.width}x${m.height} looks swapped`);
    if (m.fps && m.fps > 500) w(`mode fps ${m.fps} looks implausible`);
  }
  const sq = strings({...d, offers: []}).filter(squashed);
  if (sq.length) w(`${sq.length} squashed text value(s), e.g. "${sq[0].slice(0, 60)}"`);
  if (!before) {
    if ((d.offers ?? []).length) w('new record has offers (merge empties them; prices are out of scope)');
    continue;
  }
  const b = rec(before, `${name} (baseline)`);
  if (!b) continue;
  if (!isDeepStrictEqual(b.offers, d.offers)) w('offers changed (merge restores the baseline offers; prices are out of scope)');
  for (const s of b.sources ?? []) if (!urls.has(s.url)) e(`removed source ${s.url}`);
  for (const key of ['hdcp_claims', 'chipset_claims', 'notes'] as const) {
    if ((d[key] ?? []).length < (b[key] ?? []).length) w(`${key} shrank ${(b[key] ?? []).length} -> ${(d[key] ?? []).length}`);
  }
  const bm = (b.specs?.capture_modes ?? []).length, dm = (d.specs?.capture_modes ?? []).length;
  if (dm < bm) w(`capture_modes shrank ${bm} -> ${dm}`);
  if (b.research_status !== d.research_status) w(`research_status ${b.research_status} -> ${d.research_status}`);
}

// Outside data/devices, a file may only differ from the agent's base if it equals the main checkout's copy
// (launch.sh carries over uncommitted changes); append-only files may have grown in main since launch.
const same = (a: string, b: string) => {try {const x = Deno.readTextFileSync(a), y = Deno.readTextFileSync(b); return x === y || y.startsWith(x);} catch {return false;}};
const git = new Deno.Command('git', {args: ['-C', wt, 'status', '--porcelain', '--untracked-files=all'], stdout: 'piped'}).outputSync();
const outside = new TextDecoder().decode(git.stdout).split('\n')
  .filter(l => l && !/ data\/devices\/| \.baseline\/| \.review\/| \.carried\//.test(l))
  .filter(l => {const path = l.slice(3).trim(); return !same(`${wt}/${path}`, `${repo}/${path}`) && !same(`${wt}/${path}`, `${wt}/.carried/${path}`);});
for (const l of outside) errors.push(`change outside data/devices: ${l.trim()}`);

const v = new Deno.Command('deno', {args: ['task', 'cli', 'validate', '--source', 'data'], cwd: wt, stdout: 'piped', stderr: 'piped'}).outputSync();
const vout = new TextDecoder().decode(v.stdout) + new TextDecoder().decode(v.stderr);
if (!v.success) errors.push(`validator failed: ${vout.split('\n').filter(l => /error|Error/.test(l)).slice(0, 5).join(' | ')}`);

console.log(`added ${added.length}: ${added.map(n => n.slice(0, -5)).join(' ') || '-'}`);
console.log(`modified ${modified.length}: ${modified.map(n => n.slice(0, -5)).join(' ') || '-'}`);
console.log(`validator: ${v.success ? 'pass' : 'FAIL'}`);
for (const m of errors) console.log(`ERROR  ${m}`);
for (const m of warnings) console.log(`warn   ${m}`);
Deno.exit(errors.length ? 1 : 0);
