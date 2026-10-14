import {loadCatalogue} from '../src/core/load.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaults, matchEntry, query} from '../src/filters.ts';
import {priceOverlay} from '../src/prices.ts';
import {buildIndex, entriesFromIndex, withDevices, type CatalogueIndex} from '../src/slim.ts';
import {type Dataset} from '../src/model.ts';
import {PREVIEW_ROWS, previewOf, previewRows} from '../src/preview.ts';
import {priceSummary, priceLines} from '../src/render.ts';
import {rowView} from '../src/rows.ts';
import {strings} from '../src/strings.ts';

const data = (await loadCatalogue('data')).data as Dataset;
const index = JSON.parse(JSON.stringify(buildIndex(data, '0'.repeat(64)))) as CatalogueIndex;

test('the prerendered preview is the head of the default view, built from the same query', () => {
  const preview = previewOf(index);
  assert.equal(preview.records.length, PREVIEW_ROWS);
  assert.equal(preview.total, data.devices.length);
  const overlay = priceOverlay(null, 0, 0), entries = entriesFromIndex(index);
  const reference = query(withDevices(entries, entries.map(entry => overlay(entry.device))), defaults).slice(0, PREVIEW_ROWS).map(match => match.entry.device.id);
  assert.deepEqual(preview.records.map(record => record.id), reference);
  assert(preview.choices.brands.includes('Elgato') && preview.choices.currencies.length > 0);
  // Page data stays small: the preview must not drag the whole index into the HTML.
  assert(JSON.stringify(preview).length < 60_000, `preview payload ${JSON.stringify(preview).length} bytes`);
});
test('preview rows equal the rows the explorer draws for the same records before prices or a market exist', () => {
  const preview = previewOf(index), views = previewRows(preview.records);
  const overlay = priceOverlay(null, Date.now(), 1), entries = entriesFromIndex(index);
  const explorer = new Map(entries.map(entry => [entry.device.id, entry]));
  const same = preview.records.map(record => {
    const entry = explorer.get(record.id)!;
    return rowView(matchEntry({...entry, device: overlay(entry.device)}, defaults)!, false, 'en');
  });
  assert.deepEqual(views, same);
  assert.equal(JSON.stringify(views), JSON.stringify(previewRows(structuredClone(preview.records))), 'deterministic for hydration');
});
test('every device in the catalogue has a complete row view with no empty cells', () => {
  const overlay = priceOverlay(null, 0, 0);
  for (const entry of entriesFromIndex(index)) {
    const view = rowView(matchEntry({...entry, device: overlay(entry.device)}, defaults)!, false);
    assert(view.id && view.model && view.category && view.status.label, entry.device.id);
    assert(view.price.length > 0, `${entry.device.id} has a price cell`);
    assert(view.modes.length <= 2);
    if (view.loop.kind === 'rate') assert(view.loop.hz > 0);
  }
});
test('price lines and the price summary string agree', () => {
  const overlay = priceOverlay(null, 0, 0);
  let priced = 0;
  for (const entry of entriesFromIndex(index).slice(0, 400)) {
    const device = overlay(entry.device), lines = priceLines(device.offers, 'en', device.indicators ?? []), html = priceSummary(device.offers, 'en', device.indicators ?? []);
    for (const line of lines) if (line.kind === 'price') {priced++; assert(html.includes(line.main.replace(/&/g, '&amp;')) || html.includes(line.main), entry.device.id);}
    assert.equal((html.match(/class="price"/g) ?? []).length, lines.filter(line => line.kind === 'price').length);
  }
  assert(priced > 20);
});
test('the number of matching modes is labelled as matching only while a mode filter is active', () => {
  const entry = entriesFromIndex(index).find(item => item.modes.length > 2)!;
  const match = matchEntry(entry, defaults)!;
  assert.equal(rowView(match, false).moreModes, strings.results.moreModes(entry.modes.length - 2, false));
  assert.match(rowView(match, true).moreModes, /matching modes/);
});
