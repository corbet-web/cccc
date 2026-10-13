import {categoryLabels, escaped, inputLabels, modeLabel, money, type Device, type Offer} from './model.ts';
import {indicatorDate, type Indicator} from './indicators.ts';
import {peak} from './filters.ts';
import {SITE_URL} from './strings.ts';

export const esc = escaped;
const trunc = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** URL helpers: one canonical URL per page. */
export const deviceUrl = (id: string): string => `${SITE_URL}/d/${id}/`;
export const deviceMdUrl = (id: string): string => `${SITE_URL}/d/${id}.md`;
export const categoryUrl = (category: string): string => `${SITE_URL}/c/${category}/`;
export const bestUrl = (preset: string): string => `${SITE_URL}/best/${preset}/`;
export const compareUrl = (pair: string): string => `${SITE_URL}/compare/${pair}/`;
export const gitlabEditUrl = (id: string): string =>
  `https://gitlab.com/corbet-web/cccc/-/edit/main/data/devices/${id}.yaml`;

export const peakFps = (device: Device): number | null => peak(device.specs.capture_modes ?? []);

/** An offer counts as a real dated price only with an amount, a currency and an observation date. */
export function isDatedOffer(offer: Offer): boolean {
  return offer.amount != null && !!offer.currency && typeof offer.checked_at === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(offer.checked_at);
}
/** A static indicator counts as a real dated price only when it is a manufacturer list price with amount, currency and date. */
export function isPricedListIndicator(indicator: Indicator): boolean {
  return indicator.kind === 'list' && indicator.amount != null && !!indicator.currency &&
    indicatorDate(indicator) != null;
}

export interface PricedFact {
  price: number;
  currency: string;
  url?: string;
  availability?: string;
  seller: string;
  date: string;
}
const availabilityOf = (stock: unknown): string | undefined => {
  if (typeof stock !== 'string' || !stock) return undefined;
  if (/add.?to.?cart|in.?stock|available/i.test(stock)) return 'https://schema.org/InStock';
  if (/out.?of.?stock|sold.?out|discontinued|unavailable/i.test(stock)) return 'https://schema.org/OutOfStock';
  return undefined;
};
/** Real dated prices for schema.org offers: dated seller offers first, then manufacturer list prices. */
export function pricedFacts(device: Device): PricedFact[] {
  const facts: PricedFact[] = device.offers.filter(isDatedOffer).map(offer => ({
    price: offer.amount!,
    currency: offer.currency!,
    ...(typeof offer.url === 'string' && /^https?:\/\//.test(offer.url) ? {url: offer.url} : {}),
    ...(availabilityOf(offer.stock) ? {availability: availabilityOf(offer.stock)!} : {}),
    seller: offer.seller,
    date: offer.checked_at!,
  }));
  for (const indicator of device.indicators ?? []) {
    if (!isPricedListIndicator(indicator)) continue;
    facts.push({
      price: indicator.amount!,
      currency: indicator.currency!,
      ...(indicator.source_url ? {url: indicator.source_url} : {}),
      seller: 'Manufacturer',
      date: indicatorDate(indicator)!,
    });
  }
  return facts;
}
/** Short human price line for descriptions and list rows, or null when nothing dated exists. */
export function priceLine(device: Device): string | null {
  const facts = pricedFacts(device);
  if (!facts.length) return null;
  const first = [...facts].sort((a, b) => a.date.localeCompare(b.date)).pop()!;
  const formatted = new Intl.NumberFormat('en', {maximumFractionDigits: 2, minimumFractionDigits: first.price % 1 ? 2 : 0}).format(first.price);
  return `${first.currency} ${formatted} (${first.date})`;
}

/** Factual meta description of at most 155 characters: category, peak capture, price if any. */
export function metaDescription(device: Device): string {
  const category = categoryLabels[device.category] ?? device.category;
  const fps = peakFps(device);
  const capture = fps == null ? 'peak capture not established' : `peak 4K capture ${fps} fps`;
  const price = priceLine(device);
  const base = `${device.brand} ${device.model}: ${category}, ${capture}${price ? `, ${price}` : ''}. Sourced device record.`;
  return trunc(base, 155);
}

/** Compact one-line capture summary for list rows. */
export function captureLine(device: Device): string {
  const fps = peakFps(device);
  if (fps == null) return 'Peak capture not established';
  return `4K ${fps} fps peak`;
}

/** Embed-safe JSON for <script type="application/ld+json"> blocks. */
export function jsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/-->/g, '--\\u003e');
}

export function productJsonLd(device: Device, url: string): Record<string, unknown> {
  const specs = device.specs as Record<string, unknown>;
  const mpn = ['mpn', 'sku', 'model_number', 'part_number'].map(key => specs[key]).find(value => typeof value === 'string' && value);
  const product: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: `${device.brand} ${device.model}`,
    brand: { '@type': 'Brand', name: device.brand },
    category: categoryLabels[device.category] ?? device.category,
    url,
    ...(typeof mpn === 'string' ? {mpn, sku: mpn} : {}),
    ...(device.summary ? {description: trunc(device.summary, 300)} : {}),
  };
  const offers = pricedFacts(device).map(fact => ({
    '@type': 'Offer',
    price: fact.price,
    priceCurrency: fact.currency,
    ...(fact.availability ? {availability: fact.availability} : {}),
    ...(fact.url ? {url: fact.url} : {}),
    seller: { '@type': 'Organization', name: fact.seller },
  }));
  if (offers.length) product.offers = offers;
  return product;
}

export function breadcrumbJsonLd(items: {name: string; url?: string}[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      ...(item.url ? {item: item.url} : {}),
    })),
  };
}

export function itemListJsonLd(name: string, urls: string[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    numberOfItems: urls.length,
    itemListElement: urls.map((url, index) => ({'@type': 'ListItem', position: index + 1, url})),
  };
}

/** Plain-text digest block for one device (llms-full.txt and Markdown share the facts). */
export function deviceDigest(device: Device): string {
  const lines = [
    `## ${device.brand} ${device.model} (${device.id})`,
    `URL: ${deviceUrl(device.id)}`,
    `Category: ${categoryLabels[device.category] ?? device.category} | Status: ${device.research_status}`,
  ];
  if (device.summary) lines.push(`Summary: ${device.summary}`);
  const modes = device.specs.capture_modes ?? [];
  lines.push(modes.length
    ? `Peak 4K capture: ${peakFps(device) == null ? 'not established' : `${peakFps(device)} fps`}; modes: ${
      modes.map(mode => `${mode.width ?? '?'}x${mode.height ?? '?'}@${mode.fps ?? '?'}fps ${mode.format ?? mode.codec ?? 'format unknown'}`).join('; ')}`
    : 'Capture modes: none recorded');
  const specs = device.specs as Record<string, unknown>;
  for (const key of ['passthrough', 'onboard_encoding', 'encoded_host_output', 'hdr_capture', 'hdr_passthrough', 'os_support']) {
    if (typeof specs[key] === 'string' && specs[key]) lines.push(`${key}: ${specs[key]}`);
  }
  const price = priceLine(device);
  lines.push(price ? `Price: ${price}` : 'Price: no dated price established');
  for (const claim of device.hdcp_claims ?? []) lines.push(`HDCP: ${claim.statement}`);
  for (const claim of device.chipset_claims ?? []) lines.push(`Chipset: ${claim.statement ?? claim.chipset ?? ''}`);
  lines.push(`Sources: ${device.sources.map(source => `${source.url} (observed ${source.checked_at ?? 'date unknown'})`).join('; ') || 'none listed'}`);
  return lines.join('\n');
}

/** Markdown variant of the full device record for AI crawlers. */
export function deviceMarkdown(device: Device): string {
  const specs = device.specs as Record<string, unknown>;
  const out = [
    `# ${device.brand} ${device.model}`,
    '',
    `- Canonical page: ${deviceUrl(device.id)}`,
    `- Category: ${categoryLabels[device.category] ?? device.category}`,
    `- Research status: ${device.research_status}`,
    ...(device.summary ? [`- Summary: ${device.summary}`] : []),
    '',
    '## Capture modes',
    '',
  ];
  const modes = device.specs.capture_modes ?? [];
  if (!modes.length) {
    out.push('No structured capture modes recorded.', '');
  } else {
    out.push('| Resolution / fps | Format / codec | Path | Bit depth / HDR | Conditions | Source |', '|---|---|---|---|---|---|');
    for (const mode of modes) {
      const cell = (value: unknown): string => String(value ?? 'Not established').replace(/\|/g, '\\|').replace(/\n/g, ' ');
      out.push(`| ${modeLabel(mode)} (${mode.width ?? '?'}x${mode.height ?? '?'}) | ${cell(mode.format)} / ${cell(mode.codec)} | ${
        cell(mode.input && inputLabels[String(mode.input)] ? inputLabels[String(mode.input)] : mode.input)} | ${
        cell(mode.bit_depth == null ? null : `${mode.bit_depth} bit`)}${
        mode.hdr === true ? ' / HDR' : mode.hdr === false ? ' / SDR' : ''} | ${cell(mode.conditions)}${mode.os ? `; OS: ${mode.os}` : ''} | ${mode.source_url ?? 'Not established'} |`);
    }
    out.push('');
  }
  out.push('## Specifications', '');
  for (const [key, value] of Object.entries(specs)) {
    if (key === 'capture_modes' || value == null) continue;
    out.push(`- ${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`);
  }
  out.push('', '## Prices and offers', '');
  if (!device.offers.length && !(device.indicators ?? []).length) {
    out.push('No seller offer recorded.', '');
  } else {
    for (const offer of device.offers) {
      out.push(`- ${money(offer)} ${offer.currency ?? ''} (${offer.price_type ?? 'quote'}) — ${offer.seller}, observed ${offer.checked_at ?? 'date unknown'}: ${offer.url ?? 'no link'}`);
    }
    for (const indicator of device.indicators ?? []) {
      out.push(`- Indicator [${indicator.kind}]: ${
        indicator.amount != null ? `${indicator.currency} ${indicator.amount}` : indicator.kind} — observed ${indicatorDate(indicator) ?? 'date unknown'}: ${indicator.source_url ?? 'no page found'}`);
    }
    out.push('');
  }
  for (const [title, claims] of [['HDCP evidence', device.hdcp_claims], ['Chipset evidence', device.chipset_claims]] as const) {
    out.push(`## ${title}`, '');
    if (!claims.length) out.push('No scoped evidence recorded.', '');
    else for (const claim of claims) out.push(`- [${claim.scope ?? 'scope unknown'} / ${claim.status ?? 'unclassified'}] ${claim.statement} (${claim.source_url ?? 'no source'})`);
    out.push('');
  }
  out.push('## Sources', '');
  for (const source of device.sources) out.push(`- ${source.url} (${source.kind ?? 'source'}, observed ${source.checked_at ?? 'date unknown'})`);
  out.push('', '## Notes', '');
  out.push(...(device.notes.length ? device.notes.map(note => `- ${note}`) : ['None.']), '');
  out.push(`Open in the explorer: ${SITE_URL}/#device=${device.id}`);
  out.push(`Edit on GitLab: ${gitlabEditUrl(device.id)}`, '');
  return out.join('\n');
}

/** Factual one-sentence intro for a best-preset page, generated from the active filters. */
export function presetIntro(label: string, changes: Record<string, unknown>, count: number, checkedAt: string): string {
  const parts: string[] = [];
  const text = (key: string): string | null => {
    const value = changes[key];
    return typeof value === 'string' && value ? value : null;
  };
  const resolution = text('resolution');
  if (resolution === '2160') parts.push('4K (2160p) capture');
  else if (resolution === '1440') parts.push('1440p or better capture');
  else if (resolution === '1080') parts.push('1080p or better capture');
  const fps = text('fps');
  if (fps === '61') parts.push('above 60 fps');
  else if (fps) parts.push(`at ${fps} fps or more`);
  const format = text('format');
  if (format === 'h26') parts.push('in H.264 or H.265');
  else if (format === 'h264') parts.push('in H.264');
  else if (format === 'h265') parts.push('in H.265');
  const path = text('path');
  if (path === 'usb') parts.push('over USB');
  else if (path === 'local') parts.push('to local storage');
  else if (path === 'ip') parts.push('over IP');
  else if (path === 'pcie') parts.push('over PCIe');
  const encoding = text('encoding');
  if (encoding === 'h26') parts.push('with an onboard H.264/H.265 product claim');
  else if (encoding === 'h264') parts.push('with an onboard H.264 product claim');
  else if (encoding === 'h265') parts.push('with an onboard H.265 product claim');
  const passthrough = text('passthrough');
  if (passthrough) parts.push(`with a ${passthrough} Hz or better 4K loop`);
  const loopKind = text('loopKind');
  if (loopKind === 'hdmi') parts.push('over HDMI loop-out');
  else if (loopKind === 'displayport') parts.push('over DisplayPort loop-out');
  const hdcp = text('hdcp');
  if (hdcp === 'forum') parts.push('with a forum or hands-on HDCP observation');
  else if (hdcp) parts.push(`with HDCP evidence “${hdcp}”`);
  const core = parts.length ? parts.join(', ') : 'these filter values';
  return `Devices matching the explorer preset “${label}” (${core}; ${count} of them in research checked ${checkedAt}). Conditions apply per mode; see each device page for sources.`;
}

/** Explorer filter hash for a preset, built exactly like the explorer builds it. */
export function presetHash(changes: Record<string, unknown>, defaults: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined || value === defaults[key]) continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `#${query}` : '#';
}
