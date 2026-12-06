import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupImageQueue } from '../src/image-cleanup.ts';
const result = (data: unknown, error: unknown = null) => Promise.resolve({ data, error });
test('empty queue never invokes worker or warns even when worker unavailable', async () => {
  let calls = 0;
  assert.equal(await cleanupImageQueue(() => result(false), () => { calls++; return result(null, 'offline'); }), null);
  assert.equal(calls, 0);
});
test('pending queue invokes worker and reports actual failures only', async () => {
  assert.equal(await cleanupImageQueue(() => result(true), () => result({ failed: 0 })), null);
  assert.match((await cleanupImageQueue(() => result(true), () => result({ failed: 1 })))!, /Часть очереди/);
  assert.match((await cleanupImageQueue(() => result(true), () => result(null, 'offline')))!, /запустить/);
});
test('queue check errors are distinct from file deletion failures', async () => {
  let calls = 0;
  assert.match((await cleanupImageQueue(() => result(null, 'denied'), () => { calls++; return result({ failed: 0 }); }))!, /проверить/);
  assert.equal(calls, 0);
});
