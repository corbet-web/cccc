import type {PricedOffer} from './prices.ts';
import {indicatorDate,monthOf,type Indicator} from './indicators.ts';
import {bestPerCurrency,priceChoices} from './price-rank.ts';
import {type Entry,type Match,modeFormats,modeInput,modePaths,peak} from './filters.ts';
import {type Mode,type Offer,escaped as esc,text,external,money,modeLabel,categoryLabels,inputLabels} from './model.ts';
export const badge=(label:string,kind='muted',title?:string)=>`<span class="tag ${kind}"${title?` title="${esc(title)}"`:''}>${esc(label)}</span>`;
export function hdcpLabel(e:Entry):string{
 const tags=e.facets.hdcp;
 return tags.includes('mixed')?'Mixed HDCP claims':tags.includes('positive')?'Success claim':tags.includes('blocked')?'Blocked claim':'HDCP unestablished';
}
const displayStatus:Record<string,string>={documented:'Documented',partial:'Partial',unverified_lead:'Lead'};
function modeLine(m:Mode,e:Entry):string{
 const formats=modeFormats(m).filter(x=>!['nv12','yuy2','rgb24','p010','i420'].includes(x)).join(' / ').toUpperCase()||m.codec||'';
 const paths=modePaths(m,e).filter(p=>p!=='unknown').join(' / ').toUpperCase();
 const sub=[formats,paths].filter(Boolean).join(' · ');
 return `<div class="mode-line"><strong class="cell-main">${esc(modeLabel(m))}</strong>${sub?`<span class="cell-sub">${esc(sub)}</span>`:''}</div>`;
}
/* Unknown values stay visible but quiet; the reason is one hover away. */
const unknown=(reason:string)=>`<span class="unk" title="${esc(reason)}">—</span>`;
const statusClass:Record<string,string>={documented:'documented',partial:'partial',unverified_lead:'lead'};
const hdcpShort:Record<string,string>={'Mixed HDCP claims':'HDCP mixed','Success claim':'HDCP success','Blocked claim':'HDCP blocked'};
const host=(url?:string)=>{try{return new URL(url!).hostname.replace(/^www\./,'')}catch{return 'source unknown'}};
/** Hover text of an indicator: what it is, where it came from and when. */
export function indicatorTitle(i:Indicator):string{
 const date=indicatorDate(i)??'date unknown', region=i.region?` · market ${i.region}`:'', tax=i.tax&&i.tax!=='unspecified'?` · tax ${i.tax}`:'', variant=i.variant?` · ${i.variant}`:'';
 if(i.kind==='list')return `Manufacturer list price · ${host(i.source_url)} · observed ${date}${region}${tax}${variant}`;
 if(i.kind==='archived')return `Internet Archive capture of ${host(i.original_url)} on ${date} · historical, not a current price${region}${tax}${variant}`;
 if(i.kind==='quote')return `No public price: ${i.evidence??'dealer or quote sales'} · ${host(i.source_url)} · observed ${date}`;
 return `Price unknown: ${i.reason??'nothing established'}`;
}
export function priceSummary(offers:Offer[],locale='en',indicators:Indicator[]=[]):string{
 const bests=bestPerCurrency(priceChoices(offers,indicators));
 const rows=bests.slice(0,2).map(c=>{
  const title=c.indicator?indicatorTitle(c.indicator):`${c.seller} · ${c.offer!.checked_at??'Date unknown'} · ${c.offer!.stock??'Stock unknown'}`;
  return `<div class="price" title="${esc(title)}"><strong>${esc(money({seller:c.seller,amount:c.amount,amount_max:c.amountMax,currency:c.currency},locale))}</strong><span>${esc(c.label)}</span></div>`;
 });
 if(!rows.length){
  const quote=indicators.find(i=>i.kind==='quote');
  if(quote)rows.push(`<div class="price" title="${esc(indicatorTitle(quote))}"><strong>Dealer quote</strong><span>No public price · ${esc(monthOf(indicatorDate(quote)))}</span></div>`);
  else if(offers.length)rows.push(`<span class="muted">${offers.every(o=>(o as Partial<PricedOffer>).price_status==='unavailable')?'Unavailable':'Request quote'}</span>`);
  else{const unknownIndicator=indicators.find(i=>i.kind==='unknown');return unknown(unknownIndicator?indicatorTitle(unknownIndicator):'No offer recorded');}
 }
 if(bests.length>2)rows.push(`<span class="more">+${bests.length-2} currencies</span>`);
 return rows.join('');
}
export function resultTable(rows:Match[],compared:Set<string>,modeActive:boolean,locale='en'):string{
 return `<div class="table-scroll"><table class="results-table"><thead><tr><th scope="col"><span class="sr-only">Compare</span></th><th scope="col">Device</th><th scope="col">Capture</th><th scope="col">Passthrough</th><th scope="col">Output</th><th scope="col">Price</th><th scope="col">Evidence</th></tr></thead><tbody>${rows.map(r=>{
 const {device:d,facets:f}=r.entry;
 const modes=[...r.matchingModes].sort((a,b)=>((b.width??0)*(b.height??0)-(a.width??0)*(a.height??0))||((b.fps??0)-(a.fps??0)));
 const outputs=[f.h264?badge('H.264','accent'):null,f.h265?badge('H.265','accent'):null,f.mjpeg?badge('MJPEG'):null,f.raw?badge('Raw'):null,f.encodingPaths.includes('silicon')?badge('Chip claim','warning','Encoder documented for the chip or platform, not this product'):null].filter(Boolean).join('');
 const paths=f.encodingPaths.filter(p=>p!=='silicon').map(x=>({usb:'Encoded over USB',ip:'Encoded over IP',local:'Records to storage',unspecified:'Encoding path unclear'}[x]??x)).join(' · ');
 const loopKind=f.passthroughKind==='displayport'?'DisplayPort loop':f.passthroughKind==='hdmi'?'HDMI loop':'';
 const loop=f.passthrough4k!=null?`<span class="cell-main" title="${esc(text(d.specs.passthrough))}">4K ${f.passthrough4k} Hz</span>${loopKind?`<span class="cell-sub">${loopKind}</span>`:''}${f.hdrPassthrough==='claimed'?`<div class="tags loop-tags">${badge('HDR')}</div>`:''}`
  :f.passthroughKind==='none'?'<span class="cell-sub">None documented</span>'
  :loopKind?`<span class="cell-sub">${loopKind}</span>${unknown('4K loop rate not established')}`:unknown('Passthrough not established');
 const hdcp=hdcpLabel(r.entry);
 const hdcpTag=hdcp!=='HDCP unestablished'?badge(hdcpShort[hdcp]??hdcp,f.hdcp.includes('mixed')?'warning':f.hdcp.includes('positive')?'accent':'muted'):f.hdcp.includes('forum')?badge('HDCP report'):'';
 return `<tr data-id="${esc(d.id)}"><td class="compare-cell"><input type="checkbox" data-compare="${esc(d.id)}" aria-label="Compare ${esc(`${d.brand} ${d.model}`)}" ${compared.has(d.id)?'checked':''}></td>`+
  `<td data-label="Device" class="device-cell"><button class="device-name" data-device="${esc(d.id)}"><span class="device-brand">${esc(d.brand)}</span><span class="device-model">${esc(d.model)}</span></button><span class="device-meta">${esc(categoryLabels[d.category]??d.category)}</span>${r.possible?badge('Possible match','warning','A selected specification is not established for this device'):''}</td>`+
  `<td data-label="Capture">${modes.length?modes.slice(0,2).map(m=>modeLine(m,r.entry)).join(''):unknown('No structured capture mode recorded')}${modes.length>2?`<span class="more">+${modes.length-2} ${modeActive?'matching ':''}modes</span>`:''}</td>`+
  `<td data-label="Passthrough">${loop}</td>`+
  `<td data-label="Output">${outputs?`<div class="tags">${outputs}</div>`:unknown('Output codec not established')}${paths?`<span class="encoding-note">${esc(paths)}</span>`:''}</td>`+
  `<td data-label="Price">${priceSummary(r.matchingOffers,locale,r.matchingIndicators)}</td>`+
  `<td data-label="Evidence"><div class="evidence-stack"><span class="status ${statusClass[d.research_status]??'lead'}">${esc(displayStatus[d.research_status]??d.research_status)}</span>${hdcpTag||f.chipset?`<div class="tags">${hdcpTag}${f.chipset?badge('Chipset'):''}</div>`:''}</div></td></tr>`;
 }).join('')}</tbody></table></div>`;
}
export function modeTable(e:Entry,modes:Mode[]=e.modes):string{
 return modes.length?`<div class="table-scroll"><table class="data-table"><thead><tr><th>Resolution / fps</th><th>Format / codec</th><th>Path</th><th>Bit depth / HDR</th><th>Conditions / source</th></tr></thead><tbody>${modes.map(m=>`<tr><td><strong>${esc(modeLabel(m))}</strong><div class="small muted">${m.width??'?'} × ${m.height??'?'}${modeInput(m,e)?` · ${esc(inputLabels[modeInput(m,e)!]??modeInput(m,e)!)}`:''}</div></td><td>${esc(m.format??'Unspecified')}<div class="small muted">${esc(m.codec??'Codec unspecified')}</div></td><td>${esc(modePaths(m,e).join(' / '))}</td><td>${esc(m.bit_depth==null?'Depth unknown':`${m.bit_depth} bit`)}<div class="small muted">${m.hdr===true?'HDR':m.hdr===false?'SDR':'HDR unestablished'}</div></td><td>${m.os?`${esc(text(m.os))}<br>`:''}${m.conditions?`${esc(text(m.conditions))}<br>`:''}${external(m.source_url,m.evidence_type??'Source')}</td></tr>`).join('')}</tbody></table></div>`:'<p class="muted">No structured capture modes recorded. The source may still contain additional capabilities.</p>';
}
/** One card per static indicator: kind, amount where there is one, then source and date. */
export function indicatorCard(i:Indicator,locale='en'):string{
 const date=indicatorDate(i)??'Unknown', priced=i.amount!=null&&!!i.currency;
 const heading=priced?money({seller:'',amount:i.amount,amount_max:i.amount_max,currency:i.currency},locale):i.kind==='quote'?'Dealer quote':'Price unknown';
 const tag=i.kind==='list'?'List price':i.kind==='archived'?'Archived':i.kind==='quote'?'No public price':'Unknown';
 const source=i.kind==='archived'?external(i.source_url,'Internet Archive capture')+(i.original_url?` of ${external(i.original_url,host(i.original_url))}`:''):i.source_url?external(i.source_url,host(i.source_url)):'No page found';
 const rows=[[i.kind==='archived'?'Captured':'Observed',date],['Market',i.region??'Not stated'],i.variant?['Variant',i.variant]:null,i.tax?['Tax',i.tax]:null,i.method?['Method',i.method]:null,i.evidence?['Evidence',i.evidence]:null,i.reason?['Reason',i.reason]:null].filter((row):row is string[]=>!!row);
 return `<article class="evidence-card"><div class="card-heading"><strong>${esc(heading)}</strong>${badge(tag,i.kind==='archived'?'warning':'muted')}</div><p>${source}</p><dl class="spec-grid">${rows.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${i.kind==='archived'?'<p class="small muted">Historical price from a web archive capture, not a current price.</p>':''}${i.notes?`<p class="small muted">${esc(i.notes)}</p>`:''}</article>`;
}
export function offerCards(e:Entry,locale='en'):string{
 const indicators=e.device.indicators??[];
 const cards=e.device.offers.map(o=>{
  const priced=o as Partial<PricedOffer>, observation=priced.price_observation, affiliate=observation?.affiliate;
  const state=priced.price_status??o.price_type??'Quote';
  const link=affiliate?`<a href="${esc(affiliate.outbound_url)}" target="_blank" rel="sponsored noopener noreferrer">${esc(o.seller)} ↗</a> <span class="small muted">Affiliate link</span>`:external(observation?.merchant_url??o.url,o.seller);
  return `<article class="evidence-card"><div class="card-heading"><strong>${esc(state==='unavailable'?'Unavailable':money(o,locale))}</strong>${badge(state,['historical','stale','unverified'].includes(state)?'warning':'muted')}</div><p>${link}${o.seller_country?` · ${esc(o.seller_country)}`:''}</p><dl class="spec-grid"><dt>Observed</dt><dd>${esc(observation?.observed_at??o.checked_at??'Unknown')}</dd><dt>Market</dt><dd>${esc(observation?.region??'Unknown; shipping eligibility unverified')}</dd><dt>Availability</dt><dd>${esc(o.stock??observation?.availability??'Unknown')}</dd><dt>Quantity / MOQ</dt><dd>${esc(text(o.moq))}</dd><dt>Shipping</dt><dd>${esc(o.shipping??'Unknown')}</dd><dt>Tax</dt><dd>${esc(o.tax??'Unknown')}</dd></dl>${o.notes?`<p class="small muted">${esc(o.notes)}</p>`:''}${observation?`<p class="small">${external(observation.source_url??o.url,'Price source')}</p>`:''}</article>`;
 });
 const all=[...cards,...indicators.map(i=>indicatorCard(i,locale))];
 return all.length?all.join(''):'<p class="muted">No seller offer recorded. Manufacturer links are listed in Sources.</p>';
}

export function evidence(e:Entry):string{
 const section=(title:string,claims:Entry['device']['hdcp_claims'])=>`<h3>${title}</h3>${claims.length?claims.map(c=>`<article class="evidence-card"><div class="tags">${badge(c.status??'Unclassified')}${badge(c.scope??'Scope unknown')}${badge(c.evidence_type??'Source type unknown')}</div><p>${esc(c.statement)}</p>${external(c.source_url,'Read source')}</article>`).join(''):'<p class="muted">No scoped evidence recorded.</p>'}`;
 return section('HDCP evidence',e.device.hdcp_claims)+section('Chipset evidence',e.device.chipset_claims);
}
const names:Record<string,string>={input_interfaces:'Inputs',host_interface:'Host interface',hdmi_input:'HDMI input',passthrough:'Passthrough',capture_summary:'Capture claim',onboard_encoding:'Onboard encoding',encoded_host_output:'Encoded host output',standalone_recording:'Local recording',hdr_capture:'HDR capture',hdr_passthrough:'HDR passthrough',vrr:'VRR',os_support:'OS support',uvc_uac:'UVC / UAC',edid_controls:'EDID controls',audio:'Audio',latency:'Latency',dimensions:'Dimensions'};
export function overview(e:Entry):string{
 const d=e.device;
 return `<p class="muted">${esc(d.summary??'')}</p><div class="tags">${badge(categoryLabels[d.category]??d.category)}${badge(d.origin??'Origin unestablished')}${badge(displayStatus[d.research_status]??d.research_status)}</div><h3>Specifications</h3><dl class="spec-grid">${Object.entries(d.specs).filter(([k])=>k!=='capture_modes').map(([k,v])=>`<dt>${esc(names[k]??k.replace(/_/g,' '))}</dt><dd>${esc(k==='input_interfaces'&&Array.isArray(v)?v.map(i=>inputLabels[i]??String(i)).join(', '):text(v))}</dd>`).join('')}</dl>${d.notes.length?`<h3>Research notes</h3><ul>${d.notes.map(n=>`<li>${esc(n)}</li>`).join('')}</ul>`:''}<details class="evidence-card"><summary>How filter values were derived</summary><dl class="spec-grid">${Object.entries(e.facets.reasons).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>`;
}
export function sources(e:Entry):string{return `<ul class="source-list">${e.device.sources.map(s=>`<li>${external(s.url,s.title??s.url)}<div class="small muted">${esc(s.kind??'Source')} · observed ${esc(s.checked_at??'date unknown')}</div>${s.notes?`<p>${esc(s.notes)}</p>`:''}</li>`).join('')}</ul>`}
export function comparison(entries:Entry[],locale='en'):string{
 const row=(title:string,render:(e:Entry)=>string)=>`<tr><th scope="row">${title}</th>${entries.map(e=>`<td>${render(e)}</td>`).join('')}</tr>`;
 return `<p class="muted">Individual modes and evidence retain their conditions. These are research claims, not measured compatibility.</p><div class="table-scroll"><table class="compare-table data-table"><thead><tr><th>Property</th>${entries.map(e=>`<th>${esc(`${e.device.brand} ${e.device.model}`)}</th>`).join('')}</tr></thead><tbody>${[
 row('Category / origin',e=>`${esc(categoryLabels[e.device.category]??e.device.category)}<br>${esc(e.device.origin??'Unknown')}`),
 row('Peak published 4K capture',e=>e.peak4k==null?'Unestablished':`${e.peak4k} fps · inspect path below`),
 row('Capture modes',e=>`<div class="mode-list">${e.modes.map(m=>`${modeLine(m,e)}<small>${esc(m.format??'')} · ${m.hdr===true?'HDR':m.hdr===false?'SDR':'HDR unknown'}${m.os?` · ${esc(text(m.os))}`:''}${m.conditions?` · ${esc(text(m.conditions))}`:''}</small>`).join('')}</div>`),
 ...['passthrough','onboard_encoding','encoded_host_output','hdr_capture','hdr_passthrough','vrr','host_interface','os_support','uvc_uac','edid_controls'].map(k=>row(names[k],e=>esc(text(e.device.specs[k])))),
 row('HDCP evidence',e=>e.device.hdcp_claims.length?e.device.hdcp_claims.map(c=>`<p>${badge(c.scope??'Unknown scope')} ${esc(c.statement)} ${external(c.source_url,'Source')}</p>`).join(''):'No scoped claim'),
 row('Chipset evidence',e=>e.device.chipset_claims.map(c=>`<p>${esc(c.statement)} ${external(c.source_url,'Source')}</p>`).join('')||'Unestablished'),
 row('Offers',e=>e.device.offers.map(o=>`<p><strong>${esc(money(o,locale))}</strong> ${badge(o.price_type??'Quote')}<br>${external(o.url,o.seller)}<br><small>${esc(o.stock??'Unknown stock')} · ${esc(o.checked_at??'')}<br>${esc(o.notes??'')}</small></p>`).join('')+(e.device.indicators??[]).map(i=>`<p><strong>${esc(i.amount!=null?money({seller:'',amount:i.amount,amount_max:i.amount_max,currency:i.currency},locale):i.kind==='quote'?'Dealer quote':'Price unknown')}</strong> ${badge(i.kind==='list'?'List price':i.kind==='archived'?'Archived':i.kind==='quote'?'No public price':'Unknown')}<br>${i.source_url?external(i.source_url,host(i.source_url)):''}<br><small>${esc(indicatorDate(i)??'')}</small></p>`).join('')||'No offer recorded'),
 row('Research notes',e=>e.device.notes.map(n=>`<p>${esc(n)}</p>`).join('')||'—'),
 row('Sources',sources)
 ].join('')}</tbody></table></div>`;
}
export function exportCSV(rows:Match[]):string{
 const head=['Brand','Model','Category','Peak 4K capture fps','4K loop Hz','Loop interface','Encoding paths','HDR capture','HDR loop','HDCP evidence','Possible lead','Matching modes','Matching offers','Price indicators','Manufacturer'];
 const field=(value:unknown)=>{let s=value==null?'':String(value);if(/^[=+@-]/.test(s))s="'"+s;return `"${s.replace(/"/g,'""')}"`};
 return '\ufeff'+[head,...rows.map(r=>{const d=r.entry.device,f=r.entry.facets;return [d.brand,d.model,categoryLabels[d.category],r.entry.peak4k,f.passthrough4k,f.passthroughKind,f.encodingPaths.join('; '),f.hdrCapture,f.hdrPassthrough,hdcpLabel(r.entry),r.possible?'Yes':'No',r.matchingModes.map(m=>`${modeLabel(m)} ${m.format??''} ${m.codec??''} [${modePaths(m,r.entry).join('/')}]`).join('; '),r.matchingOffers.map(o=>`${money(o)} [${o.price_type??'quote'}] ${o.seller} ${o.checked_at??''}`).join('; '),r.matchingIndicators.map(i=>`${i.amount!=null?money({seller:'',amount:i.amount,amount_max:i.amount_max,currency:i.currency}):i.kind==='quote'?'dealer quote':'unknown'} [${i.kind}] ${indicatorDate(i)??''}`).join('; '),d.manufacturer_url]})].map(row=>row.map(field).join(',')).join('\r\n');
}
