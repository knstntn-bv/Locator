import { build } from 'vite';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const [variant='current', rounds='30'] = process.argv.slice(2);
const split = variant.includes('split') || variant.startsWith('sdk');
const server = createServer();
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin = 'http://127.0.0.1:'+server.address().port;
const profile = await mkdtemp(join(tmpdir(),'locator-perf-'));
let browser, timer;
try {
  const stress = variant.startsWith('stress');
  const entry = /^stress-entry-(dom|clusters|layers)$/.exec(variant)?.[1];
  if(entry && !['100','500','1500'].includes(rounds)) throw Error('Expected event count 100, 500 or 1500');
  const validation = variant==='validation';
  const script = validation?'':await readFile(new URL(stress?'stress.js':'page.js',import.meta.url),'utf8');
  const files = new Map();
  for(const changed of variant.endsWith('-cache')?[false,true]:[false]){
    const result = await build({
      envDir:false, logLevel:'error',
      define:{'import.meta.env.VITE_SUPABASE_URL':JSON.stringify(origin),
        'import.meta.env.VITE_MAP_MARKERS_MODE':JSON.stringify(entry ?? 'dom'),
        'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':'"local"'},
      plugins:[{name:'perf',enforce:'pre',load(id){
        if(validation && id.endsWith('/src/main.ts'))return "import '../tests/perf/validation.js';";
        if(variant.startsWith('base') && id.endsWith('/src/location-picker.ts'))
          return execFileSync('git',['show','e3ed454:src/location-picker.ts'],{encoding:'utf8'});
      },transform(code,id){
        if(changed && id.endsWith('/src/ui.ts'))return code+'\ndocument.documentElement.dataset.revision="next";';
        if(stress && id.endsWith('/src/map/markers.ts')) return code
          .replace('const index = indexEvents(', 'const indexStart=performance.now(); const index = indexEvents(')
          .replace('const events = [...index.values()];', 'window.trace.index=performance.now()-indexStart; const events = [...index.values()];')
          .replace('element.tabIndex = 0;', 'element.dataset.key=event.id; element.dataset.run=window.trace.run; element.tabIndex = 0;');
        if(stress && id.endsWith('/src/map/layers.ts')) return code
          .replace('const data = points(', 'const pointStart=performance.now(); const data = points(')
          .replace('const loaded = await Promise.all', 'const iconStart=performance.now(); window.trace.geo=iconStart-pointStart; const loaded = await Promise.all')
          .replace('if (!source()) map.addSource', 'window.trace.icons=performance.now()-iconStart; if (!source()) map.addSource')
          .replace('ready = true;', 'window.trace.revision=version; ready = true;');
        if(stress && id.endsWith('/src/main.ts'))
          return code.replace("'https://tiles.openfreemap.org/styles/liberty'",'{version:8,sources:{},layers:[]}')+'\nwindow.watchMap(map);';
        if(id.endsWith('/src/main.ts') || id.endsWith('/src/location-picker.ts'))
          return code.replace("'https://tiles.openfreemap.org/styles/liberty'",'{version:8,sources:{},layers:[]}');
      }}],
      build:{write:false,rollupOptions:{output:variant==='current'||stress?{}:{manualChunks(id){
        if(!split)return;
        if(variant.includes('split') && id.includes('/node_modules/maplibre-gl/') && !id.includes('?')) return 'maplibre';
        if(id.includes('/node_modules/@supabase/')) return 'supabase';
      }}}}
    });
    for(const item of result.output){
      const name=item.fileName;
      let data=item.code??item.source;
      const setup=entry?'window.entry='+JSON.stringify({mode:entry,n:Number(rounds)})+';':'';
      if(name.endsWith('.html')) data=String(data).replace('<head>','<head><script>'+setup+script+'</script>');
      const body=gzipSync(data);
      files.set(changed && name.endsWith('.html')?'changed/'+name:name,body);
      if(item.type==='chunk') console.log(JSON.stringify({name,bytes:Buffer.byteLength(data),gzip:body.length,
        map:Object.keys(item.modules).filter(k=>k.includes('/maplibre-gl/')&&/\.m?js$/.test(k)).length,
        sdk:Object.keys(item.modules).filter(k=>k.includes('/@supabase/')).length}));
    }
  }
  const done=Promise.withResolvers();
  server.on('request',(req,res)=>{
    const url=new URL(req.url,origin);
    if(stress && url.pathname==='/rest/v1/events'){
      const count=Number(url.searchParams.get('countRows'));
      const start=Number(url.searchParams.get('offset')||0);
      if(![100,500,1500].includes(count)||!Number.isSafeInteger(start)||start<0){res.writeHead(400);res.end();return;}
      const rows=Array.from({length:Math.min(count-start,500)},(_,j)=>({
        id:String(j+start),category:{name:'Test'},title:'Event '+(j+start),category_id:(j+start)%5===1?'extra':'test',start_date:'2030-01-01',end_date:'2030-01-02',
        timezone:'Europe/Moscow',latitude:55.75+(j%25)*0.0001,longitude:j+start===0?37.61:37.66+(j+start)*0.00001
      }));
      res.writeHead(200,{'Content-Type':'application/json','Content-Range':'*/'+count,'Cache-Control':'no-store'});
      res.end(JSON.stringify(rows));return;
    }
    if(url.pathname==='/result'){
      let data='';req.on('data',part=>data+=part);req.on('end',()=>{
        console.log(data);res.end('ok');
        const row=JSON.parse(data);
        if(row.error) done.reject(Error(row.error));
        else if(variant==='current' && !row.warm && row.admin &&
          (row.dom!==50 || row.text.some(([name])=>name.startsWith('maplibre')) ||
            !row.all.some(([name])=>name.startsWith('maplibre-gl-')&&!name.includes('worker'))))
          done.reject(Error('Unexpected table size or MapLibre loading order'));
        else if(stress||validation?row.done:row.i+1===Number(rounds)*4) done.resolve();
      });return;
    }
    const updated=variant.endsWith('-cache') && Number(url.searchParams.get('i'))%2===1;
    const name=(updated?'changed/':'')+url.pathname.split('/').slice(2).join('/');
    const body=files.get(name);
    if(!body){res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Encoding':'gzip','Content-Type':name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html; charset=utf-8',
      'Permissions-Policy':'geolocation=()', 'Content-Security-Policy':"connect-src 'self' blob: data:; img-src 'self' blob: data:",
      'Cache-Control':name.endsWith('.html')?'no-store':'public,max-age=3600,immutable'});
    res.end(body);
  });
  browser=spawn(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless=new','--disable-gpu','--enable-unsafe-swiftshader','--disable-background-networking','--no-first-run',
    '--window-size=1440,960','--user-data-dir='+profile,origin+(entry?'/0/index.html':stress||validation?'/0/index.html?markers='+(variant.split('-')[1]||'dom'):'/0/admin.html?i=0')],{stdio:'ignore',windowsHide:true});
  timer=setTimeout(()=>done.reject(Error('timeout')),stress?600000:240000);
  await done.promise;
} finally {
  clearTimeout(timer);
  if(browser?.pid && browser.exitCode===null){const exit=once(browser,'exit'); browser.kill();await exit;}
  server.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5});
}
