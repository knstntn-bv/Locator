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

test('new attributes and nullable location preserve values and defaults', () => {
  const [defaults] = parseEvents(JSON.stringify([{ ...event, location_name: null }]));
  assert.equal(defaults.location_name, null);
  assert.equal(defaults.category_id, '00000000-0000-4000-8000-000000000100');
  for (const key of ['address', 'website_url', 'registration_url', 'cost', 'organizer_id'] as const) assert.equal(defaults[key], null);
  const attributes = { address: 'Адрес', website_url: 'https://example.org/event', registration_url: 'http://example.org/register', cost: 'от 500 ₽', organizer_id: '12345678-1234-1234-1234-123456789abc', category_id: '12345678-1234-1234-1234-123456789abc' };
  const [value] = parseEvents(JSON.stringify([{ ...event, ...attributes }]));
  for (const key of Object.keys(attributes) as (keyof typeof attributes)[]) assert.equal(value[key], attributes[key]);
});
test('invalid new attributes and creator overrides reject entire batch', () => {
  for (const change of [{ category_id: null }, { category_id: 'Событие' }, { organizer_id: 'bad' }, { creator_id: '12345678-1234-1234-1234-123456789abc' }, { website_url: 'javascript:alert(1)' }, { registration_url: 'https://' }, { website_url: '' }, { cost: 500 }, { address: 12 }, { location_name: false }]) {
    assert.throws(() => parseEvents(JSON.stringify([event, { ...event, ...change }])), /Событие 2,/);
  }
});
