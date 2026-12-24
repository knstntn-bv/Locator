export const DEFAULT_CATEGORY_ID = '00000000-0000-4000-8000-000000000100';
export interface ImportedEvent {
  visibility?: 'public' | 'creator' | 'friends';
  title: string | null; description: string; start_date: string | null; end_date: string | null;
  start_time: string | null; end_time: string | null; timezone: string | null;
  location_name: string | null; address: string | null; category_id: string | null;
  website_url: string | null; registration_url: string | null; cost: string | null; organizer_id: string | null;
  latitude: number | null; longitude: number | null;
}

export function parseEvents(text: string, allowDrafts = false): ImportedEvent[] {
  // Inspect decoded object keys before JSON.parse discards duplicate keys.
  const stack: (Set<string> | null)[] = [];
  const tokens = /"(?:\\.|[^"\\])*"\s*:?|[{}\[\]]/g;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (token === '{') stack.push(new Set());
    else if (token === '[') stack.push(null);
    else if (token === '}' || token === ']') stack.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1).trim()) as string;
      const keys = stack.at(-1);
      if (keys?.has(key)) throw new Error(`Повторяющееся поле: ${key}`);
      keys?.add(key);
    }
  }
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('Некорректный JSON. Проверьте синтаксис файла.'); }
  if (!Array.isArray(data)) throw new Error('Ожидается массив событий.');
  const allowed = ['visibility', 'title', 'description', 'start_date', 'end_date', 'start_time', 'end_time', 'timezone', 'location_name', 'latitude', 'longitude', 'address', 'category_id', 'website_url', 'registration_url', 'cost', 'organizer_id'];
  const errors: string[] = [];
  const result = data.map((item, index) => {
    const fail = (field: string, reason: string) => errors.push(`Событие ${index + 1}, ${field}: ${reason}`);
    if (!item || typeof item !== 'object' || Array.isArray(item)) { fail('объект', 'ожидается объект события'); return null; }
    const value = { title: null, start_date: null, end_date: null, latitude: null, longitude: null, location_name: null, address: null, category_id: DEFAULT_CATEGORY_ID, website_url: null, registration_url: null, cost: null, organizer_id: null, description: '', timezone: 'Europe/Moscow', start_time: null, end_time: null, ...item };
    if ('visibility' in value && !['public', 'friends', 'creator'].includes(value.visibility)) fail('visibility', 'ожидается public, friends или creator');
    for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(key, 'неизвестное поле');
    if (allowDrafts) for (const key of ['title', 'start_date', 'end_date', 'latitude', 'longitude', 'category_id', 'timezone']) { if (typeof value[key] === 'string' && !value[key].trim()) value[key] = null; }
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
    for (const key of ['start_time', 'end_time']) if (value[key] !== null && (typeof value[key] !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value[key]))) fail(key, 'ожидается HH:mm или null');
    if (value.end_date !== null && value.start_date !== null && value.end_date < value.start_date) fail('end_date', 'дата окончания раньше даты начала');
    if (value.start_date !== null && value.end_date === value.start_date && typeof value.start_time === 'string' && typeof value.end_time === 'string' && value.end_time <= value.start_time) fail('end_time', 'окончание должно быть позже начала');
    for (const [key, limit] of [['latitude', 90], ['longitude', 180]] as const) if (!(allowDrafts && value[key] === null) && (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || Math.abs(value[key]) > limit)) fail(key, `ожидается число от −${limit} до ${limit}`);
    try { if (allowDrafts && value.timezone === null) { /* incomplete */ } else if (typeof value.timezone === 'string' && !/^[+-]/.test(value.timezone)) new Intl.DateTimeFormat('en', { timeZone: value.timezone }); else throw new Error(); } catch { fail('timezone', 'неизвестный часовой пояс IANA'); }
    return value as ImportedEvent;
  });
  if (errors.length) throw new Error(errors.join('\n'));
  return result as ImportedEvent[];
}

export function missingEventFields(value: ImportedEvent): string[] {
  const labels = { title: 'название', start_date: 'дата начала', end_date: 'дата окончания', latitude: 'широта', longitude: 'долгота', timezone: 'часовой пояс', category_id: 'категория' };
  return Object.entries(labels).filter(([key]) => value[key as keyof ImportedEvent] === null).map(([, label]) => label);
}
