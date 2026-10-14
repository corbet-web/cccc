import {type Facets} from './facets.ts';
import {normalize,peak,prepare,type Entry} from './filters.ts';
import {compactIndicator,type Indicator} from './indicators.ts';
import {categoryLabels,type Dataset,type Device,type Mode,type Offer} from './model.ts';

/** Compact first-visit index: what the results table, filters, facets, search, sort and comparison selection read. */
export const indexModeKeys=['width','height','fps','format','codec','bit_depth','hdr','input'] as const;
export interface IndexRecord {
 id:string; brand:string; model:string; category:string; research_status:string;
 manufacturer_url?:string; passthrough?:string; extra_search?:string;
 facets:Omit<Facets,'reasons'>; modes:Mode[]; offers:Offer[]; indicators?:Indicator[];
}
export interface CatalogueIndex {schema_version:1; dataset_sha256:string; checked_at:string; source_count:number; devices:IndexRecord[]}
export interface Manifest {
 dataset_sha256:string; dataset_url:string; index_url:string; index_sha256:string;
 devices_url:string; records:number; research_checked_at?:string;
}

const text=(v:unknown)=>typeof v==='string'?v:'';
/** Origin, chipset names and aliases: the part of the search corpus not already in the record's identity fields. */
export function searchExtra(d:Device):string{
 const chipsets=(d.chipset_claims??[]).map(c=>text(c.chipset)).filter(Boolean);
 return [text(d.origin),...chipsets,text(d.specs.soc),text(d.specs.member_models)].filter(Boolean).join(' ');
}
/** Compact search corpus: identity, origin, chipset names, aliases, capture format/codec words and host/input/encoding facets (not spec prose). */
export function searchOf(r:Pick<Device,'id'|'brand'|'model'|'category'>,extra:string,facets:Pick<Facets,'hostOS'|'inputs'|'encodingPaths'|'uvc'>,modes:Mode[]):string{
 const formats=new Set(modes.flatMap(m=>[m.format,m.codec]).filter((x):x is string=>typeof x==='string'&&!!x));
 return normalize([r.id,r.brand,r.model,r.category,categoryLabels[r.category]??'',extra,...facets.hostOS,...facets.inputs,...facets.encodingPaths,facets.uvc?'uvc':'',...formats].filter(Boolean).join(' '));
}
export const searchText=(d:Device,f:Facets)=>searchOf(d,searchExtra(d),f,d.specs.capture_modes??[]);
export function buildIndex(data:Dataset,datasetSha256:string):CatalogueIndex{
 const entries=prepare(data.devices,searchText);
 return {schema_version:1,dataset_sha256:datasetSha256,checked_at:String(data.metadata.checked_at??''),
  source_count:new Set(data.devices.flatMap(d=>d.sources.map(s=>s.url))).size,
  devices:entries.map(({device:d,facets,modes})=>{
   const {reasons:_,...compact}=facets, passthrough=d.specs.passthrough, extra=searchExtra(d);
   return {id:d.id,brand:d.brand,model:d.model,category:d.category,research_status:d.research_status,
    ...(d.manufacturer_url?{manufacturer_url:d.manufacturer_url}:{}),
    ...(typeof passthrough==='string'&&passthrough?{passthrough}:{}),
    ...(extra?{extra_search:extra}:{}),facets:compact,modes:modes.map(m=>Object.fromEntries(indexModeKeys.filter(k=>m[k]!==undefined).map(k=>[k,m[k]])) as Mode),offers:d.offers,
    ...(d.indicators?.length?{indicators:d.indicators.map(compactIndicator)}:{})};
  })};
}
/** One index record as an entry, without re-deriving facets; fields only the detail view needs stay empty. */
export function entryFromRecord(r:IndexRecord):Entry{
 return {device:{id:r.id,brand:r.brand,model:r.model,category:r.category,research_status:r.research_status,...(r.manufacturer_url?{manufacturer_url:r.manufacturer_url}:{}),
  specs:{capture_modes:r.modes,...(r.passthrough?{passthrough:r.passthrough}:{})},offers:r.offers,...(r.indicators?{indicators:r.indicators}:{}),sources:[],notes:[],hdcp_claims:[],chipset_claims:[]},
  facets:{...r.facets,reasons:{}},search:searchOf(r,r.extra_search??'',r.facets,r.modes),modes:r.modes,peak4k:peak(r.modes)};
}
export function entriesFromIndex(index:CatalogueIndex):Entry[]{return index.devices.map(entryFromRecord)}
/** The index as a dataset of slim devices, for tools that need records but not prose, sources or claims. */
export function indexDataset(index:CatalogueIndex):Dataset{
 return {metadata:{checked_at:index.checked_at},suppliers:[],search_log:[],devices:index.devices.map(r=>entryFromRecord(r).device)};
}
/** Same entries with replaced devices (price overlay, market filter); facets and search are reused. */
export function withDevices(entries:Entry[],devices:Device[]):Entry[]{return entries.map((e,i)=>({...e,device:devices[i]}))}
