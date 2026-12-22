import { buildImportPlan, parseImportPatches, type Patch, type Choice, type ImportSnapshot, type PlanRow } from './incremental-import';
import { cleanupImageQueue } from './image-cleanup';
import { attachEventImage } from './event-image';
import { attachLocationPicker } from './location-picker';
import { attachGeocoding } from './geocoding';
import { localClockTime } from './event-dates';
import './style.css';
import './admin.css';
import { client, type AdminEvent as Event } from './events';
import { DEFAULT_CATEGORY_ID, missingEventFields, parseEvents, type ImportedEvent } from './events-import';

const file = document.querySelector<HTMLInputElement>('#file')!;
const add = document.querySelector<HTMLButtonElement>('#import')!;
const clear = document.querySelector<HTMLButtonElement>('#clear')!;
const refreshButton = document.querySelector<HTMLButtonElement>('#refresh')!;
const createButton = document.querySelector<HTMLButtonElement>('#create')!;
const message = document.querySelector<HTMLElement>('#message')!;
const validation = document.querySelector<HTMLElement>('#validation')!;
let pending: Patch[] = [];
let importSnapshot: ImportSnapshot | null = null;
let importChoices: (Choice | '')[] = [];
let importPlan: PlanRow[] = [];
const importPreview = document.createElement('div'); importPreview.className = 'import-preview';
const reloadImportPreview = document.createElement('button'); reloadImportPreview.type = 'button'; reloadImportPreview.textContent = 'Пересчитать предпросмотр';
validation.after(reloadImportPreview, importPreview);
function importDates(value: { start_date?: string | null; end_date?: string | null }): string {
  const date = (input: string) => input.split('-').reverse().join('.');
  if (!value.start_date && !value.end_date) return 'даты не указаны';
  if (value.start_date && value.start_date === value.end_date) return date(value.start_date);
  return `${value.start_date ? date(value.start_date) : 'начало не указано'} — ${value.end_date ? date(value.end_date) : 'окончание не указано'}`;
}
function renderImportPreview() {
  importPreview.replaceChildren();
  importPlan = importSnapshot ? buildImportPlan(pending, importSnapshot, importChoices) : [];
  let unresolved = 0;
  for (const [index, row] of importPlan.entries()) {
    if (!row.choice) unresolved++;
    const card = document.createElement('details'); card.open = !row.choice;
    const title = document.createElement('summary');
    title.textContent = `${index + 1}. ${row.patch.title ?? 'Без названия'} (${importDates(row.patch)}) — ${row.choice === 'create' ? 'Новое событие' : row.choice === 'skip' ? 'Пропуск' : !row.choice ? 'Требуется выбор' : row.changes.length ? 'Обновление' : 'Без изменений'}`;
    card.append(title);
    const label = document.createElement('label'); label.textContent = 'Действие';
    const select = document.createElement('select'); select.disabled = busy; select.setAttribute('aria-label', `Действие для события ${index + 1}`);
    const options = [['', 'Выберите действие'], ['create', `Создать отдельное событие (${importDates(row.patch)})`], ['skip', 'Пропустить'], ...row.candidates.map(candidate => [
      `update:${candidate.record.id}`,
      `Обновить: ${candidate.record.input.title ?? 'Без названия'}, ${importDates(candidate.record.input)}, ${candidate.record.input.address ?? candidate.record.input.location_name ?? 'без места'}${candidate.exact ? '' : ' (проверьте дату и адрес)'}`,
    ])];
    for (const [value, caption] of options) { const option = document.createElement('option'); option.value = value; option.textContent = caption; select.append(option); }
    select.value = row.choice;
    select.addEventListener('change', () => { importChoices[index] = select.value as Choice | ''; renderImportPreview(); controls(); });
    label.append(select); card.append(label);
    if (row.error) { const error = document.createElement('p'); error.className = 'import-error'; error.textContent = `Нельзя применить: ${row.error}. Выберите другое действие или исправьте JSON.`; card.append(error); }
    if (row.after) {
      const missing = missingEventFields(row.after);
      const state = document.createElement('p'); state.textContent = missing.length ? `Черновик: ${missing.join(', ')}` : 'Готово к публикации'; card.append(state);
      const table = document.createElement('table');
      const header = document.createElement('tr');
      for (const text of ['Поле', 'Было', 'Станет']) { const th = document.createElement('th'); th.textContent = text; header.append(th); }
      table.append(header);
      for (const key of row.changes) {
        const line = document.createElement('tr');
        for (const value of [fieldLabels[key] ?? key, row.before?.[key as keyof ImportedEvent] ?? '—', row.after[key as keyof ImportedEvent] ?? '—']) { const td = document.createElement('td'); td.textContent = String(value); line.append(td); }
        table.append(line);
      }
      if (row.changes.length) card.append(table);
    }
    importPreview.append(card);
  }
  validation.textContent = importPlan.length ? `Событий: ${importPlan.length}. Новых: ${importPlan.filter(row => row.choice === 'create').length}; обновлений: ${importPlan.filter(row => row.choice.startsWith('update:')).length}; пропусков: ${importPlan.filter(row => row.choice === 'skip').length}; требуют выбора: ${unresolved}. Организатор и изображения импортом не меняются.` : 'Массив пуст.';
  add.textContent = 'Подтвердить и применить импорт';
}
function resetImport() { pending = []; importSnapshot = null; importChoices = []; importPlan = []; importPreview.replaceChildren(); validation.textContent = ''; }

let count = 0;
let loaded = false;
let busy = false;
let authorized = false;
let adminRole = false;
let fileVersion = 0;
const editor = document.querySelector<HTMLDialogElement>('#editor')!;
const editForm = document.querySelector<HTMLFormElement>('#edit-form')!;
const editError = document.querySelector<HTMLElement>('#edit-error')!;
const fields = document.querySelector<HTMLElement>('#edit-fields')!;
const cancelEdit = document.querySelector<HTMLButtonElement>('#cancel-edit')!;
let currentProfileId: string | null = null;
let profiles: { id: string; name: string | null }[] = [];
const formatUserName = (name: string | null | undefined) => name ? `@${name}` : 'Имя не задано';
const profileName = (id: unknown) => id == null ? '—' : formatUserName(profiles.find(profile => profile.id === id)?.name);
let categories: { id: string; name: string }[] = [];
let editingId: string | null = null;
let saving = false;
let editedImage: File | null | undefined;
let currentImagePath: string | null = null;
const fieldLabels: Record<string, string> = {
  id: 'ID', title: 'Название', description: 'Описание', start_date: 'Дата начала',
  end_date: 'Дата окончания', start_time: 'Время начала', end_time: 'Время окончания',
  timezone: 'Часовой пояс события', starts_at: 'Начало (UTC)', ends_at: 'Окончание (UTC)', location_name: 'Название локации', address: 'Адрес', category_id: 'Категория', visibility: 'Видимость', website_url: 'Сайт', registration_url: 'Регистрация', cost: 'Стоимость', creator_id: 'Создатель', organizer_id: 'Организатор', latitude: 'Широта', longitude: 'Долгота',
};
const eventHeader = document.querySelector('#rows')!.closest('table')!.querySelector('thead tr')!;
eventHeader.replaceChildren();
for (const caption of ['Действия', 'Статус', ...Object.values(fieldLabels)]) {
  const th = document.createElement('th'); th.textContent = caption; eventHeader.append(th);
}
function openEditor(event?: Event) {
  if (busy || !authorized) return;
  editedImage = undefined;
  currentImagePath = event?.image_path ?? null;
  editingId = event?.id ?? null; fields.replaceChildren(); editError.textContent = '';
  document.querySelector('#editor-title')!.textContent = event ? 'Редактировать событие' : 'Создать событие';
  const locationKeys = ['location_name', 'address', 'latitude', 'longitude'];
  const dateKeys = ['start_date', 'end_date', 'start_time', 'end_time', 'timezone'];
  const linkKeys = ['cost', 'website_url', 'registration_url'];
  const editorKeys = ['id', 'title', 'category_id', 'visibility', 'description', ...dateKeys, ...linkKeys, ...Object.keys(fieldLabels).filter(key => !['id', 'title', 'category_id', 'visibility', 'description', 'starts_at', 'ends_at', ...dateKeys, ...linkKeys, ...locationKeys].includes(key)), ...locationKeys];
  for (const key of editorKeys) {
    if (adminRole && key === 'creator_id') attachEventImage(fields, currentImagePath ? client!.storage.from('event-images').getPublicUrl(currentImagePath).data.publicUrl : null, value => { editedImage = value; });
    if (key === 'start_date' || key === 'location_name') {
      const divider = document.createElement('hr'); divider.className = 'editor-divider';
      const heading = document.createElement('h3'); heading.className = 'editor-block-title'; heading.textContent = key === 'start_date' ? 'Даты и время' : 'Локация';
      fields.append(divider, heading);
    }
    const caption = fieldLabels[key];
    const label = document.createElement('label'); label.textContent = caption;
    if (['id', 'title', 'description', 'timezone', 'cost', 'website_url', 'registration_url', 'location_name', 'address'].includes(key)) label.className = 'editor-wide';
    const input = ['category_id', 'visibility', 'organizer_id', 'timezone'].includes(key) ? document.createElement('select') : key === 'description' ? document.createElement('textarea') : document.createElement('input');
    if (input instanceof HTMLSelectElement) {
      if (key === 'organizer_id') { const option = document.createElement('option'); option.value = ''; option.textContent = 'Не указан'; input.append(option); }
      const zones = key === 'timezone' ? [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', 'Europe/Moscow', event?.timezone ?? 'Europe/Moscow'])].sort().map(zone => ({ id: zone, name: zone })) : [];
      for (const category of key === 'timezone' ? zones : key === 'visibility' ? [{ id: 'public', name: 'Всем' }, { id: 'creator', name: 'Создателю' }] : key === 'category_id' ? categories : profiles.map(profile => ({ id: profile.id, name: formatUserName(profile.name) }))) { const option = document.createElement('option'); option.value = category.id; option.textContent = category.name; input.append(option); }
    }
    input.name = key; input.value = String(event?.[key as keyof Event] ?? (key === 'visibility' ? 'public' : key === 'timezone' ? 'Europe/Moscow' : key === 'category_id' ? DEFAULT_CATEGORY_ID : key === 'creator_id' ? currentProfileId ?? '' : ''));
    if (event && key === 'start_time') input.value = event.starts_at && event.timezone ? localClockTime(event.starts_at, event.timezone) : event.pending_times?.start_time ?? '';
    if (event && key === 'end_time') input.value = event.ends_at && event.timezone ? localClockTime(event.ends_at, event.timezone) : event.pending_times?.end_time ?? '';
    if (key === 'creator_id') input.value = profileName(event?.creator_id ?? currentProfileId);
    if (input instanceof HTMLInputElement) {
      input.type = key.endsWith('_date') ? 'date' : key.endsWith('_time') ? 'time' : ['latitude', 'longitude'].includes(key) ? 'number' : 'text';
      if (key.endsWith('_time')) input.step = 'any';
      if (input.type === 'number') { input.step = 'any'; input.min = key === 'latitude' ? '-90' : '-180'; input.max = key === 'latitude' ? '90' : '180'; }
      input.readOnly = ['id', 'creator_id', 'starts_at', 'ends_at'].includes(key);
      if (key === 'id' && !event) input.placeholder = 'Будет создан автоматически';
    }
    input.required = key === 'visibility';
    label.append(input); fields.append(label);
  }
  attachLocationPicker(editForm, fields, editor);
  attachGeocoding(editForm, fields, editor);
  const updateTimezoneLabels = () => {
    const select = editForm.elements.namedItem('timezone') as HTMLSelectElement;
    const date = (editForm.elements.namedItem('start_date') as HTMLInputElement).value;
    // Use the event's calendar date; noon UTC avoids dependence on the device timezone.
    const reference = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00Z`) : new Date();
    if (!Number.isFinite(reference.getTime())) return;
    for (const option of Array.from(select.options)) {
      const offset = new Intl.DateTimeFormat('en', { timeZone: option.value, timeZoneName: 'longOffset' }).formatToParts(reference).find(part => part.type === 'timeZoneName')!.value.replace('GMT', 'UTC');
      option.textContent = `(${offset === 'UTC' ? 'UTC+00:00' : offset}) ${option.value}`;
    }
  };
  (editForm.elements.namedItem('start_date') as HTMLInputElement).addEventListener('change', updateTimezoneLabels);
  updateTimezoneLabels();
  editor.showModal();
}
cancelEdit.addEventListener('click', () => editor.close());
createButton.addEventListener('click', () => openEditor());
editor.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
editForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (saving || busy || !authorized || !client) return;
  if (!editForm.reportValidity()) return;
  editError.textContent = '';
  const values: Record<string, unknown> = {};
  const formData = new FormData(editForm);
  for (const key of Object.keys(fieldLabels).filter(key => !['id', 'creator_id', 'starts_at', 'ends_at'].includes(key))) {
    const value = String(formData.get(key) ?? '');
    values[key] = ['latitude', 'longitude'].includes(key) ? value.trim() ? Number(value) : null : ['title', 'start_date', 'end_date', 'start_time', 'end_time', 'location_name', 'address', 'website_url', 'registration_url', 'cost', 'organizer_id'].includes(key) ? value || null : value;
  }
  // PostgreSQL returns seconds even for minute-precision times. Preserve existing seconds.
  const timeFields = ['start_time', 'end_time'];
  const validationValues = { ...values };
  for (const key of timeFields) {
    if (typeof values[key] === 'string' && /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?$/.test(values[key] as string)) validationValues[key] = (values[key] as string).slice(0, 5);
  }
  try {
    // Validate dates/types with the import validator, then compare full time precision.
    const check = { ...validationValues, end_time: null };
    parseEvents(JSON.stringify([check]), true);
    parseEvents(JSON.stringify([{ ...validationValues, start_time: null }]), true);
    const seconds = (value: string) => {
      const [hours, minutes, seconds = '0'] = value.split(':');
      return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
    };
    if (values.start_date !== null && values.start_date === values.end_date && typeof values.start_time === 'string' && typeof values.end_time === 'string' && seconds(values.end_time) <= seconds(values.start_time)) throw new Error('Время окончания должно быть позже начала.');
  } catch (error) { editError.textContent = (error as Error).message; return; }
  saving = busy = true; controls();
  for (const control of Array.from(editForm.elements)) if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement || control instanceof HTMLButtonElement) control.disabled = true;
  try {
    let imagePath = currentImagePath;
    if (editedImage instanceof File) {
      const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[editedImage.type]!;
      imagePath = `${crypto.randomUUID()}.${extension}`;
      const reservation = await client.rpc('reserve_event_image', { path: imagePath });
      if (reservation.error) throw new Error(reservation.error.message);
      const upload = await client.storage.from('event-images').upload(imagePath, editedImage, { upsert: false, contentType: editedImage.type });
      if (upload.error) throw new Error(upload.error.message);
    } else if (editedImage === null) imagePath = null;
    const { error } = await client.rpc('save_local_events', { items: [{ ...values, ...(adminRole ? { image_path: imagePath } : {}) }], event_id: editingId });
    if (error) throw new Error(error.message);
    editor.close(); message.textContent = editingId ? 'Событие сохранено.' : 'Событие создано.';
    if (adminRole) await cleanupImages();
    try { await refresh(); } catch (error) { message.textContent += ` Таблица не обновлена: ${(error as Error).message}`; }
  } catch (error) { editError.textContent = `Не удалось сохранить: ${(error as Error).message}`; }
  finally {
    saving = busy = false; controls();
    for (const control of Array.from(editForm.elements)) if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement || control instanceof HTMLButtonElement) control.disabled = false;
  }
});
function controls() {
  file.disabled = refreshButton.disabled = busy || !authorized;
  createButton.disabled = busy || !authorized || !client;
  add.disabled = busy || !authorized || !client || !importPlan.length || importPlan.some(row => !row.choice || row.error) || importPlan.every(row => row.choice === 'skip');
  reloadImportPreview.disabled = busy || !authorized || !pending.length;
  importPreview.querySelectorAll<HTMLSelectElement>('select').forEach(select => { select.disabled = busy || !authorized; });
  clear.disabled = busy || !authorized || !client || !loaded || !count;
  document.querySelectorAll<HTMLButtonElement>('.edit-event, .delete-event').forEach(button => { button.disabled = busy || !authorized; });
}
async function cleanupImages() {
  const warning = await cleanupImageQueue(
    () => client!.rpc('has_pending_image_cleanup'),
    () => client!.functions.invoke('cleanup-event-images'),
  );
  if (warning) message.textContent += ` ${warning}`;
}
async function refresh() {
  if (!client) throw new Error('Подключите Supabase в .env.local по инструкции README.');
  const { data: categoryData, error: categoryError } = await client.from('categories').select('id,name').order('name');
  if (categoryError) throw new Error(categoryError.message);
  categories = categoryData;
  const { data: profileData, error: profileError } = adminRole ? await client.rpc('admin_list_users') : await client.from('users').select('id,name').eq('id', currentProfileId!);
  if (profileError) throw new Error(profileError.message);
  profiles = profileData;
  const events: Event[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client.from('events').select('*').order('start_date').order('id').range(offset, offset + 499);
    if (error) throw new Error(error.message);
    events.push(...(data as Event[]).filter(event => adminRole || event.creator_id === currentProfileId));
    if (data.length < 500) break;
  }
  const rows = document.querySelector('#rows')!;
  rows.replaceChildren();
  for (const event of events) {
    const row = document.createElement('tr');
    if (event.is_draft) row.className = 'event-draft';
    const action = document.createElement('td');
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'edit-event';
    edit.title = 'Редактировать'; edit.setAttribute('aria-label', `Редактировать: ${event.title ?? "Без названия"}`);
    edit.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 3 5 5-13 13H3v-5Z"/><path d="m14 5 5 5"/></svg>';
    edit.addEventListener('click', () => openEditor(event));
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'delete-event';
    remove.textContent = 'Удалить'; remove.setAttribute('aria-label', `Удалить: ${event.title}`);
    remove.addEventListener('click', () => {
      if (busy || !authorized || !window.confirm(`Удалить событие «${event.title ?? "Без названия"}»? Отменить удаление нельзя.`)) return;
      void run(async () => {
        const { data, error } = await client!.from('events').delete().eq('id', event.id).select('id');
        if (error) throw new Error(`Не удалось удалить событие: ${error.message}`);
        if (!data?.length) throw new Error('Событие не найдено или нет права удаления.');
        message.textContent = `Событие «${event.title ?? "Без названия"}» удалено.`;
        if (adminRole) await cleanupImages();
        try { await refresh(); } catch (error) { message.textContent += ` Таблица не обновлена: ${(error as Error).message}`; }
      });
    });
    action.append(edit, remove); row.append(action);
    const state = document.createElement('td');
    const missing = ['title', 'start_date', 'end_date', 'latitude', 'longitude', 'timezone', 'category_id'].filter(key => event[key as keyof Event] === null).map(key => fieldLabels[key]);
    state.textContent = event.is_draft ? `Черновик — заполните: ${missing.join(', ')}` : 'Опубликовано'; row.append(state);
    for (const key of Object.keys(fieldLabels)) {
      const value = key === 'start_time' ? (event.starts_at && event.timezone ? localClockTime(event.starts_at, event.timezone) : event.pending_times?.start_time ?? null) : key === 'end_time' ? (event.ends_at && event.timezone ? localClockTime(event.ends_at, event.timezone) : event.pending_times?.end_time ?? null) : event[key as keyof Event];
      const cell = document.createElement('td');
      cell.textContent = key === 'category_id' ? `${categories.find(category => category.id === value)?.name ?? 'Неизвестная категория'} (${value})` : ['creator_id', 'organizer_id'].includes(key) ? profileName(value) : String(value ?? '—');
      row.append(cell);
    }
    rows.append(row);
  }
  count = events.length; loaded = true;
  document.querySelector('#count')!.textContent = `(${count})`;
}
async function run(action: () => Promise<void>) {
  if (busy || !authorized) return;
  busy = true; controls(); message.textContent = 'Выполняется…';
  try { await action(); } catch (error) { message.textContent = (error as Error).message; }
  finally { busy = false; controls(); }
}
file.addEventListener('change', async () => {
  const version = ++fileVersion;
  resetImport(); controls();
  const selected = file.files?.[0]; if (!selected || !client || !authorized) return;
  try {
    const text = await selected.text(); if (version !== fileVersion || !authorized) return;
    const patches = parseImportPatches(text);
    validation.textContent = 'Сопоставляем с событиями в базе…';
    const { data, error } = await client.rpc('event_import_snapshot');
    if (version !== fileVersion || !authorized) return;
    if (error) throw new Error(error.message);
    pending = patches; importSnapshot = data as ImportSnapshot;
    renderImportPreview();
  } catch (error) { if (version === fileVersion) { resetImport(); validation.textContent = (error as Error).message; } }
  controls();
});
reloadImportPreview.addEventListener('click', () => void run(async () => {
  const { data, error } = await client!.rpc('event_import_snapshot');
  if (error) throw new Error(error.message);
  importSnapshot = data as ImportSnapshot; importChoices = []; renderImportPreview();
  message.textContent = 'Предпросмотр обновлён. Проверьте действия и изменения заново.';
}));
add.addEventListener('click', () => {
  if (!importSnapshot || !importPlan.length || importPlan.some(row => !row.choice || row.error)) return;
  if (!window.confirm('Применить выбранные добавления и обновления? Переданные данные заменят ручные правки.')) return;
  void run(async () => {
    const operations = importPlan.map(row => ({ action: row.choice === 'create' ? 'create' : row.choice === 'skip' ? 'skip' : 'update', target: row.choice.startsWith('update:') ? row.choice.slice(7) : null, patch: row.patch }));
    const { data, error } = await client!.rpc('apply_event_import', { operations, expected_revision: importSnapshot!.revision });
    if (error) throw new Error(`Импорт не выполнен: ${error.message}`);
    resetImport(); file.value = '';
    message.textContent = `Добавлено: ${data.created}; обновлено: ${data.updated}; без изменений: ${data.unchanged}; пропущено: ${data.skipped}.`;
    try { await refresh(); } catch (error) { message.textContent += ` Таблица не обновлена: ${(error as Error).message}`; }
  });
});
clear.addEventListener('click', () => {
  if (!window.confirm(`Удалить ВСЕ события из БД? В таблице сейчас ${count}. Отменить удаление нельзя.`)) return;
  void run(async () => {
    const { error } = await client!.rpc('clear_all_events');
    if (error) throw new Error(`Очистка не выполнена: ${error.message}`);
    message.textContent = 'Все события удалены.';
    if (adminRole) await cleanupImages();
    try { await refresh(); } catch (error) { loaded = false; message.textContent += ` Таблица не обновлена: ${(error as Error).message}`; }
  });
});
refreshButton.addEventListener('click', () => void run(async () => { await refresh(); message.textContent = count ? 'Таблица обновлена.' : 'Событий нет.'; }));


const authDialog = document.querySelector<HTMLDialogElement>('#auth-dialog')!;
const authForm = document.querySelector<HTMLFormElement>('#auth-form')!;
const authMessage = document.querySelector<HTMLElement>('#auth-message')!;
const logout = document.querySelector<HTMLButtonElement>('#logout')!;
const content = document.querySelector<HTMLElement>('#admin-content')!;
const retryAccess = document.createElement('button');
retryAccess.type = 'button';
retryAccess.textContent = 'Проверить доступ';
retryAccess.hidden = true;
authForm.after(retryAccess);
retryAccess.addEventListener('click', () => { void checkAccess(); });
let authVersion = 0;
let authBusy = false;
let registering = false;
const nameInput = authForm.elements.namedItem('name') as HTMLInputElement;
for (const mode of ['login', 'register']) document.querySelector(`#${mode}-tab`)!.addEventListener('click', () => {
  if (authBusy) return;
  registering = mode === 'register';
  nameInput.disabled = !registering; nameInput.required = registering;
  document.querySelector<HTMLElement>('#name-label')!.hidden = !registering;
  document.querySelector('#login')!.textContent = registering ? 'Зарегистрироваться' : 'Войти';
  document.querySelector('#auth-title')!.textContent = registering ? 'Регистрация' : 'Вход в админку';
  for (const tab of ['login', 'register']) document.querySelector(`#${tab}-tab`)!.setAttribute('aria-pressed', String((tab === 'register') === registering));
  authMessage.textContent = '';
});
authDialog.addEventListener('cancel', event => event.preventDefault());
async function checkAccess() {
  const version = ++authVersion;
  ++fileVersion; resetImport(); file.value = '';
  authorized = false; currentProfileId = null; content.hidden = true; editor.close(); controls();
  retryAccess.disabled = true;
  if (!authDialog.open) authDialog.showModal();
  if (!client) { authMessage.textContent = 'Подключите Supabase по инструкции README.'; return; }
  try {
    const { data: { session }, error } = await client.auth.getSession();
    if (error) throw error;
    if (version !== authVersion) return;
    logout.hidden = !session;
    retryAccess.hidden = !session;
    document.querySelector('#account')!.textContent = session?.user.email ?? '';
    if (!session) { authMessage.textContent = 'Войдите или зарегистрируйтесь.'; return; }
    const { data, error: roleError } = await client.from('users').select('id,role').eq('auth_user_id', session.user.id).single();
    if (version !== authVersion) return;
    if (roleError) throw roleError;
    if (!['admin', 'curator'].includes(data.role)) {
      authMessage.textContent = `Ваша роль: ${data.role}. Админка доступна администраторам и кураторам. Если роль уже изменена, нажмите «Проверить доступ».`;
      // Allow signing out from inside the modal.
      authForm.append(logout);
      return;
    }
    document.querySelector('#account')!.after(logout);
    currentProfileId = data.id;
    adminRole = data.role === 'admin';
    document.querySelectorAll<HTMLElement>('#users-tab, #categories-tab').forEach(el => { el.hidden = !adminRole; });
    clear.closest('section')!.hidden = !adminRole;
    file.closest('section')!.hidden = !adminRole;
    authorized = true; content.hidden = false; authDialog.close(); controls();
    if (!adminRole) { for (const name of ['events','users','categories']) document.querySelector<HTMLElement>('#' + name + '-panel')!.hidden = name !== 'events'; }
    void run(async () => { await refresh(); message.textContent = 'События загружены.'; });
  } catch (error) { if (version === authVersion) authMessage.textContent = `Не удалось проверить доступ: ${(error as Error).message}`; }
  finally { if (version === authVersion) retryAccess.disabled = false; }
}
async function authenticate(register: boolean) {
  if (!client || authBusy || !authForm.reportValidity()) return;
  if (register && !/^[A-Za-zА-Яа-яЁё0-9._-]+$/.test(nameInput.value)) {
    authMessage.textContent = 'Имя обязательно: только латинские и русские буквы, цифры, точки, дефисы и подчёркивания.'; return;
  }
  authBusy = true;
  const buttons = authForm.querySelectorAll<HTMLButtonElement>('button');
  buttons.forEach(button => { button.disabled = true; });
  authMessage.textContent = 'Подождите…';
  const values = new FormData(authForm);
  const credentials = { email: String(values.get('email')).trim(), password: String(values.get('password')) };
  try {
    const { data, error } = register ? await client.auth.signUp({ ...credentials, options: { emailRedirectTo: window.location.origin + window.location.pathname + window.location.search, data: { name: nameInput.value } } }) : await client.auth.signInWithPassword(credentials);
    if (error) throw error;
    (authForm.elements.namedItem('password') as HTMLInputElement).value = '';
    if (register && !data.session) authMessage.textContent = 'Проверьте почту для подтверждения регистрации, затем войдите. Новый аккаунт получает роль user.';
    else await checkAccess();
  } catch (error) { authMessage.textContent = (error as Error).message; }
  finally { authBusy = false; buttons.forEach(button => { button.disabled = false; }); }
}
authForm.addEventListener('submit', event => { event.preventDefault(); void authenticate(registering); });

logout.addEventListener('click', async () => {
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) { authMessage.textContent = error.message; message.textContent = error.message; return; }
  await checkAccess();
});
// Defer Supabase calls outside the synchronous auth callback.
client?.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT' || event === 'SIGNED_IN') setTimeout(() => { void checkAccess(); }, 0); });

void checkAccess();


const eventsTab = document.querySelector<HTMLButtonElement>('#events-tab')!;
const usersTab = document.querySelector<HTMLButtonElement>('#users-tab')!;
const usersMessage = document.querySelector<HTMLElement>('#users-message')!;
const userRows = document.querySelector<HTMLElement>('#user-rows')!;
const refreshUsers = document.querySelector<HTMLButtonElement>('#refresh-users')!;
let usersBusy = false;
async function loadUsers() {
  if (!authorized || !client || usersBusy) return;
  usersBusy = true; refreshUsers.disabled = true;
  usersMessage.textContent = 'Загрузка…'; userRows.replaceChildren();
  try {
    const { data, error } = await client.rpc('admin_list_users');
    if (error) throw error;
    if (!authorized) return;
    for (const user of data as { id: string; name: string | null; email: string | null; role: string; created_at: string }[]) {
      const row = document.createElement('tr');
      for (const value of [formatUserName(user.name), user.email ?? '—', user.id, new Date(user.created_at).toLocaleString('ru-RU')]) {
        const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
      }
      const roleCell = document.createElement('td');
      const select = document.createElement('select'); select.setAttribute('aria-label', `Роль: ${user.email ?? user.id}`);
      for (const role of ['user', 'admin', 'curator', 'read-only']) { const option = document.createElement('option'); option.value = option.textContent = role; select.append(option); }
      select.value = user.role; roleCell.append(select); row.append(roleCell);
      const action = document.createElement('td');
      const save = document.createElement('button'); save.textContent = 'Сохранить'; save.disabled = true;
      select.addEventListener('change', () => { save.disabled = select.value === user.role; });
      save.addEventListener('click', async () => {
        if (usersBusy || !authorized) return;
        const self = currentProfileId === user.id;
        if (self && select.value !== 'admin' && !window.confirm('Снять у себя роль администратора? Доступ к админке будет закрыт.')) return;
        usersBusy = true; refreshUsers.disabled = true;
        userRows.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button,select').forEach(control => { control.disabled = true; });
        usersMessage.textContent = 'Сохранение…';
        try {
          const { error } = await client!.rpc('admin_set_user_role', { target_id: user.id, new_role: select.value });
          if (error) throw error;
          user.role = select.value;
          usersMessage.textContent = 'Роль сохранена.';
          if (self && user.role !== 'admin') { userRows.replaceChildren(); await checkAccess(); }
        } catch (error) { usersMessage.textContent = `Не удалось изменить роль: ${(error as Error).message}`; }
        finally {
          usersBusy = false; refreshUsers.disabled = false;
          userRows.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button,select').forEach(control => { control.disabled = false; });
          save.disabled = select.value === user.role;
        }
      });
      action.append(save); row.append(action); userRows.append(row);
    }
    usersMessage.textContent = `Пользователей: ${data.length}.`;
  } catch (error) { usersMessage.textContent = `Не удалось загрузить пользователей: ${(error as Error).message}`; }
  finally { usersBusy = false; refreshUsers.disabled = false; }
}
const categoriesPanel = document.querySelector<HTMLElement>('#categories-panel')!;
const categoriesMessage = document.querySelector<HTMLElement>('#categories-message')!;
const categoryForm = document.querySelector<HTMLFormElement>('#category-form')!;
const categoryRows = document.querySelector<HTMLElement>('#category-rows')!;
let categoriesBusy = false;
async function loadCategories() {
  const { data, error } = await client!.from('categories').select('id,name').order('name');
  if (error) throw new Error(error.message);
  if (!authorized) return;
  categories = data; categoryRows.replaceChildren();
  for (const category of categories) {
    const row = document.createElement('tr');
    for (const value of [category.name, category.id]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
    const cell = document.createElement('td');
    if (category.id === DEFAULT_CATEGORY_ID) cell.textContent = 'По умолчанию';
    else {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Удалить';
      button.setAttribute('aria-label', `Удалить категорию: ${category.name}`);
      button.addEventListener('click', () => {
        if (categoriesBusy || !authorized || !window.confirm(`Удалить категорию «${category.name}»? У всех её событий будет выбрана категория «Событие».`)) return;
        void categoryAction(async () => {
          const { data, error } = await client!.from('categories').delete().eq('id', category.id).select('id');
          if (error) throw new Error(error.message);
          if (!data?.length) throw new Error('Категория не найдена или нет права удаления.');
          categoriesMessage.textContent = 'Категория удалена, события переведены в «Событие».';
        });
      });
      cell.append(button);
    }
    row.append(cell); categoryRows.append(row);
  }
}
async function categoryAction(action: () => Promise<void>) {
  if (!authorized || !client || categoriesBusy) return;
  categoriesBusy = true;
  const panel = categoriesPanel;
  panel.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button').forEach(control => { control.disabled = true; });
  try {
    await action();
    try { await loadCategories(); } catch (error) { categoriesMessage.textContent += ` Список не обновлён: ${(error as Error).message}`; }
  } catch (error) { categoriesMessage.textContent = (error as Error).message; }
  finally {
    categoriesBusy = false;
    panel.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button').forEach(control => { control.disabled = false; });
  }
}
categoryForm.addEventListener('submit', event => {
  event.preventDefault();
  const input = categoryForm.elements.namedItem('category-name') as HTMLInputElement;
  const name = input.value.trim();
  if (!name) { categoriesMessage.textContent = 'Введите название категории.'; return; }
  void categoryAction(async () => {
    const { error } = await client!.from('categories').insert({ name });
    if (error) throw new Error(error.code === '23505' ? 'Категория с таким названием уже существует.' : error.message);
    input.value = ''; categoriesMessage.textContent = 'Категория добавлена.';
  });
});
document.querySelector('#refresh-categories')!.addEventListener('click', () => void categoryAction(async () => { categoriesMessage.textContent = 'Список обновлён.'; }));
function showTab(tab: 'events' | 'users' | 'categories') {
  for (const name of ['events', 'users', 'categories']) {
    document.querySelector<HTMLElement>(`#${name}-panel`)!.hidden = name !== tab;
    document.querySelector(`#${name}-tab`)!.setAttribute('aria-pressed', String(name === tab));
  }
  if (tab === 'users') void loadUsers();
  if (tab === 'categories') void categoryAction(async () => { categoriesMessage.textContent = ''; });
  if (tab === 'events') void run(async () => { await refresh(); message.textContent = 'События обновлены.'; });
}
eventsTab.addEventListener('click', () => showTab('events'));
usersTab.addEventListener('click', () => showTab('users'));
document.querySelector('#categories-tab')!.addEventListener('click', () => showTab('categories'));
refreshUsers.addEventListener('click', () => void loadUsers());
