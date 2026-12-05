import { localClockTime } from './event-dates';
import './style.css';
import './admin.css';
import { client, type Event } from './events';
import { DEFAULT_CATEGORY_ID, parseEvents, type ImportedEvent } from './events-import';

const file = document.querySelector<HTMLInputElement>('#file')!;
const add = document.querySelector<HTMLButtonElement>('#import')!;
const clear = document.querySelector<HTMLButtonElement>('#clear')!;
const refreshButton = document.querySelector<HTMLButtonElement>('#refresh')!;
const createButton = document.querySelector<HTMLButtonElement>('#create')!;
const message = document.querySelector<HTMLElement>('#message')!;
const validation = document.querySelector<HTMLElement>('#validation')!;
let pending: ImportedEvent[] = [];
let count = 0;
let loaded = false;
let busy = false;
let authorized = false;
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
const fieldLabels: Record<string, string> = {
  id: 'ID', title: 'Название', description: 'Описание', start_date: 'Дата начала',
  end_date: 'Дата окончания', start_time: 'Время начала', end_time: 'Время окончания',
  timezone: 'Часовой пояс события', starts_at: 'Начало (UTC)', ends_at: 'Окончание (UTC)', location_name: 'Название локации', address: 'Адрес', category_id: 'Категория', website_url: 'Сайт', registration_url: 'Регистрация', cost: 'Стоимость', creator_id: 'Создатель', organizer_id: 'Организатор', latitude: 'Широта', longitude: 'Долгота',
};
const eventHeader = document.querySelector('#rows')!.closest('table')!.querySelector('thead tr')!;
eventHeader.replaceChildren();
for (const caption of ['Действия', ...Object.values(fieldLabels)]) {
  const th = document.createElement('th'); th.textContent = caption; eventHeader.append(th);
}
function openEditor(event?: Event) {
  if (busy || !authorized) return;
  editingId = event?.id ?? null; fields.replaceChildren(); editError.textContent = '';
  document.querySelector('#editor-title')!.textContent = event ? 'Редактировать событие' : 'Создать событие';
  for (const [key, caption] of Object.entries(fieldLabels)) {
    const label = document.createElement('label'); label.textContent = caption;
    const input = ['category_id', 'organizer_id', 'timezone'].includes(key) ? document.createElement('select') : key === 'description' ? document.createElement('textarea') : document.createElement('input');
    if (input instanceof HTMLSelectElement) {
      if (key === 'organizer_id') { const option = document.createElement('option'); option.value = ''; option.textContent = 'Не указан'; input.append(option); }
      const zones = key === 'timezone' ? [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', 'Europe/Moscow', event?.timezone ?? 'Europe/Moscow'])].sort().map(zone => ({ id: zone, name: zone })) : [];
      for (const category of key === 'timezone' ? zones : key === 'category_id' ? categories : profiles.map(profile => ({ id: profile.id, name: formatUserName(profile.name) }))) { const option = document.createElement('option'); option.value = category.id; option.textContent = category.name; input.append(option); }
    }
    input.name = key; input.value = String(event?.[key as keyof Event] ?? (key === 'timezone' ? 'Europe/Moscow' : key === 'category_id' ? DEFAULT_CATEGORY_ID : key === 'creator_id' ? currentProfileId ?? '' : ''));
    if (event && key === 'start_time') input.value = localClockTime(event.starts_at, event.timezone);
    if (event && key === 'end_time') input.value = localClockTime(event.ends_at, event.timezone);
    if (key === 'creator_id') input.value = profileName(event?.creator_id ?? currentProfileId);
    if (input instanceof HTMLInputElement) {
      input.type = key.endsWith('_date') ? 'date' : key.endsWith('_time') ? 'time' : ['latitude', 'longitude'].includes(key) ? 'number' : 'text';
      if (key.endsWith('_time')) input.step = 'any';
      if (input.type === 'number') { input.step = 'any'; input.min = key === 'latitude' ? '-90' : '-180'; input.max = key === 'latitude' ? '90' : '180'; }
      input.readOnly = ['id', 'creator_id', 'starts_at', 'ends_at'].includes(key);
      if (key === 'id' && !event) input.placeholder = 'Будет создан автоматически';
    }
    input.required = ['title', 'start_date', 'end_date', 'timezone', 'category_id', 'latitude', 'longitude'].includes(key);
    label.append(input); fields.append(label);
  }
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
    values[key] = ['latitude', 'longitude'].includes(key) ? Number(value) : ['start_time', 'end_time', 'location_name', 'address', 'website_url', 'registration_url', 'cost', 'organizer_id'].includes(key) ? value || null : value;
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
    parseEvents(JSON.stringify([check]));
    parseEvents(JSON.stringify([{ ...validationValues, start_time: null }]));
    const seconds = (value: string) => {
      const [hours, minutes, seconds = '0'] = value.split(':');
      return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
    };
    if (values.start_date === values.end_date && typeof values.start_time === 'string' && typeof values.end_time === 'string' && seconds(values.end_time) <= seconds(values.start_time)) throw new Error('Время окончания должно быть позже начала.');
  } catch (error) { editError.textContent = (error as Error).message; return; }
  saving = busy = true; controls();
  for (const control of Array.from(editForm.elements)) if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement || control instanceof HTMLButtonElement) control.disabled = true;
  try {
    const { error } = await client.rpc('save_local_events', { items: [values], event_id: editingId });
    if (error) throw new Error(error.message);
    editor.close(); message.textContent = editingId ? 'Событие сохранено.' : 'Событие создано.';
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
  add.disabled = busy || !authorized || !client || !pending.length;
  clear.disabled = busy || !authorized || !client || !loaded || !count;
  document.querySelectorAll<HTMLButtonElement>('.edit-event').forEach(button => { button.disabled = busy || !authorized; });
}
async function refresh() {
  if (!client) throw new Error('Подключите Supabase в .env.local по инструкции README.');
  const { data: categoryData, error: categoryError } = await client.from('categories').select('id,name').order('name');
  if (categoryError) throw new Error(categoryError.message);
  categories = categoryData;
  const { data: profileData, error: profileError } = await client.rpc('admin_list_users');
  if (profileError) throw new Error(profileError.message);
  profiles = profileData;
  const events: Event[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client.from('events').select('*').order('start_date').order('id').range(offset, offset + 499);
    if (error) throw new Error(error.message);
    events.push(...data as Event[]);
    if (data.length < 500) break;
  }
  const rows = document.querySelector('#rows')!;
  rows.replaceChildren();
  for (const event of events) {
    const row = document.createElement('tr');
    const action = document.createElement('td');
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'edit-event';
    edit.title = 'Редактировать'; edit.setAttribute('aria-label', `Редактировать: ${event.title}`);
    edit.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 3 5 5-13 13H3v-5Z"/><path d="m14 5 5 5"/></svg>';
    edit.addEventListener('click', () => openEditor(event)); action.append(edit); row.append(action);
    for (const key of Object.keys(fieldLabels)) {
      const value = key === 'start_time' ? localClockTime(event.starts_at, event.timezone) || null : key === 'end_time' ? localClockTime(event.ends_at, event.timezone) || null : event[key as keyof Event];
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
  pending = []; validation.textContent = ''; controls();
  const selected = file.files?.[0]; if (!selected) return;
  try {
    const text = await selected.text(); if (version !== fileVersion) return;
    pending = parseEvents(text);
    validation.textContent = pending.length ? `Проверено событий: ${pending.length}. Повторная загрузка создаёт дубликаты.` : 'Массив пуст. Добавлять нечего.';
  } catch (error) { if (version === fileVersion) validation.textContent = (error as Error).message; }
  controls(); add.textContent = `Добавить ${pending.length} событий`;
});
add.addEventListener('click', () => void run(async () => {
  const size = pending.length;
  if (!size) return;
  const { error } = await client!.rpc('save_local_events', { items: pending });
  if (error) throw new Error(`Импорт не выполнен: ${error.message}`);
  pending = []; file.value = ''; validation.textContent = ''; add.textContent = 'Добавить события';
  message.textContent = `Добавлено событий: ${size}.`;
  try { await refresh(); } catch (error) { message.textContent += ` Таблица не обновлена: ${(error as Error).message}`; }
}));
clear.addEventListener('click', () => {
  if (!window.confirm(`Удалить ВСЕ события из БД? В таблице сейчас ${count}. Отменить удаление нельзя.`)) return;
  void run(async () => {
    const { error } = await client!.rpc('clear_all_events');
    if (error) throw new Error(`Очистка не выполнена: ${error.message}`);
    message.textContent = 'Все события удалены.';
    try { await refresh(); } catch (error) { loaded = false; message.textContent += ` Таблица не обновлена: ${(error as Error).message}`; }
  });
});
refreshButton.addEventListener('click', () => void run(async () => { await refresh(); message.textContent = count ? 'Таблица обновлена.' : 'Событий нет.'; }));


const authDialog = document.querySelector<HTMLDialogElement>('#auth-dialog')!;
const authForm = document.querySelector<HTMLFormElement>('#auth-form')!;
const authMessage = document.querySelector<HTMLElement>('#auth-message')!;
const logout = document.querySelector<HTMLButtonElement>('#logout')!;
const content = document.querySelector<HTMLElement>('#admin-content')!;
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
  authorized = false; currentProfileId = null; content.hidden = true; editor.close(); controls();
  if (!authDialog.open) authDialog.showModal();
  if (!client) { authMessage.textContent = 'Подключите Supabase по инструкции README.'; return; }
  try {
    const { data: { session }, error } = await client.auth.getSession();
    if (error) throw error;
    if (version !== authVersion) return;
    logout.hidden = !session;
    document.querySelector('#account')!.textContent = session?.user.email ?? '';
    if (!session) { authMessage.textContent = 'Войдите или зарегистрируйтесь.'; return; }
    const { data, error: roleError } = await client.from('users').select('id,role').eq('auth_user_id', session.user.id).single();
    if (version !== authVersion) return;
    if (roleError) throw roleError;
    if (data.role !== 'admin') {
      authMessage.textContent = 'Вы вошли как пользователь. Доступ появится после назначения роли admin. Для смены аккаунта выйдите.';
      // Allow signing out from inside the modal.
      authForm.append(logout);
      return;
    }
    document.querySelector('#account')!.after(logout);
    currentProfileId = data.id;
    authorized = true; content.hidden = false; authDialog.close(); controls();
    void run(async () => { await refresh(); message.textContent = 'События загружены.'; });
  } catch (error) { if (version === authVersion) authMessage.textContent = `Не удалось проверить доступ: ${(error as Error).message}`; }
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
    const { data, error } = register ? await client.auth.signUp({ ...credentials, options: { data: { name: nameInput.value } } }) : await client.auth.signInWithPassword(credentials);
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
      for (const role of ['user', 'admin']) { const option = document.createElement('option'); option.value = option.textContent = role; select.append(option); }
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
function showTab(users: boolean) {
  document.querySelector<HTMLElement>('#events-panel')!.hidden = users;
  document.querySelector<HTMLElement>('#users-panel')!.hidden = !users;
  eventsTab.setAttribute('aria-pressed', String(!users)); usersTab.setAttribute('aria-pressed', String(users));
  if (users) void loadUsers();
}
eventsTab.addEventListener('click', () => showTab(false));
usersTab.addEventListener('click', () => showTab(true));
refreshUsers.addEventListener('click', () => void loadUsers());
