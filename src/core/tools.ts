import * as z from 'zod/v4';
import type {Dataset, Offer} from '../model.ts';
import type {PriceObservation, PriceSnapshot} from '../prices.ts';
import type {Provenance} from './load.ts';
import {draftContribution, queryDevices, schemaValue, selectedDevices, validateContribution, validateData} from './catalogue.ts';
import {publicDatasetPrices, publicDevicePrices, publicPricesSnapshot} from './prices.ts';

/** One provider-neutral tool definition consumed by MCP and browser agents. */
export interface CatalogueTool {
  name: string;
  description: string;
  inputSchema: z.ZodType;
  execute: (input: unknown) => Promise<Record<string, unknown>>;
}
/** Network reads are injected so this registry can also run inside a browser. */
export interface CatalogueToolOptions {
  readPrices?: () => Promise<PriceSnapshot>;
  pricesSource?: string;
  now?: () => number;
  historySafe?: boolean;
}

function definition<T extends z.ZodType>(name: string, description: string, inputSchema: T,
  handler: (input: z.infer<T>) => Promise<Record<string, unknown>>): CatalogueTool {
  return {name, description, inputSchema, execute: async input => await handler(inputSchema.parse(input))};
}

/** Freeze catalogue evidence while applying price publication rights at each call. */
export function createCatalogueTools(data: Dataset, provenance: Provenance, options: CatalogueToolOptions = {}): CatalogueTool[] {
  const now = options.now ?? Date.now;
  const current = (): Dataset => publicDatasetPrices(data, now(), options.historySafe);
  const ids = z.object({device_ids: z.array(z.string()).min(1)});
  return [
    definition('catalogue_info', 'Return catalogue metadata, record count, provenance and contribution schema.', z.object({}), async () =>
      ({metadata: data.metadata, records: data.devices.length, provenance, schema: schemaValue()})),
    definition('search_devices', 'Run JMESPath over original devices, like cccc list --query. Put simultaneous capture requirements inside one capture_modes predicate; negated text does not establish support.',
      z.object({query: z.string().default('@')}), async ({query}) => ({result: queryDevices(current(), query), provenance})),
    definition('get_device', 'Return the complete evidence-bearing record for an exact device ID.',
      z.object({device_id: z.string()}), async ({device_id}) => ({device: selectedDevices(current(), [device_id])[0], provenance})),
    definition('compare_devices', 'Return full device records in request order, preserving sources and unknown values.', ids,
      async ({device_ids}) => ({devices: selectedDevices(current(), device_ids), provenance})),
    definition('get_prices', 'Read configured price observations or explicitly historical catalogue offers, plus static indicators (manufacturer list price, dated web-archive price, dealer quote, unknown). Preserve native currency, dates, ranges, shipping and tax. Archived prices are historical. No freshness policy or landed cost is inferred.', ids,
      async ({device_ids}) => {
        const devices = selectedDevices(current(), device_ids);
        let error: string | null = null;
        const indicators = devices.flatMap(device => (device.indicators ?? []).map(indicator => ({device_id: device.id, ...indicator})));
        if (options.readPrices) {
          try {
            const snapshot = publicPricesSnapshot(await options.readPrices(), new Set(data.devices.map(device => device.id)), now(), options.historySafe);
            const observations = snapshot.observations.filter(item => device_ids.includes(item.device_id));
            return {observations, indicators, price_service_available: true, live_prices_available: observations.some(item => item.origin === 'live'),
              price_source: options.pricesSource ?? null, generated_at: snapshot.generated_at, provenance};
          } catch (failure) {error = failure instanceof Error ? failure.message : String(failure);}
        }
        const observations = devices.flatMap(device => (device.offers ?? []).map((offer, index) => {
          const priced = offer as Offer & {price_observation?: PriceObservation; offer_id?: string};
          if (priced.price_observation) return priced.price_observation;
          const originalIndex = data.devices.find(original => original.id === device.id)?.offers.indexOf(offer) ?? index;
          const offerId = priced.offer_id ?? `${device.id}:legacy:${(originalIndex >= 0 ? originalIndex : index) + 1}`;
          return {observation_id: offerId, offer_id: offerId, device_id: device.id,
            origin: 'historical', availability: 'unknown', observed_at: offer.checked_at, offer};
        }));
        return {observations, indicators, live_prices_available: observations.some(item => item.origin === 'live'), price_service_available: false, price_service_error: error,
          price_source: options.pricesSource ?? null, generated_at: null, provenance};
      }),
    definition('draft_contribution', 'Validate a complete device object and return YAML plus a canonical data diff. An existing ID replaces that record in the draft; no files, Git or accounts are changed.',
      z.object({device: z.record(z.string(), z.unknown())}), async ({device}) => {
        const candidate = validateData({...data, devices: [device]}).devices[0];
        return {...draftContribution(current(), publicDevicePrices(candidate, now(), options.historySafe), provenance)};
      }),
    definition('validate_contribution', 'Check one device YAML using shared repository validation. Return errors without repairing claims; no writes or submissions.',
      z.object({yaml_text: z.string()}), async ({yaml_text}) => {
        const result = validateContribution(current(), yaml_text, provenance);
        return {...result, ...(result.device ? {device: publicDevicePrices(result.device, now(), options.historySafe)} : {})};
      }),
  ];
}
