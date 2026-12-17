import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('favorites schema and migration enforce ownership, publication and cascading deletion', async t => {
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

  await db.exec('drop table public.event_favorites');
  await db.exec(await readFile(new URL('../supabase/migrations/021_event_favorites.sql', import.meta.url), 'utf8'));
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  await db.query(`insert into auth.users values ($1,'a@example.com','{"name":"Alice"}'),($2,'b@example.com','{"name":"Bob"}')`, [a,b]);
  const users = (await db.query<{id:string}>('select id from public.users order by name')).rows;
  const event = (await db.query<{id:string}>(`insert into public.events(title,start_date,end_date,latitude,longitude,creator_id) values ('Event','2026-12-20','2026-12-20',55,37,$1) returning id`,[users[0].id])).rows[0].id;
  const draft = (await db.query<{id:string}>('insert into public.events(creator_id) values ($1) returning id',[users[0].id])).rows[0].id;
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[a]);
  await db.exec('set role authenticated');
  await db.query('insert into public.event_favorites(event_id) values ($1) on conflict do nothing',[event]);
  await db.query('insert into public.event_favorites(event_id) values ($1) on conflict do nothing',[event]);
  assert.equal((await db.query('select * from public.event_favorites')).rows.length,1);
  await assert.rejects(db.query('insert into public.event_favorites(user_id,event_id) values ($1,$2)',[users[1].id,event]));
  await assert.rejects(db.query('insert into public.event_favorites(event_id) values ($1)',[draft]));
  await assert.rejects(db.exec('update public.event_favorites set created_at=now()'));
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[b]);
  assert.equal((await db.query('select * from public.event_favorites')).rows.length,0);
  await db.exec('delete from public.event_favorites');
  await db.exec('set role anon');
  await assert.rejects(db.exec('select * from public.event_favorites'));
  await db.exec('reset role');
  assert.equal((await db.query('select * from public.event_favorites')).rows.length,1);
  await db.query('delete from public.events where id=$1',[event]);
  assert.equal((await db.query('select * from public.event_favorites')).rows.length,0);
});
