import type { AdminEvent, Category } from '../events';
import { attachGeocoding } from '../geocoding';
import { attachLocationPicker } from '../location-picker';
import { DEFAULT_CATEGORY_ID, DEFAULT_TIMEZONE } from './defaults';
import { editorTime } from './values';

export const labels: Record<string, string> = {
  title: 'Название', category_id: 'Категория', visibility: 'Видимость', description: 'Описание',
  start_date: 'Дата начала', end_date: 'Дата окончания',
  start_time: 'Время начала', end_time: 'Время окончания', timezone: 'Часовой пояс события',
  location_name: 'Название локации', address: 'Адрес', latitude: 'Широта', longitude: 'Долгота',
  chat_url: 'Ссылка на чат', cost: 'Стоимость', website_url: 'Сайт', registration_url: 'Регистрация',
};

export function attachLocationFields(form: HTMLFormElement, fields: HTMLElement, dialog: HTMLDialogElement) {
  attachLocationPicker(form, fields, dialog);
  attachGeocoding(form, fields, dialog);
}

// HTML time inputs accept milliseconds at most. Preserve finer PostgreSQL
// precision when the user edits another field and leaves this clock unchanged.
export function editorFormData(form: HTMLFormElement) {
  const data = new FormData(form);
  for (const input of form.querySelectorAll<HTMLInputElement>('input[data-original-time]')) {
    if (input.value === input.defaultValue && data.has(input.name)) {
      data.set(input.name, input.dataset.originalTime!);
    }
  }
  return data;
}

type Options = {
  event?: AdminEvent;
  categories: Category[];
  personal?: boolean;
  choices?: Category[];
  value?: string;
};

export function createField(key: string, caption: string, { event, categories, personal, choices, value }: Options) {
  const label = document.createElement('label');
  label.textContent = caption;
  if (['id','title','description','timezone','chat_url','cost','website_url','registration_url','location_name','address'].includes(key)) {
    label.className = 'editor-wide';
  }

  if (key === 'category_id') {
    choices = categories;
    value = event?.category_id ?? DEFAULT_CATEGORY_ID;
  } else if (key === 'timezone') {
    value = event?.timezone ?? DEFAULT_TIMEZONE;
    const zones = new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', DEFAULT_TIMEZONE, value]);
    choices = [...zones].sort().map(id => ({ id, name:id }));
  } else if (key === 'start_time' || key === 'end_time') {
    value = editorTime(event, key);
  }

  const input = choices ? document.createElement('select')
    : key === 'description' ? document.createElement('textarea') : document.createElement('input');
  input.name = key;
  if (input instanceof HTMLSelectElement && choices) {
    if (personal && (event || key !== 'category_id')) input.add(new Option('Не указано', ''));
    for (const item of choices) input.add(new Option(item.name, item.id));
  }
  if (input instanceof HTMLInputElement) {
    input.type = key.endsWith('_date') ? 'date' : key.endsWith('_time') ? 'time'
      : ['latitude','longitude'].includes(key) ? 'number' : personal && key.endsWith('_url') ? 'url' : 'text';
    if (input.type === 'number' || input.type === 'time') input.step = 'any';
    if (input.type === 'time' && value && /\.\d{4,6}$/.test(value)) {
      input.dataset.originalTime = value;
      value = value.slice(0, 12);
      input.defaultValue = value;
    }
    if (input.type === 'number') {
      const limit = key === 'latitude' ? 90 : 180;
      input.min = String(-limit);
      input.max = String(limit);
    }
  }
  input.value = value ?? String(event?.[key as keyof AdminEvent] ?? '');
  label.append(input);
  return { label, input };
}
