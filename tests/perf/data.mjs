import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { parseImportPatches, buildImportPlan } from '../../src/incremental-import.ts';

function measure(name,n,fn) {
  const values=[];
  for(let i=0;i<31;i++){
    const start=performance.now();
    fn();
    values.push(performance.now()-start);
  }
  const cold=values.shift();
  values.sort((a,b)=>a-b);
  console.log(JSON.stringify({name,n,cold,median:values[14],p95:values[28],peakKiB:process.resourceUsage().maxRSS}));
}

if(process.argv[2]==='queue'){
  // Exercise the actual handler in memory, including its cursor and retry paths.
  const source=await readFile(new URL('../../supabase/functions/cleanup-event-images/index.ts',import.meta.url),'utf8');
  let handler;
  const jobs=new Set();
  const client={
    auth:{getUser:async()=>({data:{user:{}}})},rpc:async()=>({data:true}),
    storage:{from:()=>({remove:async ([path])=>({error:path==='001'})})},
    from(table){
      let cursor='',path,remove=false;
      return {
        select(){return this},order(){return this},gt(_,v){cursor=v;return this},
        delete(){remove=true;return this},eq(_,v){path=v;return this},
        lte(){if(!remove)return this;jobs.delete(path);return {}},
        limit(n){
          if(table==='events')return {data:path==='002'?[{id:'linked'}]:[]};
          return {data:[...jobs].filter(p=>p>cursor).slice(0,n).map(path=>({path}))};
        }
      };
    }
  };
  runInNewContext(stripTypeScriptTypes(source.replace(/^import .*$/m,'')),{
    Response,createClient:()=>client,Deno:{serve:fn=>handler=fn,env:{get:()=>''}}
  });
  for(const n of [10,250,1000]){
    const times=[];
    for(let i=0;i<31;i++){
      jobs.clear();
      for(let j=0;j<n;j++)jobs.add(String(j).padStart(3,'0'));
      const run=async()=> (await handler(new Request('http://localhost',{method:'POST'}))).json();
      const start=performance.now();
      const result=await run();
      times.push(performance.now()-start);
      if(result.deleted!==n-2||result.failed!==1||jobs.size!==1||(await run()).failed!==1)throw Error('queue');
    }
    const cold=times.shift();
    times.sort((a,b)=>a-b);
    console.log(JSON.stringify({n,cold,median:times[14],p95:times[28],failed:1}));
  }
}else{
  const n=Number(process.argv[2]);
  const source=JSON.stringify(Array.from({length:n},(_,i)=>({title:'Item '+i,location_name:'Place',start_date:'2030-01-01',end_date:'2030-01-01'})));
  console.log(JSON.stringify({n,bytes:Buffer.byteLength(source)}));
  measure('json',n,()=>JSON.parse(source));
  const records=parseImportPatches(source).map((input,i)=>({input,id:String(i)}));
  const patches=records.slice(0,5).map(r=>r.input);
  measure('match5',n,()=>buildImportPlan(patches,{records,revision:'test'}));
  measure('parse',n,()=>parseImportPatches(source));
}
