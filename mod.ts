/**
 * Capture Card Comparison Catalogue: validation, queries, evidence and AI tools.
 *
 * This entry point is browser-safe. Filesystem and HTTP loading are available
 * separately from `@corbet-labs/cccc/load`; the terminal entry point is `/cli`.
 * Git YAML is the catalogue authority. These operations never submit changes.
 *
 * @module
 */
export {VERSION} from './src/version.ts';
export type {Dataset, Device, Mode, Offer, Claim, Source} from './src/model.ts';
export {
  validateData, parseYaml, schemaValue, queryDevices, selectedDevices,
  searchFiltered, filterSchema, filteredSearchSchema, draftContribution,
  validateContribution, MAX_FILTER_RESULTS,
} from './src/core/catalogue.ts';
export type {
  JsonSchema, FilteredSearchResult, ContributionDraft, ContributionValidation,
} from './src/core/catalogue.ts';
export {createCatalogueTools} from './src/core/tools.ts';
export type {CatalogueTool, CatalogueToolOptions} from './src/core/tools.ts';
export {publicDatasetPrices, publicDevicePrices, publicPricesSnapshot} from './src/core/prices.ts';
export type {PriceSnapshot, PriceObservation} from './src/prices.ts';
export type {Provenance, LoadedCatalogue, LoadOptions, PriceLoadOptions} from './src/core/load.ts';
export {defaults, prepare, query} from './src/filters.ts';
export type {State, Entry, Match} from './src/filters.ts';
