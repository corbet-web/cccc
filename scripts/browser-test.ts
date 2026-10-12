import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {loadCatalogue} from '../src/core/load.ts';
const catalogue=(await loadCatalogue('data')).data;
const total=catalogue.devices.length,ezcap401Modes=catalogue.devices.find(d=>d.id==='ezcap-401')!.specs.capture_modes!.length;
const endpoint=process.env.CCCC_CDP??'http://127.0.0.1:9340';
const pageURL=process.env.CCCC_PREVIEW??'http://127.0.0.1:4173';
const target=await (await fetch(endpoint+'/json/new?'+encodeURIComponent('about:blank'),{method:'PUT'})).json();
const ws=new WebSocket(target.webSocketDebuggerUrl.replace('127.0.0.1:9335',new URL(endpoint).host));
await new Promise<void>((resolve,reject)=>{ws.onopen=()=>resolve();ws.onerror=reject});
let loaded:(()=>void)|undefined;
let seq=0;const pending=new Map<number,{resolve:(r:any)=>void;reject:(r:any)=>void;timer:ReturnType<typeof setTimeout>}>();
const errors:unknown[]=[];
ws.onmessage=message=>{const m=JSON.parse(String(message.data));if(m.method==='Page.loadEventFired')loaded?.();if(m.method==='Runtime.exceptionThrown')errors.push(m.params);if(m.id&&pending.has(m.id)){const p=pending.get(m.id)!;clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result)}};
const call=(method:string,params:Record<string,unknown>={})=>new Promise<any>((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new Error(`CDP timeout ${method}`))},15000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))});
const evaluate=async(expression:string)=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value};
async function dimensions(width:number,height:number){await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<700});await evaluate('new Promise(r=>setTimeout(r,150))')}
async function shot(name:string){const r=await call('Page.captureScreenshot',{format:'png'});await writeFile(`.qa/${name}.png`,Buffer.from(r.data,'base64'))}
const settle=()=>evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
const click=async(selector:string)=>{
 const point=await evaluate(`(async()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error('Missing '+${JSON.stringify(selector)});el.scrollIntoView({block:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const rect=el.getBoundingClientRect();const x=rect.x+rect.width/2,y=rect.y+rect.height/2;const hit=document.elementFromPoint(x,y);if(!el.contains(hit))throw new Error('Pointer blocked by '+hit?.outerHTML.slice(0,160));return {x,y}})()`);
 await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});await settle();
};
const set=async(values:Record<string,string|boolean>)=>{
 await evaluate(`(()=>{const form=document.getElementById('filterForm');for(const [k,v] of Object.entries(${JSON.stringify(values)})){
  const el=form.elements.namedItem(k);if(!el)throw new Error('Missing filter '+k);
  if(el.tagName==='SELECT'&&![...el.options].some(option=>option.value===String(v)))throw new Error('Invalid option '+k+'='+v);
  if(el.type==='checkbox')el.checked=v;else el.value=v;
  el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('input',{bubbles:true}));
 }})()`);
 await settle();
 const result=await evaluate(`({ids:[...document.querySelectorAll('#results tr[data-id]')].map(x=>x.dataset.id),state:Object.fromEntries(new URLSearchParams(location.hash.slice(1)))})`);
 for(const [key,value] of Object.entries(values)){
  const expected=value===false||value===''?undefined:String(value);
  assert.equal(result.state[key],expected,`Filter ${key} did not update reactive URL state; check hydration and preview assets.`);
 }
 return result.ids;
};
const reset=()=>click('button.brand');
const waitFor=(expression:string,message:string)=>evaluate(`new Promise((resolve,reject)=>{let n=0;const check=()=>(${expression})?resolve(true):++n>200?reject(new Error(${JSON.stringify(message)})):setTimeout(check,25);check()})`);
const resources=()=>evaluate('performance.getEntriesByType("resource").map(e=>new URL(e.name).pathname)') as Promise<string[]>;
let originalPreferences: string | null | undefined;
try{
 await mkdir('.qa',{recursive:true});await call('Runtime.enable');await call('Page.enable');await call('Page.bringToFront');
 const navigation=new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Navigation timeout')),15000);loaded=()=>{clearTimeout(timeout);resolve()}});
 await call('Page.navigate',{url:pageURL});await navigation;loaded=undefined;
 await evaluate('new Promise((resolve,reject)=>{let n=0;const check=()=>document.title.includes("cccc")&&document.querySelector("#results tr[data-id]")?resolve(true):++n>200?reject(new Error("Load timeout")):setTimeout(check,50);check()})');
 await evaluate('new Promise(r=>setTimeout(r,700))'); await dimensions(1440,1000);
 // First visit: small shell, then manifest and index; no full snapshot or per-device file until needed.
 const shell=await evaluate('fetch("/").then(r=>r.text()).then(t=>t.length)');assert(shell<100_000,`HTML shell is ${shell} bytes`);
 const first=await resources();
 assert(first.includes('/api/v1/manifest.json')&&first.some(path=>/^\/api\/v1\/index\/[0-9a-f]{64}\.json$/.test(path)),'manifest and index are fetched on mount');
 assert(!first.some(path=>path.startsWith('/api/v1/snapshots/')||path.startsWith('/api/v1/devices/')||path==='/devices.json'),'no full snapshot or device file on first visit');
 originalPreferences=await evaluate('localStorage.getItem("cccc.preferences.v1")');
 await evaluate('document.getElementById("countryPreference").value="CH";document.getElementById("countryPreference").dispatchEvent(new Event("change",{bubbles:true}));document.getElementById("languagePreference").value="de-DE";document.getElementById("languagePreference").dispatchEvent(new Event("change",{bubbles:true}))');await settle();
 assert.deepEqual(await evaluate('JSON.parse(localStorage.getItem("cccc.preferences.v1"))'),{version:1,country:'CH',language:'de-DE'});
 assert(await evaluate('document.getElementById("localeHelp").textContent.includes("Schweiz")&&document.getElementById("localeHelp").textContent.includes("de-DE")'));
 await evaluate('document.getElementById("countryPreference").value="all";document.getElementById("countryPreference").dispatchEvent(new Event("change",{bubbles:true}))');await settle();
 assert.equal(await evaluate('document.getElementById("languagePreference").value'),'de-DE');
 assert(await evaluate('document.getElementById("localeHelp").textContent.includes("all markets")'));
 assert.equal(await evaluate('document.querySelectorAll("#results tr[data-id]").length'),total);
 assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));
 await shot('desktop');
 assert((await set({resolution:'2160',fps:'120',format:'mjpeg'})).includes('ezcap-401'));
 assert(!(await set({format:'raw'})).includes('ezcap-401'));
 await reset();assert((await set({resolution:'2160',fps:'60',format:'h265',path:'local'})).includes('cloneralliance-uhd-halo'));
 assert(!(await set({path:'usb'})).includes('cloneralliance-uhd-halo'));assert((await set({path:'usb'})).includes('yuan-sc6g0-hdmi'));
 await shot('encoded-usb');await reset();
 await click('[data-device="ezcap-401"]');
 assert(await evaluate('document.getElementById("detailDialog").open&&document.getElementById("modalTitle").textContent.includes("401")'));
 await waitFor('document.getElementById("tab-modes")','Device details did not load');
 assert((await resources()).some(path=>/^\/api\/v1\/devices\/[0-9a-f]+\/ezcap-401\.json$/.test(path)),'device file fetched on demand');
 await click('#tab-modes');assert.equal(await evaluate('document.querySelectorAll("#modalContent tbody tr").length'),ezcap401Modes);
 await shot('device-modes');
 await evaluate('location.hash="device=ezcap-406"');
 await evaluate('new Promise((resolve,reject)=>{let n=0;const check=()=>document.getElementById("detailDialog").open&&document.getElementById("modalTitle").textContent.includes("406")?resolve(true):++n>100?reject(new Error("Modal hash navigation failed")):setTimeout(check,20);check()})');
 await waitFor('document.getElementById("tab-modes")','Deep-linked details did not load');
 assert((await evaluate('location.hash')).includes('device=ezcap-406'));await click('#modalClose');
 await click('tr[data-id="ezcap-401"] td:nth-child(2)');
 assert(await evaluate('document.getElementById("detailDialog").open&&document.getElementById("modalTitle").textContent.includes("401")'));await click('#modalClose');
 for(const id of ['ezcap-401','cloneralliance-uhd-halo','yuan-sc6g0-hdmi'])await click(`[data-compare="${id}"]`);
 await click('#compareOpen');await waitFor('document.querySelector(".compare-table")','Comparison did not load');
 assert.equal(await evaluate('document.querySelectorAll(".compare-table thead th").length'),4);assert.equal(await evaluate('document.getElementById("modalContent").getAttribute("aria-labelledby")'), 'modalTitle');await shot('comparison');await click('#modalClose');
 await set({category:'hdmi_processor'});assert.equal(await evaluate('document.querySelectorAll("#compareNames .compare-item").length'),3);
 await reset();await dimensions(375,812);
 assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));
 await shot('mobile');await click('#toggleFilters');assert(await evaluate('getComputedStyle(document.getElementById("filterPanel")).display!=="none"'));
 assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));await shot('mobile-filters');
 await click('#toggleFilters');await click('[data-device="ezcap-401"]');await waitFor('document.getElementById("tab-modes")','Mobile details did not load');
 assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));await shot('mobile-detail');
 await click('#modalClose');
 await dimensions(320,740);assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));
 await reset();await set({resolution:'2160',fps:'120'});
 const savedHash=await evaluate('location.hash');await evaluate('document.querySelector(".skip-link").click()');assert.equal(await evaluate('location.hash'),savedHash);
 await click('[data-device="ezcap-401"]');await waitFor('document.getElementById("tab-modes")','Details did not load');
 assert((await evaluate('location.hash')).includes('device=ezcap-401'));
 const reloaded=new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Reload timeout')),15000);loaded=()=>{clearTimeout(timeout);resolve()}});
 await call('Page.reload');await reloaded;loaded=undefined;
 await evaluate('new Promise((resolve,reject)=>{let n=0;const check=()=>document.querySelector("#detailDialog")?.open?resolve(true):++n>100?reject(new Error("Deep link reload failed")):setTimeout(check,50);check()})');
 await waitFor('document.getElementById("tab-modes")','Deep-linked details did not load after reload');
 assert.equal(await evaluate('document.getElementById("countryPreference").value'),'all');
 assert.equal(await evaluate('document.getElementById("languagePreference").value'),'de-DE');
 assert((await evaluate('location.hash')).includes('device=ezcap-401'));await click('#modalClose');
 // A failed detail request shows an error with a retry; the retry loads the record.
 await reset();await call('Network.enable');await call('Network.setBlockedURLs',{urls:['*/api/v1/devices/*']});
 await click('[data-device="ezcap-364"]');await waitFor('document.querySelector("#modalContent [role=alert]")','Detail load error was not shown');
 assert(await evaluate('document.getElementById("modalTitle").textContent.includes("364")'));
 await call('Network.setBlockedURLs',{urls:[]});await click('#modalContent button');await waitFor('document.getElementById("tab-modes")','Retry did not load details');
 assert(await evaluate('!document.querySelector("#modalContent [role=alert]")'));await click('#modalClose');
 await reset();await set({currency:'USD',maxPrice:'40'});assert(await evaluate('!document.getElementById("f-maxPrice").disabled'));
 await evaluate('document.getElementById("sort").value="price";document.getElementById("sort").dispatchEvent(new Event("change",{bubbles:true}))');
 await set({currency:''});assert(await evaluate('document.getElementById("f-maxPrice").disabled&&document.getElementById("f-maxPrice").value===""&&document.getElementById("sort").value==="evidence"'));
 await reset();await set({resolution:'2160',fps:'240',format:'rgb24'});assert(await evaluate('!document.getElementById("empty").hidden'));
 await click('[data-reset]');assert.equal(await evaluate('document.querySelectorAll("#results tr[data-id]").length'),total);
 // The full snapshot is for the chat only and loads when the chat opens.
 assert(!(await resources()).some(path=>path.startsWith('/api/v1/snapshots/')),'full snapshot was fetched before the chat opened');
 await click('.ccht-dock-tab');await waitFor('performance.getEntriesByType("resource").some(e=>new URL(e.name).pathname.startsWith("/api/v1/snapshots/"))','Chat did not load the full snapshot');
 assert.deepEqual(errors,[]);
 console.log('Browser checks passed: lazy index/detail/snapshot loading, detail error retry, filters, details, comparison, reset, price controls, independent country/language persistence, 1440/375/320px layouts; no runtime exceptions.');
}finally{if(originalPreferences!==undefined){try{await evaluate(originalPreferences===null?'localStorage.removeItem("cccc.preferences.v1")':`localStorage.setItem("cccc.preferences.v1",${JSON.stringify(originalPreferences)})`)}catch{/* Target may already be unavailable. */}}ws.close();await fetch(endpoint+'/json/close/'+target.id)}
