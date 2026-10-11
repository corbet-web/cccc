import type {Dataset} from '../src/model.ts';
import {legacyOfferId, validateObservation, type PriceObservation} from '../src/prices.ts';

/** Run once against the frozen pre-migration catalogue, retaining its ordered offer identities. */
export function seedFromCatalogue(dataset: Dataset, sourceRevision: string): {schema_version: 1; source_revision: string; observations: PriceObservation[]} {
  if (!/^[a-f0-9]{7,64}$/.test(sourceRevision)) throw new Error('A concrete source revision is required');
  const observations = dataset.devices.flatMap(device => device.offers.map((offer, index): PriceObservation => {
    if (!offer.checked_at) throw new Error(`${device.id}: an observed date is required; migration cannot invent one`);
    const observation: PriceObservation = {
      observation_id: `legacy:${sourceRevision}:${device.id}:${index + 1}`,
      offer_id: legacyOfferId(device.id, index), device_id: device.id, observed_at: offer.checked_at,
      origin: 'historical', availability: 'unknown', offer: structuredClone(offer) as PriceObservation['offer'],
    };
    validateObservation(observation); return observation;
  }));
  return {schema_version: 1, source_revision: sourceRevision, observations};
}
