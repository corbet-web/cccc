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
let fulfillPrices:string|null=null;
/** A stub provider for the chat: the free Pollinations endpoints answer from this fixture instead of the Internet. */
let chatStub=false;
const stubAnswer='Fixture answer: the card records 4K60.';
const stubFor=(url:string):{type:string;body:string}|null=>{
 if(fulfillPrices!==null&&url.includes('/api/v1/prices'))return {type:'application/json',body:fulfillPrices};
 if(!chatStub)return null;
 if(url==='https://text.pollinations.ai/models')return {type:'application/json',body:JSON.stringify([{name:'openai/gpt-oss-20b',description:'GPT-OSS 20B',tier:'anonymous',tools:true}])};
 if(url.startsWith('https://text.pollinations.ai/openai')){
  const chunk=(delta:unknown,finish_reason:string|null=null)=>'data: '+JSON.stringify({id:'fixture',model:'openai/gpt-oss-20b',created:1,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]})+'\n\n';
  return {type:'text/event-stream',body:chunk({content:stubAnswer})+chunk({},'stop')+'data: [DONE]\n\n'};
 }
 return null;
};
ws.onmessage=message=>{const m=JSON.parse(String(message.data));if(m.method==='Page.loadEventFired')loaded?.();if(m.method==='Fetch.requestPaused'){const stub=m.params.request.method==='OPTIONS'&&chatStub?{type:'text/plain',body:''}:stubFor(m.params.request.url);const params:Record<string,unknown>=stub===null?{requestId:m.params.requestId}:{requestId:m.params.requestId,responseCode:200,responseHeaders:[{name:'content-type',value:stub.type},{name:'access-control-allow-origin',value:'*'},{name:'access-control-allow-headers',value:'*'},{name:'access-control-allow-methods',value:'GET,POST,OPTIONS'}],body:Buffer.from(stub.body).toString('base64')};ws.send(JSON.stringify({id:++seq,method:stub===null?'Fetch.continueRequest':'Fetch.fulfillRequest',params}))}if(m.method==='Runtime.exceptionThrown')errors.push(m.params);if(m.id&&pending.has(m.id)){const p=pending.get(m.id)!;clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result)}};
const call=(method:string,params:Record<string,unknown>={})=>new Promise<any>((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new Error(`CDP timeout ${method}`))},90000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))});
const evaluate=async(expression:string)=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value};
async function dimensions(width:number,height:number){await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<700});await evaluate('new Promise(r=>setTimeout(r,150))')}
async function shot(name:string){const r=await call('Page.captureScreenshot',{format:'png'});await writeFile(`.qa/${name}.png`,Buffer.from(r.data,'base64'))}
const settle=()=>evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
const click=async(selector:string)=>{
 const point=await evaluate(`(async()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error('Missing '+${JSON.stringify(selector)});el.scrollIntoView({block:'center'});await new Promise(r=>setTimeout(r,260));const rect=el.getBoundingClientRect();const x=rect.x+rect.width/2,y=rect.y+rect.height/2;const hit=document.elementFromPoint(x,y);if(!el.contains(hit))throw new Error('Pointer blocked by '+hit?.outerHTML.slice(0,160));return {x,y}})()`);
 await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});await settle();
};
// The list is virtual: only rows near the viewport exist. `idle` waits for the worker's answer to the last change.
const idle=()=>evaluate(`new Promise((resolve,reject)=>{let n=0;const check=()=>document.getElementById('results').getAttribute('aria-busy')==='false'?resolve(true):++n>400?reject(new Error('The result list stayed busy')):setTimeout(check,25);setTimeout(check,40)})`);
/** Every id of the current result list, read by scrolling the virtual list from top to bottom (use on short lists). */
const collect=()=>evaluate(`(async()=>{
 const ids=new Set(),frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
 const rows=Number(document.querySelector('[role=table]').getAttribute('aria-rowcount'))-1;
 scrollTo(0,document.querySelector('[role=table]').getBoundingClientRect().top+scrollY-80);await frame();
 for(let step=0;step<400;step++){
  for(const row of document.querySelectorAll('#results [role=row][data-id]'))ids.add(row.dataset.id);
  if(ids.size>=rows)break;
  const before=scrollY;scrollBy(0,Math.max(200,innerHeight*0.6));await new Promise(r=>setTimeout(r,60));await frame();
  if(scrollY===before)break;
 }
 scrollTo(0,0);await frame();return [...ids];
})()`) as Promise<string[]>;
const set=async(values:Record<string,string|boolean>)=>{
 await evaluate(`(()=>{const form=document.getElementById('filterForm');for(const [k,v] of Object.entries(${JSON.stringify(values)})){
  const el=form.elements.namedItem(k);if(!el)throw new Error('Missing filter '+k);
  if(el.tagName==='SELECT'&&![...el.options].some(option=>option.value===String(v)))throw new Error('Invalid option '+k+'='+v);
  if(el.type==='checkbox')el.checked=v;else el.value=v;
  el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('input',{bubbles:true}));
 }})()`);
 await settle();await idle();
 // The address follows typing after a short pause, so wait until it has caught up with the change.
 const hashState=()=>evaluate('Object.fromEntries(new URLSearchParams(location.hash.slice(1)))') as Promise<Record<string,string>>;
 const matches=(state:Record<string,string>)=>Object.entries(values).every(([key,value])=>state[key]===(value===false||value===''?undefined:String(value)));
 for(let wait=0;wait<40&&!matches(await hashState());wait++)await evaluate('new Promise(r=>setTimeout(r,25))');
 const state=await hashState();
 for(const [key,value] of Object.entries(values)){
  const expected=value===false||value===''?undefined:String(value);
  assert.equal(state[key],expected,`Filter ${key} did not update reactive URL state; check hydration and preview assets.`);
 }
 return collect();
};
/** Types into the search box; the list answers after the debounce. */
const search=async(term:string)=>{
 await evaluate(`(()=>{const el=document.getElementById('search');el.focus();el.value=${JSON.stringify(term)};el.dispatchEvent(new Event('input',{bubbles:true}))})()`);
 await evaluate('new Promise(r=>setTimeout(r,200))');await settle();await idle();
};
const reset=async()=>{await click('button.brand');await idle()};
const waitFor=(expression:string,message:string)=>evaluate(`new Promise((resolve,reject)=>{let n=0;const check=()=>(${expression})?resolve(true):++n>200?reject(new Error(${JSON.stringify(message)})):setTimeout(check,25);check()})`);
const resources=()=>evaluate('performance.getEntriesByType("resource").map(e=>new URL(e.name).pathname)') as Promise<string[]>;
let originalPreferences: string | null | undefined;
try{
 await mkdir('.qa',{recursive:true});await call('Runtime.enable');await call('Page.enable');await call('Page.bringToFront');
 const navigation=new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Navigation timeout')),15000);loaded=()=>{clearTimeout(timeout);resolve()}});
 await call('Page.navigate',{url:pageURL});await navigation;loaded=undefined;
 await evaluate('new Promise((resolve,reject)=>{let n=0;const check=()=>document.title.includes("cccc")&&document.querySelector("#results [role=row][data-id]")&&/\\d+ of \\d+ records/.test(document.getElementById("resultCount").textContent)?resolve(true):++n>400?reject(new Error("Load timeout")):setTimeout(check,50);check()})');
 await evaluate('new Promise(r=>setTimeout(r,700))'); await dimensions(1440,1000);
 // First visit: small shell, then manifest and index; no full snapshot or per-device file until needed.
 const shell=await evaluate('fetch("/").then(r=>r.text()).then(t=>t.length)');assert(shell<160_000,`HTML shell is ${shell} bytes`);
 // The first rows are in the prerendered HTML itself, before any script runs.
 const prerendered=await evaluate('fetch("/").then(r=>r.text()).then(t=>(t.match(/role="row" data-id=/g)??[]).length)');assert(prerendered>=24,`only ${prerendered} prerendered rows`);
 const first=await resources();
 assert(first.includes('/api/v1/manifest.json')&&first.some(path=>/^\/api\/v1\/index\/[0-9a-f]{64}\.json$/.test(path)),'manifest and index are fetched on mount');
 assert(!first.some(path=>path.startsWith('/api/v1/snapshots/')||path.startsWith('/api/v1/devices/')||path==='/devices.json'),'no full snapshot or device file on first visit');
 assert(!first.includes('/api/v1/location'),'the market is resolved without an edge call');
 assert(first.some(path=>/\/workers\/query\.worker-.*\.js$/.test(path))||await evaluate('typeof Worker==="function"'),'the query worker is available');
 originalPreferences=await evaluate('localStorage.getItem("cccc.preferences.v1")');
 await evaluate('document.getElementById("countryPreference").value="CH";document.getElementById("countryPreference").dispatchEvent(new Event("change",{bubbles:true}));document.getElementById("languagePreference").value="de-DE";document.getElementById("languagePreference").dispatchEvent(new Event("change",{bubbles:true}))');await settle();
 assert.deepEqual(await evaluate('JSON.parse(localStorage.getItem("cccc.preferences.v1"))'),{version:1,country:'CH',language:'de-DE'});
 assert(await evaluate('document.getElementById("localeHelp").textContent.includes("Schweiz")&&document.getElementById("localeHelp").textContent.includes("de-DE")'));
 await evaluate('document.getElementById("countryPreference").value="all";document.getElementById("countryPreference").dispatchEvent(new Event("change",{bubbles:true}))');await settle();
 assert.equal(await evaluate('document.getElementById("languagePreference").value'),'de-DE');
 assert(await evaluate('document.getElementById("localeHelp").textContent.includes("all markets")'));
 assert.equal(await evaluate('document.querySelector("[role=table]").getAttribute("aria-rowcount")'),String(total+1));
 assert.equal(await evaluate('document.getElementById("resultCount").textContent'),`${total} of ${total} records`);
 // Virtual list: a handful of rows and well under the 3,000-node budget, with row semantics and indexes intact.
 const mounted=await evaluate('document.querySelectorAll("#results [role=row][data-id]").length');assert(mounted>0&&mounted<60,`${mounted} rows mounted`);
 assert((await evaluate('document.getElementsByTagName("*").length'))<3000,'DOM node budget');
 assert.equal(await evaluate('document.querySelectorAll("[role=table] [role=columnheader]").length'),7);
 assert.deepEqual(await evaluate('[...document.querySelectorAll("#results [role=row][data-id]")].map(r=>Number(r.getAttribute("aria-rowindex"))).slice(0,3)'),[2,3,4]);
 assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));
 await shot('desktop');
 assert(await evaluate('[...document.getElementById("f-chip").options].some(option=>option.value==="MacroSilicon MS2130")'));
 const chipRows=await set({chip:'MacroSilicon MS2130'});
 assert(chipRows.includes('hagibis-uhc07p')&&!chipRows.includes('ezcap-401'));
 assert(await evaluate('document.querySelector("[data-clear=chip]").textContent.includes("MacroSilicon MS2130")'));
 await shot('chip-filter');
 const chipHash=await evaluate('location.hash');
 await click('[data-clear="chip"]');await idle();
 assert.equal(await evaluate('document.getElementById("resultCount").textContent'),`${total} of ${total} records`);
 await evaluate(`location.hash=${JSON.stringify(chipHash)}`);
 await waitFor('document.getElementById("f-chip").value==="MacroSilicon MS2130"','Chip filter link failed');await idle();
 assert.deepEqual(await collect(),chipRows);
 await reset();assert.equal(await evaluate('document.getElementById("f-chip").value'),'');
 const high=await set({resolution:'2160',fps:'120',format:'mjpeg'});assert(high.includes('ezcap-401')&&high.length<total);
 assert.equal(await evaluate('document.querySelector("[role=table]").getAttribute("aria-rowcount")'),String(high.length+1));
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
 await click('[role=row][data-id="ezcap-401"] .device-cell');
 assert(await evaluate('document.getElementById("detailDialog").open&&document.getElementById("modalTitle").textContent.includes("401")'));await click('#modalClose');
 // Rows far down the list are not in the DOM: find each by search, tick it, and the selection survives the next search.
 for(const id of ['ezcap-401','cloneralliance-uhd-halo','yuan-sc6g0-hdmi']){await search(id);await click(`[data-compare="${id}"]`);}
 await search('');
 await click('#compareOpen');await waitFor('document.querySelector(".compare-table")','Comparison did not load');
 assert.equal(await evaluate('document.querySelectorAll(".compare-table thead th").length'),4);assert.equal(await evaluate('document.getElementById("modalContent").getAttribute("aria-labelledby")'), 'modalTitle');await shot('comparison');await click('#modalClose');
 await set({category:'hdmi_processor'});assert.equal(await evaluate('document.querySelectorAll("#compareNames .compare-item").length'),3);
 await reset();await dimensions(375,812);
 assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));
 await shot('mobile');await click('#toggleFilters');assert(await evaluate('getComputedStyle(document.getElementById("filterPanel")).display!=="none"'));
 assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));await shot('mobile-filters');
 assert((await set({chip:'EJ511 + unspecified HDMI-TRX'})).includes('thxtek-ej511-loopout-reference'));
 assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));
 await evaluate('document.getElementById("f-chip").scrollIntoView({block:"center"})');await shot('mobile-chip-filter');
 await click('#reset');await idle();assert.equal(await evaluate('document.getElementById("f-chip").value'),'');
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
 await search('ezcap-364');await click('[data-device="ezcap-364"]');await waitFor('document.querySelector("#modalContent [role=alert]")','Detail load error was not shown');
 assert(await evaluate('document.getElementById("modalTitle").textContent.includes("364")'));
 await call('Network.setBlockedURLs',{urls:[]});await click('#modalContent button');await waitFor('document.getElementById("tab-modes")','Retry did not load details');
 assert(await evaluate('!document.querySelector("#modalContent [role=alert]")'));await click('#modalClose');
 await reset();await set({currency:'USD',maxPrice:'40'});assert(await evaluate('!document.getElementById("f-maxPrice").disabled'));
 await evaluate('document.getElementById("sort").value="price";document.getElementById("sort").dispatchEvent(new Event("change",{bubbles:true}))');
 await set({currency:''});assert(await evaluate('document.getElementById("f-maxPrice").disabled&&document.getElementById("f-maxPrice").value===""&&document.getElementById("sort").value==="evidence"'));
 await reset();await set({resolution:'2160',fps:'240',format:'rgb24'});assert(await evaluate('!document.getElementById("empty").hidden'));
 await click('[data-reset]');await idle();assert.equal(await evaluate('document.getElementById("resultCount").textContent'),`${total} of ${total} records`);
 // Keyboard: Tab past the last mounted row scrolls the next row in and focuses it; Shift+Tab comes back.
 await evaluate('scrollTo(0,0);document.querySelector("#results [role=row][data-id] [data-device]").focus()');
 const lastIndex=await evaluate('Math.max(...[...document.querySelectorAll("#results [role=row][data-id]")].map(r=>Number(r.getAttribute("aria-rowindex"))))');
 await evaluate(`document.querySelector('#results [role=row][aria-rowindex="${lastIndex}"] [data-device]').focus()`);
 const key=(shift:boolean)=>call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:shift?8:0}).then(()=>call('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:shift?8:0}));
 await key(false);await evaluate('new Promise(r=>setTimeout(r,500))');
 assert.equal(await evaluate('Number(document.activeElement.closest("[role=row]")?.getAttribute("aria-rowindex"))'),lastIndex+1,'Tab did not reach the next row');
 await key(true);await evaluate('new Promise(r=>setTimeout(r,500))');
 assert(await evaluate('document.activeElement.closest("[role=row]")?.getAttribute("aria-rowindex")')<=String(lastIndex),'Shift+Tab did not return');
 await evaluate('scrollTo(0,0);document.activeElement.blur()');
 // The chat reads the compact index and single device files: the full snapshot is never fetched.
 await waitFor('document.querySelector(".ccht-dock-tab")','The chat tab did not appear after idle');await click('.ccht-dock-tab');await waitFor('document.querySelector(".ccht-dock-panel[data-open=true]")','Chat did not open');await evaluate('new Promise(r=>setTimeout(r,1500))');
 assert(!(await resources()).some(path=>path.startsWith('/api/v1/snapshots/')||path==='/devices.json'),'the full snapshot was fetched for the chat');
 // Accounts are a separate header button with its own panel, not a part of the chat settings.
 await dimensions(1440,1000);
 assert.equal(await evaluate('document.querySelectorAll(".ccht-accounts-button").length'),1,'the accounts button is missing from the header');
 assert(await evaluate('!!document.querySelector(".site-header .ccht-accounts-button")'),'the accounts button is not in the site header');
 await click('.ccht-dock-close');await waitFor('document.querySelector(".ccht-dock-panel[data-open=false]")','Chat did not close');
 await click('.ccht-accounts-button');await waitFor('document.querySelector("#cccc-accounts-panel")','The accounts panel did not open');
 assert(await evaluate('document.querySelector("#cccc-accounts-panel [data-account=openrouter]")!==null'),'OpenRouter is not listed');
 await shot('accounts');await click('.ccht-accounts-close');await waitFor('!document.querySelector("#cccc-accounts-panel")','The accounts panel did not close');
 await click('.ccht-dock-tab');await waitFor('document.querySelector(".ccht-dock-panel[data-open=true]")','Chat did not reopen');
 await click('.ccht-assistant-settings');
 // Signing in and out lives in the Accounts panel: with OpenRouter selected, the settings offer no connect button.
 await evaluate('document.querySelector(".ccht-assistant input[name=ccht-provider][value=openrouter]").click()');await settle();
 assert.equal(await evaluate('[...document.querySelectorAll(".ccht-assistant .ccht-provider-action")].filter(el=>el.getClientRects().length).length'),0,'account controls are still part of the chat settings');
 await evaluate('document.querySelector(".ccht-assistant input[name=ccht-provider][value=pollinations]").click()');await settle();
 await shot('chat-desktop');await click('.ccht-dock-close');
 // Conversation history: one stubbed turn is saved, survives a reload and can be exported; the old transcript key is removed once.
 await evaluate('Object.keys(localStorage).filter(key=>key.startsWith("c4.chat:")).forEach(key=>localStorage.removeItem(key));localStorage.setItem("cccc.chat.v1","[]")');
 chatStub=true;await call('Fetch.enable',{patterns:[{urlPattern:'https://text.pollinations.ai/*'}]});
 const reload=async()=>{const done=new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Reload timeout')),15000);loaded=()=>{clearTimeout(timeout);resolve()}});await call('Page.reload');await done;loaded=undefined};
 const openChat=async()=>{await waitFor('document.querySelector(".ccht-dock-tab")','The chat tab did not appear');await click('.ccht-dock-tab');await waitFor('document.querySelector(".ccht-dock-panel[data-open=true]")','Chat did not open')};
 await reload();await openChat();
 assert.equal(await evaluate('localStorage.getItem("cccc.chat.v1")'),null,'the old transcript key was not removed on load');
 assert.equal(await evaluate('document.querySelectorAll(".ccht-assistant-export").length'),0,'Export is offered before there is a conversation');
 await waitFor('(()=>{const t=document.querySelector(".ccht-chat-composer textarea");return t&&!t.disabled})()','The chat composer did not become ready');
 await evaluate('document.querySelector(".ccht-chat-composer textarea").focus()');
 await call('Input.insertText',{text:'Which card records 4K60?'});await settle();
 await evaluate('document.querySelector(".ccht-chat-composer").requestSubmit()');
 await waitFor(`document.querySelector(".catalogue-chat")?.textContent.includes(${JSON.stringify(stubAnswer)})`,'The stubbed answer did not arrive');
 await waitFor('document.querySelector(".ccht-assistant-export")','Export is not offered after a turn');
 assert(await evaluate('document.querySelector(".ccht-assistant-export").getClientRects().length>0'),'the Export button is not visible');
 assert(await evaluate('Object.keys(localStorage).some(key=>key.startsWith("c4.chat:c:"))'),'the conversation was not saved under c4.chat');
 await evaluate('new Promise(r=>setTimeout(r,500))');
 await reload();await openChat();
 await waitFor(`document.querySelector(".catalogue-chat")?.textContent.includes(${JSON.stringify(stubAnswer)})`,'The conversation was not restored after a reload');
 assert(await evaluate('document.querySelector(".catalogue-chat").textContent.includes("Which card records 4K60?")'),'the restored conversation lost the question');
 await shot('chat-restored');
 // Export hands the conversation to a download; capture the blob instead of writing a file.
 await evaluate('window.__exported=null;const create=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{blob.text().then(text=>{window.__exported=text});return create(blob)}');
 await click('.ccht-assistant-export');
 await waitFor('window.__exported!==null','Export did not produce a download');
 const exported=JSON.parse(await evaluate('window.__exported'));
 assert.equal(exported.format,'ccht.conversation');assert(exported.events.length>0,'the export holds no events');
 assert(JSON.stringify(exported).includes(stubAnswer),'the export lacks the answer');
 // The account sign-in belongs to the header button: the chat settings hold no Connect, Disconnect or Connected control.
 await click('.ccht-assistant-settings:not(.ccht-assistant-export)');
 assert.equal(await evaluate('document.querySelectorAll(".ccht-assistant .ccht-provider-action").length'),0,'account buttons are part of the chat settings');
 await evaluate('Object.keys(localStorage).filter(key=>key.startsWith("c4.chat:")).forEach(key=>localStorage.removeItem(key))');
 chatStub=false;await call('Fetch.disable');
 await click('.ccht-dock-close');await evaluate('scrollTo(0,0)');
 // On a phone the chat is a full-screen sheet and the accounts panel opens over the page.
 await dimensions(375,812);
 assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'),'the header overflows at 375px');
 await click('.ccht-dock-tab');await waitFor('document.querySelector(".ccht-assistant-sheet .ccht-dock-panel[data-open=true]")','The chat did not open as a sheet');await evaluate('new Promise(r=>setTimeout(r,300))');
 const sheet=await evaluate('(()=>{const r=document.querySelector(".ccht-dock-panel").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,modal:document.querySelector(".ccht-dock-panel").getAttribute("aria-modal")}})()');
 assert.deepEqual(sheet,{x:0,y:0,width:375,height:812,modal:'true'},'the chat is not a full-screen sheet at 375px');
 await shot('chat-mobile');await click('.ccht-dock-close');await waitFor('document.querySelector(".ccht-dock-panel[data-open=false]")','Chat did not close');
 await click('.ccht-accounts-button');await waitFor('document.querySelector("#cccc-accounts-panel")','The accounts panel did not open on a phone');
 await evaluate('new Promise(r=>setTimeout(r,300))');
 assert.deepEqual(await evaluate('(()=>{const r=document.querySelector("#cccc-accounts-panel").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width}})()'),{x:0,y:0,width:375},'the accounts panel is not a sheet at 375px');
 await shot('accounts-mobile');await click('.ccht-accounts-close');
 await dimensions(320,740);assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'),'the header overflows at 320px');
 // A live price feed must not break the page: the snapshot is handed to the query worker as a plain object.
 await call('Fetch.enable',{patterns:[{urlPattern:'*/api/v1/prices*'}]});
 fulfillPrices=JSON.stringify({schema_version:1,generated_at:new Date().toISOString(),observations:[]});
 const withPrices=new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Reload timeout')),15000);loaded=()=>{clearTimeout(timeout);resolve()}});
 await call('Page.reload');await withPrices;loaded=undefined;
 await waitFor('document.querySelector(".price-feed-status.live")','The page did not accept a live price snapshot');
 await idle();assert(await evaluate('document.querySelectorAll("#results [role=row][data-id]").length>0'),'no rows with live prices');
 fulfillPrices=null;await call('Fetch.disable');
 assert.deepEqual(errors,[]);
 console.log('Browser checks passed: prerendered rows, virtual list (DOM budget, ARIA table, keyboard paging), worker-backed filters, details, comparison, reset, price controls, deep links, lazy index/detail loading without a snapshot, country/language persistence, a live price feed, the accounts button and panel, the chat as a full-screen sheet on a phone, a stubbed chat turn restored after a reload with an Export download and no account buttons in the chat settings, 1440/375/320px layouts; no runtime exceptions.');
}finally{if(originalPreferences!==undefined){try{await evaluate(originalPreferences===null?'localStorage.removeItem("cccc.preferences.v1")':`localStorage.setItem("cccc.preferences.v1",${JSON.stringify(originalPreferences)})`)}catch{/* Target may already be unavailable. */}}ws.close();await fetch(endpoint+'/json/close/'+target.id)}
