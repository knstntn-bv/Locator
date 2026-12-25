import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

for (const upgrade of [false, true]) test(`subscriptions, roles and event sources (${upgrade ? 'migration' : 'schema'})`, async t => {
  const db = new PGlite(); t.after(() => db.close());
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
  const authIds = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];
  for (const [i, id] of authIds.entries()) await db.query(`insert into auth.users values($1,$2,$3::jsonb)`, [id, `${i}@example.com`, JSON.stringify({name:`User${i}`})]);
  const profiles = (await db.query<{id:string}>('select id from users order by name')).rows.map(row => row.id);
  if (upgrade) {
    // Reconstruct the pre-030 table without the later personal-event trigger.
    await db.exec('drop trigger initial_organizer_mark on events');
    await db.exec(`drop function list_my_subscriptions(integer,integer); drop table user_subscriptions; alter table events drop column event_kind;`);
    await db.query(`insert into events(creator_id,organizer_id) values($1,$1),($1,null)`,[profiles[0]]);
    await db.exec(await readFile(new URL('../supabase/migrations/030_user_subscriptions.sql', import.meta.url),'utf8'));
    assert.deepEqual((await db.query<{event_kind:string}>('select event_kind from events order by event_kind')).rows.map(row=>row.event_kind), ['general','personal']);
  }
  await db.exec(`update users set role = case name when 'User0' then 'admin' when 'User1' then 'curator' when 'User2' then 'read-only' else 'user' end`);
  const login = async (index: number) => {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[authIds[index]]);
    await db.exec('set role authenticated');
  };
  for (let i=0;i<4;i++) {
    await login(i);
    const target = profiles[(i+1)%4];
    await db.query('insert into user_subscriptions(publisher_id) values($1)',[target]);
    await db.query('insert into user_subscriptions(publisher_id) values($1) on conflict do nothing',[target]);
    assert.equal((await db.query('select * from user_subscriptions')).rows.length,1);
    await assert.rejects(db.query('insert into user_subscriptions(publisher_id) values($1)',[profiles[i]]));
    await assert.rejects(db.query('insert into user_subscriptions(subscriber_id,publisher_id) values($1,$2)',[target,profiles[i]]));
    await assert.rejects(db.exec('update user_subscriptions set created_at=now()'));
  }
  await login(1);
  await db.query('insert into user_subscriptions(publisher_id) values($1)',[profiles[0]]);
  await login(0);
  const ownList = (await db.query<{id:string;name:string;follows_you:boolean}>('select * from list_my_subscriptions()')).rows;
  assert.deepEqual(ownList,[{id:profiles[1],name:'User1',follows_you:true}]);
  // Other accounts' outgoing subscriptions and personal data remain private.
  assert.equal((await db.query('delete from user_subscriptions where subscriber_id=$1 returning *',[profiles[1]])).rows.length,0);
  await db.exec('set role anon');
  await assert.rejects(db.exec('select * from user_subscriptions'));
  await assert.rejects(db.exec('select * from list_my_subscriptions()'));

  const payload = {title:'Event',start_date:'2026-12-10',end_date:'2026-12-10',latitude:55,longitude:37};
  await login(1);
  await db.query('select save_local_events($1::jsonb)',[JSON.stringify([{...payload}])]);
  const common = (await db.query<{id:string;event_kind:string;creator_id:string}>(`select id,event_kind,creator_id from events where title='Event'`)).rows[0];
  assert.equal(common.event_kind,'general'); assert.equal(common.creator_id,profiles[1]);
  await db.query('select save_local_events($1::jsonb)',[JSON.stringify([{...payload,title:'Personal',event_kind:'personal',organizer_id:profiles[0]}])]);
  const personal = (await db.query<{id:string;organizer_id:string}>(`select id,organizer_id from events where title='Personal'`)).rows[0];
  assert.equal(personal.organizer_id,profiles[1]);
  await db.query('select save_local_events($1::jsonb,$2::uuid)',[JSON.stringify([{...payload,title:'Edited'}]),personal.id]);
  assert.equal((await db.query<{event_kind:string}>('select event_kind from events where id=$1',[personal.id])).rows[0].event_kind,'personal');
  await login(2); // read-only can follow/unfollow and favorite, but cannot create events.
  await assert.rejects(db.query('select save_local_events($1::jsonb)',[JSON.stringify([payload])]));
  await db.query('insert into event_favorites(event_id) values($1)',[personal.id]);
  await db.query('delete from event_favorites where event_id=$1',[personal.id]);
  await db.query('delete from user_subscriptions where publisher_id=$1',[profiles[3]]);
  assert.equal((await db.query('select * from list_my_subscriptions()')).rows.length,0);
  await db.query('insert into user_subscriptions(publisher_id) values($1)',[profiles[3]]); // undo
  assert.equal((await db.query('select * from list_my_subscriptions()')).rows.length,1);
  // Following never changes access to private events or drafts.
  await login(1);
  await db.query('select save_local_events($1::jsonb)',[JSON.stringify([{...payload,title:'Private',visibility:'creator',event_kind:'personal'},{title:'Draft',event_kind:'personal'}])]);
  await login(2);
  await db.query('insert into user_subscriptions(publisher_id) values($1)',[profiles[1]]);
  assert.equal((await db.query(`select * from events where title in ('Private','Draft')`)).rows.length,0);
  await db.exec('reset role');
  await db.query('delete from auth.users where id=$1',[authIds[3]]);
  // Auth deletion detaches the existing application profile; subscriptions follow profile lifecycle.
  await db.query('delete from users where id=$1',[profiles[3]]);
  assert.equal((await db.query('select * from user_subscriptions where subscriber_id=$1 or publisher_id=$1',[profiles[3]])).rows.length,0);
});
