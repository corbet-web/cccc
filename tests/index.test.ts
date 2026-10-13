import {loadCatalogue} from '../src/core/load.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {prepare,query,defaults,type Entry,type State} from '../src/filters.ts';
import {groups,presets} from '../src/controls.ts';
import {buildIndex,entriesFromIndex,searchText,type CatalogueIndex} from '../src/slim.ts';
import {type Dataset} from '../src/model.ts';
const data=(await loadCatalogue('data')).data as Dataset;
const indexJson=JSON.stringify(buildIndex(data,'0'.repeat(64)));
const index=JSON.parse(indexJson) as CatalogueIndex; // The browser sees the parsed file, never the in-memory object.
const slim=entriesFromIndex(index);
// Searches in the index use the compact corpus, so the reference applies the same corpus to the full records.
const full=prepare(data.devices,searchText);
const shape=(entries:Entry[],state:State)=>query(entries,state).map(r=>({id:r.entry.device.id,possible:r.possible,modes:r.matchingModes.length,offers:r.matchingOffers.length}));
const same=(change:Partial<State>,label=JSON.stringify(change))=>{const state={...defaults,...change};assert.deepEqual(shape(slim,state),shape(full,state),label)};

test('the index is compact and carries no prose, sources or claims',()=>{
 assert.equal(index.devices.length,data.devices.length);
 assert(gzipSync(indexJson).length<250_000,`index gzip ${gzipSync(indexJson).length}`);
 const allowed=new Set(['id','brand','model','category','research_status','manufacturer_url','passthrough','extra_search','facets','modes','offers','indicators']);
 for(const record of index.devices)for(const key of Object.keys(record))assert(allowed.has(key),key);
 assert(!('search_log' in index)&&!('suppliers' in index));
 for(const mode of index.devices.flatMap(d=>d.modes))assert(!('source_url' in mode)&&!('conditions' in mode));
});
test('index entries keep ids, facets, peak rate and modes of the full records',()=>{
 assert.deepEqual(slim.map(e=>e.device.id),full.map(e=>e.device.id));
 for(let i=0;i<full.length;i++){
  const {reasons:_,...facets}=full[i].facets;
  assert.deepEqual({...slim[i].facets,reasons:undefined},{...facets,reasons:undefined},full[i].device.id);
  assert.equal(slim[i].peak4k,full[i].peak4k);assert.equal(slim[i].search,full[i].search);
  assert.deepEqual(slim[i].device.offers,full[i].device.offers);
 }
});
test('default state and the default evidence sort order identically',()=>{
 same({});
 assert.equal(shape(slim,defaults).length,data.devices.length);
});
test('every control value gives the same ids in the same order',()=>{
 let states=0;
 for(const control of groups(data.devices).flatMap(g=>g.controls)){
  if(control.type==='check'){same({[control.key]:true});states++;continue}
  if(control.type==='number'){same({currency:'USD',[control.key]:'40'});same({currency:'EUR',[control.key]:'10'});states+=2;continue}
  for(const [value] of control.options??[])if(value){same({[control.key]:value});states++}
 }
 assert(states>80,`only ${states} control states`);
});
test('presets give the same ids in the same order',()=>{for(const preset of presets)same(preset.changes,preset.id)});
test('combined mode, loop and unknown-handling states give the same ids',()=>{
 same({resolution:'2160',fps:'60',format:'h265',path:'local'});
 same({resolution:'2160',fps:'60',unknownModes:true});
 same({resolution:'1080',bitDepth:'10',modeHDR:'yes',unknownModes:true});
 same({passthrough:'60',unknownLoop:true});
 same({matchingLoop:true});same({matchingLoop:true,unknownLoop:true,resolution:'2160'});
 same({input:'sdi',unknownModes:true});same({input:'hdmi',resolution:'2160',fps:'30'});
 same({encoding:'h26',hdcp:'positive',chipset:true,uvc:true,os:'linux'});
 same({currency:'USD',priceType:'observed',minPrice:'5',maxPrice:'500'});same({priceType:'missing'});
});
test('every sort option gives the same order',()=>{
 for(const sort of ['evidence','name','capture','loop','encoding']){same({sort});same({sort,resolution:'2160'});same({sort,category:'usb_capture'})}
 for(const currency of ['USD','EUR','GBP'])same({sort:'price',currency});
});
test('search by brand, model, chipset, category and phrase gives the same ids',()=>{
 const terms=new Set<string>(['usb capture','"usb capture"','h265','macrosilicon','ms2130','generic 4k','nonexistent-term','"elgato 4k"']);
 for(const d of data.devices)terms.add(d.brand);
 for(const [i,d] of data.devices.entries())if(i%40===0){terms.add(`${d.brand} ${d.model}`);terms.add(d.model.toLowerCase())}
 for(const d of data.devices)for(const c of d.chipset_claims)if(c.chipset)terms.add(String(c.chipset));
 for(const term of terms)same({search:term});
 same({search:'elgato',sort:'name',category:'usb_capture'});
 assert(terms.size>300);
});
test('brands, models and chipset names always find their own device',()=>{
 const fullText=prepare(data.devices);
 for(const [i,d] of data.devices.entries()){
  for(const term of [d.brand,`${d.brand} ${d.model}`,d.model,...d.chipset_claims.map(c=>String(c.chipset??'')).filter(Boolean)]){
   const state={...defaults,search:term};
   assert(query([slim[i]],state).length===1,`${d.id} not found by "${term}"`);
   assert(query([fullText[i]],state).length===1,`${d.id} not found in full JSON by "${term}"`);
  }
 }
});
test('the compact search corpus still finds host OS and mode format words but not spec prose',()=>{
 const count=(search:string)=>query(slim,{...defaults,search}).length;
 assert(count('linux')>0&&count('h265')>0&&count('uvc')>0);
 assert.equal(count('zzz unlikely prose phrase'),0);
});
