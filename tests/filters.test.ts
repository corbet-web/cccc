import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepare,query,defaults,modeFormats,modePaths,peak, type State} from '../src/filters.ts';
import {modeLabel,type Dataset} from '../src/model.ts';
import {priceSummary} from '../src/render.ts';
const data=JSON.parse(readFileSync('data/devices.json','utf8')) as Dataset;
const entries=prepare(data.devices);
const find=(change:Partial<State>)=>query(entries,{...defaults,...change});
const has=(rows:ReturnType<typeof find>,id:string)=>rows.some(r=>r.entry.device.id===id);
test('default and reset preserve every device and partial lead',()=>assert.equal(find({}).length,data.devices.length));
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
 assert(!has(find({resolution:'2160'}),'acasis-catalogue-8166263423205'));
 const row=find({resolution:'2160',unknownModes:true}).find(r=>r.entry.device.id==='acasis-catalogue-8166263423205');
 assert(row?.possible);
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
