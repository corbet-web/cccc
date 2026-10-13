import test from 'node:test';
import assert from 'node:assert/strict';
import {loadCatalogue} from '../src/core/load.ts';
import {attachIndicators, readIndicatorFile} from '../prices/indicators-file.ts';
import {categoryLabels} from '../src/model.ts';
import {
  breadcrumbJsonLd,
  deviceMarkdown,
  itemListJsonLd,
  metaDescription,
  pricedFacts,
  productJsonLd,
} from '../src/seo.ts';
import {GET as sitemap} from '../src/routes/sitemap.xml/+server.ts';
import {GET as markdown} from '../src/routes/d/[id].md/+server.ts';

const {data: raw} = await loadCatalogue('data');
const data = attachIndicators(raw, readIndicatorFile(new Set(raw.devices.map(device => device.id))));
const byId = new Map(data.devices.map(device => [device.id, device]));

const priced = data.devices.filter(device => pricedFacts(device).length > 0);
const unpriced = data.devices.filter(device => pricedFacts(device).length === 0);
assert.ok(priced.length > 0 && unpriced.length > 0, 'catalogue needs priced and unpriced devices for SEO tests');

test('JSON-LD Product is valid for a dated offer, a list price and an unpriced device', () => {
  const offerDevice = byId.get('ezcap-401')!;
  assert.ok(pricedFacts(offerDevice).length > 0, 'ezcap-401 has a real dated price');
  const archivedOnly = data.devices.find(device =>
    (device.indicators ?? []).some(i => i.kind === 'archived' && i.amount != null) &&
    !device.offers.some(o => o.amount != null && o.checked_at)) ?? unpriced[0];
  const sample = [offerDevice, priced.find(device => device.id !== 'ezcap-401')!, archivedOnly];
  assert.equal(new Set(sample.map(device => device.id)).size, 3, 'three distinct devices');
  for (const device of sample) {
    const product = JSON.parse(JSON.stringify(productJsonLd(device, `https://cccc.corbet.ch/d/${device.id}/`)));
    assert.equal(product['@context'], 'https://schema.org');
    assert.equal(product['@type'], 'Product');
    assert.equal(product.name, `${device.brand} ${device.model}`);
    assert.deepEqual(product.brand, { '@type': 'Brand', name: device.brand });
    assert.ok(typeof product.category === 'string' && product.category.length > 0, 'category is required');
    assert.equal(product.url, `https://cccc.corbet.ch/d/${device.id}/`);
    assert.ok(!JSON.stringify(product).includes('priceValidUntil'), 'priceValidUntil is always omitted');
    if (pricedFacts(device).length) {
      assert.ok(Array.isArray(product.offers) && product.offers.length > 0, `${device.id} keeps its offers block`);
      for (const offer of product.offers) {
        assert.equal(offer['@type'], 'Offer');
        assert.ok(typeof offer.price === 'number' && /^[A-Z]{3}$/.test(offer.priceCurrency), 'price and currency are required');
      }
    }
  }
});

test('no offers block for a device without a real dated price', () => {
  const device = byId.get('10moons-sdk2000') ?? unpriced[0];
  assert.equal(pricedFacts(device).length, 0, `${device.id} has no real dated price`);
  const product = productJsonLd(device, `https://cccc.corbet.ch/d/${device.id}/`);
  assert.ok(!('offers' in product), 'offers is omitted entirely without a real dated price');
  const description = metaDescription(device);
  assert.ok(description.length <= 155, `meta description is ${description.length} chars, within 155`);
});

test('meta descriptions stay factual and within 155 characters', () => {
  for (const device of data.devices.slice(0, 200)) {
    const description = metaDescription(device);
    assert.ok(description.length <= 155, `${device.id}: ${description.length} chars`);
    assert.match(description, new RegExp(device.brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('sitemap contains every device URL with the catalogue check date', async () => {
  const response = await sitemap();
  const body = await response.text();
  assert.equal(response.headers.get('content-type'), 'application/xml; charset=utf-8');
  const lastmod = String(data.metadata.checked_at ?? '');
  assert.ok(lastmod, 'catalogue has a check date');
  for (const device of data.devices) {
    assert.ok(body.includes(`<loc>https://cccc.corbet.ch/d/${device.id}/</loc>`), `sitemap lists ${device.id}`);
  }
  for (const category of Object.keys(categoryLabels)) {
    assert.ok(body.includes(`<loc>https://cccc.corbet.ch/c/${category}/</loc>`), `sitemap lists category ${category}`);
  }
  assert.ok(body.includes(`<lastmod>${lastmod}</lastmod>`), 'lastmod comes from the catalogue check date');
});

test('Markdown route serves the same facts with a Markdown content type', async () => {
  const response = await markdown({params: {id: 'ezcap-401'}});
  assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8');
  const body = await response.text();
  const device = byId.get('ezcap-401')!;
  assert.match(body, /^# ezcap 401/m);
  assert.ok(body.includes('https://cccc.corbet.ch/d/ezcap-401/'), 'canonical page linked');
  assert.ok(body.includes('| Resolution / fps |'), 'modes table present');
  assert.ok(body.includes('## Prices and offers'), 'offers section present');
  assert.ok(body.includes('## Sources'), 'sources section present');
  assert.ok(body.includes(device.sources[0].url), 'real source URL present');
  assert.ok(body.includes('/#device=ezcap-401'), 'explorer link present');
});

test('list and breadcrumb JSON-LD carry positions and items', () => {
  const list = JSON.parse(JSON.stringify(itemListJsonLd('USB capture devices', ['https://cccc.corbet.ch/d/ezcap-401/'])));
  assert.equal(list['@type'], 'ItemList');
  assert.deepEqual(list.itemListElement[0], {'@type': 'ListItem', position: 1, url: 'https://cccc.corbet.ch/d/ezcap-401/'});
  const crumbs = JSON.parse(JSON.stringify(breadcrumbJsonLd([
    {name: 'Home', url: 'https://cccc.corbet.ch/'},
    {name: 'USB capture', url: 'https://cccc.corbet.ch/c/usb_capture/'},
    {name: 'ezcap 401'},
  ])));
  assert.equal(crumbs['@type'], 'BreadcrumbList');
  assert.equal(crumbs.itemListElement.length, 3);
  assert.deepEqual(crumbs.itemListElement.map((item: {position: number}) => item.position), [1, 2, 3]);
});

test('device Markdown stays in sync with the record', () => {
  const device = byId.get('elgato-4k-x')!;
  const body = deviceMarkdown(device);
  assert.ok(body.includes('# Elgato 4K X 10GBH9901'), 'title uses brand and model');
  assert.ok(body.includes('## HDCP evidence'), 'HDCP section present');
  assert.ok(body.includes('unencrypted HDMI input'), 'real claim text present');
  assert.ok(body.includes('## Chipset evidence'), 'chipset section present even when empty');
});
