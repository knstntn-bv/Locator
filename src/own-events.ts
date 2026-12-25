import { setupPersonalEditor } from './event-editor/personal';
import { readOwnEvents } from './data/event-pages';
import type { EventPoint } from './new-event';
import { confirmAction, icon, labelTable, listHeader, listStatus, retryStatus, eventTitle, button } from './ui';
import { client } from './events';
import { formatEventTime } from './event-dates';
import { showToast } from './toast';

export function setupOwnEvents(changed: () => void) {
  const list = document.createElement('dialog'); list.className = 'favorites-list';
  list.setAttribute('aria-label', 'Мои события');
  document.body.append(list);
  const editor = setupPersonalEditor(changed, () => { if (list.open) void load(); });
  let version = 0;
  let listRequest: AbortController | undefined;
  let pointRequest: AbortController | undefined;
  list.addEventListener('close', () => {
    if (!list.open) listRequest?.abort();
  });
  let accountId: string | null | undefined;
  client?.auth.onAuthStateChange((_, session) => {
    const next = session?.user.id ?? null;
    if (next === accountId) return;
    listRequest?.abort();
    pointRequest?.abort();
    accountId = next;
    ++version;
    list.close();
    editor.reset();
    list.replaceChildren();
  });

  async function load() {
    if (!client) return;
    pointRequest?.abort();
    listRequest?.abort();
    listRequest = new AbortController();
    const { signal } = listRequest;
    const current = ++version;
    const title = document.createElement('h2'); title.textContent = 'Мои события';
    const add = document.createElement('button'); add.textContent = 'Добавить событие';
    add.disabled = true;
    const status = listStatus('Загружаем…');
    const close = button('Закрыть', () => list.close(), 'details-close');
    list.replaceChildren(listHeader(title), add, status, close); if (!list.open) list.showModal();
    try {
      const { data: id, error: profileError } = await client.rpc('current_user_id');
      if (profileError || !id) throw profileError ?? new Error('Войдите в аккаунт');
      if (current !== version || !list.open) return;
      add.onclick = () => void editor.edit(id, signal);
      const role = await client.rpc('current_user_role');
      if (current !== version || !list.open) return;
      if (role.error) throw role.error;
      if (role.data === 'read-only') { status.textContent = 'Для вашей роли доступен только просмотр событий.'; return; }
      const events = await readOwnEvents(client, id, signal);
      if (current !== version || !list.open) return;
      add.disabled = false; status.textContent = events.length ? '' : 'Нет доступных событий, где вы указаны организатором.';
      const scroll = document.createElement('div'); scroll.className = 'favorites-table-scroll';
      const table = document.createElement('table'); const head = table.createTHead().insertRow();
      for (const caption of ['Название','Локация','Даты начала–окончания','Часы работы','Статус','Действия']) { const th = document.createElement('th'); th.scope = 'col'; th.textContent = caption; head.append(th); }
      const body = table.createTBody();
      for (const event of events) {
        const row = body.insertRow();
        eventTitle(row, event.title ?? 'Без названия', () => void editor.edit(id, signal, event));
        const date = (value: string | null) => value ? value.split('-').reverse().join('.') : 'Не указана';
        for (const value of [[event.location_name,event.address].filter(Boolean).join(', ') || 'Не указана', `${date(event.start_date)} — ${date(event.end_date)}`, formatEventTime(event) || 'Не указано', event.is_draft ? 'Черновик' : 'Опубликовано']) row.insertCell().textContent = value;
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'icon-button delete-event';
        remove.append(icon('trash')); remove.title = 'Удалить событие';
        remove.setAttribute('aria-label', `Удалить событие «${event.title ?? 'Без названия'}»`);
        remove.onclick = async e => {
          e.stopPropagation(); if (!await confirmAction('Удалить событие?', `«${event.title ?? 'Без названия'}» будет удалено. Отменить удаление нельзя.`)) return;
          if (current !== version || !list.open) return;
          remove.disabled = true;
          try { const { data, error } = await client!.from('events').delete().eq('id',event.id).eq('organizer_id',id).select('id'); if (error || !data?.length) throw error ?? new Error('Нет доступа'); if (current !== version) return; changed(); await load(); }
          catch { showToast('Не удалось удалить событие.', { type: 'error' }); remove.disabled = false; }
        };
        row.insertCell().append(remove);
      }
      if (events.length) { labelTable(table); scroll.append(table); list.insertBefore(scroll, close); }
    } catch {
      if (current !== version || signal.aborted || !list.open) return;
      retryStatus(status, 'Не удалось загрузить события.', load);
    }
  }
  document.querySelector('#my-events')!.addEventListener('click', () => void load());
  return async function createAt(point: EventPoint) {
    if (!client || !accountId || editor.busy || list.open) return;
    listRequest?.abort();
    pointRequest?.abort();
    pointRequest = new AbortController();
    const { signal } = pointRequest;
    const current = ++version;
    try {
      const [profile, role] = await Promise.all([client.rpc('current_user_id'), client.rpc('current_user_role')]);
      if (current !== version) return;
      if (profile.error || !profile.data || role.error || !role.data) throw new Error();
      if (role.data === 'read-only') {
        showToast('Для вашей роли доступен только просмотр событий.', { type: 'error' });
        return;
      }
      await editor.edit(profile.data, signal, undefined, point);
    } catch {
      if (current === version) showToast('Не удалось проверить права на создание события.', { type: 'error' });
    }
  };
}
