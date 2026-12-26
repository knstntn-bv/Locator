(async()=>{
  const request=window.fetch.bind(window);
  const post=data=>request('/result',{method:'POST',body:JSON.stringify(data)});
  let n=100,end=0,bytes=0,network=0;
  window.fetch=async (url,options)=>{
    const u=new URL(url,location.href);
    if(u.pathname==='/rest/v1/events'){
      u.searchParams.set('countRows',n);
      const start=performance.now();
      const response=await request(u,options);
      const data=await response.arrayBuffer();
      bytes+=data.byteLength;
      end=performance.now();
      network+=end-start;
      return new Response(data,{headers:response.headers});
    }
    return new Response('[]',{headers:{'content-type':'application/json'}});
  };
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const until=async fn=>{
    const start=performance.now();
    while(!fn()){if(performance.now()-start>6000)throw Error('map timeout '+n);await frame();}
  };
  const tasks=[];
  new PerformanceObserver(list=>tasks.push(...list.getEntries())).observe({type:'longtask'});
  const metrics={};
  async function measure(key,prepare){
    const map=window.perfMap;
    const rows=[];
    for(let i=0;i<31;i++){
      await frame();
      network=bytes=0;
      const start=performance.now();
      await prepare();
      const ready=performance.now();
      const intervals=[];
      let last=ready;
      for(let j=0;j<6;j++){
        map.panBy([j%2?10:-10,0],{duration:0});
        await frame();
        intervals.push(performance.now()-last);
        last=performance.now();
      }
      await frame();
      rows.push({ready:ready-start,network,bytes,render:ready-end,
        maxFrame:Math.max(...intervals),long:tasks.filter(t=>t.startTime>=start&&t.startTime<last).length});
    }
    const cold=rows.shift();
    metrics[key]={cold};
    for(const k of Object.keys(cold)){
      const a=rows.map(r=>Math.round(r[k]*10)/10).sort((a,b)=>a-b);
      metrics[key][k]=[a[14],a[28]];
    }
  }
  try{
    const markers=()=>document.querySelectorAll('.maplibregl-marker').length;
    await until(()=>markers()===100);
    const map=window.perfMap;
    for(n of [100,500,1500]){
      await measure('dom'+n,async()=>{
        document.querySelector('#start').dispatchEvent(new Event('change'));
        await until(()=>markers()===n);
      });
    }
    document.querySelector('#start').value='9999-12-31';
    document.querySelector('#start').dispatchEvent(new Event('change'));
    await until(()=>markers()===0);
    const data={type:'FeatureCollection',features:Array.from({length:1500},(_,i)=>({
      type:'Feature',properties:{id:i},geometry:{type:'Point',coordinates:[37.61+i*0.00001,55.75+(i%25)*0.0001]}
    }))};
    for(const cluster of [false,true]){
      map.addSource('points',{type:'geojson',data,cluster});
      map.addLayer({id:'points',source:'points',type:'circle'});
      await measure(cluster?'cluster':'layer',async()=>{
        end=performance.now();
        const idle=map.once('idle');
        map.getSource('points').setData(data);
        await idle;
      });
      map.removeLayer('points');
      map.removeSource('points');
    }
    await post({metrics,done:true});
  }catch(e){await post({error:String(e)});}
})();
