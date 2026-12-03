import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEvents } from '../src/events-import.ts';
const event = { title: 'Тест', start_date: '2026-12-10', end_date: '2026-12-10', location_name: 'Москва', latitude: 55, longitude: 37 };
test('import defaults and empty arrays', () => {
  const [value] = parseEvents(JSON.stringify([event]));
  assert.equal(value.timezone, 'Europe/Moscow');
  assert.equal(value.start_time, null);
  assert.equal(value.description, '');
  assert.deepEqual(parseEvents('[]'), []);
});
test('invalid file rejects the entire batch with record and field', () => {
  for (const change of [{ end_date: '2026-02-30' }, { latitude: '55' }, { longitude: 181 }, { timezone: 'Bad/Zone' }, { description: null }, { title: ' ' }, { id: 'x' }, { start_time: '18:00', end_time: '10:00' }]) {
    assert.throws(() => parseEvents(JSON.stringify([event, { ...event, ...change }])), /Событие 2,/);
  }
});
test('duplicate decoded keys and wrong root are rejected', () => {
  assert.throws(() => parseEvents('[{"title":"a","ti\\u0074le":"b"}]'), /Повторяющееся поле/);
  assert.throws(() => parseEvents('{}'), /массив/);
  assert.throws(() => parseEvents('[null]'), /объект/);
});
