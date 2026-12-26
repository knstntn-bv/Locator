import { parseImportPatches } from '../../src/incremental-import.ts';
const worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
const post=data=>fetch('/result',{method:'POST',body:JSON.stringify(data)});
async function background(text){
  return new Promise((resolve,reject)=>{
    worker.onmessage=e=>resolve(e.data);
    worker.onerror=e=>reject(Error(e.message));
    worker.postMessage(text);
  });
}
async function run(){
  const duplicate=String.raw`[{"title":"a","\u0074itle":"b"}]`;
  let expected;
  try {parseImportPatches(duplicate);}catch(e){expected=e.message;}
  if(!expected || await background(duplicate)!==expected)throw Error('diagnostic mismatch');
  const metrics={};
  for(const n of [1000,10000]){
    const text=JSON.stringify(Array.from({length:n},(_,i)=>({title:'Item '+i,location_name:'Place',start_date:'2030-01-01',end_date:'2030-01-01'})));
    for(const fn of [parseImportPatches,background]){
      const total=[],lag=[];
      for(let i=0;i<31;i++){
        const start=performance.now();
        const tick=new Promise(resolve=>setTimeout(()=>resolve(performance.now()-start),0));
        const rows=await fn(text);
        total.push(performance.now()-start);
        if(rows.length!==n)throw Error('row count');
        lag.push(await tick);
      }
      const summary=values=>{
        const cold=values.shift();
        values.sort((a,b)=>a-b);
        return [cold,values[14],values[28]].map(v=>Math.round(v*10)/10);
      };
      metrics[(fn===background?'worker':'main')+n]={total:summary(total),lag:summary(lag)};
    }
  }
  worker.terminate();
  await post({metrics,done:true});
}
run().catch(e=>post({error:String(e)}));
