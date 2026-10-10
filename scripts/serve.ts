import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const names=['index.html','devices.json','devices.sqlite','overview.csv','devices.csv','specs.csv','offers.csv','sources.csv','capture_modes.csv','claims.csv','suppliers.csv','search_log.csv','counts.json','robots.txt'];
const files:Record<string,string>=Object.fromEntries(names.map(n=>['/'+n,n]));files['/']='index.html';
createServer(async(req,res)=>{
 const f=files[(req.url??'/').split('?')[0]];
 if(!f){res.writeHead(404);res.end('Not found');return}
 try {const body=await readFile(`dist/${f}`);res.writeHead(200,{'Content-Type':f.endsWith('.html')?'text/html; charset=utf-8':f.endsWith('.json')?'application/json':f.endsWith('.sqlite')?'application/vnd.sqlite3':f.endsWith('.csv')?'text/csv; charset=utf-8':'text/plain','Cache-Control':'no-store'});res.end(body)}
 catch {res.writeHead(503);res.end('Run npm run build first')}
}).listen(4173,'127.0.0.1',()=>console.log('cptr preview http://127.0.0.1:4173'));
