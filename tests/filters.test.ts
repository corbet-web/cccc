import {loadCatalogue} from '../src/core/load.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepare,query,defaults,modeFormats,modePaths,peak, type State} from '../src/filters.ts';
import {modeLabel,type Dataset} from '../src/model.ts';
import {priceSummary} from '../src/render.ts';
import {groups} from '../src/controls.ts';
const data=(await loadCatalogue('data')).data as Dataset;
const entries=prepare(data.devices);
const find=(change:Partial<State>)=>query(entries,{...defaults,...change});
const has=(rows:ReturnType<typeof find>,id:string)=>rows.some(r=>r.entry.device.id===id);
test('default and reset preserve every device and partial lead',()=>assert.equal(find({}).length,data.devices.length));
test('chip selection matches the recorded part exactly and combines with device filters',()=>{
 const rows=find({chip:'MacroSilicon MS2130',category:'usb_capture'});
 assert(has(rows,'hagibis-uhc07p'));
 assert(has(rows,'hagibis-uhc10'));
 assert(!has(rows,'hagibis-uhc08')); // MS2130S is a different part.
 assert(!has(rows,'macrosilicon-ms2130')); // Reference platform, not a USB product.
 assert(!has(rows,'ezcap-401')); // An unknown chip is not a match.
 assert(has(find({chip:'MacroSilicon MS2130',chipset:true}),'hagibis-uhc07p'));
 assert.equal(find({chip:'nonexistent-chip'}).length,0);
 assert(has(find({chip:''}),'ezcap-401'));
});
test('chip options preserve qualified labels and ignore unknowns and incidental mentions',()=>{
 const device=structuredClone(data.devices.find(d=>d.id==='ezcap-401')!);
 device.chipset_claims=[
  {chipset:' EJ511 + unspecified HDMI-TRX ',statement:'Reference platform only'},
  {chipset:'EJ511 + unspecified HDMI-TRX',statement:'Repeated source'},
  ...['Unknown','Unspecified','Not established','   '].map(chipset=>({chipset,statement:'Unknown part'})),
  {statement:'A related model mentions MS2130; this device has no identification'},
 ];
 device.notes.push('MS2130');
 const records=prepare([device]);
 const options=groups([device]).flatMap(group=>group.controls).find(control=>control.key==='chip')!.options;
 assert.deepEqual(options,[['','All chips'],['EJ511 + unspecified HDMI-TRX','EJ511 + unspecified HDMI-TRX']]);
 assert.equal(query(records,{...defaults,chip:'EJ511 + unspecified HDMI-TRX'}).length,1);
 assert.equal(query(records,{...defaults,chip:'EJ511'}).length,0);
 assert.equal(query(records,{...defaults,chip:'MS2130'}).length,0);
 assert.equal(query(records,{...defaults,search:'MS2130'}).length,1);
});
test('an unknown 4K frame rate remains unknown rather than zero or a lower capture tier',()=>{
 const device=structuredClone(data.devices.find(d=>d.id==='ezcap-401')!);
 device.specs.capture_modes=[{width:3840,height:2160,fps:null,format:'NV12',source_url:device.sources[0].url}];
 const records=prepare([device]);
 assert.equal(records[0].peak4k,null);
 assert.equal(query(records,{...defaults,tier:'unknown'}).length,1);
 assert.equal(query(records,{...defaults,tier:'lower'}).length,0);
});
test('only explicitly below-4K modes qualify for the lower tier',()=>{
 const device=structuredClone(data.devices.find(d=>d.id==='ezcap-401')!);
 device.specs.capture_modes=[{width:1920,height:1080,fps:60,format:'NV12',source_url:device.sources[0].url}];
 assert.equal(query(prepare([device]),{...defaults,tier:'lower'}).length,1);
 device.specs.capture_modes=[{width:7680,height:4320,fps:60,format:'NV12',source_url:device.sources[0].url}];
 assert.equal(query(prepare([device]),{...defaults,tier:'lower'}).length,0);
 assert.equal(query(prepare([device]),{...defaults,tier:'unknown'}).length,1);
});
test('frame rate and format must match one mode',()=>{
 assert(has(find({resolution:'2160',fps:'60',format:'raw'}),'ezcap-401'));
 assert(!has(find({resolution:'2160',fps:'120',format:'raw'}),'ezcap-401'));
 assert(!has(find({resolution:'2160',fps:'60',format:'rgb24'}),'ezcap-401'));
 assert(has(find({resolution:'2160',fps:'120',format:'mjpeg'}),'ezcap-401'));
});
test('4K passthrough is not 4K capture',()=>{
 assert(has(find({passthrough:'60'}),'ezcap-350-hd-pvr-pro'));
 assert(!has(find({resolution:'2160'}),'ezcap-350-hd-pvr-pro'));
 assert(!has(find({resolution:'2160',fps:'120'}),'ezcap-364'));
});
test('local H26x must not become encoded USB',()=>{
 assert(has(find({resolution:'2160',fps:'60',format:'h264',path:'local'}),'cloneralliance-uhd-halo'));
 assert(!has(find({resolution:'2160',fps:'60',format:'h264',path:'usb'}),'cloneralliance-uhd-halo'));
 assert(has(find({resolution:'2160',fps:'60',format:'mjpeg',path:'usb'}),'cloneralliance-uhd-halo'));
 assert(has(find({resolution:'2160',fps:'60',format:'h265',path:'usb'}),'yuan-sc6g0-hdmi'));
});
test('negated encoding and silicon capability are not product encoding',()=>{
 assert(!has(find({encoding:'h26'}),'ezcap-401'));
 assert(!has(find({encoding:'h26'}),'sparkle-ej525dx'));
});
test('unknown capture modes remain distinguishable and opt-in',()=>{
 const device=structuredClone(data.devices.find(d=>d.id==='acasis-catalogue-8166263423205')!);
 device.specs.capture_modes=[];
 const records=prepare([device]);
 assert.equal(query(records,{...defaults,resolution:'2160'}).length,0);
 assert(query(records,{...defaults,resolution:'2160',unknownModes:true})[0]?.possible);
});
test('HDR passthrough and device-level HDR never manufacture 4K60 HDR modes',()=>{
 assert(!has(find({resolution:'2160',fps:'60',modeHDR:'yes'}),'ezcap-364'));
 assert(!has(find({resolution:'2160',fps:'60',modeHDR:'yes'}),'ezcap-401'));
 assert(has(find({resolution:'2160',fps:'60',modeHDR:'yes'}),'elgato-4k60-s-plus'));
});
test('currency, price type and budget must match the same offer',()=>{
 assert(!has(find({currency:'USD',priceType:'observed'}),'hagibis-uhc07p'));
 assert(has(find({currency:'USD',priceType:'historic'}),'hagibis-uhc07p'));
 assert(!has(find({currency:'CNY',maxPrice:'30'}),'hagibis-uhc07p'));
 assert(!has(find({currency:'USD',maxPrice:'40'}),'yuan-sc6g0-hdmi'));
});
test('China and Taiwan stay separate and unknown manufacturing remains unknown',()=>{
 assert(has(find({origin:'china'}),'ezcap-401'));
 assert(!has(find({origin:'china'}),'yuan-sc6g0-hdmi'));
 assert(!has(find({origin:'china'}),'cloneralliance-uhd-halo'));
});
test('unestablished and non-HDMI loop timing does not match the HDMI baseline',()=>{
 assert(!has(find({passthrough:'60',loopKind:'hdmi'}),'acasis-catalogue-7698373771493'));
 assert(!has(find({passthrough:'60'}),'gomax-rec-515uhd'));
});

test('unknown per-format limits and negated codecs never become confirmed mode matches',()=>{
 assert(!has(find({resolution:'2160',fps:'60',format:'raw'}),'rgblink-ystreamer'));
 assert.deepEqual(modeFormats({format:'H.264 unsupported'}),[]);
 assert.deepEqual(modeFormats({format:'H.265 software compression'}),[]);
 assert.deepEqual(modeFormats({codec:'H.264 not established'}),[]);
 assert.deepEqual(modeFormats({format:'Raw; per-format 120fps limits unspecified'}),['raw']);
 assert.deepEqual(modePaths({format:'USB output not established'},entries[0]),['unknown']);
});

test('8K capture cannot fabricate a published 4K refresh rate',()=>assert.equal(peak([{width:7680,height:4320,fps:120}]),null));

test('8K modes keep their actual resolution label',()=>assert.equal(modeLabel({width:7680,height:4320,fps:30}),'8K 30 fps'));
test('displayed price reference agrees with the lowest matching sort reference',()=>{const d=data.devices.find(d=>d.id==='zowietek-zowiebox')!;assert.match(priceSummary(d.offers.filter(o=>o.currency==='USD')),/USD 189/)});
test('input interface and capture conditions must hold for the same mode',()=>{
 const device=structuredClone(data.devices.find(d=>d.id==='ezcap-401')!), url=device.sources[0].url;
 device.specs.input_interfaces=['hdmi','sdi'];
 device.specs.capture_modes=[{width:3840,height:2160,fps:60,format:'NV12',input:'hdmi',source_url:url},{width:1920,height:1080,fps:60,format:'NV12',input:'sdi',source_url:url}];
 const records=prepare([device]);
 assert.equal(query(records,{...defaults,input:'sdi'}).length,1);
 assert.equal(query(records,{...defaults,input:'displayport'}).length,0);
 assert.equal(query(records,{...defaults,input:'sdi',resolution:'2160'}).length,0);
 assert.equal(query(records,{...defaults,input:'hdmi',resolution:'2160'}).length,1);
 assert.deepEqual(query(records,{...defaults,input:'sdi',resolution:'1080'})[0].matchingModes.map(m=>m.input),['sdi']);
});
test('records without an input list keep HDMI from their HDMI field, and unknown inputs stay possible leads',()=>{
 const device=structuredClone(data.devices.find(d=>d.id==='ezcap-401')!);
 delete device.specs.input_interfaces;
 for(const m of device.specs.capture_modes??[])delete m.input;
 assert.deepEqual(prepare([device])[0].facets.inputs,['hdmi']);
 delete device.specs.hdmi_input;
 const records=prepare([device]);
 assert.deepEqual(records[0].facets.inputs,[]);
 assert.equal(query(records,{...defaults,input:'hdmi'}).length,0);
 assert.equal(query(records,{...defaults,input:'hdmi',unknownModes:true})[0].possible,true);
});
