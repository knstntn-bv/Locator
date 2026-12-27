function checkToolbar(win,assert){
  const buttons=[...win.document.querySelectorAll('.toolbar-actions button')];
  assert(buttons.length===4 && buttons.every(b=>b.offsetWidth===44 && b.offsetHeight===44 &&
    b.getBoundingClientRect().right<=win.innerWidth && b.querySelector('svg')), 'toolbar '+win.innerWidth);
  assert(win.document.querySelector('h1').getBoundingClientRect().right<=buttons[0].getBoundingClientRect().left,'toolbar overlap');
}

export async function checkDefault(mode,wait,assert) {
  const iframe=document.createElement('iframe');
  iframe.width=390;
  iframe.height=790;
  document.body.append(iframe);
  try {
    const html=await (await fetch('/index.html')).text();
    const shell=new DOMParser().parseFromString(html,'text/html');
    shell.querySelectorAll('script').forEach(node=>node.remove());
    iframe.width=320;
    iframe.srcdoc='<!doctype html>'+shell.documentElement.outerHTML;
    await new Promise(resolve=>iframe.onload=resolve);
    checkToolbar(iframe.contentWindow,assert);
    assert(iframe.contentDocument.querySelector('#map-loading').offsetHeight>0,'loading before JS');
    iframe.removeAttribute('srcdoc');
    iframe.width=390;
    for(const shared of [false,true]){
      const id='00000000-0000-4000-8000-000000001001';
      iframe.src='/index.html'+(shared?'?event='+id:'');
      await new Promise(resolve=>iframe.onload=resolve);
      const win=iframe.contentWindow;
      const find=s=>win.document.querySelector(s);
      await wait(()=>win.fixtureMap && win.fixture && find('#result-count').textContent,'default data');
      const {fixture,fixtureMap:map}=win;
      assert(!find('#map-loading') && !find('.toolbar-actions').inert,'toolbar ready');
      const ids=fixture.events.filter(e=>e.visibility==='public').map(e=>e.id);
      if(shared)await wait(()=>find('dialog[open][data-event-id]')?.dataset.eventId===id,'default link');
      if(mode==='dom'){
        assert(win.document.querySelectorAll('.event-marker').length===ids.length &&
          !map.getSource('eventr-events') && !find('.map-list-trigger'),'DOM only');
      }else{
        map.jumpTo({center:[37.56,55.73],zoom:8});
        const group=()=>map.getLayer('eventr-groups') &&
          map.queryRenderedFeatures({layers:['eventr-groups']}).find(f=>f.properties.point_count===ids.length);
        await wait(group,'default cluster');
        const leaves=await map.getSource('eventr-events').getClusterLeaves(group().properties.cluster_id,ids.length,0);
        assert(!find('.event-marker') && leaves.map(f=>f.properties.key).sort().join()===ids.sort().join(),'cluster IDs');
      }
      assert(fixture.calls.filter(c=>c.action==='events.select').length===1 &&
        fixture.calls.filter(c=>c.action==='shared_event').length===Number(shared),'default requests');
    }
  }finally{iframe.remove();}
}

export async function checkMap(width, wait, assert) {
  const iframe = document.createElement('iframe');
  iframe.width = width;
  iframe.height = 790;
  iframe.src = '/index.html?size=12&markers=dom';
  document.body.append(iframe);
  const win = iframe.contentWindow;
  const find = selector => win.document.querySelector(selector);
  const markers = () => win.document.querySelectorAll('.maplibregl-marker');
  const change = selector => find(selector).dispatchEvent(new win.Event('change'));
  const navigate = id => {
    win.history.pushState(null,'',id ? '?markers=dom&event='+id : '?size=12&markers=dom');
    win.dispatchEvent(new win.PopStateEvent('popstate'));
  };
  try {
    await wait(()=>win.fixture && markers().length,'initial map '+width);
    const {fixture,fixtureMap} = win;
    const calls = action => fixture.calls.filter(c=>c.action===action);
    const [first,long] = fixture.events;
    const count = markers().length;
    const card = find('dialog[aria-labelledby=event-details-title]');
    const notice = find('dialog[aria-labelledby=shared-notice-title]');
    navigate(long.id);
    await wait(()=>card.open,'shared card');
    assert(calls('shared_event').length===1 && markers().length===count,'shared duplicate');
    const center = fixtureMap.getCenter();
    assert(Math.abs(center.lng-long.longitude)<1e-6 && Math.abs(center.lat-long.latitude)<1e-6,'center');
    assert(win.document.activeElement.id==='event-details-title' && card.scrollWidth<=card.clientWidth+1,'long title focus');
    find('.dialog-footer button').click();
    const start = find('#start');
    const today = start.value;
    const release = fixture.hold('events.select');
    change('#start');
    await wait(()=>calls('events.select').at(-1).waiting,'pending date query');
    start.value = find('#end').value;
    change('#start');
    await wait(()=>find('#status').textContent.includes('нет.'),'empty period');
    release();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert(!markers().length,'stale period');
    navigate(first.id);
    await wait(()=>card.open,'outside period');
    assert(markers().length===1 && find('#event-details-title').textContent===first.title,'outside marker');
    start.value = today;
    for (const [id,label] of [[fixture.events[6].id,'Это закрытое событие'],[first.id.replace(/1001$/,'9999'),'Событие недоступно']]) {
      navigate(id);
      await wait(()=>notice.open,'notice '+label);
      assert(!card.open && find('#shared-notice-title').textContent===label,'private data');
      find('#shared-notice-title ~ button').click();
      await wait(()=>!win.location.search.includes('event=') && markers().length===count,'notice reset');
    }
    fixture.role('admin');
    await wait(()=>!find('.create-at-point').hidden && markers().length===count,'login');
    const resume = fixture.hold('events.select');
    find('#friend-plans').click();
    await wait(()=>calls('events.select').at(-1).waiting,'friend query');
    find('#friend-plans').click();
    await wait(()=>markers().length===count,'reset friends');
    resume();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert(markers().length===count,'stale friends');
    find('.create-at-point button').click();
    markers()[0].click();
    await wait(()=>find('.user-event-editor[open]'),'point editor');
    assert(Number(find('.user-event-editor [name=latitude]').value)===first.latitude,'point latitude');
    find('.user-event-editor .edit-actions button').click();
    const marker = markers()[0];
    const releasePreview = fixture.hold('going_summary');
    const beforePreview = calls('going_summary').length;
    marker.click();
    const preview = calls('going_summary').at(-1);
    marker.click();
    assert(preview.waiting && preview.signal.aborted && !find('.popup-title'),'preview cancellation');
    releasePreview();
    marker.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    await wait(()=>find('.popup-title'),'keyboard preview');
    if (width<=600) {
      assert(win.document.activeElement===find('.popup-title'),'mobile focus');
      win.document.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape'}));
      assert(!find('.popup-title') && win.document.activeElement===marker,'mobile escape');
      marker.click();
    }
    const expected = beforePreview + (width<=600 ? 3 : 2);
    assert(calls('going_summary').length===expected,'duplicated preview');
    find('.popup-title').click();
    await wait(()=>card.open && find('.going-action.primary-button'),'going loaded');
    assert(calls('going_summary').length===expected+1,'duplicated card');
    const favorite = find('.event-details [data-favorite]');
    assert(favorite.getAttribute('aria-label')==='Добавить в избранное','star name');
    favorite.click();
    await wait(()=>find('.event-preview [data-favorite]').getAttribute('aria-pressed')==='true','favorite sync');
    find('.going-action').click();
    find('.going-editor [type=submit]').click();
    await wait(()=>find('.going-action.marked'),'going save');
    assert(calls('set_going').length===1 && calls('event_favorites.upsert').length===1,'duplicate actions');
    find('.organizer-name').click();
    await wait(()=>find('.person-profile'),'profile');
    find('.people-dialog footer button').click();
    assert(card.open,'return to card');
    const finish = fixture.hold('shared_event');
    navigate(fixture.events[6].id);
    await wait(()=>calls('shared_event').at(-1).waiting,'pending private link');
    fixture.role('guest');
    assert(!card.open && !markers().length && !find('.popup-title'),'session cleanup');
    await wait(()=>notice.open,'guest notice');
    finish();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert(!card.open && markers().length===count && !card.textContent,'stale private link');
  } finally { iframe.remove(); }
}

export async function checkLayers(width,mode,wait,assert) {
  const iframe=document.createElement('iframe');
  iframe.width=width;
  iframe.height=790;
  iframe.src='/index.html?size=12&markers='+mode;
  document.body.append(iframe);
  const win=iframe.contentWindow;
  const find=s=>win.document.querySelector(s);
  const label=mode+' '+width+' ';
  try {
    await wait(()=>win.fixtureMap?.getLayer('eventr-pins'),label+'source');
    const {fixture,fixtureMap:map}=win;
    const source=()=>map.getSource('eventr-events');
    const visible=()=>map.getLayer('eventr-pins') && map.getLayoutProperty('eventr-pins','visibility')!=='none';
    const rows=async()=> (await source().getData()).features;
    const count=fixture.events.filter(e=>e.visibility==='public').length;
    const first=fixture.events[0];
    const center=[first.longitude,first.latitude];
    const change=()=>find('#start').dispatchEvent(new win.Event('change'));
    const hit=(id,x=0,y=0)=>{
      if(!map.getLayer(id))return;
      const p=map.project(center);
      return map.queryRenderedFeatures([p.x+x,p.y+y],{layers:[id]})[0];
    };
    const click=(offset=0)=>{
      const p=map.project(center);
      const canvas=map.getCanvas();
      const rect=canvas.getBoundingClientRect();
      for(const type of ['mousedown','mouseup','click'])canvas.dispatchEvent(new win.MouseEvent(type,{
        clientX:rect.left+p.x,clientY:rect.top+p.y+offset,bubbles:true,view:win,button:0
      }));
    };
    assert(!find('.event-marker') && (await rows()).length===count,label+'data');
    map.jumpTo({center,zoom:17});
    await wait(()=>hit('eventr-pins',0,-24)?.properties.key===first.id,label+'pin');
    click(-24);
    await wait(()=>find('.popup-title')?.textContent===first.title,label+'popup');
    if(width===390) {
      for(const size of [320,600,601,390]){
        iframe.style.width=size+'px';
        iframe.style.boxSizing='content-box';
        await new Promise(resolve=>setTimeout(resolve,100));
        await wait(()=>win.innerWidth===size && find(size<=600?'.mobile-event-preview .popup-title':'.maplibregl-popup .popup-title'),label+'resize '+size+' '+win.innerWidth+' '+find('.popup-title')?.parentElement.parentElement.className);
        assert(find('.event-preview').scrollWidth<=find('.event-preview').clientWidth+1,label+'overflow');
        checkToolbar(win,assert);
      }
    }
    map.setStyle({version:8,sources:{},layers:[]},{diff:false});
    await wait(()=>hit('eventr-selected',0,-24)?.properties.key===first.id,label+'selected after style');
    find('.popup-title').click();
    assert(find('.event-details[open]')?.dataset.eventId===first.id,label+'card');
    find('.dialog-footer button').click();
    click(-24);
    await wait(()=>!find('.popup-title'),label+'toggle');
    map.setStyle({version:8,sources:{},layers:[]},{diff:false});
    await wait(()=>hit('eventr-pins',0,-24),label+'style reset');
    const tracked=source();
    const writes=[],operations=[];
    const write=tracked.setData.bind(tracked);
    tracked.setData=data=>{
      writes.push(data.features.length);
      return write(data);
    };
    for(const name of ['addLayer','removeLayer','addSource','removeSource']){
      const original=map[name].bind(map);
      map[name]=(...args)=>{
        operations.push(name);
        return original(...args);
      };
    }
    const before=fixture.calls.filter(c=>c.action==='events.select').length;
    if(mode==='clusters'){
      map.jumpTo({center,zoom:9});
      await wait(()=>hit('eventr-groups',0,-35),label+'group');
      const group=hit('eventr-groups',0,-35).properties;
      assert(group.categoryMin===group.categoryMax,label+'single category');
      await wait(()=>map.hasImage('eventr-number-'+group.categoryMin+'-'+group.point_count),label+'cluster label');
      const children=await source().getClusterLeaves(group.cluster_id,count,0);
      assert(group.point_count===count && new Set(children.map(c=>c.properties.key)).size===count,label+'members');
      click(-35);
      await wait(()=>map.getZoom()>9 && !map.isMoving(),label+'expand');
    }
    assert(before===fixture.calls.filter(c=>c.action==='events.select').length,label+'camera reload');
    for(const event of fixture.events) [event.longitude,event.latitude]=center;
    map.jumpTo({center,zoom:mode==='clusters'?map.getMaxZoom():17});
    change();
    await wait(()=>visible() && map.loaded(),label+'fresh data');
    const revision=(await rows())[0].properties.revision;
    await wait(()=> (mode==='clusters'?hit('eventr-groups',0,-35):hit('eventr-pins',0,-24))?.properties.revision===revision,label+'coincident');
    if(mode==='clusters'){
      assert(map.getZoom()===22 && hit('eventr-groups',0,-35).properties.point_count===count &&
        !hit('eventr-pins',0,-24),label+'stack at maximum zoom');
    }
    click(mode==='clusters'?-35:-24);
    await wait(()=>find('.map-list[open] .map-list-items button'),label+'list');
    assert(find('.map-list-items').children.length===count,label+'coincident count');
    find('.map-list-items button').click();
    await wait(()=>find('.popup-title'),label+'from list');
    assert(win.document.activeElement===find('.popup-title'),label+'focus');
    find('.map-list-trigger').click();
    assert(win.document.activeElement===find('.map-list-items button'),label+'return');
    find('.map-list > button').click();
    for(let i=0;i<20;i++){
      change();
      await wait(()=>visible(),label+'refresh');
      find('.map-list-trigger').click();
      await wait(()=>find('.map-list-items button'),label+'repeat list');
      find('.map-list-items button').click();
      await wait(()=>find('.popup-title'),label+'repeat preview');
      find('.popup-title').click();
      await wait(()=>find('.event-details[open]'),label+'repeat card');
      find('.dialog-footer button').click();
      await wait(()=>!find('dialog[open]'),label+'dialogs closed');
    }
    assert(fixture.calls.filter(c=>c.action==='events.select').length===before+21,label+'duplicates');
    assert(source()===tracked && !operations.length,label+'persistent layers '+operations);
    assert(writes.length===42 && writes.every((n,i)=>n===(i%2?count:0)),label+'period writes '+writes);
    const all=find('#all-categories');
    for(const checked of [false,true]){
      all.checked=checked;
      all.dispatchEvent(new win.Event('change'));
      await wait(()=>checked ? visible() : !visible(),label+'category toggle');
    }
    assert(writes.length===44 && writes.at(-2)===0 && writes.at(-1)===count &&
      source()===tracked && !operations.length && fixture.calls.filter(c=>c.action==='events.select').length===before+21,
      label+'category writes '+writes);
    for(const checked of [false,true,false,true]){
      all.checked=checked;
      all.dispatchEvent(new win.Event('change'));
    }
    await wait(()=>visible() && map.loaded(),label+'rapid categories');
    assert((await rows()).length===count && !operations.length &&
      fixture.calls.filter(c=>c.action==='events.select').length===before+21,label+'rapid category data');
    if(mode==='clusters'){
      const original=first.category_id;
      const group=()=>hit('eventr-groups',0,-35)?.properties;
      const checkColor=async (size,mixed,rgb)=>{
        await wait(()=>visible() && map.loaded() && group()?.point_count===size &&
          (group().categoryMin!==group().categoryMax)===mixed,label+'category group '+size);
        const code=mixed?0:group().categoryMin;
        const image=map.getImage('eventr-number-'+code+'-'+size).data;
        const offset=4*(10*image.width+66);
        assert(image.data.slice(offset,offset+3).join()===rgb,label+'front pin color '+rgb);
      };
      map.jumpTo({center,zoom:11});
      first.category_id='concert';
      change();
      await checkColor(count,true,'16,88,82');
      const concert=find('#categories-list input[value=concert]');
      concert.click();
      await checkColor(count-1,false,'100,116,139');
      concert.click();
      await checkColor(count,true,'16,88,82');
      first.category_id=original;
      change();
      await checkColor(count,false,'100,116,139');
    }
    const navigate=id=>{
      win.history.pushState(null,'','?markers='+mode+'&event='+id);
      win.dispatchEvent(new win.PopStateEvent('popstate'));
    };
    navigate(first.id);
    await wait(()=>find('dialog[open][data-event-id]') && visible(),label+'shared');
    assert((await rows()).length===count && find('dialog[open][data-event-id]').dataset.eventId===first.id,label+'shared duplicate');
    find('.dialog-footer button').click();
    win.history.back();
    await wait(()=>!win.location.search.includes('event=') && visible(),label+'history');
    win.history.forward();
    await wait(()=>find('dialog[open][data-event-id]')?.dataset.eventId===first.id && visible(),label+'forward');
    win.history.back();
    await wait(()=>!win.location.search.includes('event=') && visible() && !find('dialog[open]'),label+'back');
    const release=fixture.hold('events.select');
    change();
    await wait(()=>fixture.calls.some(c=>c.waiting),label+'pending');
    assert(!visible() && !find('.map-list-items button') && !find('#result-count').textContent &&
      find('.map-list-trigger').disabled && !find('.popup-title'),label+'stale');
    await new Promise(resolve=>map.once('render',resolve));
    assert(!map.queryRenderedFeatures({layers:['eventr-pins','eventr-selected']}).length,label+'first cleared frame');
    const pendingWrites=writes.length;
    fixture.role('admin');
    await wait(()=>visible() && !find('.create-at-point').hidden,label+'login');
    for(const selector of ['.create-at-point button','.maplibregl-ctrl-zoom-in','.maplibregl-ctrl-zoom-out']){
      const b=find(selector);
      assert(b.offsetWidth===44 && b.offsetHeight===44,label+selector+' '+b.offsetWidth+'x'+b.offsetHeight);
    }
    assert(writes.length===pendingWrites+1 && writes.at(-1)>0,label+'duplicate session reset');
    release();
    const requestsBeforeFriends=fixture.calls.filter(c=>c.action==='events.select').length;
    first.in_friend_plans=true;
    find('#friend-plans').click();
    await wait(()=>visible(),label+'friend filter');
    const friends=await rows();
    assert(friends.length===1 && friends[0].properties.key===first.id,label+'friend IDs');
    find('#friend-plans').click();
    await wait(()=>visible(),label+'friend reset');
    assert((await rows()).length===count &&
      fixture.calls.filter(c=>c.action==='events.select').length===requestsBeforeFriends+2,label+'friend requests');
    map.jumpTo({center,zoom:17});
    await wait(()=>mode==='clusters'?hit('eventr-groups',0,-35)?.properties.point_count===count:
      hit('eventr-pins',0,-24),label+'after switch');
    find('.map-list-trigger').click();
    await wait(()=>find('.map-list-items button'),label+'signed in list');
    find('.map-list-items button').click();
    find('.popup-title').click();
    await wait(()=>find('.going-action.primary-button'),label+'going');
    find('.event-details [data-favorite]').click();
    await wait(()=>find('.event-preview [data-favorite]').getAttribute('aria-pressed')==='true',label+'star');
    find('.going-action').click();
    find('.going-editor [type=submit]').click();
    await wait(()=>find('.going-action.marked'),label+'mark');
    find('.organizer-name').click();
    await wait(()=>find('.person-profile'),label+'profile');
    find('.people-dialog footer button').click();
    find('.dialog-footer button').click();
    const delayed=fixture.hold('events.select');
    const originalId=first.id;
    first.id='obsolete';
    change();
    await wait(()=>fixture.calls.filter(c=>c.action==='events.select').at(-1).waiting,label+'delayed A');
    first.id=originalId;
    fixture.role('guest');
    await wait(()=>visible() && find('.create-at-point').hidden,label+'session B');
    fixture.role('admin');
    await wait(()=>visible() && !find('.create-at-point').hidden,label+'session A');
    const latest=(await rows())[0].properties.revision;
    delayed();
    await new Promise(resolve=>win.requestAnimationFrame(()=>win.requestAnimationFrame(resolve)));
    assert((await rows()).every(f=>f.properties.revision===latest && f.properties.key!=='obsolete'),label+'late A');
    const invite={...first,id:'invite',title:'Private test',visibility:'invite',invited:first.creator_id};
    fixture.events.push(invite);
    change();
    await wait(()=>visible() && map.loaded(),label+'invite visible');
    assert((await rows()).some(f=>f.properties.key===invite.id),label+'invited');
    const old=fixture.hold('events.select');
    change();
    await wait(()=>fixture.calls.some(c=>c.waiting),label+'pending invite');
    map.setStyle({version:8,sources:{},layers:[]},{diff:false});
    await wait(()=>map.isStyleLoaded(),label+'pending style');
    assert(!visible(),label+'style resurrected data');
    invite.invited=null;
    change();
    await wait(()=>visible() && map.loaded(),label+'revoked');
    old();
    find('.map-list-trigger').click();
    await wait(()=>find('.map-list-items button'),label+'after revoke');
    assert(!find('.map-list-items').textContent.includes(invite.title) &&
      !(await rows()).some(f=>f.properties.key===invite.id),label+'private data');
    find('.map-list > button').click();
    find('.create-at-point button').click();
    click(-24);
    await wait(()=>find('.user-event-editor[open]'),label+'pick');
    assert(!find('.map-list[open]')&&!find('.popup-title'),label+'exclusive pick');
    fixture.role('guest');
    assert(!visible() && !find('.user-event-editor[open]'),label+'clear');
    await wait(()=>visible(),label+'guest reset');
    if(mode==='clusters'){
      const expanded=Array.from({length:1500},(_,i)=>({...first,id:'item-'+i,title:'Item '+i}));
      fixture.events.splice(0,fixture.events.length,...expanded);
      map.jumpTo({center,zoom:11});
      change();
      await wait(()=>hit('eventr-groups',0,-35)?.properties.point_count===1500,label+'large group');
      const original=source().getClusterLeaves.bind(source());
      let requests=0;
      source().getClusterLeaves=async (...args)=>{
        if(++requests===1)throw Error('offline');
        return original(...args);
      };
      click(-35);
      await wait(()=>find('.map-list [role=status] button'),label+'retry');
      find('.map-list [role=status] button').click();
      await wait(()=>find('.map-list-items button'),label+'list loaded');
      assert(requests===16 && find('.map-list-items').children.length===31,label+'paged leaves');
      find('.map-list-items button:last-child').click();
      assert(find('.map-list-items').children.length===61,label+'next page');
      const secondPage=find('.map-list-items button:nth-child(31)');
      const previousCenter=map.getCenter();
      secondPage.scrollIntoView({block:'center'});
      assert(map.getCenter().distanceTo(previousCenter)<0.01,label+'list scroll');
      secondPage.click();
      await wait(()=>find('.popup-title')?.textContent===secondPage.querySelector('strong').textContent,label+'page two preview');
      find('.popup-title').click();
      await wait(()=>find('.event-details[open]'),label+'page two details');
      find('.dialog-footer button').click();
      find('.map-list-trigger').click();
      await wait(()=>win.document.activeElement===secondPage,label+'page two focus');
      find('.map-list > button').click();
      map.jumpTo({center,zoom:11});
      await wait(()=>hit('eventr-groups',0,-35)?.properties.point_count===1500 && map.loaded(),label+'group after return');
      const pending=Promise.withResolvers();
      source().getClusterExpansionZoom=()=>pending.promise;
      click(-35);
      fixture.events.splice(0,fixture.events.length,first);
      change();
      pending.resolve(14);
      await wait(()=>hit('eventr-pins',0,-24)?.properties.key===first.id,label+'cluster to single');
      assert(map.getZoom()===11 && !find('.map-list[open]'),label+'late expansion');
    }
    fixture.events.splice(0,fixture.events.length,{...first,id:'west',longitude:-179.99},{...first,id:'east',longitude:179.99});
    map.jumpTo({center:[180,first.latitude],zoom:13});
    change();
    await wait(()=>visible() && map.loaded(),label+'world copy');
    const atEdge=map.queryRenderedFeatures({layers:['eventr-pins']});
    assert(new Set(atEdge.map(f=>f.properties.key)).size===2,label+'antimeridian');
    const blocked=fixture.hold('events.select');
    change();
    await wait(()=>fixture.calls.some(c=>c.waiting),label+'late response');
    fixture.events.length=0;
    change();
    await wait(()=>find('#status').textContent.includes('нет.'),label+'empty result');
    assert(!visible() && find('.map-list-trigger').disabled,label+'empty result disabled');
    blocked();
    fixture.fail('events.select');
    change();
    await wait(()=>find('#status').textContent.includes('Не удалось'),label+'error');
    assert(!visible() && find('.map-list-trigger').disabled,label+'empty index');
    const attempts=()=>fixture.calls.filter(c=>c.action==='events.select').length;
    const failed=attempts();
    fixture.events.push(first);
    await new Promise(resolve=>win.setTimeout(resolve,150));
    assert(attempts()===failed && !visible(),label+'no automatic retry');
    change();
    await wait(()=>visible() && map.loaded(),label+'manual retry');
    assert(attempts()===failed+1 && (await rows())[0]?.properties.key===first.id,label+'recovered');
    map.remove();
    assert(!find('.map-list')&&!find('.mobile-event-preview'),label+'removed');
  } finally {iframe.remove();}
}
