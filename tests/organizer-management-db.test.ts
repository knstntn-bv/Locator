import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
test('organizer manages another creator event, creator cannot manage, admin retains access', async t => {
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



  await db.exec(await readFile(new URL('../supabase/migrations/027_organizer_event_management.sql',import.meta.url),'utf8'));
  const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222', c='33333333-3333-4333-8333-333333333333';
  await db.query(`insert into auth.users values ($1,'a@example.com','{"name":"Alice"}'),($2,'b@example.com','{"name":"Bob"}'),($3,'c@example.com','{"name":"Admin"}')`,[a,b,c]);
  await db.exec(`update users set role='admin' where name='Admin'`);
  const profiles=(await db.query<{name:string;id:string}>('select id,name from users')).rows;
  const creator=profiles.find(p=>p.name==='Alice')!.id, organizer=profiles.find(p=>p.name==='Bob')!.id;
  const id=(await db.query<{id:string}>(`insert into events(creator_id,organizer_id,visibility) values($1,$2,'creator') returning id`,[creator,organizer])).rows[0].id;
  const login=async (authId:string)=>{await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[authId]); await db.exec('set role authenticated');};
  const save=async ()=>db.query('select save_local_events($1::jsonb,$2::uuid)',[JSON.stringify([{title:'Changed'}]),id]);
  await login(a);
  await assert.rejects(save());
  assert.equal((await db.query('delete from events where id=$1 returning id',[id])).rows.length,0);
  await login(b);
  assert.equal((await db.query('select id from events where id=$1',[id])).rows.length,1);
  await save();
  assert.equal((await db.query<{creator_id:string}>('select creator_id from events where id=$1',[id])).rows[0].creator_id,creator);
  await assert.rejects(db.query('update events set organizer_id=$1 where id=$2',[creator,id]));
  await login(c);
  await db.query('update events set title=$1 where id=$2',['Admin edit',id]);
  assert.equal((await db.query('select * from events where id=$1',[id])).rows.length,1);
  await login(b);
  assert.equal((await db.query('delete from events where id=$1 returning id',[id])).rows.length,1);
  await login(c);
  await db.query(`insert into events(organizer_id) values($1)`,[organizer]);
  assert.equal((await db.query('delete from events returning id')).rows.length,1);
});
