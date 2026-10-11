import test from 'node:test';
import assert from 'node:assert/strict';
import {loadCatalogue} from '../src/core/load.ts';
import {overlayPrices, type PriceObservation, type PriceSnapshot} from '../src/prices.ts';
import {prepare} from '../src/filters.ts';
import {offerCards, priceSummary} from '../src/render.ts';

const original=(await loadCatalogue('data')).data.devices.find(device=>device.offers.some(offer=>offer.amount!=null))!;
const offer=original.offers.find(offer=>offer.amount!=null)!;
const now=Date.parse('2026-10-11T12:00:00Z');
function view(observation:PriceObservation){
 const snapshot:PriceSnapshot={schema_version:1,generated_at:'2026-10-11T12:00:00Z',observations:[observation]};
 return prepare(overlayPrices([{...original,offers:[]}],snapshot,now,3600000))[0];
}
function observation():PriceObservation{return {observation_id:'test:1',offer_id:'test:listing',device_id:original.id,observed_at:'2026-10-11T11:30:00Z',origin:'live',availability:'unknown',offer:{...offer}}}

test('rendered price qualifications preserve historical and stale meaning',()=>{
 const historical=prepare(overlayPrices([original],null,now,3600000))[0];
 assert.match(priceSummary(historical.device.offers),/Historical/);
 assert.equal(original.offers.includes(offer),true);
 const old=observation();old.observed_at='2026-10-11T09:00:00Z';
 assert.match(priceSummary(view(old).device.offers),/Stale/);
});

test('unavailable observation cannot display its retained amount as a buying price',()=>{
 const unavailable=observation();unavailable.availability='unavailable';
 const entry=view(unavailable), html=offerCards(entry);
 assert.match(priceSummary(entry.device.offers),/Unavailable/);
 assert.match(html,/Unavailable/);
 assert.doesNotMatch(html, new RegExp(`<strong>${offer.currency} `));
 assert.equal(unavailable.offer.amount,offer.amount);
});

test('affiliate destination and original evidence remain distinct in rendered offers',()=>{
 const affiliate=observation();affiliate.source_url='https://example.com/evidence';
 affiliate.affiliate={outbound_url:'https://example.com/buy?affiliate=test',network:'test',region:'DE',participation_verified_at:'2026-10-10'};
 const html=offerCards(view(affiliate));
 assert.match(html,/rel="sponsored noopener noreferrer"/);
 assert.match(html,/Affiliate link/);
 assert.match(html,/href="https:\/\/example.com\/evidence"/);
});
