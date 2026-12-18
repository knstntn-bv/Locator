import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
test('visibility defaults, upgrade, RPC and read access', async t => {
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


  await db.exec('alter table events drop constraint events_visibility_check');
  await db.exec(await readFile(new URL('../supabase/migrations/025_event_visibility_access.sql',import.meta.url),'utf8'));
  const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222';
  await db.query(`insert into auth.users values ($1,'a@example.com','{"name":"Alice"}'),($2,'b@example.com','{"name":"Bob"}')`,[a,b]);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[a]); await db.exec('set role authenticated');
  const full={title:'Hidden',start_date:'2026-12-20',end_date:'2026-12-20',latitude:55,longitude:37};
  const save=async (patch:object,id:string|null=null)=>db.query('select save_local_events($1::jsonb,$2::uuid)',[JSON.stringify([patch]),id]);
  await save({...full,visibility:'creator'});
  const id=(await db.query<{id:string}>('select id from events')).rows[0].id;
  await save(full,id);
  assert.equal((await db.query<{visibility:string}>('select visibility from events')).rows[0].visibility,'creator');
  assert.equal((await db.query<{name:string|null}>('select event_organizer_name($1) as name',[id])).rows[0].name,'Alice');
  await db.exec("set role anon; select set_config('request.jwt.claim.sub','',false)");
  assert.equal((await db.query<{name:string|null}>('select event_organizer_name($1) as name',[id])).rows[0].name,null);
  assert.equal((await db.query('select * from events')).rows.length,0);
  await db.exec('set role authenticated'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[b]);
  assert.equal((await db.query('select * from events')).rows.length,0);
  await assert.rejects(db.query('insert into event_favorites(event_id) values ($1)',[id]));
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[a]);
  await assert.rejects(save({...full,visibility:null},id)); await assert.rejects(save({...full,visibility:'friends'},id));
  await save({...full,visibility:'public'},id);
  await db.exec('set role anon'); assert.equal((await db.query('select * from events')).rows.length,1);
  await db.exec('reset role'); await db.exec(`update users set role='admin' where name='Bob'`);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[a]); await db.exec('set role authenticated');
  await save({...full,visibility:'creator'},id);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[b]);
  assert.equal((await db.query('select * from events')).rows.length,1);
  // Separate old-data upgrade: 024 backfills rows created before 023.
  const old = new PGlite(); t.after(()=>old.close());
  await old.exec('create table events(id int primary key); insert into events values(1),(2)');
  for(const name of ['023_add_event_visibility.sql','024_backfill_event_visibility.sql']) await old.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'));
  assert.deepEqual((await old.query('select visibility from events order by id')).rows,[{visibility:'public'},{visibility:'public'}]);
});
