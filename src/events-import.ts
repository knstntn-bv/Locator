import { validateEvents, type ImportedEvent } from './event-editor/validation.ts';
export { DEFAULT_CATEGORY_ID } from './event-editor/defaults.ts';
export type { ImportedEvent } from './event-editor/validation.ts';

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
  return validateEvents(data, allowDrafts);
}

export function missingEventFields(value: ImportedEvent): string[] {
  const labels = { title: 'название', start_date: 'дата начала', end_date: 'дата окончания', latitude: 'широта', longitude: 'долгота', timezone: 'часовой пояс', category_id: 'категория' };
  return Object.entries(labels).filter(([key]) => value[key as keyof ImportedEvent] === null).map(([, label]) => label);
}
