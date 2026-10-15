import {deriveFacets, type Facets} from './facets.ts';
import {type Device,type Mode,type Offer} from './model.ts';
import {type Indicator} from './indicators.ts';
export interface State {
 search:string; tier:string; category:string; brand:string; origin:string; resolution:string; fps:string;
 format:string; path:string; bitDepth:string; modeHDR:string; unknownModes:boolean;
 passthrough:string; loopKind:string; unknownLoop:boolean; matchingLoop:boolean;
 encoding:string; hdrCapture:string; hdrPassthrough:string; hdcp:string; os:string;
 uvc:boolean; vrr:boolean; chipset:boolean; chip:string; status:string; input:string;
 currency:string; priceType:string; minPrice:string; maxPrice:string; sort:string;
}
export const defaults:State={search:'',tier:'',category:'',brand:'',origin:'',resolution:'',fps:'',format:'',path:'',bitDepth:'',modeHDR:'',unknownModes:false,passthrough:'',loopKind:'',unknownLoop:false,matchingLoop:false,encoding:'',hdrCapture:'',hdrPassthrough:'',hdcp:'',os:'',uvc:false,vrr:false,chipset:false,chip:'',status:'',input:'',currency:'',priceType:'',minPrice:'',maxPrice:'',sort:'evidence'};
export interface Entry {device:Device; facets:Facets; search:string; modes:Mode[]; peak4k:number|null}
export interface Match {entry:Entry; matchingModes:Mode[]; possible:boolean; matchingOffers:Offer[]; matchingIndicators:Indicator[]}
export function prepare(devices:Device[],searchOf:(d:Device,f:Facets)=>string=d=>normalize(JSON.stringify(d))):Entry[]{return devices.map(device=>{const facets=deriveFacets(device);return {device,facets,search:searchOf(device,facets),modes:device.specs.capture_modes??[],peak4k:peak(device.specs.capture_modes??[])}})}
export function peak(modes:Mode[]):number|null {const fps=modes.filter(m=>((m.width??0)===3840||(m.width??0)===4096)&&(m.height??0)===2160).map(m=>m.fps).filter((fps):fps is number=>typeof fps==='number'&&Number.isFinite(fps)&&fps>0);return fps.length?Math.max(...fps):null}
export function normalize(s:string):string {return s.toLowerCase().replace(/h\.?26([45])/g,'h26$1').replace(/hevc/g,'h265').replace(/\bavc\b/g,'h264').replace(/\bmjpg\b/g,'mjpeg').replace(/mac\s*os/g,'macos')}
export function modePaths(m:Mode,e:Entry):string[]{
 const f=String(m.format??'').toLowerCase();const p:string[]=[];
 if(/(?:usb|uvc|ip|network|pcie).*(?:not.?established|unsupported|not.?documented|unknown)/.test(f))return ['unknown'];
 if(/\bip\b|rtsp|srt|rtmp|ndi|network/.test(f))p.push('ip');
 if(/usb|uvc/.test(f))p.push('usb');
 if(/standalone|storage|local|\bsd\b|file|mp4/.test(f))p.push('local');
 if(/pcie|pci-e/.test(f))p.push('pcie');
 if(p.length)return p;
 const codec=modeFormats(m);
 const h26=codec.includes('h264')||codec.includes('h265');
 if(e.device.category==='usb_capture'&&(!h26||e.facets.encodingPaths.includes('usb')))return ['usb'];
 if(e.device.category==='pcie_capture'&&!h26)return ['pcie'];
 if(e.device.category==='standalone_recorder'&&h26&&e.facets.encodingPaths.includes('local'))return ['local'];
 if(e.device.category==='ip_encoder'&&h26&&e.facets.encodingPaths.join(',')==='ip')return ['ip'];
 return ['unknown'];
}
export function modeFormats(m:Mode):string[]{
 const codec=normalize(String(m.codec??'')),f=normalize(String(m.format??''));
 const uncertain=(s:string)=>/not\s*(?:established|documented|supported|verified)|unsupported|software\s*compression|host\s*encoding|codec\s*undisclosed/.test(s.replace(/not(?=[a-z])/g,'not '));
 const safe=(s:string)=>!uncertain(s);
 const rateAmbiguous=/simultaneous.*(?:unknown|unspecified)|(?:per.?format|format.?specific).*(?:unknown|unspecified)|confirmation pending/.test(f);
 if(rateAmbiguous)return /^(?:raw|uncompressed)\b/.test(f)&&safe(f)?['raw']:[];
 const parts=[codec,f].filter(safe).flatMap(s=>s.split(/;|\.(?!\d)/)).filter(safe);
 const formats:string[]=[];
 for(const p of parts){
  if(/h264/.test(p)&&!/(?:no|not).*h264/.test(p))formats.push('h264');
  if(/h265/.test(p)&&!/(?:no|not).*h265/.test(p))formats.push('h265');
  if(/mjpeg|m-jpeg/.test(p)&&!/(?:no|not).*mjpeg/.test(p))formats.push('mjpeg');
  if(/\braw\b|yuy2|nv12|i420|rgb24|p010|rgb32|uyvy|yuv/.test(p)&&!/hardware\s*compressed|(?:no|not).*raw/.test(p))formats.push('raw');
  for(const name of ['nv12','yuy2','rgb24','p010','i420'])if(new RegExp(`\\b${name}\\b`).test(p))formats.push(name);
 }
 return [...new Set(formats)];
}
type Verdict='yes'|'no'|'unknown';
/** The input a mode applies to: its own input, or the device's only input. Null when not established. */
export function modeInput(m:Mode,e:Entry):string|null{return m.input??(e.facets.inputs.length===1?e.facets.inputs[0]:null)}
function testMode(m:Mode,e:Entry,s:State):Verdict{
 let unknown=false;
 const test=(known:boolean,yes:boolean)=>{if(!known)unknown=true;return !known||yes};
 if(s.resolution){
  const h=Number(s.resolution),w=h===2160?3840:h===1440?2560:1920;
  if(!test(!!m.width&&!!m.height,(m.width??0)>=w&&(m.height??0)>=h))return 'no';
 }
 if(s.fps&&!test(typeof m.fps==='number',(m.fps??0)>=Number(s.fps)))return 'no';
 if(s.format){const fs=modeFormats(m);if(!test(fs.length>0,s.format==='h26'?fs.includes('h264')||fs.includes('h265'):fs.includes(s.format)))return 'no'}
 if(s.path){const paths=modePaths(m,e);if(!test(!paths.includes('unknown'),paths.includes(s.path)))return 'no'}
 if(s.bitDepth){const depth=m.bit_depth??(String(m.format).toLowerCase()==='p010'?10:null);if(!test(depth!=null,(depth??0)>=Number(s.bitDepth)))return 'no'}
 if(s.modeHDR){const hdr=m.hdr===true?true:m.hdr===false?false:null;if(!test(hdr!=null,hdr===(s.modeHDR==='yes')))return 'no'}
 if(s.input){const input=modeInput(m,e);if(!test(input!=null,input===s.input))return 'no'}
 return unknown?'unknown':'yes';
}
export function eligibleOffers(d:Device,s:State):Offer[]{
 if(s.priceType==='list'||s.priceType==='archived')return [];
 return d.offers.filter(o=>{
 if(s.currency&&o.currency!==s.currency)return false;
 if(s.priceType==='numeric'&&o.amount==null)return false;
 if(s.priceType==='observed'&&(o.amount==null||!['fixed','from'].includes(o.price_type??'')))return false;
 if(s.priceType==='historic'&&o.price_type!=='historic')return false;
 if(s.priceType==='unverified'&&o.price_type!=='unverified')return false;
 if(s.priceType==='quote'&&o.amount!=null)return false;
 if(s.minPrice!==''&&(o.amount==null||(o.amount_max??o.amount)<Number(s.minPrice)))return false;
 if(s.maxPrice!==''&&(o.amount==null||o.amount>Number(s.maxPrice)))return false;
 return true;
})}
/** Static indicators join price constraints only when the price type names them (list or archived); otherwise they are display-only. */
export function eligibleIndicators(d:Device,s:State):Indicator[]{
 const all=d.indicators??[];
 if(s.priceType==='list'||s.priceType==='archived')return all.filter(i=>i.kind===s.priceType&&i.amount!=null&&(!s.currency||i.currency===s.currency)&&
  (s.minPrice===''||(i.amount_max??i.amount!)>=Number(s.minPrice))&&(s.maxPrice===''||i.amount!<=Number(s.maxPrice)));
 return !s.currency&&s.minPrice===''&&s.maxPrice===''&&(!s.priceType||s.priceType==='missing')?all:[];
}
export function matchEntry(e:Entry,s:State):Match|null{
 const d=e.device,f=e.facets;
 const onlyBelow4K=e.modes.length>0&&e.modes.every(m=>typeof m.width==='number'&&typeof m.height==='number'&&m.width>0&&m.height>0&&(m.width<3840||m.height<2160));
 if(s.tier==='30'&&(e.peak4k==null||e.peak4k<30||e.peak4k>=60)||s.tier==='60'&&e.peak4k!==60||s.tier==='high'&&(e.peak4k==null||e.peak4k<=60)||s.tier==='lower'&&!onlyBelow4K||s.tier==='unknown'&&(e.peak4k!=null||onlyBelow4K))return null;
 if(s.search.trim()&&!normalize(s.search).match(/"[^"]+"|\S+/g)?.every(token=>e.search.includes(token.replace(/^"|"$/g,''))))return null;
 if(s.category&&d.category!==s.category||s.brand&&d.brand!==s.brand||s.origin&&f.originGroup!==s.origin||s.status&&d.research_status!==s.status)return null;
 if(s.encoding==='h264'&&!f.h264||s.encoding==='h265'&&!f.h265||s.encoding==='h26'&&!f.h264&&!f.h265)return null;
 if(s.encoding==='silicon'&&!f.encodingPaths.includes('silicon'))return null;
 if(s.hdrCapture&&f.hdrCapture!==s.hdrCapture||s.hdrPassthrough&&f.hdrPassthrough!==s.hdrPassthrough)return null;
 if(s.hdcp&&!f.hdcp.includes(s.hdcp)||s.os&&!f.hostOS.includes(s.os)||s.uvc&&!f.uvc||s.vrr&&f.vrr!=='claimed'||s.chipset&&!f.chipset)return null;
 if(s.chip&&!f.chipsets.includes(s.chip))return null;
 if(s.loopKind&&f.passthroughKind!==s.loopKind)return null;
 let possible=false;
 if(s.input&&!f.inputs.includes(s.input)){if(f.inputs.length||!s.unknownModes)return null;possible=true}
 if(s.passthrough){if(f.passthrough4k==null){if(!s.unknownLoop)return null;possible=true}else if(f.passthrough4k<Number(s.passthrough))return null}
 const modeFilter=!!(s.resolution||s.fps||s.format||s.path||s.bitDepth||s.modeHDR);
 const tested=e.modes.map(m=>({m,v:testMode(m,e,s)}));
 const matchingModes=tested.filter(x=>x.v==='yes').map(x=>x.m);
 if(modeFilter&&!matchingModes.length){
  if(!s.unknownModes||e.modes.length&&!tested.some(x=>x.v==='unknown'))return null;
  possible=true;
 }
 if(s.matchingLoop){
  const cap=peak(modeFilter?matchingModes:e.modes);
  if(cap==null||f.passthrough4k==null){if(!s.unknownLoop)return null;possible=true}
  else if(f.passthrough4k<cap)return null;
 }
 if(s.priceType==='missing'&&d.offers.length)return null;
 const matchingOffers=eligibleOffers(d,s),matchingIndicators=eligibleIndicators(d,s);
 if((s.currency||s.minPrice!==''||s.maxPrice!==''||s.priceType&&s.priceType!=='missing')&&!matchingOffers.length&&!matchingIndicators.length)return null;
 return {entry:e,matchingModes:modeFilter?matchingModes:e.modes,possible,matchingOffers,matchingIndicators};
}
const evidenceRank:Record<string,number>={documented:0,partial:1,unverified_lead:2};
export function query(entries:Entry[],s:State):Match[]{
 const out=entries.map(e=>matchEntry(e,s)).filter((x):x is Match=>x!=null);
 const missingLast=(a:number|null,b:number|null,desc=false)=>a==null?b==null?0:1:b==null?-1:(a-b)*(desc?-1:1);
 const price=(r:Match)=>{const n=[...r.matchingOffers.filter(o=>o.amount!=null).map(o=>o.amount!),...r.matchingIndicators.filter(i=>i.amount!=null).map(i=>i.amount!)];return n.length?Math.min(...n):null};
 return out.sort((a,b)=>{
  let cmp=0;
  if(s.sort==='evidence')cmp=(evidenceRank[a.entry.device.research_status]??3)-(evidenceRank[b.entry.device.research_status]??3)||missingLast(a.entry.peak4k,b.entry.peak4k,true);
  if(s.sort==='capture')cmp=missingLast(a.entry.peak4k,b.entry.peak4k,true);
  if(s.sort==='loop')cmp=missingLast(a.entry.facets.passthrough4k,b.entry.facets.passthrough4k,true);
  if(s.sort==='price'&&s.currency)cmp=missingLast(price(a),price(b));
  if(s.sort==='encoding')cmp=Number(b.entry.facets.h264||b.entry.facets.h265)-Number(a.entry.facets.h264||a.entry.facets.h265);
  return cmp||`${a.entry.device.brand} ${a.entry.device.model}`.localeCompare(`${b.entry.device.brand} ${b.entry.device.model}`);
 });
}
