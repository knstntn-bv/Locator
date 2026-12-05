import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatEventDates, formatEventTime, localClockTime } from '../src/event-dates.ts';
const event = { start_date: '2026-11-23', end_date: '2026-11-24', starts_at: null, ends_at: null };
test('missing times are not replaced by midnight', () => {
  assert.equal(formatEventDates(event, 'Europe/Moscow'), '23.11.2026 — 24.11.2026');
});
test('each UTC endpoint is independently optional', () => {
  assert.equal(formatEventDates({ ...event, starts_at: '2026-11-23T09:00:00Z' }, 'Europe/Moscow'), '23.11.2026 — 24.11.2026 · с 12:00 (Europe/Moscow)');
  assert.equal(formatEventTime({ starts_at: null, ends_at: '2026-11-24T15:00:00Z' }, 'Europe/Berlin'), 'до 16:00 (Europe/Berlin)');
});
test('device timezone can cross midnight without changing calendar dates', () => {
  assert.equal(formatEventDates({ ...event, end_date: event.start_date, starts_at: '2026-11-23T23:30:00Z', ends_at: '2026-11-24T00:00:00Z' }, 'Asia/Tokyo'), '23.11.2026 · с 08:30, до 09:00 (Asia/Tokyo)');
});
test('display respects summer time and explicit midnight', () => {
  assert.equal(formatEventTime({ starts_at: '2026-07-01T10:00:00Z', ends_at: null }, 'Europe/Berlin'), 'с 12:00 (Europe/Berlin)');
  assert.equal(formatEventTime({ starts_at: '2026-01-01T10:00:00Z', ends_at: null }, 'Europe/Berlin'), 'с 11:00 (Europe/Berlin)');
  assert.equal(formatEventTime({ starts_at: '2026-01-01T00:00:00Z', ends_at: null }, 'UTC'), 'с 00:00 (UTC)');
});
test('omitted display timezone uses device timezone', () => {
  const instant = '2026-11-23T09:00:00Z';
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  assert.equal(formatEventTime({ starts_at: instant, ends_at: null }), formatEventTime({ starts_at: instant, ends_at: null }, zone));
});

test('editor restores event-local time independently of device and retains fractional seconds', () => {
  assert.equal(localClockTime('2026-11-23T09:12:34.123456Z', 'Europe/Moscow'), '12:12:34.123456');
  assert.equal(localClockTime('2026-07-01T10:00:00Z', 'Europe/Berlin'), '12:00:00');
  assert.equal(localClockTime(null, 'Europe/Moscow'), '');
});
