import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cropBounds } from '../src/avatar-crop.ts';
import { socialFixture } from './social-fixture.ts';

test('Crop stays inside landscape, portrait and small images at all zoom levels',()=>{
  assert.deepEqual(cropBounds(800,600,1),{x:400,y:300,size:600});
  assert.deepEqual(cropBounds(200,600,2,-200,1400),{x:50,y:550,size:100});
  for (const [w,h] of [[4,4],[1000,20],[60,500],[1024,768]]) {
    for (const zoom of [0.5,1,1.8,4,10]) {
      const {x,y,size} = cropBounds(w,h,zoom,w*2,-10);
      assert.ok(size>=Math.min(w,h)/4 && size<=Math.min(w,h));
      assert.ok(x-size/2>=0 && y-size/2>=0 && x+size/2<=w && y+size/2<=h);
    }
  }
});

for (const mode of ['schema','migrations']) test('Avatar bucket and owner policies via '+mode,async t=>{
  const {db,a,b,rows,login,ids}=await socialFixture(t,mode);
  // Supabase supplies grants and RLS on storage.objects in a real project.
  await db.exec(`
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated,anon;
    grant select,insert,update on storage.objects to authenticated,anon;
    create unique index test_storage_key on storage.objects(bucket_id,name);
  `);
  assert.deepEqual(await rows("select public,file_size_limit,allowed_mime_types from storage.buckets where id='avatars'"),
    [{public:false,file_size_limit:1048576,allowed_mime_types:['image/jpeg']}]);
  const upload=(path:string)=>rows(`insert into storage.objects(bucket_id,name) values('avatars',$1)
    on conflict(bucket_id,name) do update set name=excluded.name returning id`,path);
  const pictures=()=>rows("select * from profile_avatars(array['Анна','Борис']) order by object_path");
  await db.exec("set role anon");
  await assert.rejects(upload(a+'.jpg'));
  await assert.rejects(pictures());
  await login(0);
  assert.deepEqual(await pictures(),[]);
  await assert.rejects(upload(b+'.jpg'));
  await assert.rejects(upload(a+'/extra.jpg'));
  const original=await upload(a+'.jpg');
  assert.deepEqual(await upload(a+'.jpg'),original);
  assert.equal((await rows('select * from storage.objects')).length,1);
  await assert.rejects(rows('update storage.objects set name=$1',b+'.jpg'));
  await login(1);
  assert.deepEqual(await pictures(),[{profile_name:'Анна',object_path:a+'.jpg'}]);
  await assert.rejects(upload(a+'.jpg'));
  await upload(b+'.jpg');
  assert.equal((await pictures()).length,2);
  await db.exec('reset role');
  await db.query('delete from auth.users where id=$1',[ids[0]]);
  await login(1);
  assert.deepEqual(await pictures(),[{profile_name:'Борис',object_path:b+'.jpg'}]);
  await db.exec("reset role; set role anon");
  assert.deepEqual(await rows("select * from storage.objects"),[]);
});
