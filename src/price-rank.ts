import type {Offer} from './model.ts';
import type {PricedOffer} from './prices.ts';
import {indicatorDate, monthOf, type Indicator} from './indicators.ts';

/** Display order: a fresh live price, then the manufacturer's list price, a stale live price, dated history, a bare quote. */
export const TIER = {observed: 0, list: 1, stale: 2, historical: 3, reference: 4, quote: 5} as const;
export interface PriceChoice {
  tier: number; label: string; currency: string; amount: number; amountMax?: number; seller: string;
  /** Sort date for dated history (ISO date or timestamp). */
  date?: string; offer?: Offer; indicator?: Indicator;
}
const LABELS: Record<string, string> = {current: 'Observed', stale: 'Stale', historical: 'Historical', unavailable: 'Unavailable', unverified: 'Unverified', unknown: 'Unknown'};
/** Label of a live or imported offer: the overlay's price status, or its own price type before any overlay. */
export function offerLabel(offer: Offer): string {
  const status = (offer as Partial<PricedOffer>).price_status;
  return status ? LABELS[status] : offer.price_type === 'fixed' ? 'Observed' : offer.price_type === 'from' ? 'From' : offer.price_type === 'historic' ? 'Historical' : offer.price_type === 'unverified' ? 'Unverified' : 'Reference';
}
/** Only the price overlay knows an offer's freshness; offers without a status (raw catalogue records) stay one tier and the lowest price wins. */
const STATUS_TIER: Record<string, number> = {current: TIER.observed, stale: TIER.stale, historical: TIER.historical, unverified: TIER.reference, unknown: TIER.reference};
export const listLabel = (i: Indicator) => `List price${i.region ? ` · ${i.region}` : ''} · ${monthOf(indicatorDate(i))}`;
export const archivedLabel = (i: Indicator) => `Archived ${monthOf(indicatorDate(i))}`;

/** Every priced candidate: offers with an amount, plus list and archived indicators. Unavailable offers never qualify. */
export function priceChoices(offers: Offer[], indicators: Indicator[] = []): PriceChoice[] {
  const choices: PriceChoice[] = [];
  for (const offer of offers) {
    if (offer.amount == null || !offer.currency) continue;
    const label = offerLabel(offer);
    if (label === 'Unavailable') continue;
    choices.push({tier: STATUS_TIER[(offer as Partial<PricedOffer>).price_status ?? ''] ?? TIER.observed, label: `${label} · ${offer.seller}`, currency: offer.currency, amount: offer.amount, ...(offer.amount_max != null ? {amountMax: offer.amount_max} : {}),
      seller: offer.seller, date: offer.checked_at, offer});
  }
  for (const i of indicators) {
    if ((i.kind !== 'list' && i.kind !== 'archived') || i.amount == null || !i.currency) continue;
    choices.push({tier: i.kind === 'list' ? TIER.list : TIER.historical, label: i.kind === 'list' ? listLabel(i) : archivedLabel(i), currency: i.currency, amount: i.amount,
      ...(i.amount_max != null ? {amountMax: i.amount_max} : {}), seller: i.kind === 'list' ? 'Manufacturer' : 'Internet Archive', date: indicatorDate(i), indicator: i});
  }
  return choices;
}
/** Better first: tier, then the newest date for dated history, then the lowest amount. */
export function compareChoices(a: PriceChoice, b: PriceChoice): number {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.tier >= TIER.historical && a.date !== b.date) return (b.date ?? '').localeCompare(a.date ?? '');
  return a.amount - b.amount;
}
/** The best choice per currency, best first. Currencies are never converted or mixed. */
export function bestPerCurrency(choices: PriceChoice[]): PriceChoice[] {
  const best = new Map<string, PriceChoice>();
  for (const choice of choices) {const current = best.get(choice.currency); if (!current || compareChoices(choice, current) < 0) best.set(choice.currency, choice);}
  return [...best.values()].sort((a, b) => compareChoices(a, b) || a.currency.localeCompare(b.currency));
}
/** The single indicator of a device that its price column falls back on when no price exists. */
export function fallbackIndicator(indicators: Indicator[] = []): Indicator | undefined {
  return indicators.find(i => i.kind === 'quote') ?? indicators.find(i => i.kind === 'unknown');
}
