export interface ImportedEvent {
  title: string; description: string; start_date: string; end_date: string;
  start_time: string | null; end_time: string | null; timezone: string;
  location_name: string; latitude: number; longitude: number;
}

export function parseEvents(text: string): ImportedEvent[] {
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
  const allowed = ['title', 'description', 'start_date', 'end_date', 'start_time', 'end_time', 'timezone', 'location_name', 'latitude', 'longitude'];
  const errors: string[] = [];
  const result = data.map((item, index) => {
    const fail = (field: string, reason: string) => errors.push(`Событие ${index + 1}, ${field}: ${reason}`);
    if (!item || typeof item !== 'object' || Array.isArray(item)) { fail('объект', 'ожидается объект события'); return null; }
    const value = { description: '', timezone: 'Europe/Moscow', start_time: null, end_time: null, ...item };
    for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(key, 'неизвестное поле');
    for (const key of ['title', 'location_name', 'timezone']) if (typeof value[key] !== 'string' || !value[key].trim()) fail(key, 'требуется непустая строка');
    if (typeof value.description !== 'string') fail('description', 'требуется строка');
    for (const key of ['start_date', 'end_date']) {
      const date = value[key];
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date.startsWith('0000')) fail(key, 'ожидается существующая дата YYYY-MM-DD');
    }
    for (const key of ['start_time', 'end_time']) if (value[key] !== null && (typeof value[key] !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value[key]))) fail(key, 'ожидается HH:mm или null');
    if (value.end_date < value.start_date) fail('end_date', 'дата окончания раньше даты начала');
    if (value.end_date === value.start_date && typeof value.start_time === 'string' && typeof value.end_time === 'string' && value.end_time <= value.start_time) fail('end_time', 'окончание должно быть позже начала');
    for (const [key, limit] of [['latitude', 90], ['longitude', 180]] as const) if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || Math.abs(value[key]) > limit) fail(key, `ожидается число от −${limit} до ${limit}`);
    try { if (typeof value.timezone === 'string' && !/^[+-]/.test(value.timezone)) new Intl.DateTimeFormat('en', { timeZone: value.timezone }); else throw new Error(); } catch { fail('timezone', 'неизвестный часовой пояс IANA'); }
    return value as ImportedEvent;
  });
  if (errors.length) throw new Error(errors.join('\n'));
  return result as ImportedEvent[];
}
