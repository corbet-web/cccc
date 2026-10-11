import snapshot from '../../snapshots/07f49fd5d6ea4777f6ffc36d235cf8336f52b9e532e037d7e8d49781c601f0e2.json' with {type: 'json'};
import {collectPrices} from '../../prices/collect.ts';
import {netlifyPriceStore} from '../../prices/netlify.ts';

const deviceIds = new Set(snapshot.devices.map(device => device.id));
export default async function collect(): Promise<Response> {
  const context = process.env.CCCC_PRICE_CONTEXT;
  if (context !== 'production' || process.env.PRICE_COLLECTION_ENABLED !== 'true') return Response.json({skipped: true});
  try {
    const signal = AbortSignal.timeout(25000);
    return Response.json(await collectPrices({context, enabled: true, deviceIds, signal, store: netlifyPriceStore(context, signal)}));
  } catch {
    // Never log merchant bodies, credential-bearing SDK errors or private quote payloads.
    return Response.json({error: 'Price collection incomplete; retry required'}, {status: 503});
  }
}
export const config = {schedule: '0 * * * *'};
