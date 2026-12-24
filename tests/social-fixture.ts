import type { TestContext } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

export async function socialFixture(t:TestContext,mode:string) {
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

  const dir = new URL('../supabase/migrations/', import.meta.url);
  if (mode === 'schema') {
    await db.exec(await readFile(new URL('../schema.sql',dir),'utf8'));
  } else {
    for (const file of (await readdir(dir)).sort()) {
      if (file.endsWith('.sql') && !file.includes('_seed_')) await db.exec(await readFile(new URL(file,dir),'utf8'));
    }
  }
  const names = ['Анна','Борис','Елена'];
  const ids = names.map(()=>crypto.randomUUID());
  for (const [i,id] of ids.entries()) {
    await db.query('insert into auth.users values($1,null,$2)', [id, JSON.stringify({name:names[i]})]);
  }
  const [a,b,c] = (await db.query<{id:string}>('select id from users order by name')).rows.map(r=>r.id);
  const login = async (index:number) => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids[index]]);
    await db.exec('set role authenticated');
  };
  const act = (who:string, op:string) => db.query('select change_friendship($1,$2)', [who,op]);
  const rows = async (q:string,...args:string[]) => (await db.query(q,args)).rows;
  return { db, ids, a,b,c, login, act, rows };
}
