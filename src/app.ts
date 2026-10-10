import {type Dataset,categoryLabels,escaped as esc} from './model.ts';
import {prepare,query,defaults,type State,type Match} from './filters.ts';
import {groups,renderControls,controlsState} from './controls.ts';
import {resultTable,modeTable,overview,offerCards,evidence,sources,comparison,exportCSV} from './render.ts';
const data=JSON.parse(document.getElementById('dataset')!.textContent!) as Dataset;
const entries=prepare(data.devices);
const researchDate=document.getElementById('researchDate') as HTMLTimeElement;
const recordedDate=String(data.metadata.checked_at??'');researchDate.dateTime=recordedDate;researchDate.textContent=recordedDate?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(recordedDate)):'Date unestablished';
const byId=new Map(entries.map(e=>[e.device.id,e]));
const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const form=$<HTMLFormElement>('filterForm'),search=$<HTMLInputElement>('search'),sort=$<HTMLSelectElement>('sort');
const dialog=$<HTMLDialogElement>('detailDialog');
const allGroups=groups(data.devices);
form.innerHTML=renderControls(allGroups);
const controlLabels=new Map(allGroups.flatMap(g=>g.controls).map(c=>[c.key,c]));
let state:State={...defaults},rows:Match[]=[];
const compared=new Set<string>();
let deviceId:string|null=null;
let returnFocus:HTMLElement|null=null;
let noticeTimer:ReturnType<typeof setTimeout>;
function notice(message:string){$('notice').textContent=message;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').textContent='',6000)}
const sourcesCount=new Set(data.devices.flatMap(d=>d.sources.map(s=>s.url))).size;
$('stats').textContent=`${entries.length} records · ${entries.filter(e=>e.device.offers.some(o=>o.amount!=null)).length} with price references · ${sourcesCount} sources`;
interface Preset {id:string;label:string;changes:Partial<State>}
const presets:Preset[]=[
 {id:'all',label:'All records',changes:{}},
 {id:'baseline',label:'4K60 HDMI loop',changes:{passthrough:'60',loopKind:'hdmi'}},
 {id:'4k60',label:'4K60 capture',changes:{resolution:'2160',fps:'60'}},
 {id:'high',label:'High refresh 4K',changes:{resolution:'2160',fps:'61'}},
 {id:'usb',label:'Encoded USB',changes:{path:'usb',encoding:'h26',format:'h26'}},
 {id:'local',label:'Local H.265',changes:{path:'local',format:'h265'}},
 {id:'hdcp',label:'HDCP observations',changes:{hdcp:'forum'}}
];
$('presets').innerHTML=presets.map(p=>`<button type="button" class="quick-view" data-preset="${p.id}">${esc(p.label)}</button>`).join('');
function writeControls(){
 search.value=state.search;sort.value=state.sort;
 for(const k of Object.keys(defaults) as (keyof State)[]){const el=form.elements.namedItem(k);if(!(el instanceof HTMLInputElement||el instanceof HTMLSelectElement))continue;
  if(el instanceof HTMLInputElement&&el.type==='checkbox')el.checked=Boolean(state[k]);else el.value=String(state[k]);
 }
}
function saveHash(){
 const params=new URLSearchParams();
 for(const k of Object.keys(defaults) as (keyof State)[]){if(state[k]!==defaults[k])params.set(k,String(state[k]))}
 if(compared.size)params.set('compare',[...compared].join(','));
 if(deviceId)params.set('device',deviceId);
 history.replaceState(null,'',location.pathname+location.search+(params.size?'#'+params.toString():''));
}
function restoreHash(){
 const params=new URLSearchParams(location.hash.slice(1));state={...defaults};
 for(const k of Object.keys(defaults) as (keyof State)[]){const v=params.get(k);if(v==null)continue;
  if(typeof defaults[k]==='boolean'){(state as unknown as Record<string,unknown>)[k]=v==='true';continue}
  const control=form.elements.namedItem(k);
  if(control instanceof HTMLSelectElement&&!Array.from(control.options).some(o=>o.value===v))continue;
  if(['minPrice','maxPrice'].includes(k)&&(!Number.isFinite(Number(v))||Number(v)<0))continue;
  (state as unknown as Record<string,unknown>)[k]=v;
 }
 if(!Array.from(sort.options).some(o=>o.value===state.sort))state.sort='name';
 compared.clear();for(const id of (params.get('compare')??'').split(',')){if(byId.has(id)&&compared.size<4)compared.add(id)}
 if(!state.currency){state.minPrice='';state.maxPrice='';if(state.sort==='price')state.sort='name'}
 const target=params.get('device');deviceId=target&&byId.has(target)?target:null;
 writeControls();render();
 if(deviceId)openDevice(deviceId,false);
}
function updateChips(){
 const chips:(string)[]=[];
 for(const k of Object.keys(defaults) as (keyof State)[]){if(state[k]===defaults[k]||k==='sort')continue;
  const c=controlLabels.get(k);let label=k==='search'?`Search: ${state.search}`:c?.label??k;
  if(c?.options)label+=`: ${c.options.find(o=>o[0]===state[k])?.[1]??state[k]}`;
  if(c?.type==='number')label+=`: ${state.currency} ${state[k]}`;
  chips.push(`<button class="active-chip" data-clear="${k}" aria-label="Remove ${esc(label)}">${esc(label)} <span aria-hidden="true">×</span></button>`);
 }
 $('chips').innerHTML=chips.join('');
 for(const p of presets){const expected={...defaults,...p.changes,sort:state.sort};const active=(Object.keys(defaults) as (keyof State)[]).every(k=>state[k]===expected[k]);document.querySelector(`[data-preset="${p.id}"]`)?.classList.toggle('active',active)}
}
function updateComparison(){
 $('compareBar').hidden=!compared.size;
 $('compareNames').innerHTML=[...compared].map(id=>{const d=byId.get(id)!.device;return `<span class="compare-item">${esc(d.brand)} ${esc(d.model)} <button data-remove="${esc(id)}" aria-label="Remove ${esc(`${d.brand} ${d.model}`)} from comparison">×</button></span>`}).join('');
 const b=$<HTMLButtonElement>('compareOpen');b.textContent=`Compare ${compared.size} ${compared.size===1?'device':'devices'}`;b.disabled=compared.size<2;
}
function render(){
 sort.value=state.sort;
 if(!state.currency){for(const k of ['minPrice','maxPrice']){const el=form.elements.namedItem(k) as HTMLInputElement;el.value='';el.disabled=true}}
 else for(const k of ['minPrice','maxPrice'])(form.elements.namedItem(k) as HTMLInputElement).disabled=false;
 const priceOption=sort.querySelector<HTMLOptionElement>('option[value="price"]')!;priceOption.disabled=!state.currency;priceOption.textContent=state.currency?`Price: low to high (${state.currency})`:'Price: choose a currency';
 rows=query(entries,state);
 const possible=rows.filter(r=>r.possible).length;
 $('resultCount').textContent=`${rows.length} of ${entries.length} records${possible?` · ${possible} possible leads`:''}`;
 $('results').innerHTML=resultTable(rows,compared,!!(state.resolution||state.fps||state.format||state.path||state.bitDepth||state.modeHDR));
 $('results').hidden=!rows.length;$('empty').hidden=!!rows.length;
 $<HTMLButtonElement>('export').disabled=!rows.length;
 updateChips();updateComparison();saveHash();
}
function read(){state=controlsState(form,search.value,sort.value);render()}
form.addEventListener('submit',e=>e.preventDefault());
form.addEventListener('input',read);form.addEventListener('change',read);
let searchTimer:ReturnType<typeof setTimeout>;
search.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(read,120)});
sort.addEventListener('change',read);
function reset(){state={...defaults};writeControls();render();notice('Filters cleared. All records are visible.')}
$('reset').addEventListener('click',reset);
document.addEventListener('click',e=>{
 const target=(e.target as HTMLElement).closest<HTMLElement>('[data-preset],[data-clear],[data-device],[data-remove],[data-reset]');if(!target)return;
 if(target.hasAttribute('data-reset'))reset();
 if(target.dataset.preset){const p=presets.find(p=>p.id===target.dataset.preset)!;state={...defaults,...p.changes};writeControls();render()}
 if(target.dataset.clear){const key=target.dataset.clear as keyof State;(state as unknown as Record<string,unknown>)[key]=defaults[key];if(key==='currency'){state.minPrice='';state.maxPrice='';if(state.sort==='price')state.sort='name'}writeControls();render()}
 if(target.dataset.device)openDevice(target.dataset.device);
 if(target.dataset.remove){compared.delete(target.dataset.remove);render()}
});
$('results').addEventListener('change',e=>{const input=e.target as HTMLInputElement;const id=input.dataset.compare;if(!id)return;
 if(input.checked){if(compared.size>=4){input.checked=false;notice('Compare up to four devices at a time. Remove one to add another.');return}compared.add(id)}else compared.delete(id);
 updateComparison();saveHash();
});
$('compareClear').addEventListener('click',()=>{compared.clear();render()});
$('compareOpen').addEventListener('click',()=>{
 returnFocus=$('compareOpen');deviceId=null;$('modalTitle').textContent='Compare capture hardware';$('modalTabs').innerHTML='';$('modalTabs').hidden=true;$('modalContent').setAttribute('role','region');$('modalContent').setAttribute('aria-labelledby','modalTitle');$('modalContent').innerHTML=comparison([...compared].map(id=>byId.get(id)!));showDialog();
});
function showDialog(){if(!dialog.open)dialog.showModal();$('modalContent').scrollTop=0;$('modalClose').focus()}
function openDevice(id:string,save=true){
 const entry=byId.get(id);if(!entry)return;
 $('modalTabs').hidden=false;$('modalContent').setAttribute('role','tabpanel');
 returnFocus=document.activeElement as HTMLElement;deviceId=id;
 $('modalTitle').textContent=`${entry.device.brand} ${entry.device.model}`;
 const tabs:[string,string,()=>string][]=[['overview','Overview',()=>overview(entry)],['modes',`Capture modes (${entry.modes.length})`,()=>modeTable(entry)],['offers',`Offers (${entry.device.offers.length})`,()=>offerCards(entry)],['evidence','HDCP & chipset',()=>evidence(entry)],['sources',`Sources (${entry.device.sources.length})`,()=>sources(entry)]];
 const choose=(key:string,focus=false)=>{
  const tab=tabs.find(t=>t[0]===key)!;
  $('modalContent').innerHTML=tab[2]();$('modalContent').scrollTop=0;
  for(const button of $('modalTabs').querySelectorAll<HTMLButtonElement>('button')){const selected=button.dataset.tab===key;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;if(selected&&focus)button.focus()}
  $('modalContent').setAttribute('aria-labelledby',`tab-${key}`);
 };
 $('modalTabs').innerHTML=tabs.map(([key,label])=>`<button type="button" role="tab" id="tab-${key}" aria-controls="modalContent" data-tab="${key}">${esc(label)}</button>`).join('');
 $('modalTabs').onclick=e=>{const b=(e.target as HTMLElement).closest<HTMLElement>('[data-tab]');if(b)choose(b.dataset.tab!)};
 $('modalTabs').onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const current=tabs.findIndex(t=>`tab-${t[0]}`===(document.activeElement as HTMLElement).id);const i=e.key==='Home'?0:e.key==='End'?tabs.length-1:(current+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;choose(tabs[i][0],true)};
 choose('overview');showDialog();if(save)saveHash();
}
$('modalClose').addEventListener('click',()=>dialog.close());
dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
dialog.addEventListener('close',()=>{if(dialog.open)return;deviceId=null;saveHash();if(returnFocus?.isConnected)returnFocus.focus()});
$('toggleFilters').addEventListener('click',()=>{const open=document.body.classList.toggle('filters-open');$('toggleFilters').setAttribute('aria-expanded',String(open));if(open){$('filterPanel').scrollIntoView({block:'start'});(form.elements.namedItem('category') as HTMLElement).focus()}else $('toggleFilters').focus()});
$('export').addEventListener('click',()=>{
 const blob=new Blob([exportCSV(rows)],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='cptr-filtered.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notice(`Exported ${rows.length} records with matching modes and offers.`);
});
document.querySelector('.skip-link')?.addEventListener('click',e=>{e.preventDefault();$('results').focus();$('results').scrollIntoView({block:'start'})});
window.addEventListener('hashchange',()=>{if(dialog.open)dialog.close();restoreHash()});
restoreHash();
