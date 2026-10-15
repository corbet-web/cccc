// Filtering, search and sorting over the compact index, independent of where it runs.
// The Web Worker (query.worker.ts) hosts a QueryEngine; the main thread only renders the ordered ids it returns.
// Results come from the same query() as everywhere else, so the worker and the page agree by construction.
import {choicesOf} from './controls.ts';
import {query, type Entry, type State} from './filters.ts';
import {offersForCountry} from './preferences.ts';
import {priceOverlay, type PriceSnapshot} from './prices.ts';
import {entryFromRecord, withDevices, type CatalogueIndex} from './slim.ts';

/** Ordered result of one query: positions in `CatalogueIndex.devices`, best match first. */
export interface QueryResult {
  /** Index positions of the matching devices in display order. */
  order: number[];
  /** Per row of `order`: 1 when the match is only a possible lead (a specification is not established). */
  possible: Uint8Array;
  possibleCount: number;
  /** Records in the catalogue, matching or not. */
  total: number;
}
export interface Choices {brands: string[]; currencies: string[]; chips: string[]}

export class QueryEngine {
  #base: Entry[] = [];
  #positions = new Map<string, number>();
  #entries: Entry[] | null = null;
  #choices: Choices = {brands: [], currencies: [], chips: []};
  #prices: {snapshot: PriceSnapshot | null; now: number; maxAgeMs: number} = {snapshot: null, now: Date.now(), maxAgeMs: 0};
  #country: string | null = null;

  load(index: CatalogueIndex): void {
    this.#base = index.devices.map(entryFromRecord);
    this.#positions = new Map(this.#base.map((entry, position) => [entry.device.id, position]));
    this.#entries = null;
  }
  setPrices(snapshot: PriceSnapshot | null, now: number, maxAgeMs: number): void {
    this.#prices = {snapshot, now, maxAgeMs}; this.#entries = null;
  }
  setMarket(country: string | null): void {this.#country = country; this.#entries = null;}
  get total(): number {return this.#base.length;}
  /** Entries with the price overlay and the market filter applied, rebuilt only after prices or market change. */
  get entries(): Entry[] {
    if (this.#entries) return this.#entries;
    const {snapshot, now, maxAgeMs} = this.#prices, overlay = priceOverlay(snapshot, now, maxAgeMs);
    const priced = this.#base.map(entry => overlay(entry.device));
    this.#choices = choicesOf(priced, this.#base.flatMap(entry => entry.facets.chipsets));
    this.#entries = withDevices(this.#base, priced.map(device => ({...device, offers: offersForCountry(device.offers, this.#country)})));
    return this.#entries;
  }
  /** Brand, chip and currency choices for the controls; currencies include live price observations. */
  get choices(): Choices {void this.entries; return this.#choices;}
  run(state: State): QueryResult {
    const matches = query(this.entries, state), order: number[] = new Array(matches.length), possible = new Uint8Array(matches.length);
    let possibleCount = 0;
    matches.forEach((match, row) => {
      order[row] = this.#positions.get(match.entry.device.id)!;
      if (match.possible) {possible[row] = 1; possibleCount++;}
    });
    return {order, possible, possibleCount, total: this.total};
  }
}

/** Messages the page sends to the engine. `index` is the raw JSON text so parsing happens off the main thread. */
export type QueryRequest =
  | {type: 'load'; index: string}
  | {type: 'prices'; snapshot: PriceSnapshot | null; now: number; maxAgeMs: number}
  | {type: 'market'; country: string | null}
  | {type: 'query'; seq: number; state: State};
export type QueryResponse =
  | ({type: 'result'; seq: number} & QueryResult)
  | ({type: 'ready'; total: number} & Choices)
  | ({type: 'choices'} & Choices)
  | {type: 'error'; seq?: number; message: string};

/** The whole worker protocol as a pure function, so tests can drive it without a thread. */
export function handleRequest(engine: QueryEngine, request: QueryRequest): QueryResponse[] {
  try {
    switch (request.type) {
      case 'load': {
        engine.load(JSON.parse(request.index) as CatalogueIndex);
        return [{type: 'ready', total: engine.total, ...engine.choices}];
      }
      case 'prices': engine.setPrices(request.snapshot, request.now, request.maxAgeMs); return [{type: 'choices', ...engine.choices}];
      case 'market': engine.setMarket(request.country); return [];
      case 'query': return [{type: 'result', seq: request.seq, ...engine.run(request.state)}];
    }
  } catch (error) {
    return [{type: 'error', ...(request.type === 'query' ? {seq: request.seq} : {}), message: error instanceof Error ? error.message : String(error)}];
  }
}
