import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {parseYaml} from '../src/core/catalogue.ts';

test('YAML preserves dates as strings, nulls, Unicode and booleans', t => {
  const directory = mkdtempSync(join(tmpdir(), 'cccc-yaml-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, 'record.yaml');
  writeFileSync(path, 'date: 2026-10-11\nunknown: null\nlabel: "雪"\nsupported: false\n');
  assert.deepEqual(parseYaml(readFileSync(path, 'utf8'), path), {date: '2026-10-11', unknown: null, label: '雪', supported: false});
});

test('YAML errors, duplicate keys, aliases, custom tags and unsafe numbers are rejected', t => {
  const directory = mkdtempSync(join(tmpdir(), 'cccc-yaml-invalid-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, 'record.yaml');
  for (const input of ['id: one\nid: two\n', 'a: &value 1\nb: *value\n', 'id: !custom one\n', 'value: .nan\n', 'id: 9007199254740993\n', 'a: [\n']) {
    writeFileSync(path, input);
    assert.throws(() => parseYaml(readFileSync(path, 'utf8'), path), Error, input);
  }
});
