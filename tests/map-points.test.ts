import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexEvents, mapMode, nearestLongitude, points, orderedEvents, revisionGuard } from '../src/map/points.ts';
import type { Event } from '../src/events.ts';

const row = (id:string,longitude=37) => ({
  id,title:'Одинаковое название '.repeat(20),latitude:55,longitude,category:{name:'Новая категория'},
  description:'private',start_date:'2030-01-01',starts_at:null
} as Event);

test('explicit marker mode overrides every build setting, including DOM rollback',()=>{
  const modes=['dom','layers','clusters'];
  for(const configured of [...modes,undefined,'','other']){
    for(const mode of modes) assert.equal(mapMode(mode,configured),mode);
  }
});
test('invalid or absent parameters inherit the build mode, then clusters',()=>{
  for(const value of [null,'','other','DOM']){
    for(const mode of ['dom','layers','clusters']) assert.equal(mapMode(value,mode),mode);
    for(const invalid of [undefined,'','other']) assert.equal(mapMode(value,invalid),'clusters');
  }
});
test('index filters before grouping, keeps coincident IDs and sorts ties',()=>{
  const rows=[row('b'),row('a'),row('b'),row('hidden')];
  const index=indexEvents(rows,e=>e.id!=='hidden');
  assert.deepEqual(orderedEvents(index.values()).map(e=>e.id),['a','b']);
  const data=points(index.values(),2,()=> 'icon');
  assert.deepEqual(data.features[0].geometry.coordinates,[37,55]);
  assert.deepEqual(data.features[0].properties,{key:'b',revision:2,pin:'icon'});
  assert.equal(points(indexEvents(rows,e=>e.id==='b').values(),3,()=> 'icon').features.length,1);
});
test('dense and sparse inputs include each ID once',()=>{
  for(const n of [0,1,100,500,1500]){
    const rows=Array.from({length:n},(_,i)=>row(String(i),i%2?37:i/10));
    assert.equal(new Set(points(rows,0,()=> 'icon').features.map(f=>f.id)).size,n);
  }
});
test('antimeridian and repeated worlds use the closest copy',()=>{
  assert.equal(nearestLongitude(-179,179),181);
  assert.equal(nearestLongitude(179,-179),-181);
  assert.equal(nearestLongitude(179,899),899);
});
test('late answers stay invalid after switching A to B to A',()=>{
  const guard=revisionGuard();
  const a=guard.capture();
  guard.invalidate();
  const b=guard.capture();
  guard.invalidate();
  assert.deepEqual([a(),b(),guard.capture()()],[false,false,true]);
});
