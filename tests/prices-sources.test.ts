import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {test} from 'node:test';
import {parse} from 'yaml';
import {MERCHANT_SOURCES, MERCHANTS, sourceHost, validateAffiliate, validateSource, validateSourceFile, type MerchantSource} from '../prices/sources.ts';
import {readSourceYaml, sourceFileText, SOURCES_JSON, SOURCES_YAML} from '../prices/sources-file.ts';

const deviceIds = new Set(readdirSync(new URL('../data/devices/', import.meta.url)).map(name => name.replace(/\.yaml$/, '')));
const valid: MerchantSource = {id: 'acme-xc100.shop-example-de', device_id: 'acme-xc100', seller: 'Acme Shop', url: 'https://shop.example.de/p/xc100', method: 'json-ld', sku: 'XC100',
  currency: 'EUR', region: 'DE', region_basis: 'country-code domain .de with EUR prices', discovered_at: '2026-10-12', evidence: 'brand Acme; model code in product text'};
const slot = {enabled: false, network: null, template: null, region: null, participation_verified_at: null};
const file = (sources: unknown[], merchants: Record<string, unknown> = {'shop.example.de': {affiliate: slot}}) => ({schema_version: 1, merchants, sources});

test('the reviewed YAML file, its bundled JSON copy and the catalogue agree', () => {
  assert.deepEqual(readSourceYaml(), JSON.parse(readFileSync(SOURCES_JSON, 'utf8')));
  assert.equal(readFileSync(SOURCES_YAML, 'utf8'), sourceFileText(readSourceYaml()).yaml);
  assert.equal(readFileSync(SOURCES_JSON, 'utf8'), sourceFileText(readSourceYaml()).json);
  assert.deepEqual(MERCHANT_SOURCES, readSourceYaml().sources);
  assert.ok(MERCHANT_SOURCES.length >= 3);
  for (const source of MERCHANT_SOURCES) assert.ok(deviceIds.has(source.device_id), `${source.id} names unknown device ${source.device_id}`);
  for (const original of ['acasis-ac2584', 'avermedia-gc575-us', 'zowietek-zowiebox-pro']) assert.ok(MERCHANT_SOURCES.some(source => source.id === original));
});
test('no merchant has an enabled affiliate slot and every host in use has one', () => {
  for (const source of MERCHANT_SOURCES) assert.ok(MERCHANTS[sourceHost(source.url)], source.id);
  for (const [host, merchant] of Object.entries(MERCHANTS)) assert.equal(merchant.affiliate.enabled, false, host);
});
test('the YAML file parses to plain strings without implicit dates, numbers or aliases', () => {
  const text = readFileSync(SOURCES_YAML, 'utf8');
  assert.equal(/[&*][a-z]\d+\b/.test(text), false);
  const parsed = parse(text);
  for (const source of parsed.sources) for (const key of ['sku', 'product_id', 'variant_id', 'discovered_at']) if (key in source) assert.equal(typeof source[key], 'string');
});
test('a valid source file loads and ids, listings and merchants are checked', () => {
  assert.equal(validateSourceFile(file([valid])).sources.length, 1);
  assert.throws(() => validateSourceFile(file([valid, {...valid}])), /Duplicate source id/);
  assert.throws(() => validateSourceFile(file([valid, {...valid, id: 'other'}])), /duplicates a listing/);
  assert.throws(() => validateSourceFile(file([valid], {})), /no merchant entry/);
  assert.throws(() => validateSourceFile({...file([valid]), extra: 1}), /Invalid price source file/);
  assert.throws(() => validateSourceFile({...file([valid]), schema_version: 2}), /Invalid price source file/);
  assert.throws(() => validateSourceFile(file([valid], {'shop.example.de': {affiliate: slot, extra: true}})), /Invalid merchant/);
  assert.throws(() => validateSourceFile(file([valid], {'Shop.Example.DE': {affiliate: slot}})), /Invalid merchant/);
});
test('sources are validated strictly: fields, URL, method requirements, currency, region and evidence', () => {
  validateSource(valid);
  const shopify = {...valid, id: 's', method: 'shopify', product_id: '1', variant_id: '2'}, woo = {...valid, id: 'w', method: 'woocommerce', product_id: '3'};
  delete (shopify as Partial<MerchantSource>).sku; delete (woo as Partial<MerchantSource>).sku;
  validateSource(shopify); validateSource(woo);
  for (const bad of [
    {...valid, extra: 'field'}, {...valid, id: 'has space'}, {...valid, id: ''}, {...valid, device_id: 'Bad Device'}, {...valid, seller: ''}, {...valid, seller: ' padded '},
    {...valid, url: 'http://shop.example.de/p'}, {...valid, url: 'https://user:pw@shop.example.de/p'}, {...valid, url: 'https://shop.example.de/p#frag'}, {...valid, url: '/relative'}, {...valid, url: 42},
    {...valid, method: 'scrape'}, {...valid, sku: undefined}, {...valid, sku: ''}, {...shopify, variant_id: undefined}, {...shopify, product_id: undefined}, {...woo, product_id: undefined}, {...woo, variant_id: '5'},
    {...valid, currency: 'eur'}, {...valid, currency: 'EURO'}, {...valid, region: 'ZZ'}, {...valid, region: 'de'}, {...valid, region: undefined}, {...valid, discovered_at: '2026-13-40'}, {...valid, discovered_at: 'today'},
    {...valid, evidence: ''}, {...valid, evidence: 'multi\nline'}, null, 'text', [],
  ]) assert.throws(() => validateSource(bad), Error, JSON.stringify(bad));
  assert.doesNotThrow(() => validateSource({...valid, region: undefined, region_basis: undefined}));
});
test('affiliate slots require a complete, verified, https template when enabled', () => {
  validateAffiliate('h', slot);
  validateAffiliate('h', {enabled: true, network: 'N', template: 'https://t.example/?u={url}', region: 'US', participation_verified_at: '2026-10-12'});
  assert.throws(() => validateAffiliate('h', {enabled: true, network: 'N', template: 'https://t.example/', region: 'US', participation_verified_at: '2026-10-12'}));
  assert.throws(() => validateAffiliate('h', {...slot, enabled: 'yes'}));
  assert.throws(() => validateAffiliate('h', {enabled: false}));
});
