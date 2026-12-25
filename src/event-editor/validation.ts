import { DEFAULT_CATEGORY_ID, DEFAULT_TIMEZONE } from './defaults.ts';

export interface ImportedEvent {
  title: string | null; description: string; start_date: string | null; end_date: string | null;
  start_time: string | null; end_time: string | null; timezone: string | null;
  location_name: string | null; address: string | null; category_id: string | null;
  website_url: string | null; registration_url: string | null; cost: string | null; organizer_id: string | null;
  latitude: number | null; longitude: number | null;
}

export const requiredFields = ['title', 'category_id', 'start_date', 'end_date', 'timezone', 'latitude', 'longitude'] as const;

const defaults: ImportedEvent = {
  title: null, description: '', category_id: DEFAULT_CATEGORY_ID, timezone: DEFAULT_TIMEZONE,
  start_date: null, end_date: null, start_time: null, end_time: null,
  latitude: null, longitude: null, location_name: null, address: null,
  website_url: null, registration_url: null, cost: null, organizer_id: null,
};

export function seconds(value: string) {
  const [hours, minutes, seconds = '0'] = value.split(':');
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

// JSON input is minute-precision. Forms and snapshots can contain PostgreSQL seconds.
export function validateEvents(data: unknown[], allowDrafts: boolean, source: 'json' | 'editor' = 'json'): ImportedEvent[] {
  const timePattern = source === 'json' ? /^([01]\d|2[0-3]):[0-5]\d$/ : /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,6})?)?$/;
  const errors: string[] = [];
  const result = data.map((item, index) => {
    const fail = (field: string, reason: string) => errors.push(`Событие ${index + 1}, ${field}: ${reason}`);
    if (!item || typeof item !== 'object' || Array.isArray(item)) { fail('объект', 'ожидается объект события'); return null; }
    const value: Record<string, unknown> & Record<keyof ImportedEvent, unknown> = { ...defaults, ...item };
    for (const key of Object.keys(value)) if (!Object.hasOwn(defaults, key)) fail(key, 'неизвестное поле');
    if (allowDrafts) for (const key of requiredFields) { if (typeof value[key] === 'string' && !value[key].trim()) value[key] = null; }
    for (const key of ['title', 'timezone']) if (!(allowDrafts && value[key] === null) && (typeof value[key] !== 'string' || !value[key].trim())) fail(key, 'требуется непустая строка');
    for (const key of ['location_name', 'address', 'cost']) if (value[key] !== null && typeof value[key] !== 'string') fail(key, 'ожидается строка или null');
    for (const key of ['category_id', 'organizer_id']) {
      if ((key === 'organizer_id' || allowDrafts) && value[key] === null) continue;
      if (typeof value[key] !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value[key])) fail(key, 'ожидается UUID');
    }
    for (const key of ['website_url', 'registration_url']) {
      if (value[key] === null) continue;
      try {
        if (typeof value[key] !== 'string' || !/^https?:\/\/[^\s/?#]+[^\s]*$/i.test(value[key])) throw new Error();
        const url = new URL(value[key]);
        if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error();
      } catch { fail(key, 'ожидается HTTP/HTTPS URL или null'); }
    }
    if (typeof value.description !== 'string') fail('description', 'требуется строка');
    for (const key of ['start_date', 'end_date']) {
      const date = value[key];
      if (allowDrafts && date === null) continue;
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date.startsWith('0000')) fail(key, 'ожидается существующая дата YYYY-MM-DD');
    }

    for (const key of ['start_time', 'end_time']) {
      const time = value[key];
      if (time === null) continue;
      if (typeof time !== 'string' || !timePattern.test(time)) fail(key, 'ожидается HH:mm или null');
    }
    if (typeof value.end_date === 'string' && typeof value.start_date === 'string' && value.end_date < value.start_date) fail('end_date', 'дата окончания раньше даты начала');
    if (value.start_date !== null && value.end_date === value.start_date &&
        typeof value.start_time === 'string' && typeof value.end_time === 'string' &&
        seconds(value.end_time) <= seconds(value.start_time)) {
      if (source === 'editor') errors.push('Время окончания должно быть позже начала.');
      else fail('end_time', 'окончание должно быть позже начала');
    }
    for (const [key, limit] of [['latitude', 90], ['longitude', 180]] as const) if (!(allowDrafts && value[key] === null) && (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || Math.abs(value[key]) > limit)) fail(key, `ожидается число от −${limit} до ${limit}`);
    try { if (allowDrafts && value.timezone === null) { /* incomplete */ } else if (typeof value.timezone === 'string' && !/^[+-]/.test(value.timezone)) new Intl.DateTimeFormat('en', { timeZone: value.timezone }); else throw new Error(); } catch { fail('timezone', 'неизвестный часовой пояс IANA'); }
    return value;
  });
  if (errors.length) throw new Error(errors.join('\n'));
  return result as ImportedEvent[];
}
