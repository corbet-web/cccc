// The first rows of the default view travel with the prerendered page, so results are visible before any script runs.
import {defaults, matchEntry} from './filters.ts';
import {priceOverlay} from './prices.ts';
import {QueryEngine, type Choices} from './query.ts';
import {rowView, type RowView} from './rows.ts';
import {entryFromRecord, type CatalogueIndex, type IndexRecord} from './slim.ts';

export const PREVIEW_ROWS = 30;
export interface Preview {records: IndexRecord[]; choices: Choices; total: number}

/** Build time: the head of the default (most documented first) ordering, straight from the compact index. */
export function previewOf(index: CatalogueIndex, count = PREVIEW_ROWS): Preview {
  const engine = new QueryEngine();
  engine.load(index);
  return {records: engine.run(defaults).order.slice(0, count).map(position => index.devices[position]), choices: engine.choices, total: index.devices.length};
}
/**
 * Rows exactly as the default view draws them before live prices or a market exist: the same overlay, the same match
 * and the same view model as the explorer, so hydration finds the markup the server wrote.
 */
export function previewRows(records: IndexRecord[], language = 'en'): RowView[] {
  const overlay = priceOverlay(null, 0, 0);
  return records.map(record => {
    const entry = entryFromRecord(record);
    const match = matchEntry({...entry, device: overlay(entry.device)}, defaults)!;
    return rowView(match, false, language);
  });
}
