// Web Worker entry: owns the compact index and answers filter, search and sort queries (see query.ts).
import {handleRequest, QueryEngine, type QueryRequest} from './query.ts';

const engine = new QueryEngine();
const port = self as unknown as Worker;
addEventListener('message', (event: MessageEvent<QueryRequest>) => {
  for (const response of handleRequest(engine, event.data)) port.postMessage(response);
});
