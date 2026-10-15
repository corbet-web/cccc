// Page side of the query worker: serialises requests, drops stale answers and falls back to running the
// same engine on the main thread when workers are unavailable (the results are identical, only slower).
import {handleRequest, QueryEngine, type Choices, type QueryRequest, type QueryResponse, type QueryResult} from './query.ts';
import type {PriceSnapshot} from './prices.ts';
import type {State} from './filters.ts';

export interface QueryTransport {
  post(request: QueryRequest): void;
  onmessage: ((response: QueryResponse) => void) | null;
  terminate(): void;
}
export function workerTransport(worker: Worker): QueryTransport {
  const transport: QueryTransport = {
    post: request => worker.postMessage(request),
    onmessage: null,
    terminate: () => worker.terminate(),
  };
  worker.onmessage = event => transport.onmessage?.(event.data as QueryResponse);
  return transport;
}
/** Same protocol on the calling thread; answers arrive in a later task so callers cannot depend on being synchronous. */
export function inlineTransport(engine = new QueryEngine()): QueryTransport {
  let closed = false;
  const transport: QueryTransport = {
    post: request => setTimeout(() => {if (!closed) for (const response of handleRequest(engine, request)) transport.onmessage?.(response);}, 0),
    onmessage: null,
    terminate: () => {closed = true;},
  };
  return transport;
}
export function browserTransport(): QueryTransport {
  try {
    return workerTransport(new Worker(new URL('./query.worker.ts', import.meta.url), {type: 'module'}));
  } catch {
    return inlineTransport();
  }
}

export interface QueryClient {
  /** Hands over the raw index JSON; resolves with the catalogue size and the filter choices once searchable. */
  load(indexJson: string): Promise<Choices & {total: number}>;
  setPrices(snapshot: PriceSnapshot | null, now: number, maxAgeMs: number): void;
  setMarket(country: string | null): void;
  /** Resolves with the result, or null when a newer query superseded this one. */
  query(state: State): Promise<QueryResult | null>;
  /** Called whenever new price observations change the currency choices. */
  onChoices: ((choices: Choices) => void) | null;
  dispose(): void;
}
export function createQueryClient(transport: QueryTransport = browserTransport()): QueryClient {
  let seq = 0, loading: {resolve: (value: Choices & {total: number}) => void; reject: (reason: Error) => void} | null = null;
  const waiting = new Map<number, (result: QueryResult | null) => void>();
  const client: QueryClient = {
    load(indexJson) {
      return new Promise((resolve, reject) => {loading = {resolve, reject}; transport.post({type: 'load', index: indexJson});});
    },
    setPrices: (snapshot, now, maxAgeMs) => transport.post({type: 'prices', snapshot, now, maxAgeMs}),
    setMarket: country => transport.post({type: 'market', country}),
    query(state) {
      const id = ++seq;
      for (const [older, resolve] of waiting) {if (older < id) {waiting.delete(older); resolve(null);}}
      return new Promise(resolve => {waiting.set(id, resolve); transport.post({type: 'query', seq: id, state});});
    },
    onChoices: null,
    dispose() {
      transport.terminate();
      for (const resolve of waiting.values()) resolve(null);
      waiting.clear();
    },
  };
  transport.onmessage = response => {
    switch (response.type) {
      case 'ready': loading?.resolve({total: response.total, brands: response.brands, currencies: response.currencies, chips: response.chips}); loading = null; break;
      case 'choices': client.onChoices?.({brands: response.brands, currencies: response.currencies, chips: response.chips}); break;
      case 'result': {
        const resolve = waiting.get(response.seq);
        if (resolve) {waiting.delete(response.seq); resolve({order: response.order, possible: response.possible, possibleCount: response.possibleCount, total: response.total});}
        break;
      }
      case 'error':
        if (response.seq !== undefined) {const resolve = waiting.get(response.seq); waiting.delete(response.seq); resolve?.(null);}
        else {loading?.reject(new Error(response.message)); loading = null;}
        break;
    }
  };
  return client;
}
