import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
test('share links disclose private data only to organizer; creator permissions remain technical', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  `);
  await db.exec(await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));


  await db.exec(`drop function shared_event(uuid);
    alter policy "Insert own favorites" on event_favorites with check (user_id = public.current_user_id());
    drop function event_audience_visible(text,uuid);`);
  await db.exec(await readFile(new URL('../supabase/migrations/031_event_sharing.sql',import.meta.url),'utf8'));
  const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
  for(const [i,id] of ids.entries()) await db.query(`insert into auth.users values($1,$2,$3::jsonb)`,[id,`${i}@example.com`,JSON.stringify({name:`User${i}`})]);
  await db.exec(`update users set role='admin' where name='User2'`);
  const profiles=(await db.query<{id:string}>('select id from users order by name')).rows.map(row=>row.id);
  const hidden=(await db.query<{id:string}>(`insert into events(title,start_date,end_date,latitude,longitude,visibility,creator_id,organizer_id) values('Secret','2026-12-20','2026-12-20',55,37,'creator',$1,$2) returning id`,[profiles[0],profiles[1]])).rows[0].id;
  const draft=(await db.query<{id:string}>('insert into events(creator_id,organizer_id) values($1,$2) returning id',[profiles[0],profiles[1]])).rows[0].id;
  const pub=(await db.query<{id:string}>(`insert into events(title,start_date,end_date,latitude,longitude,creator_id) values('Public','2026-12-20','2026-12-20',55,37,$1) returning id`,[profiles[0]])).rows[0].id;
  const login=async(i:number)=>{await db.exec('reset role');await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[ids[i]]);await db.exec('set role authenticated');};
  const shared=async(id:string)=>(await db.query<{value:{status:string;event?:{title:string}}}>('select shared_event($1) as value',[id])).rows[0].value;
  await login(0); // creator, not organizer
  assert.deepEqual(await shared(hidden),{status:'private'});
  assert.equal((await db.query('select * from events where id=$1',[hidden])).rows.length,0);
  await assert.rejects(db.query('insert into event_favorites(event_id) values($1)',[hidden]));
  await login(1);
  assert.equal((await shared(hidden)).event?.title,'Secret');
  await db.query('insert into event_favorites(event_id) values($1)',[hidden]);
  assert.deepEqual(await shared(draft),{status:'unavailable'});
  await login(2); // admin moderation read remains available, audience/share access does not
  assert.equal((await db.query('select * from events where id=$1',[hidden])).rows.length,1);
  assert.deepEqual(await shared(hidden),{status:'private'});
  await assert.rejects(db.query('insert into event_favorites(event_id) values($1)',[hidden]));
  await db.exec(`set role anon; select set_config('request.jwt.claim.sub','',false)`);
  assert.deepEqual(await shared(hidden),{status:'private'});
  assert.equal((await shared(pub)).event?.title,'Public');
  assert.deepEqual(await shared('99999999-9999-4999-8999-999999999999'),{status:'unavailable'});
  await db.exec('reset role');
  await db.query(`update users set role='curator' where id=$1`,[profiles[0]]);
  await login(0);
  assert.equal((await db.query('select * from events where id=$1',[hidden])).rows.length,1);
  assert.deepEqual(await shared(hidden),{status:'private'});
});
