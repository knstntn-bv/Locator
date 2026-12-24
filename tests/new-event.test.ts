import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localDay } from '../src/new-event.ts';

test('New events use the calendar day at the chosen point across midnight', () => {
  const instant = new Date('2027-01-01T04:30:00Z');
  assert.equal(localDay('America/Los_Angeles', instant), '2026-12-31');
  assert.equal(localDay('Asia/Tokyo', instant), '2027-01-01');
});
