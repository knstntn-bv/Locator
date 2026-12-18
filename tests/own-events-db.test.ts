import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
test('own event drafts, publication, local times, ownership and migration', async t => {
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


  // Check the migration against the preceding cumulative definition as well.
  const migration = await readFile(new URL('../supabase/migrations/022_own_events.sql', import.meta.url), 'utf8');
  await db.exec(`drop trigger protect_user_event on events; drop function protect_user_event(); drop policy "Own event insert" on events; drop policy "Own event update" on events; drop policy "Own event delete" on events;`);
  await db.exec(migration);
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  await db.query(`insert into auth.users values ($1,'a@example.com','{"name":"Alice"}'),($2,'b@example.com','{"name":"Bob"}')`,[a,b]);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[a]);
  await db.exec('set role authenticated');
  const save = async (item: object, id: string | null = null) => db.query('select save_local_events($1::jsonb,$2::uuid)',[JSON.stringify([item]),id]);
  await save({});
  const draft = (await db.query<{id:string;creator_id:string;organizer_id:string;is_draft:boolean}>('select * from events')).rows[0];
  assert.equal(draft.is_draft,true); assert.equal(draft.creator_id,draft.organizer_id);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[b]);
  assert.equal((await db.query('select * from events')).rows.length,0);
  await assert.rejects(save({title:'stolen'},draft.id));
  assert.equal((await db.query('delete from events where id=$1 returning id',[draft.id])).rows.length,0);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[a]);
  const full = {title:'Published',start_date:'2026-12-20',end_date:'2026-12-20',latitude:55,longitude:37};
  await save(full,draft.id);
  assert.equal((await db.query<{is_draft:boolean}>('select is_draft from events')).rows[0].is_draft,false);
  await assert.rejects(db.query('update events set organizer_id=null where id=$1',[draft.id]));
  await assert.rejects(save({...full,image_path:null},draft.id));
  await save({start_time:'18:30'},draft.id);
  const pending = (await db.query<{pending_times:{start_time:string};is_draft:boolean}>('select pending_times,is_draft from events')).rows[0];
  assert.equal(pending.pending_times.start_time,'18:30'); assert.equal(pending.is_draft,true);
  await save({...full,start_time:'18:30'},draft.id);
  assert.equal((await db.query<{starts_at:string|null}>('select starts_at from events')).rows[0].starts_at !== null,true);
  await db.exec('set role anon');
  await assert.rejects(save({}));
  await db.exec('set role authenticated');
  await db.query('delete from events where id=$1',[draft.id]);
  assert.equal((await db.query('select * from events')).rows.length,0);
});
