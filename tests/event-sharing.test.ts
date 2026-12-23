import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventLink, validEventId } from '../src/event-sharing.ts';
test('share URL preserves deployment path and drops session fragments', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(eventLink('https://example.com/Locator/?old=x#access_token=secret',id),`https://example.com/Locator/?event=${id}`);
  assert.equal(eventLink('http://localhost:5173/',id),`http://localhost:5173/?event=${id}`);
  assert.equal(validEventId(id),true);
  assert.equal(validEventId(''),false); assert.equal(validEventId('bad-link'),false);
});
