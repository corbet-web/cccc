import {error} from '@sveltejs/kit';
import {categoryLabels, modeLabel, money, type Device} from '../../../model.ts';
import {catalogueCheckedAt, comparePairs, seoCatalogue} from '../../../seo.server.ts';
import {deviceUrl, peakFps, priceLine} from '../../../seo.ts';

export const prerender = true;
export const csr = false;
// Canonical URLs end in a slash; the static adapter then writes <path>/index.html.
export const trailingSlash = 'always';

export async function entries() {
  return comparePairs().map(entry => ({pair: entry.pair}));
}

function cell(value: unknown): string {
  if (value == null) return 'Not established';
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'Not established';
  return String(value);
}

export async function load({params}: {params: {pair: string}}) {
  const entry = comparePairs().find(pair => pair.pair === params.pair);
  if (!entry) throw error(404, 'Unknown comparison');
  const data = await seoCatalogue();
  const devices = [entry.a, entry.b].map(id => data.devices.find(device => device.id === id));
  if (devices.some(device => !device)) throw error(404, 'Unknown device in comparison');
  const [a, b] = devices as Device[];
  const specs = (device: Device): Record<string, unknown> => device.specs as Record<string, unknown>;
  const row = (label: string, render: (device: Device) => string): {label: string; a: string; b: string} => ({
    label, a: render(a), b: render(b),
  });
  const rows = [
    row('Category', device => categoryLabels[device.category] ?? device.category),
    row('Research status', device => device.research_status),
    row('Summary', device => device.summary ?? 'Not established'),
    row('Peak 4K capture', device => { const fps = peakFps(device); return fps == null ? 'Not established' : `${fps} fps`; }),
    row('Capture modes', device => (device.specs.capture_modes ?? []).map(mode =>
      `${modeLabel(mode)} ${mode.format ?? mode.codec ?? 'format unknown'}`).join('; ') || 'Not established'),
    ...['passthrough', 'onboard_encoding', 'encoded_host_output', 'hdr_capture', 'hdr_passthrough', 'os_support'].map(key =>
      row(key.replace(/_/g, ' '), device => cell(specs(device)[key]))),
    row('HDCP evidence', device => device.hdcp_claims.map(claim => claim.statement).join(' / ') || 'Not established'),
    row('Chipset evidence', device => (device.chipset_claims.map(claim => claim.statement ?? claim.chipset).filter(Boolean) as string[]).join(' / ') || 'Not established'),
    row('Prices and offers', device => {
      const parts = device.offers.map(offer =>
        `${offer.amount != null ? money(offer) : 'Quote'} ${offer.currency ?? ''} (${offer.price_type ?? 'quote'}, ${offer.checked_at ?? 'date unknown'})`);
      for (const indicator of device.indicators ?? []) {
        parts.push(`[${indicator.kind}] ${indicator.amount != null ? `${indicator.currency} ${indicator.amount}` : 'no amount'} (${indicator.observed_at ?? indicator.captured_at ?? 'date unknown'})`);
      }
      return parts.join('; ') || 'Not established';
    }),
    row('Sources', device => device.sources.map(source => `${source.url} (${source.checked_at ?? 'date unknown'})`).join('; ') || 'Not established'),
  ];
  return {
    pair: entry.pair,
    checkedAt: catalogueCheckedAt(data),
    devices: [a, b].map(device => ({
      id: device.id, brand: device.brand, model: device.model,
      url: deviceUrl(device.id), price: priceLine(device),
      sources: device.sources.map(source => ({url: source.url, checkedAt: source.checked_at ?? 'date unknown'})),
    })),
    rows,
  };
}
