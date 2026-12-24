import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { socialFixture } from './social-fixture.ts';
import { buildImportPlan, parseImportPatches, normalizeIdentity, type ImportSnapshot } from '../src/incremental-import.ts';

for (const mode of ['schema','migrations']) test('import creates public events and preserves audience via '+mode, async t => {
  const {db,a,login,rows}=await socialFixture(t,mode);
  await db.query("update users set role='admin' where id=$1",[a]);
  await login(0);
  const patch={title:'Picnic',address:'Park',start_date:'2099-01-01',end_date:'2099-01-01',latitude:55,longitude:37};
  const apply=(operation:object)=>rows("select apply_event_import($1, event_import_snapshot()->>'revision')",JSON.stringify([operation]));
  await assert.rejects(apply({action:'create',patch:{...patch,visibility:'creator'}}),/protected import field/);
  await apply({action:'create',patch});
  const [created]=await rows('select id,visibility from events');
  assert.equal(created.visibility,'public');
  const target=String(created.id);
  for (const audience of ['invite','friends','creator','public']) {
    await rows('update events set visibility=$1,organizer_id=$2 where id=$3',audience,a,target);
    const snapshot=(await rows('select event_import_snapshot() as data'))[0].data as ImportSnapshot;
    assert.ok(!('visibility' in snapshot.records[0].input));
    const operation={action:'update',target,patch:{...patch,cost:audience}};
    await assert.rejects(apply({...operation,patch:{...patch,visibility:'public'}}),/protected import field/);
    await apply(operation);
    assert.deepEqual(await rows('select visibility,cost from events'),[{visibility:audience,cost:audience}]);
  }
});

test('incremental import on PostgreSQL engine: schema, migration, atomicity, preservation and access', async t => {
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
  // The standalone migration must compile against the same preceding schema.
  await db.exec(`drop function public.apply_event_import(jsonb,text); drop function public.event_import_snapshot(); drop function public.event_import_matches(jsonb,jsonb); drop function public.event_import_normalize(text); drop function public.event_import_input(public.events);`);
  await db.exec(await readFile(new URL('../supabase/migrations/020_incremental_event_import.sql', import.meta.url), 'utf8'));
  const authId = '11111111-1111-4111-8111-111111111111';
  await db.query(`insert into auth.users values ($1,'admin@example.com','{"name":"Admin"}');`, [authId]);
  await db.exec(`update public.users set role = 'admin';`);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [authId]);
  await db.exec('set role authenticated');
  const snapshot = async () => (await db.query<{ data: ImportSnapshot }>('select public.event_import_snapshot() as data')).rows[0].data;
  const apply = async (operations: unknown[], revision: string) => (await db.query<{ data: { created: number; updated: number; unchanged: number; skipped: number } }>('select public.apply_event_import($1::jsonb,$2) as data', [JSON.stringify(operations), revision])).rows[0].data;
  const raw = { title: 'Встреча', location_name: 'Клуб', address: 'Москва, Лесная, 1', start_date: '2026-12-20', end_date: '2026-12-20', start_time: '18:00', end_time: '20:00', latitude: 55, longitude: 37, description: 'Вручную', cost: '500' };
  const make = async () => apply([{ action: 'create', patch: raw }], (await snapshot()).revision);
  await t.test('SQL normalization agrees with preview including Cyrillic, whitespace and quotation marks', async () => {
    for (const value of ['  ВСТРЕЧА  ', '\t«КЛУБ»\n  Москва ', '“Клуб”', 'Ｆｏｏ']) {
      const normalized = (await db.query<{ value: string }>('select public.event_import_normalize($1) as value', [value])).rows[0].value;
      assert.equal(normalized, normalizeIdentity(value));
    }
  });
  await t.test('creates event and reimport updates in place, preserving missing fields', async () => {
    assert.equal((await make()).created, 1);
    const before = await snapshot(); const target = before.records[0].id;
    const patches = parseImportPatches(JSON.stringify([{ title: raw.title, address: raw.address, start_date: raw.start_date, cost: '600' }]));
    const plan = buildImportPlan(patches, before);
    assert.equal(plan[0].choice, `update:${target}`);
    assert.equal((await apply([{ action: 'update', target, patch: patches[0] }], before.revision)).updated, 1);
    const after = await snapshot(); assert.equal(after.records.length, 1); assert.equal(after.records[0].id, target);
    assert.equal(after.records[0].input.description, 'Вручную'); assert.equal(after.records[0].input.cost, '600');
    assert.equal((await apply([{ action: 'update', target, patch: patches[0] }], after.revision)).unchanged, 1);
  });
  await t.test('protected organizer, creator and image are unchanged; identity text is preserved', async () => {
    const before = await snapshot(); const target = before.records[0].id;
    await db.query(`update public.events set image_path = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg' where id=$1`, [target]);
    const snap = await snapshot();
    const previous = (await db.query('select creator_id, organizer_id, image_path from events where id=$1', [target])).rows[0];
    await apply([{ action: 'update', target, patch: { title: '  ВСТРЕЧА ', address: raw.address, start_date: raw.start_date, organizer_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' } }], snap.revision);
    assert.deepEqual((await db.query('select creator_id, organizer_id, image_path from events where id=$1', [target])).rows[0], previous);
    assert.equal((await snapshot()).records[0].input.title, raw.title);
    await assert.rejects(apply([{ action: 'update', target, patch: { title: raw.title, address: raw.address, image_path: null } }], (await snapshot()).revision));
  });
  await t.test('stale preview rejects entire batch', async () => {
    const old = await snapshot(); await db.query(`update events set cost='700' where id=$1`, [old.records[0].id]);
    await assert.rejects(apply([{ action: 'create', patch: raw }], old.revision), /Данные изменились/);
    assert.equal((await snapshot()).records.length, 1);
  });
  await t.test('failure after creation rolls back all operations', async () => {
    const before = await snapshot();
    await assert.rejects(apply([{ action: 'create', patch: raw }, { action: 'create', patch: { ...raw, latitude: 999 } }], before.revision));
    assert.equal((await snapshot()).revision, before.revision);
  });
  await t.test('file duplicates can merge into newly created row, and dates can move', async () => {
    const before = await snapshot();
    const another = { ...raw, title: 'Другой концерт' };
    const result = await apply([{ action: 'create', patch: another }, { action: 'update', target: 'file:0', patch: { ...another, cost: '900' } }], before.revision);
    assert.equal(result.created, 1); assert.equal(result.updated, 1);
    const after = await snapshot(); const created = after.records.find(record => record.input.title === another.title)!;
    assert.equal(created.input.cost, '900');
    await apply([{ action: 'update', target: created.id, patch: { title: another.title, address: raw.address, start_date: '2026-12-21', end_date: '2026-12-21' } }], after.revision);
    assert.equal((await snapshot()).records.find(record => record.id === created.id)!.input.start_date, '2026-12-21');
  });
  await t.test('different branch or title cannot be silently merged on server', async () => {
    const before = await snapshot(); const target = before.records[0];
    for (const patch of [{ title: 'Новое название', address: target.input.address }, { title: target.input.title, location_name: target.input.location_name, address: 'Другой адрес' }]) {
      await assert.rejects(apply([{ action: 'update', target: target.id, patch }], before.revision), /no longer matches/);
    }
  });
  await t.test('drafts, missing identity enrichment and explicit null are supported', async () => {
    const before = await snapshot();
    await apply([{ action: 'create', patch: { title: 'Черновик', location_name: 'Клуб', start_time: '18:00' } }], before.revision);
    const draftSnapshot = await snapshot(); const draft = draftSnapshot.records.find(row => row.input.title === 'Черновик')!;
    assert.equal(draft.input.start_time, '18:00');
    await apply([{ action: 'update', target: draft.id, patch: { ...raw, title: 'Черновик', latitude: null } }], draftSnapshot.revision);
    const state = (await db.query<{ is_draft: boolean }>('select is_draft from events where id=$1', [draft.id])).rows[0];
    assert.equal(state.is_draft, true);
  });
  await t.test('non-admin and anonymous callers are denied', async () => {
    await db.exec("reset role; update public.users set role='user'; set role authenticated;");
    await assert.rejects(snapshot(), /Administrator access required/);
    await assert.rejects(apply([], ''), /Administrator access required/);
    await db.exec('set role anon'); await assert.rejects(snapshot(), /permission denied/);
  });
});
