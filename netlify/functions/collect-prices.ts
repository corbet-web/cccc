import snapshot from '../../snapshots/07f49fd5d6ea4777f6ffc36d235cf8336f52b9e532e037d7e8d49781c601f0e2.json' with {type: 'json'};
import {collectPrices} from '../../prices/collect.ts';
import {netlifyPriceStore} from '../../prices/netlify.ts';

const deviceIds = new Set(snapshot.devices.map(device => device.id));
export default async function collect(): Promise<Response> {
  const context = process.env.CCCC_PRICE_CONTEXT;
  if (context !== 'production' || process.env.PRICE_COLLECTION_ENABLED !== 'true') {
    console.info(JSON.stringify({event: 'price-collection-skipped', production: context === 'production', enabled: process.env.PRICE_COLLECTION_ENABLED === 'true'}));
    return Response.json({skipped: true});
  }
  let phase = 'initialize-store';
  try {
    const signal = AbortSignal.timeout(25000);
    const store = netlifyPriceStore(context, signal);
    phase = 'collect';
    const result = await collectPrices({context, enabled: true, deviceIds, signal, store});
    console.info(JSON.stringify({event: 'price-collection', ...result}));
    return Response.json(result);
  } catch {
    // Never log merchant bodies, credential-bearing SDK errors or private quote payloads.
    console.warn(JSON.stringify({event: 'price-collection-failed', phase}));
    return Response.json({error: 'Price collection incomplete; retry required'}, {status: 503});
  }
}
export const config = {schedule: '0 * * * *'};
