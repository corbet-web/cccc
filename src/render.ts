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
export const displayStatus:Record<string,string>={documented:'Documented',partial:'Partial',unverified_lead:'Lead'};
/** A capture mode's headline and its secondary line (codec words, then output paths). */
export function modeParts(m:Mode,e:Entry):{label:string;sub:string}{
 const formats=modeFormats(m).filter(x=>!['nv12','yuy2','rgb24','p010','i420'].includes(x)).join(' / ').toUpperCase()||m.codec||'';
 const paths=modePaths(m,e).filter(p=>p!=='unknown').join(' / ').toUpperCase();
 return {label:modeLabel(m),sub:[formats,paths].filter(Boolean).join(' · ')};
}
function modeLine(m:Mode,e:Entry):string{
 const {label,sub}=modeParts(m,e);
 return `<div class="mode-line"><strong class="cell-main">${esc(label)}</strong>${sub?`<span class="cell-sub">${esc(sub)}</span>`:''}</div>`;
}
/* Unknown values stay visible but quiet; the reason is one hover away. */
const unknown=(reason:string)=>`<span class="unk" title="${esc(reason)}">—</span>`;
const host=(url?:string)=>{try{return new URL(url!).hostname.replace(/^www\./,'')}catch{return 'source unknown'}};
/** Hover text of an indicator: what it is, where it came from and when. */
export function indicatorTitle(i:Indicator):string{
 const date=indicatorDate(i)??'date unknown', region=i.region?` · market ${i.region}`:'', tax=i.tax&&i.tax!=='unspecified'?` · tax ${i.tax}`:'', variant=i.variant?` · ${i.variant}`:'';
 if(i.kind==='list')return `Manufacturer list price · ${host(i.source_url)} · observed ${date}${region}${tax}${variant}`;
 if(i.kind==='archived')return `Internet Archive capture of ${host(i.original_url)} on ${date} · historical, not a current price${region}${tax}${variant}`;
 if(i.kind==='quote')return `No public price: ${i.evidence??'dealer or quote sales'} · ${host(i.source_url)} · observed ${date}`;
 return `Price unknown: ${i.reason??'nothing established'}`;
}
/** One line of the price column; the Svelte row and the string renderer both draw from these. */
export type PriceLine =
 | {kind:'price'; title:string; main:string; sub:string}
 | {kind:'muted'; text:string}
 | {kind:'unknown'; title:string}
 | {kind:'more'; text:string};
export function priceLines(offers:Offer[],locale='en',indicators:Indicator[]=[]):PriceLine[]{
 const bests=bestPerCurrency(priceChoices(offers,indicators));
 const lines:PriceLine[]=bests.slice(0,2).map(c=>({kind:'price' as const,
  title:c.indicator?indicatorTitle(c.indicator):`${c.seller} · ${c.offer!.checked_at??'Date unknown'} · ${c.offer!.stock??'Stock unknown'}`,
  main:money({seller:c.seller,amount:c.amount,amount_max:c.amountMax,currency:c.currency},locale),sub:c.label}));
 if(!lines.length){
  const quote=indicators.find(i=>i.kind==='quote');
  if(quote)lines.push({kind:'price',title:indicatorTitle(quote),main:'Dealer quote',sub:`No public price · ${monthOf(indicatorDate(quote))}`});
  else if(offers.length)lines.push({kind:'muted',text:offers.every(o=>(o as Partial<PricedOffer>).price_status==='unavailable')?'Unavailable':'Request quote'});
  else{const unknownIndicator=indicators.find(i=>i.kind==='unknown');return [{kind:'unknown',title:unknownIndicator?indicatorTitle(unknownIndicator):'No offer recorded'}];}
 }
 if(bests.length>2)lines.push({kind:'more',text:`+${bests.length-2} currencies`});
 return lines;
}
export function priceSummary(offers:Offer[],locale='en',indicators:Indicator[]=[]):string{
 return priceLines(offers,locale,indicators).map(line=>line.kind==='price'?`<div class="price" title="${esc(line.title)}"><strong>${esc(line.main)}</strong><span>${esc(line.sub)}</span></div>`
  :line.kind==='muted'?`<span class="muted">${line.text}</span>`:line.kind==='more'?`<span class="more">${line.text}</span>`:unknown(line.title)).join('');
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
