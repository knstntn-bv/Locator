(async()=>{
  const request=window.fetch.bind(window);
  const post=data=>request('/result',{method:'POST',body:JSON.stringify(data)});
  const params=new URLSearchParams(location.search);
  const modes=['dom','layers','clusters'];
  const sizes=[100,500,1500];
  const matrix=params.get('markers')==='matrix';
  const step=Number(params.get('step')||0);
  const mode=matrix?modes[(step+Math.floor(step/3))%3]:window.entry?.mode??params.get('markers');
  if(matrix)history.replaceState(null,'','?markers='+mode);
  const n=window.entry?.n??sizes[Math.floor(step/(matrix?3:1))];
  const $=selector=>document.querySelector(selector);
  const now=()=>performance.now();
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  let run=0,map;
  const reset=()=>window.trace={run:++run,sets:0,empty:0,add:0,remove:0,http:0,calls:0,bytes:0,errors:0,aborts:0};
  reset();
  window.watchMap=instance=>{
    map=instance;
    for(const method of ['addLayer','removeLayer','addSource']){
      const original=map[method].bind(map);
      map[method]=(...args)=>{
        const result=original(...args);
        if(method==='addSource' && args[0]==='eventr-events'){
          const source=map.getSource(args[0]);
          const set=source.setData.bind(source);
          source.setData=async data=>{
            const t=window.trace;
            t.sets++;
            if(!data.features.length)t.empty++;
            const start=now();
            try {return await set(data);}
            finally {t.source=(t.source??0)+now()-start;}
          };
        }else if(method==='addLayer')window.trace.add++;
        else if(method==='removeLayer')window.trace.remove++;
        return result;
      };
    }
  };
  window.fetch=async (url,options)=>{
    const u=new URL(url,location.href);
    if(u.pathname==='/rest/v1/events'){
      const t=window.trace;
      t.calls++;
      u.searchParams.set('countRows',n);
      const start=now();
      try {
        const response=await request(u,options);
        if(!response.ok)throw Error('HTTP '+response.status);
        const data=await response.arrayBuffer();
        t.bytes+=data.byteLength;
        t.http+=now()-start;
        return new Response(data,{headers:response.headers});
      } catch(e){if(e.name==='AbortError')t.aborts++;else t.errors++;throw e;}
    }
    const data=u.pathname.endsWith('/categories')?[{id:'test',name:'Test'},{id:'extra',name:'Extra'}]:[];
    return Response.json(data);
  };
  const until=async (fn,label)=>{
    const start=now();
    while(!fn()){if(now()-start>8000)throw Error([label,mode,n,JSON.stringify(window.trace)].join(' '));await frame();}
  };
  const tasks=[];
  new PerformanceObserver(list=>tasks.push(...list.getEntries())).observe({type:'longtask'});
  function probe(t){
    if(!map || t.index==null)return;
    const canvas=map.getCanvas();
    const rect=canvas.getBoundingClientRect();
    const p=map.project([37.61,55.75]);
    const x=Math.round(rect.left+p.x),y=Math.round(rect.top+p.y-22);
    const target=document.elementFromPoint(x,y);
    if(mode==='dom'){
      const pin=target?.closest('.event-marker');
      if(pin?.dataset.key!=='0'||pin.dataset.run!==String(t.run)||!pin.checkVisibility({opacityProperty:true,visibilityProperty:true}))return;
    }else{
      if(!t.revision || target!==canvas || !canvas.checkVisibility({opacityProperty:true,visibilityProperty:true}))return;
      const hit=map.queryRenderedFeatures([x-rect.left,y-rect.top],{layers:['eventr-pins']});
      if(!hit.some(f=>f.properties.key==='0'&&f.properties.revision===t.revision))return;
    }
    return {target,x,y};
  }
  function click({target,x,y}){
    for(const type of ['mousedown','mouseup','click'])target.dispatchEvent(new MouseEvent(type,{bubbles:true,clientX:x,clientY:y,view:window}));
  }
  async function measure(kind,start,t){
    let hit;
    await frame();
    await until(()=>hit=probe(t),'hit');
    const ready=now()-start;
    await until(()=>map.loaded()&&!map.isMoving(),'complete');
    const complete=now()-start;
    const stats={...t};
    delete stats.run;delete stats.revision;
    const check=now();
    click(hit);
    await until(()=>$('.popup-title')?.textContent==='Event 0','preview');
    const reaction=now()-check;
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
    if(mode!=='dom' && [t.source,t.geo,t.icons].some(v=>v==null))throw Error('missing instrumentation');
    if(t.calls!==(kind==='local'?0:Math.floor(n/500)+1))throw Error('request count '+t.calls);
    const intervals=[];
    if(kind==='dates'){
      await until(()=>map.loaded()&&!map.isMoving(),'pan');
      await frame();
      let last=now();
      for(let j=0;j<6;j++){
        map.panBy([j%2?10:-10,0],{duration:0});
        await frame();
        intervals.push(now()-last);
        last=now();
      }
    }
    const finish=now();
    await frame();
    return {...stats,ready,complete,reaction,maxFrame:Math.max(0,...intervals),
      long:tasks.filter(task=>task.startTime>=start&&task.startTime<finish).length,
      heap:performance.memory?.usedJSHeapSize??0};
  }
  function summarize(rows){
    const first=rows.shift();
    const result={first};
    for(const key of Object.keys(first)){
      const a=rows.map(r=>Math.round(r[key]*100)/100).sort((a,b)=>a-b);
      result[key]=[a[14],a[28]];
    }
    return result;
  }
  try{
    const metrics={};
    metrics.open=await measure('open',0,window.trace);
    if(window.entry){
      if(metrics.open.add!==({dom:0,layers:2,clusters:3})[mode])throw Error('wrong build mode');
      return await post({metrics,mode,n,done:true});
    }
    const extra=$('#categories-list input[value=extra]');
    if(!extra)throw Error('missing category');
    for(const kind of ['dates','local']){
      const rows=[];
      for(let i=0;i<31;i++){
        await frame();
        const t=reset();
        const start=now();
        if(kind==='dates')$('#start').dispatchEvent(new Event('change'));
        else extra.click();
        rows.push(await measure(kind,start,t));
      }
      metrics[kind]=summarize(rows);
    }
    $('#all-categories').checked=false;
    $('#all-categories').dispatchEvent(new Event('change'));
    await until(()=>$('#status').textContent.includes('Нет событий')&&!probe(window.trace),'empty');
    const done=step===(matrix?8:2);
    await post({metrics,mode,n,done});
    if(!done)location.replace('/'+(step+1)+'/index.html?markers='+(matrix?'matrix':mode)+'&step='+(step+1));
  }catch(e){await post({error:String(e)});}
})();
