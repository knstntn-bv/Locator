import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { loadAdminPage, loadAdminEvent, resolveAdminPage, ADMIN_PAGE_SIZE } from '../src/admin/page.ts';

function fixture(adminRole = false, rows = 51) {
  const calls: URLSearchParams[] = [];
  const client = createClient('https://fixture.invalid','fixture', {
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global: {fetch: async (url, init) => {
      calls.push(new URL(String(url)).searchParams);
      assert.doesNotMatch(new Headers(init?.headers).get('prefer') ?? '',/count=/);
      return Response.json(Array.from({length:rows},(_,id)=>({id})));
    }},
  });
  return {calls,client,adminRole,currentProfileId:'curator'};
}

test('curator page scopes by creator, ordered before inclusive 51-row range', async()=>{
  const db = fixture();
  const result = await loadAdminPage(db,1,ADMIN_PAGE_SIZE,{},new AbortController().signal);
  assert.equal(db.calls.length,1);
  const [query] = db.calls;
  assert.equal(query.get('creator_id'),'eq.curator');
  assert.equal(query.has('organizer_id'),false);
  assert.equal(query.get('order'),'start_date.asc.nullslast,id.asc');
  assert.equal(query.get('offset'),'50');
  assert.equal(query.get('limit'),'51');
  assert.ok(query.get('select')?.includes('pending_times'));
  assert.ok(!query.get('select')?.includes('image_path'));
  assert.equal(result.rows.length,50);
  assert.equal(result.hasNext,true);
});

test('admin has no creator restriction, exactly 50 records is a final page', async()=>{
  const db = fixture(true,50);
  const result = await loadAdminPage(db,0,50,{},new AbortController().signal);
  assert.equal(db.calls[0].has('creator_id'),false);
  assert.equal(result.hasNext,false);
});

test('server search escapes SQL wildcards, combines status, category and overlapping dates',async()=>{
  const db = fixture(true,0);
  const filters = {title:'  50%_off  ',category:'music',status:'published' as const,from:'2027-01-03',until:'2027-01-07'};
  const signal = new AbortController().signal;
  await loadAdminPage(db,0,50,filters,signal);
  const [query] = db.calls;
  assert.equal(query.get('title'),'ilike.%50\\%\\_off%');
  assert.equal(query.get('category_id'),'eq.music');
  assert.equal(query.get('is_draft'),'eq.false');
  assert.equal(query.get('end_date'),'gte.2027-01-03');
  assert.equal(query.get('start_date'),'lte.2027-01-07');
  await loadAdminPage(db,0,50,{from:filters.from,status:'draft'},signal);
  assert.equal(db.calls[1].get('start_date'),'not.is.null');
  assert.equal(db.calls[1].get('is_draft'),'eq.true');
  await loadAdminPage(db,0,50,{until:filters.until},signal);
  assert.equal(db.calls[2].get('end_date'),'not.is.null');
  await assert.rejects(loadAdminPage(db,0,50,{...filters,from:'2028-01-01'},signal),/раньше/);
  assert.equal(db.calls.length,3);
});

test('editor checks creator again and handles a missing record',async()=>{
  const db = fixture(false,0);
  await assert.rejects(loadAdminEvent(db,'item',new AbortController().signal),/доступ изменился/);
  assert.equal(db.calls[0].get('id'),'eq.item');
  assert.equal(db.calls[0].get('creator_id'),'eq.curator');
  assert.equal(db.calls[0].get('select'),'*');
});

for (const length of [0, 1, 50, 101, 1000]) {
  test('after concurrent deletion finds the last remaining page of '+length+' rows', async()=>{
    let queries=0;
    const client=createClient('https://fixture.invalid','fixture',{
      auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
      global:{fetch:async url=>{
        queries++;
        const query = new URL(String(url)).searchParams;
        const offset = Number(query.get('offset'));
        if (offset>length) return Response.json({code:'PGRST103',message:'range'},{status:416});
        return Response.json(Array.from({length:Math.min(length-offset,51)},(_,i)=>({id:offset+i})));
      }},
    });
    const result=await resolveAdminPage({client,adminRole:true,currentProfileId:'admin'},199,{},new AbortController().signal);
    assert.equal(result.page,Math.max(0,Math.ceil(length/50)-1));
    assert.equal(result.hasNext,false);
    assert.equal(result.rows.length,length-result.page*50);
    assert.ok(queries<=11);
  });
}
