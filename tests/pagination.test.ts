import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectPages, PAGE_SIZE } from '../src/data/pagination.ts';

for (const length of [0, 1, 499, 500, 501, 1000, 1001]) {
  test(`inclusive ranges return all ${length} rows in order`, async () => {
    const rows = Array.from({length}, (_, id) => ({id, start_date: '2026-12-25'}));
    const ranges: number[][] = [];
    const result = await collectPages(PAGE_SIZE, async (from, to) => {
      ranges.push([from, to]);
      return {data: rows.slice(from, to+1), count: from === 0 ? length : null, error:null};
    });
    assert.deepEqual(result, rows);
    assert.deepEqual(ranges, Array.from({length: Math.floor(length/500)+1}, (_,i)=>[i*500, i*500+499]));
  });
}

test('a lower API cap changes the next range without gaps or repeated rows', async () => {
  const rows = Array.from({length: 113}, (_, id) => id);
  const ranges: number[][] = [];
  const result = await collectPages(500, async (from,to) => {
    ranges.push([from,to]);
    return {data:rows.slice(from,Math.min(to+1,from+50)), count:from===0 ? rows.length : null, error:null};
  });
  assert.deepEqual(ranges,[[0,499],[50,99],[100,149]]);
  assert.deepEqual(result,rows);
});

test('second-page errors reject the entire selection', async () => {
  const error = new Error('page two');
  await assert.rejects(collectPages(1, async from=>from===0
    ? {data:[1],error:null} : {data:null,error}),error);
  await assert.rejects(collectPages(1, async from=>{
    if (from) throw error;
    return {data:[1],error:null};
  }),error);
});

test('aborted before the first request', async () => {
  await assert.rejects(collectPages(1, async ()=>assert.fail('requested'), AbortSignal.abort()), {name:'AbortError'});
});

test('aborting in flight passes the signal to the reader and discards a late result', async () => {
  const controller = new AbortController();
  const late = Promise.withResolvers<{data:number[]; error:null}>();
  const result = collectPages(2, async (from, to, signal) => {
    assert.equal(signal,controller.signal);
    if (from===0) return {data:[1,2],error:null};
    return late.promise;
  },controller.signal);
  await Promise.resolve();
  controller.abort();
  late.resolve({data:[3],error:null});
  await assert.rejects(result,{name:'AbortError'});
});

test('invalid sizes and non-progressing or malformed responses fail', async () => {
  for (const size of [0,-1,1.5,NaN,Infinity]) {
    await assert.rejects(collectPages(size, async ()=>assert.fail('requested')), RangeError);
  }
  for (const data of [null, [], [1,2]]) {
    await assert.rejects(collectPages(1,async()=>({data,count:2,error:null})));
  }
});
