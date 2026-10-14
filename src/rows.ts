// The view model of one result row: everything the results list shows for a device, as plain data.
// Row components draw from it, so no markup strings are built for the list.
import {hdcpLabel, modeParts, priceLines, displayStatus, type PriceLine} from './render.ts';
import {categoryLabels, text} from './model.ts';
import type {Match} from './filters.ts';
import {strings} from './strings.ts';

export interface Tag {label: string; kind: 'muted' | 'accent' | 'warning'; title?: string}
export type Loop =
  | {kind: 'rate'; hz: number; title: string; interface: string; hdr: boolean}
  | {kind: 'none'}
  | {kind: 'interface'; interface: string; unknownTitle: string}
  | {kind: 'unknown'; title: string};
export interface RowView {
  id: string; brand: string; model: string; category: string; possible: boolean;
  modes: {label: string; sub: string}[]; moreModes: string;
  loop: Loop; outputs: Tag[]; paths: string; price: PriceLine[];
  status: {label: string; className: string}; evidence: Tag[];
}
const statusClass: Record<string, string> = {documented: 'documented', partial: 'partial', unverified_lead: 'lead'};
const t = strings.results;

export function rowView(match: Match, modeActive: boolean, language = 'en'): RowView {
  const {device: d, facets: f} = match.entry;
  const modes = [...match.matchingModes].sort((a, b) => ((b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0)) || ((b.fps ?? 0) - (a.fps ?? 0)));
  const outputs: Tag[] = [
    ...(f.h264 ? [{label: 'H.264', kind: 'accent' as const}] : []), ...(f.h265 ? [{label: 'H.265', kind: 'accent' as const}] : []),
    ...(f.mjpeg ? [{label: 'MJPEG', kind: 'muted' as const}] : []), ...(f.raw ? [{label: t.raw, kind: 'muted' as const}] : []),
    ...(f.encodingPaths.includes('silicon') ? [{label: t.chipClaim, kind: 'warning' as const, title: t.chipClaimTitle}] : []),
  ];
  const iface = f.passthroughKind === 'displayport' ? t.loopDisplayPort : f.passthroughKind === 'hdmi' ? t.loopHdmi : '';
  const loop: Loop = f.passthrough4k != null ? {kind: 'rate', hz: f.passthrough4k, title: text(d.specs.passthrough), interface: iface, hdr: f.hdrPassthrough === 'claimed'}
    : f.passthroughKind === 'none' ? {kind: 'none'}
    : iface ? {kind: 'interface', interface: iface, unknownTitle: t.passthroughRateUnknown}
    : {kind: 'unknown', title: t.passthroughUnknown};
  const hdcp = hdcpLabel(match.entry);
  const hdcpTag: Tag | null = hdcp !== 'HDCP unestablished'
    ? {label: hdcp === 'Mixed HDCP claims' ? t.hdcpMixed : hdcp === 'Success claim' ? t.hdcpSuccess : t.hdcpBlocked, kind: f.hdcp.includes('mixed') ? 'warning' : f.hdcp.includes('positive') ? 'accent' : 'muted'}
    : f.hdcp.includes('forum') ? {label: t.hdcpReport, kind: 'muted'} : null;
  return {
    id: d.id, brand: d.brand, model: d.model, category: categoryLabels[d.category] ?? d.category, possible: match.possible,
    modes: modes.slice(0, 2).map(m => modeParts(m, match.entry)), moreModes: modes.length > 2 ? t.moreModes(modes.length - 2, modeActive) : '',
    loop, outputs, paths: f.encodingPaths.filter(p => p !== 'silicon').map(x => t.pathLabels[x] ?? x).join(' · '),
    price: priceLines(match.matchingOffers, language, match.matchingIndicators),
    status: {label: displayStatus[d.research_status] ?? d.research_status, className: statusClass[d.research_status] ?? 'lead'},
    evidence: [...(hdcpTag ? [hdcpTag] : []), ...(f.chipset ? [{label: t.chipset, kind: 'muted' as const}] : [])],
  };
}
