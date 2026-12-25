import type { AdminEvent } from '../events.ts';
import { localClockTime } from '../event-dates.ts';
import { validateEvents } from './validation.ts';

type EventClock = Pick<AdminEvent, 'starts_at' | 'ends_at' | 'timezone' | 'pending_times'>;
type TimeKey = 'start_time' | 'end_time';

export function editorTime(event: EventClock | undefined, key: TimeKey) {
  const instant = key === 'start_time' ? event?.starts_at : event?.ends_at;
  return instant && event?.timezone ? localClockTime(instant, event.timezone) : event?.pending_times?.[key] ?? '';
}

function readFields(data: FormData, personal: boolean) {
  const text = (key: string) => {
    const value = String(data.get(key) ?? '');
    return personal ? value.trim() : value;
  };
  const optional = (key: string) => text(key) || null;
  const coordinate = (key: string) => {
    const value = text(key).trim();
    return value ? Number(value) : null;
  };
  return {
    title: optional('title'), description: text('description'),
    start_date: optional('start_date'), end_date: optional('end_date'),
    start_time: optional('start_time'), end_time: optional('end_time'),
    timezone: personal ? optional('timezone') : text('timezone'),
    category_id: personal ? optional('category_id') : text('category_id'),
    latitude: coordinate('latitude'), longitude: coordinate('longitude'),
    location_name: optional('location_name'), address: optional('address'),
    website_url: optional('website_url'), registration_url: optional('registration_url'),
    cost: optional('cost'),
  };
}

export function adminParams(data: FormData, event_id: string | null) {
  const fields = { ...readFields(data, false), organizer_id: String(data.get('organizer_id') ?? '') || null };
  const visibility = String(data.get('visibility') ?? '');
  if (visibility === 'invite' && !fields.organizer_id) {
    throw new Error('Для события по приглашению укажите организатора.');
  }
  validateEvents([fields], true, 'editor');
  const item: typeof fields & { visibility: string; image_path?: string | null } = { ...fields, visibility };
  return { event_id, items: [item] };
}

export function personalParams(data: FormData, event_id: string | null, organizer_id: string) {
  const values = {
    ...readFields(data, true), organizer_id,
    visibility: String(data.get('visibility') ?? '').trim() || null,
    chat_url: String(data.get('chat_url') ?? '').trim() || null,
    ...(event_id === null ? { event_kind: 'personal' } : {}),
  };
  return { event_id, items: [values] };
}
