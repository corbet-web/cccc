import {iso31661} from 'iso-3166';
import type {Offer} from './model.ts';

export interface Preferences {country: string; language: string}
export interface ResolvedPreferences {country: string | null; language: string}
export interface PreferenceStorage {getItem(key: string): string | null; setItem(key: string, value: string): void}
export const defaultPreferences: Preferences = {country: 'auto', language: 'auto'};
const storageKey = 'cccc.preferences.v1';
const countries = new Set(iso31661.map(country => country.alpha2));

export function countryCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.toUpperCase();
  return countries.has(code) ? code : null;
}
export function languageTag(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > 80) return null;
  try {return Intl.getCanonicalLocales(value)[0] ?? null;} catch {return null;}
}
export function validatedPreferences(value: unknown): Preferences | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  const country = input.country === 'auto' || input.country === 'all' ? input.country : countryCode(input.country);
  const language = input.language === 'auto' ? 'auto' : languageTag(input.language);
  return country && language ? {country, language} : null;
}
export function loadPreferences(storage: Pick<PreferenceStorage, 'getItem'>): Preferences {
  try {
    const value = JSON.parse(storage.getItem(storageKey) ?? 'null');
    return value?.version === 1 ? validatedPreferences(value) ?? {...defaultPreferences} : {...defaultPreferences};
  } catch {return {...defaultPreferences};}
}
export function savePreferences(storage: Pick<PreferenceStorage, 'setItem'>, preferences: Preferences): boolean {
  const valid = validatedPreferences(preferences);
  if (!valid) return false;
  try {storage.setItem(storageKey, JSON.stringify({version: 1, ...valid})); return true;} catch {return false;}
}
export function resolvePreferences(preferences: Preferences, browserLanguages: readonly string[], hint: string | null): ResolvedPreferences {
  const valid = validatedPreferences(preferences) ?? defaultPreferences;
  return {
    country: valid.country === 'auto' ? countryCode(hint) : valid.country === 'all' ? null : valid.country,
    language: valid.language === 'auto' ? browserLanguages.map(languageTag).find(Boolean) ?? 'en' : valid.language,
  };
}
export function countryOptions(language = 'en'): {value: string; label: string}[] {
  const locale = languageTag(language) ?? 'en';
  const names = new Intl.DisplayNames([locale, 'en'], {type: 'region'});
  // One collator: localeCompare(…, locale) would build a new one per comparison.
  const collator = new Intl.Collator(locale);
  return iso31661.map(country => ({value: country.alpha2, label: names.of(country.alpha2) ?? country.name}))
    .sort((a, b) => collator.compare(a.label, b.label));
}
/** Only an explicit country market can exclude an offer. Currency and seller origin cannot. */
export function offersForCountry<T extends Offer>(offers: T[], country: string | null): T[] {
  const selected = countryCode(country);
  if (!selected) return offers;
  return offers.filter(offer => {
    const observation = (offer as Offer & {price_observation?: {region?: unknown}}).price_observation;
    const market = countryCode(observation?.region);
    return !market || market === selected;
  });
}
/** Maps an IANA time zone to an ISO country code, or null when the zone has none (UTC, unknown names). */
export type TimeZoneLookup = (timeZone: string) => string | null;
/**
 * The region of the first browser language that states one explicitly (`de-CH` -> CH). A bare language (`en`, `fr`)
 * implies no market: guessing US for `en` would hide offers tagged for other markets.
 */
export function regionFromLanguages(languages: readonly string[]): string | null {
  for (const language of languages) {
    try {
      const region = countryCode(new Intl.Locale(language).region);
      if (region) return region;
    } catch { /* A malformed tag says nothing about the region. */ }
  }
  return null;
}
/**
 * Country hint without any network request. Resolution order: time zone -> country, then the region of the browser
 * languages, else unknown. Both are approximate (a VPN or a travelling laptop changes the time zone) and never stored.
 */
export function resolveCountryHint(input: {timeZone?: string | null; languages: readonly string[]; lookup: TimeZoneLookup}): string | null {
  if (input.timeZone) {
    try {
      const fromZone = countryCode(input.lookup(input.timeZone));
      if (fromZone) return fromZone;
    } catch { /* Fall through to the language region. */ }
  }
  return regionFromLanguages(input.languages);
}
/** Browser entry point: the zone table loads lazily, only for visitors whose market preference is automatic. */
export async function detectCountryHint(
  timeZone: string | null = (() => {try {return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;} catch {return null;}})(),
  languages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages,
): Promise<string | null> {
  let lookup: TimeZoneLookup = () => null;
  try {
    const {getCountryForTimezone} = await import('countries-and-timezones');
    lookup = zone => getCountryForTimezone(zone)?.id ?? null;
  } catch { /* The language region still applies when the table cannot load. */ }
  return resolveCountryHint({timeZone, languages, lookup});
}
