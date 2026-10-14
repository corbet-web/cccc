import type {Dataset, Device, Offer} from '../model.ts';
import {publicObservation, publicObservationView, validateObservation, validatePriceSnapshot, type PriceObservation, type PriceSnapshot} from '../prices.ts';

function permitted(observation: PriceObservation, now: number, historySafe: boolean): boolean {
  if (!publicObservation(observation, now, historySafe)) return false;
  return !historySafe || observation.source_policy?.expires_at == null;
}
/** The rule behind persistent chat: display and history are permitted and the quote never expires. */
export function historySafeObservation(observation: PriceObservation, now: number): boolean {
  return permitted(observation, now, true);
}
/** Validate latest responses before policy projection; a malformed source never becomes repaired evidence. */
export function publicPricesSnapshot(value: unknown, knownIds: ReadonlySet<string>, now: number, historySafe = false): PriceSnapshot {
  validatePriceSnapshot(value);
  const seen = new Set<string>();
  for (const observation of value.observations) {
    if (!knownIds.has(observation.device_id)) throw new Error('Unknown device in price source');
    if (seen.has(observation.offer_id)) throw new Error('Latest price source must contain only one observation per offer');
    seen.add(observation.offer_id);
  }
  return {...value, observations: value.observations.filter(observation => permitted(observation, now, historySafe)).map(publicObservationView)};
}
/** Browser tool responses can contain nested priced offers: project them at each call, not only on load. */
export function publicDevicePrices(device: Device, now: number, historySafe = false): Device {
  const offers = device.offers.flatMap((offer): Offer[] => {
    const nested = (offer as Offer & {price_observation?: unknown}).price_observation;
    if (nested === undefined) return [offer];
    validateObservation(nested);
    if (nested.device_id !== device.id) throw new Error('Price observation belongs to a different device');
    const offerId = (offer as Offer & {offer_id?: unknown}).offer_id;
    if (offerId !== undefined && offerId !== nested.offer_id) throw new Error('Price observation belongs to a different offer');
    if (!permitted(nested, now, historySafe)) return [];
    const safe = publicObservationView(nested), projected = {...offer, price_observation: safe} as Offer & Record<string, unknown>;
    if (safe.source_policy?.history_allowed === false) delete projected.price_history;
    return [projected];
  });
  return {...device, offers};
}
export function publicDatasetPrices(data: Dataset, now: number, historySafe = false): Dataset {
  return {...data, devices: data.devices.map(device => publicDevicePrices(device, now, historySafe))};
}
