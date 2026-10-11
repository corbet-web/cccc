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
  return iso31661.map(country => ({value: country.alpha2, label: names.of(country.alpha2) ?? country.name}))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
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
export async function fetchCountryHint(fetcher: typeof fetch = fetch): Promise<string | null> {
  try {
    const response = await fetcher('/api/v1/location', {cache: 'no-store', headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(3000)});
    if (!response.ok) return null;
    const value: unknown = await response.json();
    return value && typeof value === 'object' ? countryCode((value as {country?: unknown}).country) : null;
  } catch {return null;}
}
