import './style.css';
import './admin.css';
import { client, type Event } from './events';
import { parseEvents, type ImportedEvent } from './events-import';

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
let editingId: string | null = null;
let saving = false;
const fieldLabels: Record<string, string> = {
  id: 'ID', title: 'Название', description: 'Описание', start_date: 'Дата начала',
  end_date: 'Дата окончания', start_time: 'Время начала', end_time: 'Время окончания',
  timezone: 'Часовой пояс', location_name: 'Место', latitude: 'Широта', longitude: 'Долгота',
};
function openEditor(event?: Event) {
  if (busy || !authorized) return;
  editingId = event?.id ?? null; fields.replaceChildren(); editError.textContent = '';
  document.querySelector('#editor-title')!.textContent = event ? 'Редактировать событие' : 'Создать событие';
  for (const [key, caption] of Object.entries(fieldLabels)) {
    const label = document.createElement('label'); label.textContent = caption;
    const input = key === 'description' ? document.createElement('textarea') : document.createElement('input');
    input.name = key; input.value = String(event?.[key as keyof Event] ?? (key === 'timezone' ? 'Europe/Moscow' : ''));
    if (input instanceof HTMLInputElement) {
      input.type = key.endsWith('_date') ? 'date' : key.endsWith('_time') ? 'time' : ['latitude', 'longitude'].includes(key) ? 'number' : 'text';
      if (key.endsWith('_time')) input.step = 'any';
      if (input.type === 'number') { input.step = 'any'; input.min = key === 'latitude' ? '-90' : '-180'; input.max = key === 'latitude' ? '90' : '180'; }
      input.readOnly = key === 'id';
      if (key === 'id' && !event) input.placeholder = 'Будет создан автоматически';
    }
    input.required = !['id', 'description', 'start_time', 'end_time'].includes(key);
    label.append(input); fields.append(label);
  }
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
  for (const key of Object.keys(fieldLabels).filter(key => key !== 'id')) {
    const value = String(formData.get(key) ?? '');
    values[key] = ['latitude', 'longitude'].includes(key) ? Number(value) : key.endsWith('_time') ? value || null : value;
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
  for (const control of Array.from(editForm.elements)) if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLButtonElement) control.disabled = true;
  try {
    const query = editingId
      ? client.from('events').update(values).eq('id', editingId)
      : client.from('events').insert(values);
    const { data, error } = await query.select('id').single();
    if (error || !data) throw new Error(error?.message ?? 'Событие не найдено или нет права записи.');
    editor.close(); message.textContent = editingId ? 'Событие сохранено.' : 'Событие создано.';
    try { await refresh(); } catch (error) { message.textContent += ` Таблица не обновлена: ${(error as Error).message}`; }
  } catch (error) { editError.textContent = `Не удалось сохранить: ${(error as Error).message}`; }
  finally {
    saving = busy = false; controls();
    for (const control of Array.from(editForm.elements)) if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLButtonElement) control.disabled = false;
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
    for (const value of [event.title, `${event.start_date} ${event.start_time ?? '—'}`, `${event.end_date} ${event.end_time ?? '—'}`, event.timezone, event.location_name, `${event.latitude}, ${event.longitude}`, event.description, event.id]) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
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
  const { error } = await client!.from('events').insert(pending);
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
authDialog.addEventListener('cancel', event => event.preventDefault());
async function checkAccess() {
  const version = ++authVersion;
  authorized = false; content.hidden = true; editor.close(); controls();
  if (!authDialog.open) authDialog.showModal();
  if (!client) { authMessage.textContent = 'Подключите Supabase по инструкции README.'; return; }
  try {
    const { data: { session }, error } = await client.auth.getSession();
    if (error) throw error;
    if (version !== authVersion) return;
    logout.hidden = !session;
    document.querySelector('#account')!.textContent = session?.user.email ?? '';
    if (!session) { authMessage.textContent = 'Войдите или зарегистрируйтесь.'; return; }
    const { data, error: roleError } = await client.from('users').select('role').eq('id', session.user.id).single();
    if (version !== authVersion) return;
    if (roleError) throw roleError;
    if (data.role !== 'admin') {
      authMessage.textContent = 'Вы вошли как пользователь. Доступ появится после назначения роли admin. Для смены аккаунта выйдите.';
      // Allow signing out from inside the modal.
      authForm.append(logout);
      return;
    }
    document.querySelector('#account')!.after(logout);
    authorized = true; content.hidden = false; authDialog.close(); controls();
    void run(async () => { await refresh(); message.textContent = 'События загружены.'; });
  } catch (error) { if (version === authVersion) authMessage.textContent = `Не удалось проверить доступ: ${(error as Error).message}`; }
}
async function authenticate(register: boolean) {
  if (!client || authBusy || !authForm.reportValidity()) return;
  authBusy = true;
  const buttons = authForm.querySelectorAll<HTMLButtonElement>('button');
  buttons.forEach(button => { button.disabled = true; });
  authMessage.textContent = 'Подождите…';
  const values = new FormData(authForm);
  const credentials = { email: String(values.get('email')).trim(), password: String(values.get('password')) };
  try {
    const { data, error } = register ? await client.auth.signUp(credentials) : await client.auth.signInWithPassword(credentials);
    if (error) throw error;
    (authForm.elements.namedItem('password') as HTMLInputElement).value = '';
    if (register && !data.session) authMessage.textContent = 'Проверьте почту для подтверждения регистрации, затем войдите. Новый аккаунт получает роль user.';
    else await checkAccess();
  } catch (error) { authMessage.textContent = (error as Error).message; }
  finally { authBusy = false; buttons.forEach(button => { button.disabled = false; }); }
}
authForm.addEventListener('submit', event => { event.preventDefault(); void authenticate(false); });
document.querySelector('#register')!.addEventListener('click', () => void authenticate(true));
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
    for (const user of data as { id: string; email: string | null; role: string; created_at: string }[]) {
      const row = document.createElement('tr');
      for (const value of [user.email ?? '—', user.id, new Date(user.created_at).toLocaleString('ru-RU')]) {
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
        const { data: { session } } = await client!.auth.getSession();
        const self = session?.user.id === user.id;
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
