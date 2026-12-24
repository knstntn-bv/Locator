import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseImportPatches, matchImport, buildImportPlan, newImport, mergeImport } from '../src/incremental-import.ts';
const original = newImport({ title: 'Встреча', location_name: 'Клуб', address: 'Москва, Лесная, 1', start_date: '2026-12-20', end_date: '2026-12-20', start_time: '18:00', end_time: '20:00', latitude: 55, longitude: 37, description: 'Ручное описание', cost: '500' });
const identity = { title: original.title, location_name: original.location_name, address: original.address, start_date: original.start_date };
const snapshot = { revision: 'r', records: [{ id: 'existing', input: original }] };
test('partial patch retains presence, does not inject defaults and cannot modify organizer', () => {
  const [patch] = parseImportPatches(JSON.stringify([{ ...identity, cost: '600', organizer_id: '12345678-1234-1234-1234-123456789abc' }]));
  assert.equal('description' in patch, false); assert.equal('timezone' in patch, false); assert.equal('category_id' in patch, false); assert.equal('organizer_id' in patch, false);
  const merged = mergeImport(original, patch);
  assert.equal(merged.description, 'Ручное описание'); assert.equal(merged.cost, '600');
});
test('normalization matches exact events but not different branches or festival events', () => {
  assert.equal(matchImport({ ...identity, title: '  ВСТРЕЧА  ' }, original), true);
  assert.equal(matchImport({ ...identity, address: 'Москва, Лесная, 2' }, original), null);
  assert.equal(matchImport({ ...identity, title: 'Другой концерт' }, original), null);
  assert.equal(matchImport({ ...identity, start_date: '2026-12-21' }, original), false);
  assert.equal(matchImport({ ...identity, address: undefined }, original), false);
  assert.equal(matchImport({ ...identity, address: null }, original), false);
});
test('one exact match proposes update, missing address/date and multiple candidates require choice', () => {
  assert.equal(buildImportPlan([identity], snapshot)[0].choice, 'update:existing');
  assert.equal(buildImportPlan([{ ...identity, start_date: null }], snapshot)[0].choice, '');
  assert.equal(buildImportPlan([{ ...identity, address: undefined }], snapshot)[0].choice, '');
  assert.equal(buildImportPlan([identity], { ...snapshot, records: [...snapshot.records, { id: 'second', input: original }] })[0].choice, '');
});
test('date transfer is explicit, identity text is preserved, null can make incomplete event', () => {
  const rows = buildImportPlan([{ ...identity, title: 'ВСТРЕЧА', start_date: '2026-12-21', end_date: '2026-12-21', latitude: null }], snapshot, ['update:existing']);
  assert.equal(rows[0].after?.title, original.title);
  assert.equal(rows[0].after?.start_date, '2026-12-21'); assert.equal(rows[0].after?.latitude, null);
});
test('reimport is a no-op; duplicate file rows require explicit merge/create/skip', () => {
  const again = buildImportPlan([identity], snapshot)[0]; assert.deepEqual(again.changes, []);
  const initial = { revision: 'empty', records: [] };
  const rows = buildImportPlan([identity, { ...identity, cost: '100' }], initial);
  assert.equal(rows[0].choice, 'create'); assert.equal(rows[1].choice, '');
  const merged = buildImportPlan([identity, { ...identity, cost: '100' }], initial, ['create', 'update:file:0']);
  assert.equal(merged[1].after?.cost, '100');
  assert.equal(buildImportPlan([identity, identity], initial, ['create', 'skip'])[1].choice, 'skip');
});
test('changing a preceding decision invalidates a now-missing file target', () => {
  const rows = buildImportPlan([identity, identity], { revision: '', records: [] }, ['skip', 'update:file:0']);
  assert.equal(rows[1].choice, '');
});
test('all matching identity fields must be compatible and absent input is not a match', () => {
  assert.equal(matchImport({ ...identity, location_name: 'Другой клуб' }, original), null);
  assert.equal(matchImport({ title: original.title, start_date: original.start_date }, original), null);
  assert.equal(matchImport({ ...identity, location_name: undefined }, original), true);
});

test('preview detects invalid merged date intervals while preserving valid second precision', () => {
  const bad = buildImportPlan([{ ...identity, start_date: '2026-12-21' }], snapshot, ['update:existing']);
  assert.match(bad[0].error!, /end_date/);
  const precise = { ...snapshot, records: [{ id: 'existing', input: { ...original, start_time: '18:00:10.123456', end_time: '18:00:50.123456' } }] };
  assert.equal(buildImportPlan([identity], precise)[0].error, undefined);
});
test('patches cannot set visibility',()=>{
  assert.throws(()=>parseImportPatches('[{"visibility":"invite"}]'),/visibility/);
});
