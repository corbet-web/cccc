import type {Indicator} from './indicators.ts';
export interface Mode {
  width?: number|null; height?: number|null; fps?: number|null; format?: string|null; codec?: string|null;
  bit_depth?: number|null; hdr?: boolean|null; os?: string|null; conditions?: string|null; input?: string|null; source_url?: string; evidence_type?: string;
  [key: string]: unknown;
}
export interface Offer {
  seller: string; amount?: number|null; amount_max?: number|null; currency?: string;
  price_type?: string; stock?: string; url?: string; checked_at?: string;
  notes?: string; moq?: unknown; tax?: string; shipping?: string; seller_country?: string;
}
export interface Claim {
  [key:string]:unknown;
  statement: string; scope?: string; status?: string; evidence_type?: string; source_url?: string;
}
export interface Source {url: string; title?: string; kind?: string; checked_at?: string; notes?: string}
export interface Device {
  [key:string]:unknown;
  id: string; brand: string; model: string; category: string; origin?: string;
  manufacturer_url?: string; summary?: string; specs: Record<string,unknown> & {capture_modes?: Mode[]};
  offers: Offer[]; /** Static price indicators merged in by the build; see src/indicators.ts. */ indicators?: Indicator[]; sources: Source[]; notes: string[]; hdcp_claims: Claim[];
  chipset_claims: Claim[]; research_status: string;
}
export interface Dataset {metadata: Record<string,unknown>; devices: Device[]; suppliers: unknown[]; search_log: unknown[]}
export const categoryLabels: Record<string,string> = {
  usb_capture:'USB capture',pcie_capture:'PCIe capture',ip_encoder:'IP encoder',
  standalone_recorder:'Standalone recorder',reference_platform:'Reference / OEM',hdmi_processor:'HDMI processor',
  thunderbolt_capture:'Thunderbolt / FireWire capture',ip_decoder:'IP decoder',converter:'Signal converter',
  distribution:'Distribution amplifier / splitter',extender:'Extender / KVM',other:'Other'
};
/** Video input interfaces, used by specs.input_interfaces and a mode's input. */
export const inputLabels: Record<string,string> = {
  hdmi:'HDMI',sdi:'SDI',displayport:'DisplayPort',dvi:'DVI',vga:'VGA',analog:'Analog (composite / S-Video / component)',ip:'Network (IP)'
};
export function text(v: unknown): string {
  return v == null ? 'Not established' : typeof v === 'string' ? v : JSON.stringify(v);
}
export function escaped(v: unknown): string {
  return text(v).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
}
export function external(url: unknown, label: unknown): string {
  return typeof url==='string' && /^https?:\/\//.test(url)
    ? `<a href="${escaped(url)}" target="_blank" rel="noopener noreferrer">${escaped(label)} ↗</a>` : escaped(label);
}
export function money(o: Offer, locale = 'en'): string {
  if(o.amount==null) return 'Quote / price unknown';
  const format=(n:number)=>new Intl.NumberFormat(locale,{maximumFractionDigits:2,minimumFractionDigits:n%1?2:0}).format(n);
  return `${o.currency??'?'} ${format(o.amount)}${o.amount_max==null?'':`–${format(o.amount_max)}`}`;
}
export function modeLabel(m: Mode): string {
  const res=m.width && m.height ? (m.width>=7680&&m.height>=4320?'8K':m.width>=3840&&m.height===2160?'4K':m.height===1440?'1440p':m.height===1080?'1080p':`${m.width}×${m.height}`) : 'Resolution unknown';
  return `${res}${m.fps?` ${m.fps} fps`:''}`;
}
