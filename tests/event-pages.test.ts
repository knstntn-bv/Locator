import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { readAdminUsers, readCategories, readMapEvents, readOwnEvents } from '../src/data/event-pages.ts';

// Exercise the installed Supabase query builder, replacing only the HTTP transport.
function fixture() {
  const calls: {url: URL; count: boolean; signal: AbortSignal | null | undefined}[] = [];
  const db = createClient('https://fixture.invalid','fixture', {
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global: {fetch: async (input, init) => {
      const url = new URL(String(input));
      const count = new Headers(init?.headers).get('prefer')?.includes('count=exact') ?? false;
      calls.push({url,count,signal:init?.signal});
      const offset = Number(url.searchParams.get('offset'));
      const limit = Math.min(2,Number(url.searchParams.get('limit')));
      const data = [{id:'a'},{id:'b'},{id:'c'}].slice(offset,offset+limit);
      return Response.json(data,{headers:{'Content-Range':offset+'-'+(offset+data.length-1)+'/'+(count?'3':'*')}});
    }},
  });
  return {calls,db};
}

for (const spec of [
  {name:'map',path:'events',order:'start_date.asc,id.asc'},
  {name:'friends',path:'events',order:'start_date.asc,id.asc'},
  {name:'own',path:'events',order:'start_date.asc.nullsfirst,id.asc'},
  {name:'categories',path:'categories',order:'name.asc,id.asc'},
  {name:'users',path:'rpc/admin_list_users',order:'created_at.asc,id.asc'},
]) {
  test(spec.name+' repeats filters and ordering, honors a smaller server cap and forwards cancellation',async()=>{
    const {calls,db} = fixture();
    const controller = new AbortController();
    const {signal} = controller;
    const rows = spec.name==='users' ? await readAdminUsers(db,signal)
      : spec.name==='categories' ? await readCategories(db,signal)
      : spec.name==='own' ? await readOwnEvents(db,'owner',signal)
      : await readMapEvents(db,'2026-12-01','2026-12-31',signal,spec.name==='friends');
    assert.deepEqual(rows.map(row=>row.id),['a','b','c']);
    assert.deepEqual(calls.map(({url,count})=>[url.searchParams.get('offset'),url.searchParams.get('limit'),count]),
      [['0','500',true],['2','2',false]]);
    controller.abort();
    for (const call of calls) {
      assert.equal(call.signal?.aborted,true);
      assert.equal(call.url.pathname,'/rest/v1/'+spec.path);
      const params = call.url.searchParams;
      assert.equal(params.get('order'),spec.order);
      if (spec.name==='map' || spec.name==='friends') {
        assert.equal(params.get('start_date'),'lte.2026-12-31');
        assert.equal(params.get('end_date'),'gte.2026-12-01');
        assert.equal(params.get('is_draft'),'eq.false');
        assert.equal(params.get('in_event_audience'),'eq.true');
        assert.equal(params.get('in_friend_plans'),spec.name==='friends'?'eq.true':null);
        assert.match(params.get('select')!,/category:categories\(name\)/);
      } else if (spec.name==='own') {
        assert.equal(params.get('organizer_id'),'eq.owner');
        assert.equal(params.get('event_kind'),'eq.personal');
        assert.equal(params.has('is_draft'),false);
      }
    }
  });
}
