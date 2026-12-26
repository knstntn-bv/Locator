(async()=>{
  const i=Number(new URLSearchParams(location.search).get('i'));
  const admin=i%4<2;
  const n=[1000,10000,100000][Math.floor(i/4)%3];
  const row={i,n,admin,warm:!!(i%2)};
  const id='00000000-0000-4000-8000-000000000100';
  const user={id,email:'admin@example.test',role:'admin',name:'Admin'};
  localStorage.setItem('sb-127-auth-token',JSON.stringify({user,access_token:'local',refresh_token:'local',expires_at:Math.floor(Date.now()/1000)+3600}));
  const calls=[];
  const request=window.fetch.bind(window);
  const event={id,title:'Example',category_id:id,creator_id:id,organizer_id:id,visibility:'public',event_kind:'general',
    is_draft:false,pending_times:{},start_date:'2030-01-01',end_date:'2030-01-01',timezone:'Europe/Moscow',latitude:55.7,longitude:37.6,location_name:'Test'};
  const list=Array.from({length:admin?51:20},(_,j)=>({...event,id:id.slice(0,-2)+String(j).padStart(2,'0')}));
  window.fetch=async (url,options)=>{
    const u=new URL(url,location.href);
    if(!u.pathname.includes('/rest/v1/'))return request(url,options);
    const key=u.pathname.split('/').pop();
    const data={users:user,events:u.searchParams.has('id')?[event]:list,categories:[{id,name:'Category'}],
      admin_list_users:[user],social_inbox:{incoming:0,unread:0},current_user_id:id,current_user_role:'admin',
      has_pending_image_cleanup:false,save_local_events:id}[key]??[];
    const body=JSON.stringify(data);
    calls.push([key,new Blob([body]).size]);
    return new Response(body,{headers:{'content-type':'application/json','content-range':'0-0/'+(data===list&&admin?n:Array.isArray(data)?data.length:1)}});
  };
  const $=s=>document.querySelector(s);
  const now=()=>Math.round(performance.now()*10)/10;
  async function wait(fn,label){
    const t=now();
    while(!fn()){
      if(now()-t>5000)throw Error(label+' '+document.body.innerText.slice(0,320)+' '+JSON.stringify(calls));
      await new Promise(resolve=>setTimeout(resolve,2));
    }
  }
  const js=()=>performance.getEntriesByType('resource').filter(r=>r.name.endsWith('.js')&&r.transferSize).map(r=>[r.name.split('/').pop(),r.encodedBodySize]);
  try{
    await wait(()=>admin?$('.edit-event:not(:disabled)')&&!$('#refresh').disabled:$('.maplibregl-marker')&&$('.create-at-point:not([hidden])'),'ready');
    row.ready=now();row.js=js();row.calls=calls.splice(0);row.dom=$('#rows')?.rows.length;
    const t=now();
    if(admin)$('.edit-event').click();
    else { $('.create-at-point button').click();$('.maplibregl-marker').click(); }
    await wait(()=>$('dialog[open] .location-picker-button'),'editor');
    row.editor=now()-t;
    $('[name=title]').value='Edited';
    row.text=js();
    for(const key of ['first','repeat']){
      const start=now();
      $('.location-picker-button').click();
      await wait(()=>$('.location-picker[open] canvas')&&$('.location-picker .maplibregl-marker'),key);
      row[key]=now()-start;
      $('.location-picker .edit-actions button').click();
      await wait(()=>!$('.location-picker'),'close');
    }
    row.all=js();
    if(admin){
      const start=now();$('#save-edit').click();
      await wait(()=>!$('#editor').open&&!$('#refresh').disabled,'save');
      row.save=now()-start;row.write=calls;
    }
  }catch(e){row.error=String(e);}
  await request('/result',{method:'POST',body:JSON.stringify(row)});
  const next=i+1;
  location.replace('/'+Math.floor(next/2)+'/'+(next%4<2?'admin':'index')+'.html?i='+next);
})();
