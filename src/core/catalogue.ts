import {Ajv2020} from 'ajv/dist/2020.js';
import jmespath from 'jmespath';
import {createTwoFilesPatch} from 'diff';
import {isAlias, isScalar, parseDocument, stringify, visit} from 'yaml';
import contract from '../../schema/catalogue.schema.json' with {type: 'json'};
import {defaults, prepare, query, type Entry, type State} from '../filters.ts';
import {groups} from '../controls.ts';
import type {Dataset, Device, Mode, Offer, Source} from '../model.ts';

export type JsonSchema = Record<string, unknown>;
const structural = new Ajv2020({strict: false, ownProperties: true}).compile<Dataset>(contract);
export const MAX_FILTER_RESULTS: number = 40;
// Fixed choices come from the page's own filter controls; brand and currency stay free text (data-dependent).
const controls = new Map(groups([]).flatMap(group => group.controls).map(control => [control.key, control]));
const choices = (key: string): [string, string][] => (controls.get(key as keyof State)?.options ?? []).filter(([value]) => value !== '');
export const filterSchema: JsonSchema = {
  type: 'object', additionalProperties: false,
  properties: Object.fromEntries(Object.entries(defaults).map(([key, value]) => {
    const control = controls.get(key as keyof State), options = choices(key);
    const label = control ? control.label + (control.help ? `. ${control.help}` : '') : key === 'search' ? 'Free-text search' : key === 'sort' ? 'Sort order' : key;
    if (options.length) return [key, {type: 'string', enum: options.map(([option]) => option),
      description: `${label}. Values: ${options.map(([option, text]) => `${option} = ${text}`).join('; ')}.`}];
    return [key, {type: typeof value, description: label}];
  })),
};
export const filteredSearchSchema: JsonSchema = {type: 'object', additionalProperties: false, properties: {
  filters: filterSchema, limit: {type: 'integer', minimum: 1, maximum: MAX_FILTER_RESULTS},
}};
export interface FilteredSearchResult {
  total: number; returned: number; filters: Partial<State>;
  records: {id: string; brand: string; model: string; research_status: string; possible_match: boolean;
    capture_modes: Mode[]; offers: Offer[]}[];
  detail: string;
}
export interface ContributionDraft {
  valid: true; path: string; yaml: string; diff: string; operation: 'add' | 'replace'; provenance?: Record<string, unknown>;
}
export interface ContributionValidation {
  valid: boolean; errors: string[]; device?: Device; path?: string; provenance?: Record<string, unknown>;
}

export function schemaValue(): JsonSchema {return structuredClone(contract);}

/** Validate safe, lossless JSON values without coercing dates, identifiers, nulls or qualifiers. */
export function jsonValues(value: unknown, path = 'catalogue'): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value)) throw new Error(`${path}: nonfinite or unsafe number; quote identifiers`);
    return;
  }
  if (Array.isArray(value)) {value.forEach((item, index) => jsonValues(item, `${path}[${index}]`)); return;}
  if (value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    for (const [key, item] of Object.entries(value)) jsonValues(item, `${path}.${key}`);
    return;
  }
  throw new Error(`${path}: expected JSON-compatible values; quote dates and identifiers`);
}
export function httpURL(value: unknown, label = 'source'): string {
  if (typeof value !== 'string' || /\s/.test(value)) throw new Error(`${label}: expected a valid HTTP(S) URL`);
  try {const parsed = new URL(value); if (['http:', 'https:'].includes(parsed.protocol) && parsed.hostname && !parsed.username && !parsed.password) return value;} catch { /* Rejected below. */ }
  throw new Error(`${label}: expected a valid HTTP(S) URL`);
}
function calendarDate(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(.*))?$/.exec(value);
  if (!match || value.startsWith('0000-')) return false;
  const date = Date.parse(`${match[1]}T00:00:00Z`);
  if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== match[1]) return false;
  if (match[2] !== undefined && !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.test(match[2])) return false;
  return Number.isFinite(Date.parse(value));
}
export function validateData(value: unknown): Dataset {
  if (!structural(value)) {
    const error = structural.errors?.[0];
    throw new Error(`Invalid catalogue at ${error?.instancePath || 'catalogue'}: ${error?.keyword || 'schema'} validation failed`);
  }
  jsonValues(value);
  const data = value, ids = new Set<string>();
  for (const device of data.devices) {
    if (ids.has(device.id)) throw new Error('Duplicate device ids'); ids.add(device.id);
    const refs = new Set(device.sources.map(source => httpURL(source.url, `${device.id} source`)));
    for (const [name, records] of [
      ['capture_modes', device.specs.capture_modes ?? []], ['offers', device.offers],
      ['hdcp_claims', device.hdcp_claims], ['chipset_claims', device.chipset_claims],
    ] as const) {
      for (const record of records) {
        const ref = name === 'offers' ? (record as Offer).url : (record as Mode).source_url;
        if (!refs.has(ref!)) throw new Error(`${device.id} ${name}: URL absent from device sources`);
        if (name === 'offers') {
          const offer = record as Offer;
          if ((offer.amount != null || offer.amount_max != null) && !offer.currency) throw new Error(`${device.id}: priced offer needs currency`);
          if (offer.amount != null && offer.amount_max != null && offer.amount_max < offer.amount) throw new Error(`${device.id}: reversed price range`);
          if (!calendarDate(offer.checked_at!)) throw new Error(`${device.id}: offer needs a valid checked_at date`);
        }
      }
    }
  }
  for (const supplier of data.suppliers as {name: string; url?: string; sources?: (string | {url: string})[]}[]) {
    if (supplier.url) httpURL(supplier.url, supplier.name);
    for (const source of supplier.sources ?? []) httpURL(typeof source === 'string' ? source : source.url, supplier.name);
  }
  return data;
}

/** Shared with repository files, CLI and browser contribution drafts. */
export function parseYaml(text: string, label = 'contribution'): unknown {
  const document = parseDocument(text, {uniqueKeys: true, version: '1.2'});
  const diagnostics = [...document.errors, ...document.warnings];
  if (diagnostics.length) throw new Error(`${label}: invalid YAML (${diagnostics[0].code})`);
  visit(document, (_, node) => {
    if (isAlias(node) || node && typeof node === 'object' && 'anchor' in node && node.anchor) throw new Error(`${label}: anchors and aliases are not supported`);
    if (isScalar(node) && typeof node.value === 'number' &&
        (!Number.isFinite(node.value) || Number.isInteger(node.value) && !Number.isSafeInteger(node.value))) throw new Error(`${label}: nonfinite or unsafe numbers; quote identifiers`);
  });
  return document.toJS({maxAliasCount: 0});
}
export function queryDevices(data: Dataset, expression = '@'): unknown {return jmespath.search(data.devices, expression);}
export function selectedDevices(data: Dataset, ids: string[]): Device[] {
  const records = new Map(data.devices.map(device => [device.id, device]));
  return ids.map(id => {const device = records.get(id); if (!device) throw new Error(`Unknown device id: ${id}`); return device;});
}
export function searchFiltered(data: Dataset, filters: Partial<State> = {}, limit = 12): FilteredSearchResult {
  return searchEntries(() => prepare(data.devices), filters, limit);
}
/** The same search over entries whose facets are already derived (for example from the compact index). */
export function searchEntries(entries: () => Entry[], filters: Partial<State> = {}, limit = 12): FilteredSearchResult {
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) throw new Error('Unsupported catalogue filter');
  for (const [key, value] of Object.entries(filters)) {
    if (!Object.hasOwn(defaults, key)) throw new Error(`Unknown filter "${key}". Filters: ${Object.keys(defaults).join(', ')}`);
    if (typeof value !== typeof defaults[key as keyof State]) throw new Error(`Filter "${key}" must be a ${typeof defaults[key as keyof State]}`);
    const options = choices(key);
    if (options.length && value !== '' && !options.some(([option]) => option === value)) {
      throw new Error(`Filter "${key}" does not accept "${String(value)}". Use one of: ${options.map(([option, text]) => `${option} (${text})`).join(', ')}`);
    }
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_FILTER_RESULTS) throw new Error(`Result limit must be 1 to ${MAX_FILTER_RESULTS}`);
  const matches = query(entries(), {...defaults, ...filters});
  return {total: matches.length, returned: Math.min(limit, matches.length), filters,
    records: matches.slice(0, limit).map(match => ({id: match.entry.device.id, brand: match.entry.device.brand,
      model: match.entry.device.model, research_status: match.entry.device.research_status,
      possible_match: match.possible, capture_modes: match.matchingModes, offers: match.matchingOffers.slice(0, 3), ...(match.matchingIndicators.length ? {indicators: match.matchingIndicators} : {})})),
    detail: 'Compact rows; get_device returns sources, notes, claims and all offers.'};
}
function yamlText(device: Device): string {
  return stringify(device, {defaultStringType: 'QUOTE_DOUBLE', sortMapEntries: true, lineWidth: 80});
}
export function draftContribution(data: Dataset, candidate: unknown, provenance?: Record<string, unknown>): ContributionDraft {
  const device = validateData({...data, devices: [candidate]}).devices[0];
  const original = data.devices.find(record => record.id === device.id), path = `data/devices/${device.id}.yaml`, yaml = yamlText(device);
  return {valid: true, path, yaml, operation: original ? 'replace' : 'add',
    diff: createTwoFilesPatch(original ? `a/${path}` : '/dev/null', `b/${path}`, original ? yamlText(original) : '', yaml),
    ...(provenance ? {provenance} : {})};
}
export function validateContribution(data: Dataset, yaml: string, provenance?: Record<string, unknown>): ContributionValidation {
  try {
    const device = validateData({...data, devices: [parseYaml(yaml)]}).devices[0];
    return {valid: true, errors: [], device, path: `data/devices/${device.id}.yaml`, ...(provenance ? {provenance} : {})};
  } catch (error) {return {valid: false, errors: [error instanceof Error ? error.message : 'Invalid contribution'], ...(provenance ? {provenance} : {})};}
}
