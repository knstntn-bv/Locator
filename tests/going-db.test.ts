import { test } from 'node:test';
import assert from 'node:assert/strict';
import { socialFixture } from './social-fixture.ts';

for (const mode of ['schema','migrations']) test('Personal event initializes organizer mark once via '+mode,async t=>{
  const {a,login,rows}=await socialFixture(t,mode);
  await login(0);
  const save=async(visibility:string,kind='personal',id?:string)=>{
    const item={event_kind:kind,organizer_id:a,title:'Walk',visibility,latitude:55,longitude:37,
      start_date:'2099-01-01',end_date:'2099-01-01'};
    const [saved]=await rows('select save_event_batch($1,nullif($2,\'\')::uuid) id',JSON.stringify([item]),id??'');
    return String(saved.id);
  };
  const mine=async(id:string)=>(await rows("select going_summary($1)->'mine' as mark",id))[0].mark;
  for(const [visibility,audience] of Object.entries({public:'all',friends:'friends',creator:'self',invite:'participants'})){
    const id=await save(visibility);
    assert.deepEqual(await mine(id),{audience,comment:''});
    await rows('select set_going($1,null)',id);
    await save(visibility,'personal',id);
    assert.equal(await mine(id),null);
  }
  const personal=await save('public');
  await rows("select set_going($1,'self','private')",personal);
  await save('friends','personal',personal);
  assert.deepEqual(await mine(personal),{audience:'self',comment:'private'});
  assert.equal(await mine(await save('public','general')),null);
});

for (const mode of ['schema','migrations']) test('Going, map, privacy and notices via '+mode, async t => {
  const { db,ids,a,b,c,login,act,rows } = await socialFixture(t,mode);
  // CURRENT_DATE must follow the same calendar as the fixtures' default event zone.
  await db.exec("set time zone 'Europe/Moscow'");
  const event = crypto.randomUUID();
  await db.query("update users set role='read-only' where id=$1",[a]);
  await db.query(`insert into events(id,title,start_date,end_date,latitude,longitude,creator_id,organizer_id)
    values ($1,'Walk',current_date-1,current_date+1,55,37,$2,$2)`,[event,c]);
  const mark = (audience:string|null,comment='') => db.query('select set_going($1,$2,$3)',[event,audience,comment]);
  const summary = async () => (await rows('select going_summary($1) as value',event))[0].value;
  const plans = () => rows('select * from my_plan_page()');
  const map = async () => (await rows('select in_friend_plans(e) as value from events e'))[0]?.value;
  const messages = () => rows("select * from social_notices() where kind in ('match','changed','deleted')");
  const edit = async (clause:string) => {
    await db.exec('reset role');
    await db.exec('update events set '+clause);
  };
  await db.exec('set role anon');
  await assert.rejects(summary());
  await assert.rejects(plans());
  await assert.rejects(mark('all'));
  await login(0);
  await assert.rejects(rows('select * from event_going'));
  await assert.rejects(rows('select * from event_notices'));
  await assert.rejects(mark('invalid'));
  await assert.rejects(mark('friends','я'.repeat(501)));
  await mark('friends','я'.repeat(500));
  assert.equal((await summary()).mine.comment.length,500);
  assert.equal((await plans())[0].day_key,'ongoing');
  assert.deepEqual((await plans())[0].crowd,{names:[],total:0});
  assert.equal((await summary()).total,0);
  assert.deepEqual((await summary()).names,[]);
  assert.equal(await map(),false);
  await act(b,'send');
  await login(1);
  assert.equal((await summary()).total,0);
  await act(a,'accept');
  assert.equal(await map(),true);
  assert.equal((await rows("select going from people_with_plans('friends')"))[0].going,1);
  assert.equal((await rows('select * from plan_page($1)',a))[0].audience,null);
  await mark('all','hello');
  await mark('all','edit');
  assert.deepEqual((await summary()).names,['Анна']);
  assert.equal((await messages()).length,0);
  await login(0);
  const match=(await messages())[0];
  assert.equal(match.kind,'match');
  assert.equal((await messages()).length,1);
  assert.equal(match.name,'Борис');
  assert.equal((await rows("select social_inbox()->>'unread' as n"))[0].n,'2');
  await login(2);
  assert.equal(await map(),true);
  assert.deepEqual((await summary()).names,['Борис']);
  assert.deepEqual(await rows('select * from going_people($1)',event),[{name:'Борис',friend:false,comment:'edit'}]);
  await rows('select read_social_notice($1)',match.id);
  await mark('self');
  assert.equal((await plans()).length,1);
  assert.equal((await plans())[0].organizing,true);
  await mark(null);
  assert.equal((await plans()).length,1);
  assert.deepEqual((await plans())[0].crowd,{names:['Борис'],total:1});
  await login(0);
  assert.equal((await messages())[0].read_at,null);
  await rows('select read_social_notice($1)',match.id);
  assert.ok((await messages())[0].read_at);
  await mark('self');
  assert.equal((await messages()).length,0);
  await login(1);
  assert.equal(await map(),false);
  assert.deepEqual((await summary()).names,[]);
  await mark(null);
  await mark('friends');
  await login(0);
  await mark('all','restored');
  assert.equal((await messages()).length,0);
  await act(c,'send');
  await login(2);
  await act(a,'accept');
  await act(b,'send');
  await login(1);
  await act(c,'accept');
  await edit("visibility='friends'");
  await login(0);
  await act(c,'remove');
  assert.equal(await summary(),null);
  assert.equal((await plans()).length,0);
  await assert.rejects(mark('all'));
  await login(1);
  assert.equal((await summary()).total,0);
  assert.equal((await rows('select * from plan_page($1)',a)).length,0);
  await login(2);
  await act(a,'send');
  await login(0);
  await act(c,'accept');
  assert.equal((await summary()).mine.comment,'restored');
  assert.equal((await messages()).length,0);
  await edit("address='new',end_date=end_date+1,title='Test'");
  await login(0);
  assert.deepEqual((await messages()).map(n=>n.kind),['changed']);
  await edit('end_date=current_date-1');
  await login(0);
  assert.equal(await summary(),null);
  assert.equal((await plans()).length,0);
  await assert.rejects(mark(null));
  await edit("end_date=current_date+2");
  await login(0);
  assert.equal((await summary()).mine.comment,'restored');
  await edit("visibility='creator'");
  await login(2);
  assert.equal(await map(),true);
  assert.equal((await summary()).total,0);
  await edit("visibility='public'");
  await login(0);
  assert.equal((await summary()).mine,null);
  await mark('friends');
  await db.exec('reset role');
  await db.query(`insert into events(title,start_date,end_date,latitude,longitude,creator_id,organizer_id)
    values('Past',current_date-2,current_date-1,55,37,$1,$1)`,[c]);
  await db.query('delete from auth.users where id=$1',[ids[2]]);
  assert.deepEqual(await rows('select title from events'),[{title:'Past'}]);
  assert.equal((await rows('select * from event_going')).length,0);
  await login(0);
  assert.deepEqual((await messages()).map(n=>[n.kind,n.title,n.event_id]),[['deleted','Test',null]]);

  // The number describes all visible people, independent of the four avatar slots.
  await db.exec('reset role');
  await db.query(`insert into events(id,title,start_date,end_date,latitude,longitude,creator_id)
    values ($1,'Show',current_date,current_date,55,37,$2)`,[event,b]);
  await db.exec(`insert into auth.users(id,raw_user_meta_data)
    select gen_random_uuid(),jsonb_build_object('name','Guest'||i) from generate_series(1,6) i`);
  await db.query(`insert into friendships(sender,recipient,accepted_at)
    select id,$1,now() from users where name in ('Guest1','Guest5','Guest6')`,[a]);
  await db.query(`insert into event_going(profile_id,event_id,audience)
    select id,$1,case when name='Guest1' then 'self' when name in ('Guest5','Guest6') then 'friends' else 'all' end from users where name like 'Guest%'`,[event]);
  await login(0);
  assert.deepEqual(await summary(),{mine:null,names:['Guest5','Guest6','Guest2','Guest3'],total:5});
  await mark('self');
  assert.deepEqual((await plans())[0].crowd,{names:['Guest5','Guest6','Guest2','Guest3'],total:5});
});
