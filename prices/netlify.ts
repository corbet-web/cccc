import {getStore} from '@netlify/blobs';
import {BlobPriceStore, type PriceBlobs} from './blobs.ts';

/** Netlify injects private credentials. Neither API clients nor the browser receive them. */
export function netlifyPriceStore(context?: string, signal?: AbortSignal): BlobPriceStore {
  const store = getStore({name: 'cccc-prices-v1', consistency: 'strong', fetch: (input, init) => fetch(input, {...init,
    signal: AbortSignal.any([AbortSignal.timeout(3000), ...(signal ? [signal] : []), ...(init?.signal ? [init.signal] : [])])})});
  const blobs: PriceBlobs = {
    async get(key) {
      const result = await store.getWithMetadata(key, {type: 'json', consistency: 'strong'});
      if (!result) return null;
      const etag = result.etag;
      if (!etag) throw new Error('A strong price read requires an ETag');
      return {value: result.data, etag};
    },
    async put(key, value, condition) {return (await store.setJSON(key, value, condition)).modified;},
    async delete(key) {await store.delete(key);},
    async *list(prefix) {
      for await (const page of store.list({prefix, paginate: true})) for (const blob of page.blobs) yield blob.key;
    },
  };
  return new BlobPriceStore(blobs, {context});
}
