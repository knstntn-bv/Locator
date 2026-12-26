// Run the fixture with real animation frames. Chrome's virtual clock skips dialog close events.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const executable = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome');
const baseline = process.argv.includes('--baseline');
const profile = await mkdtemp(join(tmpdir(),'eventr-ui-'));
let browser, timer, server;
try {
  const results = [];
  let done;
  const completed = new Promise(resolve=>{done=resolve});
  server = await createServer({
    configFile:'tests/ui/vite.config.ts',
    define:{'import.meta.env.VITE_MAP_MARKERS_MODE':JSON.stringify(process.argv.includes('--dom')?'dom':'clusters')},
    server:{host:'127.0.0.1',port:5193,hmr:false},
    plugins:[{name:'report',configureServer(server){
    server.middlewares.use('/__check_people',(req,res)=>{
      const result=new URL(req.url,'http://localhost').searchParams.get('result');
      console.log(result);
      results.push(result);
      res.end('ok');
      if(baseline ? result.startsWith('failed') || result === 'passed-baseline' : results.length===4) done();
    });
    }}]
  });
  await server.listen();
  if (baseline) {
    const root = server.config.root;
    for (const [source, importer] of [['./events','admin.ts'],['../events','admin/event-table.ts']]) {
      const resolved = await server.environments.client.pluginContainer.resolveId(source, root+'/src/'+importer);
      if (resolved?.id !== root+'/tests/ui/fixture-events.ts') throw Error('Fixture bypass: '+source);
    }
  }
  browser=spawn(executable,['--headless=new','--disable-gpu','--disable-background-networking',
    '--no-first-run','--no-default-browser-check','--no-proxy-server','--window-size=2190,960',
    '--enable-unsafe-swiftshader','--user-data-dir='+profile,server.resolvedUrls.local[0]+
    (baseline ? 'admin.html?size=501&check=table' : 'tests/ui/people-widths.html?report')],{stdio:'ignore',windowsHide:true});
  await Promise.race([completed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Timed out")),baseline ? 120000 : 50000)}),once(browser,'exit').then(()=>{throw Error('Chrome exited early')})]);
  if(baseline ? !results.includes('passed-baseline') : ![320,390,414,960].every((width,i)=>results[i]==='passed-'+width)) process.exitCode=1;
} finally {
  clearTimeout(timer);
  if(browser && browser.exitCode===null && browser.pid){
    const exited=once(browser,'exit');
    browser.kill();
    await exited;
  }
  await server?.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5});
}
