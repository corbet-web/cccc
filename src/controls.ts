import {type State,defaults} from './filters.ts';
import {categoryLabels,escaped, type Device} from './model.ts';
export interface Control {key:keyof State;label:string;options?:[string,string][];type?:'check'|'number';help?:string}
export interface Group {title:string;open?:boolean;help?:string;controls:Control[]}
const any=(items:[string,string][],label='Any'):[string,string][]=>[['',label],...items];
const tri=any([['claimed','Claimed support'],['no','Explicitly unsupported'],['unknown','Unestablished / ambiguous']]);
export function groups(devices:Device[]):Group[]{
 const brands=[...new Set(devices.map(d=>d.brand))].sort().map(x=>[x,x] as [string,string]);
 const currencies=[...new Set(devices.flatMap(d=>d.offers.map(o=>o.currency).filter((x):x is string=>!!x)))].sort().map(x=>[x,x] as [string,string]);
 return [
 {title:'Device & origin',open:true,controls:[{key:'category',label:'Device category',options:any(Object.entries(categoryLabels),'All categories')},{key:'brand',label:'Brand',options:any(brands,'All brands')},{key:'origin',label:'Origin stated in research',options:any([['china','China'],['taiwan','Taiwan'],['other','Other origin'],['unknown','Unknown / mixed origin']]),help:'Brand or supplier origin as recorded; not seller country or proof of manufacturing location.'}]},
 {title:'Capture mode',open:true,help:'These conditions must match one published mode. Unknown modes are possible leads, not confirmed matches.',controls:[
 {key:'resolution',label:'Minimum resolution',options:any([['2160','4K / 2160p'],['1440','1440p'],['1080','1080p']])},
 {key:'fps',label:'Minimum frame rate',options:any([['30','30 fps'],['60','60 fps'],['61','Above 60 fps'],['120','120 fps'],['144','144 fps'],['240','240 fps']])},
 {key:'format',label:'Mode format / codec',options:any([['h26','H.264 or H.265'],['h264','H.264 / AVC'],['h265','H.265 / HEVC'],['mjpeg','MJPEG'],['raw','Raw pixels'],['nv12','NV12'],['yuy2','YUY2'],['rgb24','RGB24'],['p010','P010'],['i420','I420']])},
 {key:'path',label:'Output path',options:any([['usb','USB to computer'],['pcie','PCIe to computer'],['ip','IP / network'],['local','Local storage']])},
 {key:'bitDepth',label:'Minimum bit depth',options:any([['8','8 bit'],['10','10 bit']])},
 {key:'modeHDR',label:'HDR in this exact mode',options:any([['yes','Explicit HDR mode'],['no','Explicit SDR mode']]),help:'Missing HDR metadata stays unknown. P010 alone is not proof of HDR.'},
 {key:'unknownModes',label:'Keep unknown mode specifications',type:'check'},
 {key:'tier',label:'Peak 4K capture tier',options:any([['30','4K30–59'],['60','4K60'],['high','4K above 60'],['lower','Known capture, below 4K'],['unknown','No published capture modes']]),help:'Peak can describe USB, PCIe, IP or local capture. Use output path to distinguish.'}]},
 {title:'Passthrough',open:true,controls:[
 {key:'passthrough',label:'Minimum 4K loop rate',options:any([['30','4K30'],['60','4K60'],['120','4K120'],['144','4K144']])},
 {key:'loopKind',label:'Loop interface',options:any([['hdmi','HDMI loop-out'],['displayport','DisplayPort loop-out'],['none','No loop-out documented'],['unknown','Loop interface unknown']])},
 {key:'matchingLoop',label:'Loop keeps up with 4K capture',type:'check'},
 {key:'unknownLoop',label:'Keep unknown loop specifications',type:'check'}]},
 {title:'Encoding, HDR & host',controls:[
 {key:'encoding',label:'Onboard encoding evidence',options:any([['h26','H.264 or H.265 product claim'],['h264','H.264 product claim'],['h265','H.265 product claim'],['silicon','Chip / platform claim only']]),help:'Separate from the capture-mode codec and output path.'},
 {key:'hdrCapture',label:'Device HDR capture',options:tri},
 {key:'hdrPassthrough',label:'HDR passthrough',options:tri},
 {key:'os',label:'Host OS mentioned',options:any([['linux','Linux'],['macos','macOS'],['windows','Windows'],['android','Android'],['ipados','iPadOS']]),help:'Host support is a device claim; individual modes and apps can have further limits.'},
 {key:'uvc',label:'Explicit UVC mention',type:'check'},
 {key:'vrr',label:'VRR support claimed',type:'check'}]},
 {title:'Evidence & chipset',controls:[
 {key:'hdcp',label:'HDCP evidence',options:any([['positive','Protected-input success claim'],['blocked','Protected capture blocked claim'],['mixed','Conflicting / mixed claims'],['forum','Forum / hands-on observation'],['unknown','Unknown / no scoped claim']]),help:'Claims preserve source, revision and recording path. This is not a verified bypass rating.'},
 {key:'chipset',label:'Chipset claim recorded',type:'check'},
 {key:'status',label:'Research completeness',options:any([['documented','Published documentation'],['partial','Partial specifications'],['unverified_lead','Catalogue / unverified lead']])}]},
 {title:'Price & offers',controls:[
 {key:'currency',label:'Native currency',options:any(currencies,'All currencies')},
 {key:'priceType',label:'Offer / price type',options:any([['numeric','Any numeric price reference'],['observed','Observed fixed / from price'],['historic','Historical price only'],['unverified','Unverified price only'],['quote','Quote / unknown-price offer'],['missing','No offer recorded']]),help:'Observed does not mean in stock. Price ranges and variant caveats are preserved.'},
 {key:'minPrice',label:'Minimum price',type:'number'},
 {key:'maxPrice',label:'Maximum price',type:'number'}]}
 ];
}
export function renderControls(groupList:Group[]):string{return groupList.map(g=>`<details class="filter-group" ${g.open?'open':''}><summary>${escaped(g.title)}</summary>${g.help?`<p class="filter-help">${escaped(g.help)}</p>`:''}<div class="filter-grid">${g.controls.map(c=>{
 if(c.type==='check')return `<label class="check"><input type="checkbox" name="${c.key}" id="f-${c.key}"><span>${escaped(c.label)}</span></label>`;
 return `<label class="field" for="f-${c.key}"><span>${escaped(c.label)}</span>${c.type==='number'?`<input type="number" min="0" step="any" inputmode="decimal" name="${c.key}" id="f-${c.key}" disabled placeholder="Select a currency">`:`<select name="${c.key}" id="f-${c.key}">${c.options!.map(([value,label])=>`<option value="${escaped(value)}">${escaped(label)}</option>`).join('')}</select>`}${c.help?`<small>${escaped(c.help)}</small>`:''}</label>`;
 }).join('')}</div></details>`).join('')}
export function controlsState(form:HTMLFormElement,search:string,sort:string):State{
 const state={...defaults,search,sort};
 for(const key of Object.keys(defaults) as (keyof State)[]){const el=form.elements.namedItem(key);if(!(el instanceof HTMLInputElement||el instanceof HTMLSelectElement))continue;
 const value=el instanceof HTMLInputElement&&el.type==='checkbox'?el.checked:el.value;
 (state as unknown as Record<string,unknown>)[key]=value;
 }
 if(!state.currency){state.minPrice='';state.maxPrice='';if(state.sort==='price')state.sort='name'}
 return state;
}
