import {build} from 'esbuild';
import {run} from './export.ts';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
const data=JSON.parse(await readFile('data/devices.json','utf8'));
const ids=new Set<string>();
for(const d of data.devices){
  if(!d.id||ids.has(d.id)||!Array.isArray(d.sources)||!d.sources.length)throw new Error(`Invalid identity/evidence: ${d.id}`);
  ids.add(d.id);
}
const result=await build({entryPoints:['src/app.ts'],bundle:true,write:false,format:'iife',target:'es2023',minify:true});
const template=await readFile('src/index.html','utf8');
const css=await readFile('src/style.css','utf8');
const escapedData=JSON.stringify(data).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const output=template.replace('<!-- STYLE -->',`<style>${css}</style>`)
 .replace('<!-- DATA -->',`<script type="application/json" id="dataset">${escapedData}</script>`)
 .replace('<!-- APP -->',`<script>${result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script>`);
await mkdir('dist',{recursive:true});
await writeFile('dist/index.html',output);
await writeFile('dist/devices.json',JSON.stringify(data,null,2)+'\n');
await writeFile('dist/robots.txt','User-agent: *\nAllow: /\n');
run();
console.log(`Built cptr: ${ids.size} records; standalone HTML ${(Buffer.byteLength(output)/1024).toFixed(0)} KB`);
