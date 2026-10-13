import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {draftContribution, parseYaml, queryDevices, schemaValue, searchFiltered, selectedDevices, validateContribution, validateData} from '../src/core/catalogue.ts';
import type {Dataset} from '../src/model.ts';
import {currentSnapshot, originalCatalogue} from './snapshots.ts';

const source = 'https://example.org/spec';
function fixture(): Dataset {
  return {metadata: {checked_at: '2026-10-10', extra: [null, '雪', false]}, devices: [{
    id: 'card', brand: 'Fixture', model: 'Card', category: 'usb_capture', research_status: 'partial', notes: [],
    specs: {capture_modes: [{width: 3840, height: 2160, fps: 60, format: 'NV12', codec: null, hdr: null, source_url: source},
      {width: 3840, height: 2160, fps: 30, format: 'P010', source_url: source}]},
    sources: [{url: source, checked_at: '2026-10-10', notes: 'Earlier observation'}, {url: source, checked_at: '2026-10-11', notes: 'Later observation'}],
    offers: [{seller: 'Shop', amount: 50, currency: 'USD', price_type: 'fixed', url: source, checked_at: '2026-10-10'}],
    hdcp_claims: [], chipset_claims: [], custom: {unknown: null, qualifier: 'Related model only'},
  }], suppliers: [{name: 'Supplier', url: source, sources: [source, {url: source, extra: null}]}], search_log: [{query: 'real research', result: null}]};
}

test('shared validation preserves complete values and every original catalogue record', () => {
  const data = fixture(), before = JSON.stringify(data);
  assert.equal(validateData(data), data);
  assert.equal(JSON.stringify(data), before);
  const original = originalCatalogue();
  assert.equal(validateData(original), original);
  assert.equal(original.devices.length, 116);
  assert.equal(original.devices.flatMap(d => d.offers).length, 107);
  const schema = schemaValue(); schema.title = 'Mutated';
  assert.notEqual(schemaValue().title, 'Mutated');
});

test('YAML core parsing preserves strings and rejects unsafe syntax before contribution validation', () => {
  assert.deepEqual(parseYaml('date: 2026-10-11\nunknown: null\nlabel: "雪"\nenabled: false\n'), {date: '2026-10-11', unknown: null, label: '雪', enabled: false});
  for (const text of ['id: one\nid: two\n', 'id: &value one\nmodel: *value\n', 'id: !include secret.yml\n', 'id: one\n---\nid: two\n', 'value: .nan\n', 'value: 9007199254740993\n']) assert.throws(() => parseYaml(text));
});

test('schema, evidence, identities, calendar dates and safe JSON constraints share one strict validator', () => {
  const changes: ((data: Dataset) => void)[] = [
    d => {delete (d.devices[0] as Partial<Dataset['devices'][number]>).research_status;},
    d => {d.devices[0].id = '../unsafe';},
    d => {d.devices.push(structuredClone(d.devices[0]));},
    d => {d.devices[0].specs.capture_modes![0].source_url = 'https://example.org/unlinked';},
    d => {d.devices[0].sources[0].url = 'https://example.org/with space';},
    d => {d.devices[0].offers[0].currency = undefined;},
    d => {d.devices[0].offers[0].amount_max = 20;},
    d => {d.devices[0].offers[0].checked_at = '2026-02-30';},
    d => {d.devices[0].specs.capture_modes![0].width = 3.5;},
    d => {d.devices[0].specs.capture_modes![0].hdr = 'yes' as never;},
    d => {d.devices[0].custom = 9007199254740992;},
    d => {d.devices[0].custom = Number.POSITIVE_INFINITY;},
    d => {d.devices[0].custom = new Date();},
    d => {d.devices[0].custom = undefined;},
  ];
  for (const change of changes) {const data = fixture(); change(data); assert.throws(() => validateData(data));}
});

test('query and structured filters keep capture and price constraints within the same objects', () => {
  const data = fixture();
  assert.deepEqual(queryDevices(data, '[].specs.capture_modes[] | [?fps >= `60` && format==\'P010\']'), []);
  assert.equal((queryDevices(data, '[].specs.capture_modes[] | [?format==\'NV12\']') as {codec: null}[])[0].codec, null);
  assert.equal(searchFiltered(data, {resolution: '2160', fps: '60', format: 'p010'}).total, 0);
  assert.equal(searchFiltered(data, {resolution: '2160', fps: '60', format: 'nv12'}).total, 1);
  assert.equal(searchFiltered(data, {currency: 'EUR', maxPrice: '100'}).total, 0);
  assert.throws(() => queryDevices(data, '[?'));
  assert.throws(() => searchFiltered(data, {unknownModes: 'yes'} as never));
  assert.throws(() => searchFiltered(data, {madeUpFilter: true} as never));
  assert.throws(() => searchFiltered(data, {}, 0));
  assert.throws(() => selectedDevices(data, ['card', 'missing']));
  assert.deepEqual(selectedDevices(data, ['card', 'card']), [data.devices[0], data.devices[0]]);
});

test('contribution drafting returns sourced YAML and a canonical diff without modifying the baseline', async () => {
  const data = fixture(), before = JSON.stringify(data), candidate = structuredClone(data.devices[0]);
  candidate.notes.push('Retain exact variant and contradictory source observations.');
  const draft = draftContribution(data, candidate, {source_revision: null});
  assert.equal(draft.path, 'data/devices/card.yaml');
  assert.equal(draft.operation, 'replace');
  assert.match(draft.diff, /Retain exact variant/);
  const checked = validateContribution(data, draft.yaml);
  assert.equal(checked.valid, true);
  assert.deepEqual(checked.device, candidate);
  assert.equal(JSON.stringify(data), before);
  candidate.offers[0].url = 'https://example.org/unlinked';
  assert.throws(() => draftContribution(data, candidate), /absent from device sources/);
  assert.equal(validateContribution(data, 'id: one\nid: two').valid, false);
  assert.deepEqual(parseYaml(readFileSync('data/devices/ezcap-401.yaml', 'utf8')), (await currentSnapshot()).data.devices.find(d => d.id === 'ezcap-401'));
});

test('credential-bearing evidence URLs are rejected without echoing credentials', () => {
  const data = JSON.parse(JSON.stringify(fixture()).replaceAll(source, 'https://fixture_user:fixture_password@example.org/spec'));
  assert.throws(() => validateData(data), error => {
    assert.match(String(error), /valid HTTP\(S\) URL/);
    assert.equal(String(error).includes('fixture_password'), false);
    return true;
  });
});

test('filter values outside the listed choices fail with the valid choices, and rows stay compact', () => {
  const data = originalCatalogue();
  assert.throws(() => searchFiltered(data, {resolution: '4K'}), /"4K".*2160 \(4K \/ 2160p\)/);
  assert.throws(() => searchFiltered(data, {interface: 'usb'} as never), /Unknown filter "interface"/);
  const result = searchFiltered(data, {resolution: '2160', path: 'usb'}, 3);
  assert.ok(result.returned > 0 && result.records.every(row => !('sources' in row) && row.offers.length <= 3));
});
