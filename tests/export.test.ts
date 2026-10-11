import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { run, validateDataset } from '../scripts/export.ts';

function fixture() {
  const source = 'https://example.org/spec';
  return {
    metadata: { title: 'Fixture', extra: { nullable: null, flags: [true, false] } },
    devices: [{
      id: 'fixture-card', brand: 'Fixture', model: 'Card', category: 'usb_capture', research_status: 'unverified',
      notes: ['Comma, quote " and\nnewline'], custom: { preserve: [1, null, 'unknown'] },
      specs: {
        capture_summary: '4K60 advertised; format dependent',
        passthrough: 'Unknown', custom_setting: { enabled: false, modes: [null, 'raw'] },
        capture_modes: [
          { width: 3840, height: 2160, fps: 23.976, format: 'NV12', codec: null, hdr: null, os: ['Linux'], source_url: source, evidence_type: 'manufacturer', extension: { native: null } },
          { width: 4096, height: 2160, fps: 60, format: 'MJPEG', codec: 'MJPEG', source_url: source },
          { width: 7680, height: 4320, fps: 120, format: 'unspecified', source_url: source },
        ],
      },
      hdcp_claims: [{ statement: 'Unknown', status: 'unknown', source_url: source, extra: { tested: false } }],
      chipset_claims: [{ chipset: 'Hypothetical', statement: 'Unverified lead', source_url: source, confidence: null }],
      offers: [
        { seller: 'Former listing', amount: 49.5, currency: 'USD', price_type: 'historic', checked_at: '2025-06-01', url: source, price_history: [{ amount: 65, date: '2024-01-01' }] },
        { seller: 'Quote required', amount: null, currency: 'CNY', price_type: 'quote', checked_at: '2026-10-10', url: source, moq: null, notes: 'Unknown price' },
      ],
      sources: [
        { url: source, title: 'Initial observation', checked_at: '2025-06-01', notes: 'Earlier metadata' },
        { url: source, title: 'Later observation', checked_at: '2026-10-10', notes: 'Conflicting metadata retained' },
      ],
    }],
    suppliers: [{ name: 'Fixture vendor', url: source, sources: [source, { url: source, extra: ['detail'] }], custom: { preserve: null } }],
    search_log: [{ query: 'fixture', platform: 'local', outcome: 'unknown', extra: { count: null } }],
  };
}

// Parse standard quoted CSV cells so commas, quotes and embedded newlines are verified.
function parseCSV(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === ',' && !quoted) { row.push(cell); cell = ''; }
    else if (ch === '\n' && !quoted) { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  assert.equal(quoted, false);
  return rows;
}

test('exports retain complete nested records, source revisions and unknown/historic prices', t => {
  const directory = mkdtempSync(join(tmpdir(), 'cptr-export-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const inputPath = join(directory, 'input.json'), outputDir = join(directory, 'dist');
  const data = fixture(), input = JSON.stringify(data);
  writeFileSync(inputPath, input);
  const counts = run({ inputPath, outputDir });
  assert.equal(readFileSync(inputPath, 'utf8'), input);
  const db = new DatabaseSync(join(outputDir, 'devices.sqlite'), { readOnly: true });
  t.after(() => db.close());
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual(JSON.parse(db.prepare('SELECT details_json FROM devices').get()!.details_json as string), data.devices[0]);
  for (const [table, expected] of [
    ['capture_modes', data.devices[0].specs.capture_modes], ['offers', data.devices[0].offers],
    ['suppliers', data.suppliers], ['search_log', data.search_log],
  ] as const) {
    assert.deepEqual(db.prepare(`SELECT details_json FROM ${table} ORDER BY id`).all().map(r => JSON.parse(r.details_json as string)), expected);
  }
  assert.deepEqual(db.prepare('SELECT details_json FROM claims ORDER BY id').all().map(r => JSON.parse(r.details_json as string)), [...data.devices[0].hdcp_claims, ...data.devices[0].chipset_claims]);
  assert.deepEqual(JSON.parse(db.prepare('SELECT details_json FROM device_sources').get()!.details_json as string), data.devices[0].sources);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get()!.n, 1);
  assert.equal(db.prepare('SELECT fps FROM capture_modes WHERE format=?').get('NV12')!.fps, 23.976);
  assert.equal(db.prepare('SELECT peak_4k_fps FROM devices').get()!.peak_4k_fps, 60); // 8K120 cannot imply 4K120.
  assert.equal(db.prepare("SELECT amount FROM offers WHERE price_type='quote'").get()!.amount, null);
  assert.deepEqual(JSON.parse(db.prepare("SELECT value_json FROM metadata WHERE key='extra'").get()!.value_json as string), data.metadata.extra);
  for (const name of ['devices', 'specs', 'capture_modes', 'claims', 'offers', 'sources', 'device_sources', 'suppliers', 'search_log']) {
    const [header, ...rows] = parseCSV(readFileSync(join(outputDir, `${name}.csv`), 'utf8'));
    assert.equal(rows.length, counts[name]);
    for (const row of rows) assert.equal(row.length, header.length);
  }
  const [header, row] = parseCSV(readFileSync(join(outputDir, 'overview.csv'), 'utf8'));
  assert.deepEqual(JSON.parse(row[header.indexOf('offers_json')]), data.devices[0].offers);
  assert.deepEqual(JSON.parse(row[header.indexOf('notes_json')]), data.devices[0].notes);
  assert.equal(counts.priced_offers, 1);
  assert.equal(counts.priced_devices, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(outputDir, 'counts.json'), 'utf8')), counts);
});

test('invalid identities, numbers, URLs and references are rejected before existing exports change', t => {
  const directory = mkdtempSync(join(tmpdir(), 'cptr-export-invalid-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const inputPath = join(directory, 'input.json'), outputDir = join(directory, 'dist');
  const valid = fixture(); writeFileSync(inputPath, JSON.stringify(valid)); run({ inputPath, outputDir });
  const previous = readFileSync(join(outputDir, 'devices.sqlite'));
  const cases: [string, (data: ReturnType<typeof fixture>) => void, RegExp][] = [
    ['duplicate IDs', d => { d.devices.push(structuredClone(d.devices[0])); }, /Duplicate device ids/],
    ['blank ID', d => { d.devices[0].id = ' '; }, /Invalid catalogue.*id/],
    ['invalid source URL', d => { d.devices[0].sources[0].url = 'not-a-url'; }, /Invalid catalogue.*sources.*url/],
    ['non-HTTP source', d => { d.devices[0].sources[0].url = 'file:///tmp/source'; }, /Invalid catalogue.*sources.*url|HTTP\(S\)/],
    ['unlinked offer', d => { d.devices[0].offers[0].url = 'https://example.org/missing'; }, /absent from device sources/],
    ['zero price', d => { d.devices[0].offers[0].amount = 0; }, /Invalid catalogue/],
    ['negative frame rate', d => { d.devices[0].specs.capture_modes[0].fps = -1; }, /Invalid catalogue/],
    ['missing currency', d => { d.devices[0].offers[0].currency = ''; }, /Invalid catalogue.*currency|needs currency/],
  ];
  for (const [name, change, expected] of cases) {
    const invalid = structuredClone(valid); change(invalid);
    assert.throws(() => validateDataset(invalid), expected, name);
    writeFileSync(inputPath, JSON.stringify(invalid));
    assert.throws(() => run({ inputPath, outputDir }), expected, name);
    assert.deepEqual(readFileSync(join(outputDir, 'devices.sqlite')), previous, name);
  }
});
