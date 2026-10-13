import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {validateData} from '../src/core/catalogue.ts';

// Detail JSON preserves fields beyond the queryable columns, including historical offers.
type Entry = Record<string, any>;
type Dataset = { metadata: Entry; devices: Entry[]; suppliers: Entry[]; search_log: Entry[] };
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const json = (value: unknown): string => JSON.stringify(value ?? null);
export function validateDataset(value: unknown): asserts value is Dataset {
  validateData(value);
}

const schema = `
PRAGMA foreign_keys=ON;
CREATE TABLE metadata(key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
CREATE TABLE devices(id TEXT PRIMARY KEY, brand TEXT NOT NULL, model TEXT NOT NULL,
 category TEXT, origin TEXT, manufacturer_url TEXT, summary TEXT, research_status TEXT,
 research_group TEXT, peak_4k_fps REAL, notes_json TEXT, details_json TEXT NOT NULL);
CREATE TABLE sources(id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT,
 kind TEXT, checked_at TEXT, notes TEXT, details_json TEXT NOT NULL);
CREATE TABLE device_sources(device_id TEXT NOT NULL REFERENCES devices(id),
 source_id INTEGER NOT NULL REFERENCES sources(id), details_json TEXT NOT NULL,
 PRIMARY KEY(device_id,source_id));
CREATE TABLE specs(device_id TEXT NOT NULL REFERENCES devices(id), name TEXT NOT NULL,
 value_json TEXT NOT NULL, PRIMARY KEY(device_id,name));
CREATE TABLE capture_modes(id INTEGER PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id),
 width INTEGER, height INTEGER, fps REAL, format TEXT, codec TEXT, bit_depth INTEGER,
 hdr_json TEXT, os_json TEXT, source_url TEXT NOT NULL REFERENCES sources(url),
 evidence_type TEXT, details_json TEXT NOT NULL);
CREATE TABLE claims(id INTEGER PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id),
 kind TEXT, statement TEXT, scope TEXT, status TEXT, evidence_type TEXT,
 source_url TEXT NOT NULL REFERENCES sources(url), details_json TEXT NOT NULL);
CREATE TABLE offers(id INTEGER PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id),
 seller TEXT, seller_country TEXT, amount REAL, amount_max REAL, currency TEXT, price_type TEXT,
 moq TEXT, stock TEXT, shipping TEXT, tax TEXT, url TEXT NOT NULL REFERENCES sources(url),
 checked_at TEXT, notes TEXT, details_json TEXT NOT NULL);
CREATE TABLE indicators(id INTEGER PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id), kind TEXT NOT NULL,
 amount REAL, amount_max REAL, currency TEXT, region TEXT, variant TEXT, source_url TEXT, original_url TEXT,
 observed_at TEXT, captured_at TEXT, method TEXT, tax TEXT, evidence TEXT, reason TEXT, notes TEXT);
CREATE TABLE suppliers(id INTEGER PRIMARY KEY, name TEXT, origin TEXT, url TEXT, contact TEXT,
 capabilities TEXT, sample_moq TEXT, chipset_families_json TEXT, sources_json TEXT,
 notes_json TEXT, details_json TEXT NOT NULL);
CREATE TABLE search_log(id INTEGER PRIMARY KEY, research_group TEXT, query TEXT,
 platform TEXT, outcome TEXT, details_json TEXT NOT NULL);
CREATE INDEX offers_device ON offers(device_id);
CREATE INDEX indicators_device ON indicators(device_id);
CREATE INDEX claims_device_kind ON claims(device_id,kind);
CREATE VIEW market_overview AS SELECT d.*,
 (SELECT COUNT(*) FROM offers o WHERE o.device_id=d.id AND o.amount IS NOT NULL) AS priced_offers,
 (SELECT value_json FROM specs s WHERE s.device_id=d.id AND s.name='capture_summary') AS capture_summary,
 (SELECT value_json FROM specs s WHERE s.device_id=d.id AND s.name='passthrough') AS passthrough,
 (SELECT value_json FROM specs s WHERE s.device_id=d.id AND s.name='onboard_encoding') AS onboard_encoding
 FROM devices d;`;

function scalar(value: unknown): SQLInputValue {
  if (value == null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') return value;
  return json(value);
}
const select = (entry: Entry, names: string[]): Entry => Object.fromEntries(names.map(name => [name, entry[name] ?? null]));
const peak = (d: Entry): number | null => {
  const fps = (d.specs.capture_modes ?? []).filter((m: Entry) => [3840, 4096].includes(m.width) && m.height === 2160 && typeof m.fps === 'number').map((m: Entry) => m.fps);
  return fps.length ? Math.max(...fps) : null;
};
function csv(headers: string[], rows: Entry[]): string {
  const cell = (value: unknown): string => {
    const text = value == null ? '' : typeof value === 'object' ? json(value) : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [headers.map(cell).join(','), ...rows.map(row => headers.map(key => cell(row[key])).join(','))].join('\r\n') + '\r\n';
}

export function run({ inputPath = join(root, '.generated/catalogue.json'), outputDir = join(root, 'dist') } = {}): Entry {
  const data: unknown = JSON.parse(readFileSync(inputPath, 'utf8'));
  validateDataset(data); // Validate before touching existing exports.
  mkdirSync(outputDir, { recursive: true });
  const temporary = join(outputDir, `devices.sqlite.tmp-${process.pid}`);
  rmSync(temporary, { force: true });
  const db = new DatabaseSync(temporary);
  const statements = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  const insert = (table: string, row: Entry) => {
    const columns = Object.keys(row), key = `${table}:${columns.join(',')}`;
    if (!statements.has(key)) statements.set(key, db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`));
    return statements.get(key)!.run(...Object.values(row).map(scalar));
  };
  const files: [string, string][] = [];
  let closed = false;
  try {
    db.exec(schema); db.exec('BEGIN');
    for (const [key, value] of Object.entries(data.metadata)) insert('metadata', { key, value_json: json(value) });
    const sourceIds = new Map<string, number>();
    for (const d of data.devices) {
      insert('devices', { ...select(d, ['id', 'brand', 'model', 'category', 'origin', 'manufacturer_url', 'summary', 'research_status', 'research_group']), peak_4k_fps: peak(d), notes_json: json(d.notes ?? []), details_json: json(d) });
      const refs = new Map<string, Entry[]>();
      for (const s of d.sources) {
        if (!sourceIds.has(s.url)) sourceIds.set(s.url, Number(insert('sources', { ...select(s, ['url', 'title', 'kind', 'checked_at', 'notes']), details_json: json(s) }).lastInsertRowid));
        refs.set(s.url, [...(refs.get(s.url) ?? []), s]);
      }
      for (const [ref, entries] of refs) insert('device_sources', { device_id: d.id, source_id: sourceIds.get(ref), details_json: json(entries) });
      for (const [name, value] of Object.entries(d.specs)) {
        if (name === 'capture_modes') {
          for (const m of value as Entry[]) insert('capture_modes', { device_id: d.id, ...select(m, ['width', 'height', 'fps', 'format', 'codec', 'bit_depth']), hdr_json: json(m.hdr), os_json: json(m.os), ...select(m, ['source_url', 'evidence_type']), details_json: json(m) });
        } else insert('specs', { device_id: d.id, name, value_json: json(value) });
      }
      for (const [kind, entries] of [['hdcp', d.hdcp_claims ?? []], ['chipset', d.chipset_claims ?? []]] as [string, Entry[]][]) {
        for (const c of entries) insert('claims', { device_id: d.id, kind, statement: c.statement ?? c.chipset ?? null, ...select(c, ['scope', 'status', 'evidence_type', 'source_url']), details_json: json(c) });
      }
      for (const i of d.indicators ?? []) insert('indicators', { device_id: d.id, ...select(i, ['kind', 'amount', 'amount_max', 'currency', 'region', 'variant', 'source_url', 'original_url', 'observed_at', 'captured_at', 'method', 'tax', 'evidence', 'reason', 'notes']) });
      for (const o of d.offers ?? []) insert('offers', { device_id: d.id, ...select(o, ['seller', 'seller_country', 'amount', 'amount_max', 'currency', 'price_type', 'moq', 'stock', 'shipping', 'tax', 'url', 'checked_at', 'notes']), details_json: json(o) });
    }
    for (const s of data.suppliers) insert('suppliers', { ...select(s, ['name', 'origin', 'url', 'contact', 'capabilities', 'sample_moq']), chipset_families_json: json(s.chipset_families), sources_json: json(s.sources), notes_json: json(s.notes), details_json: json(s) });
    for (const s of data.search_log) insert('search_log', { ...select(s, ['research_group', 'query', 'platform', 'outcome']), details_json: json(s) });
    db.exec('COMMIT');
    const integrity = db.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length) { throw new Error('SQLite integrity/foreign-key validation failed'); }
    const counts: Entry = {};
    for (const table of ['devices', 'specs', 'capture_modes', 'claims', 'offers', 'indicators', 'sources', 'device_sources', 'suppliers', 'search_log']) {
      const statement = db.prepare(`SELECT * FROM ${table}`), rows = statement.all();
      counts[table] = rows.length;
      files.push([`${table}.csv`, csv(statement.columns().map(c => c.name), rows)]);
    }
    counts.priced_devices = db.prepare('SELECT COUNT(DISTINCT device_id) AS n FROM offers WHERE amount IS NOT NULL').get()!.n;
    counts.priced_offers = db.prepare('SELECT COUNT(*) AS n FROM offers WHERE amount IS NOT NULL').get()!.n;
    const overviewFields = ['id', 'brand', 'model', 'category', 'origin', 'research_status', 'research_group', 'peak_4k_fps', 'host_interface', 'hdmi_input', 'passthrough', 'capture_summary', 'onboard_encoding', 'encoded_host_output', 'standalone_recording', 'hdr_capture', 'hdr_passthrough', 'os_support', 'uvc_uac', 'edid_controls', 'offers_json', 'notes_json', 'manufacturer_url'];
    files.push(['overview.csv', csv(overviewFields, data.devices.map(d => ({ ...d, ...d.specs, peak_4k_fps: peak(d), offers_json: json(d.offers ?? []), notes_json: json(d.notes ?? []) })))]);
    files.push(['counts.json', JSON.stringify(counts, null, 2) + '\n']);
    db.close(); closed = true;
    for (const [name, content] of files) writeFileSync(join(outputDir, `${name}.tmp-${process.pid}`), content);
    renameSync(temporary, join(outputDir, 'devices.sqlite'));
    for (const [name] of files) renameSync(join(outputDir, `${name}.tmp-${process.pid}`), join(outputDir, name));
    return counts;
  } finally {
    if (!closed) db.close();
    rmSync(temporary, { force: true });
    for (const [name] of files) rmSync(join(outputDir, `${name}.tmp-${process.pid}`), { force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(run(), null, 2));
