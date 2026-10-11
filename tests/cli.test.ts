import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {promisify} from 'node:util';
import {test} from 'node:test';
import {parse} from 'yaml';

const root = resolve(import.meta.dirname, '..');
const execute = promisify(execFile);
const run = (args: string[]) => execute('deno', ['run', '--allow-read', '--allow-net', '--allow-env', 'cli/main.ts', ...args], {cwd: root, maxBuffer: 8 * 1024 * 1024});
const dataSource = resolve(root, 'data');
const device = () => readFile(resolve(dataSource, 'devices/ezcap-401.yaml'), 'utf8').then(parse);

function parseCSV(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {cell += '"'; index++;} else quoted = !quoted;
    } else if (char === ',' && !quoted) {row.push(cell); cell = '';}
    else if (char === '\n' && !quoted) {row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = '';}
    else cell += char;
  }
  if (cell || row.length) {row.push(cell); rows.push(row);}
  assert.equal(quoted, false);
  return rows;
}

test('Deno CLI preserves JSON evidence, order and same-mode queries', async () => {
  const expected = await device();
  assert.deepEqual(JSON.parse((await run(['show', 'ezcap-401', '--source', dataSource])).stdout), expected);
  const comparison = JSON.parse((await run(['compare', 'ezcap-406', 'ezcap-401', '--source', dataSource])).stdout);
  assert.deepEqual(comparison.map((record: {id: string}) => record.id), ['ezcap-406', 'ezcap-401']);
  const query = "[?id=='ezcap-401'].specs.capture_modes[] | [?fps >= `60` && format=='P010']";
  assert.deepEqual(JSON.parse((await run(['list', '--query', query, '--source', dataSource])).stdout), []);
  const modes = JSON.parse((await run(['list', '--query', "[?id=='ezcap-401'].specs.capture_modes[] | [?format=='P010']", '--source', dataSource])).stdout);
  assert.equal(modes[0].codec, null);
  assert.match((await run(['list', '--query', "[?id=='ezcap-401']", '--table', '--source', dataSource])).stdout, /ezcap-401/);
});

test('Deno CLI rejects invalid queries, identities, formats and missing sources', async () => {
  for (const args of [['list', '--query', '[?'], ['show', 'missing'], ['compare', 'ezcap-401', 'missing'],
    ['export', '--format', 'sqlite'], ['list', '--query', 'length(@)', '--table']]) {
    await assert.rejects(run([...args, '--source', dataSource]), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok('stderr' in error && String(error.stderr).trim());
      return true;
    });
  }
  await assert.rejects(run(['validate', '--source', '/nonexistent/cccc-catalogue']));
});

test('Deno CLI validates directories and exports lossless JSON and CSV', async () => {
  assert.equal(JSON.parse((await run(['validate', '--source', dataSource])).stdout).valid, true);
  const data = JSON.parse((await run(['export', '--source', dataSource])).stdout);
  assert.deepEqual(data.devices.find((record: {id: string}) => record.id === 'ezcap-401'), await device());
  assert.match((await run(['export', '--format', 'csv', '--source', dataSource])).stdout, /details_json/);
  const schema = JSON.parse((await run(['schema'])).stdout);
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
});

test('Deno CSV export guards spreadsheet formulas while preserving full nested evidence', async () => {
  const data = JSON.parse((await run(['export', '--source', dataSource])).stdout);
  data.devices[0].model = '=malicious-formula()\n"quoted", cell';
  const directory = await mkdtemp(resolve(tmpdir(), 'cccc-csv-'));
  const file = resolve(directory, 'catalogue.json');
  try {
    await writeFile(file, JSON.stringify(data));
    const [headers, ...rows] = parseCSV((await run(['export', '--format', 'csv', '--source', file])).stdout);
    assert.equal(rows[0][headers.indexOf('model')], "'" + data.devices[0].model);
    assert.deepEqual(rows.map(row => JSON.parse(row[headers.indexOf('details_json')])), data.devices);
  } finally {await rm(directory, {recursive: true});}
});

test('Deno CLI reads bundled skills without a checkout data source and rejects path traversal', async () => {
  assert.deepEqual(JSON.parse((await run(['skills', 'list'])).stdout), ['cccc-contribute', 'cccc-query']);
  assert.equal((await run(['skills', 'show', 'cccc-query'])).stdout,
    await readFile(resolve(root, 'skills/cccc-query/SKILL.md'), 'utf8'));
  for (const name of ['missing', '../schema.json', '/etc/passwd']) await assert.rejects(run(['skills', 'show', name]));
});

test('Deno skills read module-relative registry assets outside a checkout', async () => {
  const module = await readFile(resolve(root, 'cli/skills.ts'), 'utf8');
  const skill = await readFile(resolve(root, 'skills/cccc-query/SKILL.md'), 'utf8');
  const directory = await mkdtemp(resolve(tmpdir(), 'cccc-skills-'));
  const server = createServer((request, response) => {
    if (request.url === '/package/cli/skills.ts') {response.setHeader('content-type', 'application/typescript'); response.end(module);}
    else if (request.url === '/package/cli/main.ts') {
      response.setHeader('content-type', 'application/typescript');
      response.end("import {readSkill} from './skills.ts'; console.log(JSON.stringify(await readSkill('cccc-query')));");
    } else if (request.url === '/package/skills/cccc-query/SKILL.md') response.end(skill);
    else {response.statusCode = 404; response.end('missing');}
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const host = `127.0.0.1:${address.port}`;
  try {
    const result = await execute('deno', ['run', `--allow-net=${host}`, `--allow-import=${host}`,
      `http://${host}/package/cli/main.ts`], {cwd: directory});
    assert.equal(JSON.parse(result.stdout), skill);
  } finally {
    await new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done()));
    await rm(directory, {recursive: true});
  }
});

test('Deno CLI verifies exact HTTP manifest bytes and rejects tampering and cross-origin snapshots', async () => {
  const data = JSON.parse((await run(['export', '--source', dataSource])).stdout);
  const bytes = JSON.stringify(data) + '\n';
  const hash = createHash('sha256').update(bytes).digest('hex');
  let tampered = false, external = false;
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url?.endsWith('manifest.json')) response.end(JSON.stringify({schema_version: 1,
      dataset_sha256: hash, dataset_url: external ? 'https://example.com/data.json' : `/api/v1/snapshots/${hash}.json`,
      source_revision: 'test-revision', source_dirty: false}));
    else response.end(bytes + (tampered ? ' ' : ''));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  try {
    assert.deepEqual(JSON.parse((await run(['show', 'ezcap-401', '--source', url])).stdout), await device());
    tampered = true;
    await assert.rejects(run(['show', 'ezcap-401', '--source', url]), /SHA-256/);
    await assert.rejects(run(['show', 'ezcap-401', '--source', `${url}/api/v1/snapshots/${hash}.json`]), /SHA-256/);
    tampered = false; external = true;
    await assert.rejects(run(['show', 'ezcap-401', '--source', url]), /origin/);
  } finally { await new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())); }
});

test('Deno CLI rejects unsafe catalogue values rather than repairing them', async () => {
  const data = JSON.parse((await run(['export', '--source', dataSource])).stdout);
  const directory = await mkdtemp(resolve(tmpdir(), 'cccc-cli-'));
  const file = resolve(directory, 'catalogue.json');
  try {
    for (const mutate of [
      (value: typeof data) => value.devices.push(structuredClone(value.devices[0])),
      (value: typeof data) => {value.devices[0].unsafe_number = 9007199254740992;},
      (value: typeof data) => {value.devices.find((record: {id: string}) => record.id === 'ezcap-401').offers[0].checked_at = '2026-02-30';},
    ]) {
      const value = structuredClone(data); mutate(value); await writeFile(file, JSON.stringify(value));
      await assert.rejects(run(['validate', '--source', file]));
    }
  } finally {await rm(directory, {recursive: true});}
});
