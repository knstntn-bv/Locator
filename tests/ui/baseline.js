import { compareClusters } from './cluster-options.js';
import { checkMap, checkLayers, checkDefault } from './map-checks.js';
import { fixture } from './admin-backend.js';
import { adminDraft, adminEdit, expectSave } from './editor-contracts.js';

const $ = selector => document.querySelector(selector);
const count = () => $('#rows').rows.length;
const check = new URLSearchParams(location.search).get('check');
const report = result => fetch('/__check_people?result='+encodeURIComponent(result));
const assert = (ok, label) => { if (!ok) throw Error(label); };
const click = selector => {
  const button = $(selector);
  assert(button && !button.disabled, 'Unavailable '+selector);
  button.click();
};
async function wait(condition, label) {
  const start = performance.now();
  while (!condition()) {
    if (performance.now()-start>6000) throw Error(label+' '+($('#message')?.textContent ?? '')+' '+($('#edit-error')?.textContent ?? ''));
    await new Promise(resolve=>setTimeout(resolve,10));
  }
}
const ready = () => !$('#refresh').disabled;
const calls = action => fixture.calls.filter(call => call.action === action);
const frame = () => new Promise(resolve=>requestAnimationFrame(resolve));
async function measure(label, trigger, expected) {
  const start = trigger ? performance.now() : performance.getEntriesByName('admin-start')[0].startTime;
  const offset = trigger ? fixture.calls.length : 0;
  trigger?.();
  await wait(()=>ready() && count()===expected && !$('#editor').open, label);
  await frame();
  // Force layout before recording the time.
  $('#rows').getBoundingClientRect();
  const ms = performance.now()-start;
  const calls = fixture.calls.slice(offset);
  const sum = key => calls.reduce((n,c)=>n+c[key],0);
  await report(JSON.stringify({label,requests:calls.length,rows:sum('rows'),bytes:sum('bytes'),dom:count(),ms:ms.toFixed(1)}));
}

async function openRecord() {
  click('.edit-event');
  await wait(()=>$('#editor').open,'open current record');
}

async function table() {
  await measure('entry',null,50);
  assert(calls('events.select').length===1 && calls('events.select')[0].rows===51,'one page on entry');
  assert($('#page-prev').disabled && !$('#page-next').disabled,'initial navigation');
  const blocked = new Promise(resolve => document.addEventListener('securitypolicyviolation',
    event => resolve(event.effectiveDirective), {once:true}));
  await fetch('https://fixture.invalid/rest/v1/events').catch(()=>{});
  assert(await blocked === 'connect-src','external requests allowed');
  const ids = () => [...$('#rows').rows].map(row=>row.cells[2].textContent);
  const first = ids();
  click('#page-next');
  await wait(()=>ready() && count()===50,'second page');
  assert(new Set([...first,...ids()]).size===100 && $('#count').textContent.includes('51–100'),'equal date page boundary');
  click('#page-prev');
  await wait(()=>ready() && ids().join()===first.join(),'back to first page');
  await openRecord();
  assert([...document.querySelectorAll('#edit-fields [name]')].every(input=>input.labels?.length),'admin labels');
  $('[name=title]').value = 'Правка';
  $('[name=timezone]').value = 'Asia/Tokyo';
  await measure('save',()=>click('#save-edit'),50);
  expectSave(calls('save_local_events').at(-1).args,fixture.events[0].id,adminEdit);
  assert(fixture.events[0].title==='Правка' && fixture.events[0].timezone==='Asia/Tokyo','edit payload');
  await measure('delete',()=>click('.delete-event'),50);
  assert(fixture.events.length===500,'delete');
  assert(calls('categories.select').length===1 && calls('admin_list_users').length===1,'directory read repeated');
  location.href='/admin.html?size=10000&check=large';
}

async function large() {
  await measure('entry-10000',null,50);
  const lists=calls('events.select');
  assert(lists.length===1 && lists[0].rows===51 && !lists[0].args.fields.includes('image_path'),'large page');
  const metrics = fixture.calls.map(({action,rows,bytes,ms})=>({action,rows,bytes,ms:ms.toFixed(2)}));
  await report(JSON.stringify(metrics));
  const view = document.createElement('iframe');
  view.width=320;
  view.height=850;
  view.src='/admin.html?size=51';
  document.body.append(view);
  await wait(()=>view.contentDocument?.querySelector('#rows')?.rows.length===50,'narrow admin');
  for (const width of [320,390,600,960,1280]) {
    view.width=width;
    await frame();
    const doc=view.contentDocument;
    for (const selector of ['#event-filters','.event-tools','.event-pages']) {
      const box=doc.querySelector(selector);
      assert(box.scrollWidth<=box.clientWidth+1 && box.getBoundingClientRect().right<=width,selector+' overflow '+width);
    }
  }
  view.remove();
  location.href='/admin.html?size=101&check=pages';
}

async function pages() {
  await wait(()=>ready() && count()===50,'pages ready');
  const filter = (key,value) => {
    const field = $('#filter-'+key);
    field.value=value;
    field.dispatchEvent(new Event(key==='title'?'input':'change',{bubbles:true}));
  };
  const reset = async () => {
    click('#event-filters [type=reset]');
    await wait(()=>ready() && count()===50 && $('#page-prev').disabled,'reset');
  };
  const firstId = () => $('#rows').rows[0].cells[2].textContent;
  const last = async () => {
    click('#page-next');
    await wait(()=>ready() && $('#count').textContent.includes('51–100'),'page two');
    click('#page-next');
    await wait(()=>ready() && count()===1 && $('#page-next').disabled,'last row');
  };
  await last();
  assert($('#rows tr').classList.contains('event-draft'),'undated drafts last');
  filter('status','draft');
  await wait(()=>ready() && count()===4 && $('#page-prev').disabled,'filter resets page');
  filter('from','2026-12-24');
  await wait(()=>ready() && count()===0 && !$('#period-note').hidden,'draft without dates');
  filter('until','2026-12-01');
  await wait(()=>ready() && $('#message').textContent.includes('раньше'),'reversed dates');
  await reset();
  const first=fixture.events[0];
  first.start_date='2026-12-01';
  first.end_date='2027-01-03';
  filter('until','2026-12-15');
  filter('from','2026-12-10');
  await wait(()=>ready() && count()===1 && firstId()===first.id,'overlapping interval');
  await reset();

  const release=fixture.hold('events.select');
  filter('title','Событие');
  await wait(()=>fixture.calls.at(-1)?.waiting,'slow search');
  const old=fixture.calls.at(-1);
  filter('title','дЛинНОе');
  await wait(()=>ready() && count()===1 && firstId()===fixture.events[1].id,'newer search');
  assert(old.args.signal.aborted,'old HTTP request still active');
  release();
  await frame();
  assert(count()===1 && firstId()===fixture.events[1].id,'late result');
  filter('title','нет такого названия');
  await wait(()=>ready() && !count() && $('#count').textContent.includes('Ничего'),'empty search');
  await reset();

  first.title='Другая правка';
  await openRecord();
  assert($('[name=title]').value===first.title,'concurrent change not read');
  click('#cancel-edit');
  await last();
  const id=firstId();
  await openRecord();
  $('[name=title]').value='Последняя запись';
  click('#save-edit');
  await wait(()=>ready() && count()===1 && firstId()===id && $('#count').textContent.includes('101'),'keep last page');
  click('.delete-event');
  await wait(()=>ready() && count()===50 && $('#count').textContent.includes('51–100') && $('#page-next').disabled,'last page fallback');
  filter('status','draft');
  await wait(()=>ready() && count()===3,'remaining drafts');
  await openRecord();
  $('[name=start_date]').value='2026-12-01';
  $('[name=end_date]').value='2026-12-02';
  click('#save-edit');
  await wait(()=>ready() && count()===2 && $('#filter-status').value==='draft','move out of filter');
  const removed = firstId();
  fixture.events.splice(fixture.events.findIndex(row=>row.id===removed),1);
  click('.edit-event');
  await wait(()=>ready() && $('#message').textContent.includes('доступ изменился'),'lost access before editing');
  assert(!$('#editor').open,'opened deleted event');
  click('#refresh');
  await wait(()=>ready() && count()===1,'retry list');
  await report('passed-pages');
  location.href='/admin.html?size=0&check=actions';
}

function selectFile(patches) {
  const input = new DataTransfer();
  input.items.add(new File([JSON.stringify(patches)],'test.json',{type:'application/json'}));
  $('#file').files=input.files;
  $('#file').dispatchEvent(new Event('change'));
}

async function checkImport() {
  const release = fixture.hold('event_import_snapshot');
  selectFile([{title:'Старый файл'}]);
  await wait(()=>fixture.calls.at(-1)?.waiting,'old file pending');
  selectFile([{title:'Импорт',address:'Парк'}]);
  await wait(()=>!$('#import').disabled,'preview');
  release();
  await frame();
  assert($('.import-preview').textContent.includes('Импорт') && !$('.import-preview').textContent.includes('Старый файл'),'stale file');
  fixture.fail('apply_event_import');
  click('#import');
  await wait(()=>ready() && $('#message').textContent.includes('fixture'),'import failure');
  click('#import');
  await wait(()=>ready() && count()===2,'import');

  selectFile([{title:'Импорт',address:'Парк',description:'Правка'}, {title:'Пропустить'}]);
  const choose = () => {
    const update = $('.import-preview select');
    update.value='update:'+fixture.events[1].id;
    update.dispatchEvent(new Event('change'));
    const skip = document.querySelectorAll('.import-preview select')[1];
    skip.value='skip';
    skip.dispatchEvent(new Event('change'));
  };
  await wait(()=>$('.import-preview select'),'second preview');
  choose();
  fixture.changeRevision();
  click('#import');
  await wait(()=>ready() && $('#message').textContent.includes('Пересчитать предпросмотр'),'revision conflict');
  assert($('#import').disabled && !fixture.events[1].description,'conflicting import');
  click('#validation + button');
  await wait(()=>ready() && $('#message').textContent.includes('Предпросмотр обновлён'),'recalculate');
  assert(calls('apply_event_import').length===3 && !$('.import-preview select').value,'unexpected automatic retry or choice');
  choose();
  click('#import');
  await wait(()=>ready() && $('#message').textContent.includes('пропущено: 1'),'update and skip');
  assert(fixture.events[1].description==='Правка' && count()===2,'wrong update target');
}

async function actions() {
  await wait(ready,'empty list');
  assert(count()===0 && $('#clear').disabled,'empty');
  click('#create');
  $('[name=title]').value='Черновик';
  fixture.fail('save_local_events');
  click('#save-edit');
  await wait(()=>$('#edit-error').textContent.includes('fixture'),'save failure');
  expectSave(calls('save_local_events').at(-1).args,null,adminDraft);
  fixture.fail('events.select');
  click('#save-edit');
  $('#edit-form').dispatchEvent(new Event('submit',{cancelable:true}));
  await wait(()=>ready() && $('#message').textContent.includes('Таблица не обновлена'),'read after save');
  click('#refresh');
  await wait(()=>ready() && count()===1,'retry read');
  assert(fixture.events.length===1 && fixture.events[0].is_draft && calls('save_local_events').length===2,'duplicate write');
  fixture.events[0].pending_times={start_time:'16:04:03.123456', end_time:'17:05'};
  fixture.events[0].timezone='Asia/Tokyo';
  click('#refresh');
  await wait(ready,'reload pending times');
  await openRecord();
  assert($('[name=timezone]').value==='Asia/Tokyo' && $('[name=start_time]').value.startsWith('16:04:03')
    && $('[name=end_time]').value==='17:05','pending time fields');
  const image = new DataTransfer();
  const png = await new Promise(resolve=>document.createElement('canvas').toBlob(resolve));
  image.items.add(new File([png],'test.png',{type:'image/png'}));
  const picker = $('.event-image-editor input');
  picker.files=image.files;
  picker.dispatchEvent(new Event('change'));
  await wait(()=>!$('#save-edit').disabled,'image preview');
  fixture.fail('reserve_event_image');
  click('#save-edit');
  await wait(()=>$('#edit-error').textContent.includes('fixture: reserve_event_image'),'reservation error');
  assert(!calls('upload').length,'upload without reservation');
  fixture.fail('upload');
  click('#save-edit');
  await wait(()=>$('#edit-error').textContent.includes('fixture: upload'),'storage error');
  assert(!fixture.events[0].image_path,'image after failed upload');
  fixture.fail('save_local_events');
  click('#save-edit');
  await wait(()=>$('#edit-error').textContent.includes('fixture: save_local_events'),'write after upload');
  const [reservation,upload,write]=fixture.calls.slice(-3);
  assert(reservation.action==='reserve_event_image' && upload.action==='upload' && write.action==='save_local_events'
    && reservation.args.path===upload.args.path && upload.args.path===write.args.items[0].image_path
    && !fixture.events[0].image_path && $('#editor').open,'reservation/upload/save order');
  click('#save-edit');
  await wait(()=>ready() && fixture.events[0].image_path,'storage retry');
  const savedPath = fixture.events[0].image_path;
  assert(calls('save_local_events').at(-1).args.items[0].start_time==='16:04:03.123456','pending time precision');
  assert(savedPath!==upload.args.path,'retry must use a new path');
  fixture.fail('events.delete');
  click('.delete-event');
  await wait(()=>ready() && $('#message').textContent.includes('fixture'),'delete failure');
  assert(count()===1,'lost row');

  click('#categories-tab');
  await wait(()=>$('#category-rows tr'),'categories');
  $('[name=category-name]').value='Проверка';
  fixture.fail('categories.insert');
  click('#category-form button');
  await wait(()=>$('#categories-message').textContent.includes('fixture'),'category error');
  click('#category-form button');
  await wait(()=>$('#category-rows button'),'category created');
  click('#events-tab');
  await wait(ready,'category refresh');
  await openRecord();
  const category = $('[name=category_id]');
  const option = [...category.options].find(item=>item.text==='Проверка');
  assert(option,'missing new category');
  category.value=option.value;
  $('[name=start_time]').value='09:15';
  click('#save-edit');
  await wait(()=>ready() && $('#rows').textContent.includes('Проверка'),'updated category label');
  $('#filter-category').value=option.value;
  $('#filter-category').dispatchEvent(new Event('change'));
  await wait(()=>ready() && count()===1,'filter by new category');
  assert(calls('events.select').at(-1).args.filters.some(([key,,value])=>key==='category_id' && value===option.value),'category filter missing');
  assert(calls('save_local_events').at(-1).args.items[0].start_time==='09:15','edited time takes precedence');
  assert(fixture.events[0].image_path===savedPath && calls('upload').length===3,'existing image preserved');
  click('#categories-tab');
  await wait(()=>!$('#category-form button').disabled,'categories reopened');
  fixture.fail('categories.delete');
  click('#category-rows button');
  await wait(()=>$('#categories-message').textContent.includes('fixture'),'category delete failure');
  assert(fixture.events[0].category_id===option.value,'category changed after failure');
  click('#category-rows button');
  await wait(()=>!$('#category-rows button'),'category deleted');

  click('#users-tab');
  await wait(()=>$('#user-rows select'),'users');
  const role = $('#user-rows tr:last-child select');
  role.value='curator';
  role.dispatchEvent(new Event('change'));
  fixture.fail('admin_set_user_role');
  click('#user-rows tr:last-child button');
  await wait(()=>$('#users-message').textContent.includes('fixture'),'role failure');
  click('#user-rows tr:last-child button');
  await wait(()=>$('#users-message').textContent.includes('сохранена'),'role saved');

  click('#events-tab');
  await wait(ready,'events');
  assert(!$('#rows').textContent.includes('Проверка') && !$('#rows').textContent.includes('Неизвестная категория'),'category fallback');
  assert(!$('#filter-category').value && count()===1,'deleted category filter reset');
  assert(calls('categories.insert').length===2 && calls('admin_set_user_role').length===2,'duplicate listeners');
  await checkImport();
  const before = fixture.calls.length;
  window.confirm=()=>false;
  click('.delete-event');
  click('#clear');
  assert(before===fixture.calls.length && count()===2,'confirmation cancelled');
  window.confirm=()=>true;
  fixture.pendingImages=true;
  fixture.fail('cleanup-event-images');
  click('.delete-event');
  await wait(()=>ready() && count()===1,'delete despite cleanup failure');
  assert($('#message').textContent.includes('удалено') && $('#message').textContent.includes('очередь сохранена'),'cleanup warning');
  fixture.fail('clear_all_events');
  click('#clear');
  await wait(()=>ready() && $('#message').textContent.includes('fixture'),'clear failure');
  click('#clear');
  await wait(()=>ready() && count()===0,'clear');
  assert(calls('cleanup-event-images').length===2,'cleanup after clear');
  await report('passed-actions');
  location.href='/admin.html?size=12&check=session';
}

async function session() {
  await wait(()=>ready() && count()===12,'initial session');
  selectFile([{title:'Снимок администратора'}]);
  await wait(()=>!$('#import').disabled,'admin preview');
  click('#create');
  fixture.role('curator');
  await wait(()=>ready() && count()===6 && $('#users-tab').hidden,'curator');
  assert(!$('#editor').open && !$('#edit-fields').children.length && !$('.import-preview')
    && !$('#validation').textContent && !$('#file').files.length,'session reset');
  const ids = fixture.events.filter((_,index)=>index%2===1).map(event=>event.id);
  assert([...$('#rows').rows].every(row=>ids.includes(row.cells[2].textContent)),'curator rows');
  const response = calls('events.select').at(-1);
  assert(response.rows===6 && response.creators.length===1 && response.creators[0]===fixture.events[1].creator_id,'foreign curator data');
  const release = fixture.hold('events.select');
  click('#refresh');
  await wait(()=>fixture.calls.at(-1)?.waiting,'delayed read');
  fixture.role('user');
  await wait(()=>$('#auth-message').textContent.includes('Ваша роль'),'access denied');
  const state = () => $('#admin-content').innerHTML;
  const denied = state();
  assert(count()===0 && !$('#message').textContent && !ready(),'stale data on access loss');
  release();
  await wait(()=>!fixture.calls.at(-1).waiting,'released');
  await frame();
  assert($('#auth-dialog').open && denied===state(),'late response after denial');
  click('#logout');
  await wait(()=>$('#auth-message').textContent.includes('Войдите'),'guest');
  fixture.role('admin');
  await wait(()=>ready() && count()===12,'sign in');
  const old = fixture.hold('events.select');
  click('#refresh');
  await wait(()=>fixture.calls.at(-1)?.waiting,'old admin request');
  const next = fixture.hold('events.select');
  fixture.role('curator');
  await wait(()=>fixture.calls.at(-1)?.role==='curator' && fixture.calls.at(-1).waiting,'new session request');
  const loading = state();
  old();
  await frame();
  assert(loading===state() && !ready(),'old response unlocked new session');
  next();
  await wait(()=>ready() && count()===6,'new session ready');
  await openRecord();
  assert(!$('.event-image-editor'),'curator image controls');
  click('#save-edit');
  await wait(()=>ready() && !$('#editor').open,'curator save');
  assert(!Object.hasOwn(calls('save_local_events').at(-1).args.items[0],'image_path'),'curator image payload');
  click('.delete-event');
  await wait(()=>ready() && count()===5,'curator delete');
  assert(!calls('has_pending_image_cleanup').length,'curator cleanup');
  await report('passed-session');
  location.href='/index.html?size=501&check=map&markers=dom';
}

async function checkEditorWidths() {
  for (const width of [320,390,600,1280]) {
    const frame = document.createElement('iframe');
    frame.width=width;
    frame.height=790;
    frame.src='/tests/ui/editor.html';
    const loaded = new Promise(resolve=>frame.onload=resolve);
    document.body.append(frame);
    await loaded;
    const find = selector => frame.contentDocument.querySelector(selector);
    find('#session').click();
    find('#my-events').click();
    await wait(()=>find('.favorite-event-title'),'list '+width);
    find('.favorite-event-title').click();
    await wait(()=>find('.user-event-editor[open] form'),'edit '+width);
    const form=find('.user-event-editor form');
    const fields=form.querySelector('.user-event-fields');
    assert(fields.scrollWidth<=fields.clientWidth+1,'form overflow '+width);
    assert(form.elements.chat_url.value==='https://example.org/chat' &&
      form.elements.start_time.value.startsWith('18:00') && form.elements.end_time.value.startsWith('20:00'),'stored values '+width);
    form.requestSubmit();
    await wait(()=>find('#result').textContent.includes('Сохранено'),'save '+width);
    frame.remove();
    await report('passed-editor-'+width);
  }
}

async function map() {
  const duration = name => performance.getEntriesByName(name).at(-1)?.duration.toFixed(2);
  await wait(()=>duration('markers'),'map markers');
  const markers = document.querySelectorAll('.maplibregl-marker').length;
  const rows = fixture.calls.filter(c=>c.action==='events.select').reduce((n,c)=>n+c.rows,0);
  assert(rows>0 && markers===rows,'markers '+markers+' rows '+rows);
  await report(JSON.stringify({rows,markers,loadMs:duration('loadEvents'),markersMs:duration('markers')}));
  fixture.fail('events.select');
  $('#start').dispatchEvent(new Event('change'));
  await wait(()=>$('#status').textContent.includes('Не удалось загрузить события'),'map error');
  assert(!$('.maplibregl-marker'),'stale markers');
  $('#start').dispatchEvent(new Event('change'));
  await wait(()=>document.querySelectorAll('.maplibregl-marker').length===rows,'map retry');
  await checkDefault(import.meta.env.VITE_MAP_MARKERS_MODE,wait,assert);
  await report('passed-default-'+import.meta.env.VITE_MAP_MARKERS_MODE);
  for (const width of [390,1280]) {
    await checkMap(width,wait,assert);
    await report('passed-map-'+width);
  }
  for(const mode of ['layers','clusters']) for(const width of [390,1280]){
    await checkLayers(width,mode,wait,assert);
    await report('passed-'+mode+'-'+width);
  }
  for (const width of [390,1280]) await compareClusters(width,wait,assert,report);
  await checkEditorWidths();
  await report('passed-baseline');
}

if (check) {
  window.confirm=()=>true;
  window.addEventListener('unhandledrejection', event=>report('failed '+event.reason));
  window.addEventListener('error', event=>report('failed '+event.message));
  try { await ({table,large,pages,actions,session,map})[check](); }
  catch(error) { await report('failed '+check+' '+error.stack); }
} else {
  window.fixture = fixture;
}
