import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminParams, editorTime, personalParams } from '../src/event-editor/values.ts';
import { DEFAULT_CATEGORY_ID, DEFAULT_TIMEZONE } from '../src/event-editor/defaults.ts';
import { parseEvents } from '../src/events-import.ts';

function form(values: Record<string,string>) {
  const data = new FormData();
  for (const [key,value] of Object.entries({ category_id:DEFAULT_CATEGORY_ID, timezone:DEFAULT_TIMEZONE, ...values })) data.set(key,value);
  return data;
}

test('wall clocks follow event timezone across midnight and retain incomplete draft times', () => {
  const event = { starts_at:'2026-12-25T18:01:02.321456Z', ends_at:null, timezone:'Asia/Tokyo',
    pending_times:{start_time:'15:45',end_time:'06:17:25'} };
  assert.equal(editorTime(event,'start_time'),'03:01:02.321456');
  assert.equal(editorTime(event,'end_time'),'06:17:25');
  assert.equal(editorTime({...event,timezone:null},'start_time'),'15:45');
  assert.equal(editorTime(undefined,'start_time'),'');
});

test('same-day ordering uses seconds, overnight times are valid, JSON stays minute-only', () => {
  const data = form({start_date:'2030-07-14',end_date:'2030-07-14',start_time:'23:59:58.123400',end_time:'23:59:58.123401'});
  assert.equal(adminParams(data,'id').items[0].end_time,'23:59:58.123401');
  data.set('end_time','00:01');
  assert.throws(()=>adminParams(data,'id'),/позже начала/);
  data.set('end_date','2030-07-15');
  assert.equal(adminParams(data,'id').items[0].end_time,'00:01');
  assert.throws(()=>parseEvents('[{"start_time":"23:59:58"}]',true),/HH:mm/);
});

test('form-specific trimming, organizers, nullable fields and privileged keys', () => {
  const data = form({title:'  Встреча  ',latitude:'0',longitude:' ',visibility:'public',
    creator_id:'foreign',image_path:'bad',event_kind:'general',chat_url:' https://example.org/chat '});
  const admin = adminParams(data,null).items[0];
  const own = personalParams(data,'id','owner').items[0];
  assert.equal(admin.title,'  Встреча  ');
  assert.equal(own.title,'Встреча');
  assert.equal(admin.organizer_id,null);
  assert.equal(own.organizer_id,'owner');
  assert.equal(own.chat_url,'https://example.org/chat');
  assert.ok(!('chat_url' in admin));
  for (const item of [admin,own]) {
    assert.equal(item.latitude,0);
    assert.equal(item.longitude,null);
    assert.equal(item.description,'');
    assert.equal(item.start_time,null);
    assert.ok(!('creator_id' in item || 'image_path' in item || 'event_kind' in item));
  }
  data.set('visibility','invite');
  assert.throws(()=>adminParams(data,null),/организатора/);
  assert.equal(personalParams(data,null,'owner').items[0].event_kind,'personal');
});
