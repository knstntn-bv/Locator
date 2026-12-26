// Compare identical pixel grids at city and street zooms with the actual application style.
export async function compareClusters(width,wait,assert,report) {
  const iframe=document.createElement('iframe');
  iframe.width=width;
  iframe.height=790;
  iframe.src='/index.html?size=100&markers=clusters';
  document.body.append(iframe);
  const win=iframe.contentWindow;
  try {
    await wait(()=>win.fixtureMap?.getLayer('eventr-groups'),'comparison ready');
    const map=win.fixtureMap;
    const source=map.getSource('eventr-events');
    const data=await source.getData();
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const metrics=[];
    for(const scale of [11,15]){
      map.jumpTo({center:[37.61,55.75],zoom:scale});
      const center=map.project(map.getCenter());
      const grid=data.features.slice(0,42);
      grid.forEach((f,i)=>{
        const x=[-118,-81,-36,8,56,112][i%6];
        f.geometry.coordinates=map.unproject([center.x+x,center.y+54*(Math.floor(i/6)-3)]).toArray();
      });
      await source.setData({...data,features:grid});
      for(const radius of [40,50,60])for(const zoom of [14,16]){
        await source.setClusterOptions({cluster:true,clusterRadius:radius,clusterMaxZoom:zoom});
        await map.once('idle');
        const features=map.queryRenderedFeatures({layers:['eventr-pins','eventr-groups']});
        const unique=new Map(features.map(f=>[f.properties.key??f.properties.cluster_id,f]));
        const coords=[],members=[];
        let grouped=0;
        for(const f of unique.values()){
          const p=f.properties;
          const point=map.project(f.geometry.coordinates);
          if(p.cluster){
            point.y-=35;
            grouped+=p.point_count;
            const leaves=await source.getClusterLeaves(p.cluster_id,100,0);
            members.push(...leaves.map(l=>l.properties.key));
          }else{
            point.y-=34;
            members.push(p.key);
          }
          coords.push(point);
        }
        assert(members.length===grid.length && new Set(members).size===grid.length,'lost grid '+[width,scale,radius,zoom,members.length]);
        const overlaps=coords.reduce((n,p,i)=>n+coords.slice(i+1).filter(q=>q.dist(p)<46).length,0);
        const intervals=[];
        let previous=performance.now();
        for(let i=0;i<30;i++){
          map.panBy([i%2?6:-6,0],{duration:0});
          await frame();
          intervals.push(performance.now()-previous);
          previous=performance.now();
        }
        intervals.sort((a,b)=>a-b);
        metrics.push([scale,radius,zoom,overlaps,grouped,Math.round(intervals[28])]);
      }
    }
    await report(JSON.stringify({width,metrics}));
  } finally {iframe.remove();}
}
