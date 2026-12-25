import { ADMIN_PAGE_SIZE, resolveAdminPage, loadAdminEvent, type AdminRow } from './page';
import { setupFilters } from './filters';
import { cleanupImageQueue } from '../image-cleanup';
import { readAdminUsers, readCategories } from '../data/event-pages';
import { editorTime } from '../event-editor/values';
import type { AdminEvent as Event } from '../events';
import { fieldLabels, profileName, type Directory } from './fields';
import type { AdminSession } from './session';
import type { Actions } from './actions';

export function setupTable(session: AdminSession, actions: Actions, directory: Directory, editEvent: (event: Event) => void) {
  const { client, adminRole, currentProfileId, signal } = session;
  const { run, message } = actions;
  const clear = document.querySelector<HTMLButtonElement>('#clear')!;
  const refreshButton = document.querySelector<HTMLButtonElement>('#refresh')!;
  const rows = document.querySelector('#rows')!;
  const counter = document.querySelector('#count')!;
  const prev = document.querySelector<HTMLButtonElement>('#page-prev')!;
  const next = document.querySelector<HTMLButtonElement>('#page-next')!;
  const filters = setupFilters(signal, debounce => void load(undefined, 0, debounce));
  let page = 0;
  let hasNext = false;
  let records: AdminRow[] = [];
  let directoryReady = false;
  const eventHeader = rows.closest('table')!.querySelector('thead tr')!;
  eventHeader.replaceChildren();
  for (const caption of ['Действия', 'Статус', ...Object.values(fieldLabels)]) {
    const th = document.createElement('th'); th.textContent = caption; eventHeader.append(th);
  }
  clear.closest('section')!.hidden = !adminRole;
  actions.register(busy => {
    filters.disable(actions.writing || !directoryReady);
    prev.disabled = busy || page === 0;
    next.disabled = busy || !hasNext;
    refreshButton.disabled = busy;
    clear.disabled = busy || !adminRole || !records.length;
    rows.querySelectorAll<HTMLButtonElement>('button').forEach(button => { button.disabled = busy; });
  });
  signal.addEventListener('abort', () => {
    rows.replaceChildren();
    counter.textContent = '';
    records = [];
    directory.categories = [];
    directory.profiles = [];
    refreshButton.disabled = prev.disabled = next.disabled = true;
    clear.disabled = true;
  }, { once: true });

  function setCategories(categories: Directory['categories']) {
    directory.categories = categories;
    if (filters.setCategories(categories)) page = 0;
  }

  async function loadDirectory(request: AbortSignal) {
    const categoryData = await readCategories(client, request);
    request.throwIfAborted();
    let profileData: Directory['profiles'];
    if (adminRole) {
      profileData = await readAdminUsers(client, request);
    } else {
      const { data, error } = await client.from('users').select('id,name').eq('id', currentProfileId).abortSignal(request);
      if (error) throw new Error(error.message);
      profileData = data;
    }
    request.throwIfAborted();
    setCategories(categoryData);
    directory.profiles = profileData;
    directoryReady = true;
  }

  async function refresh(request: AbortSignal) {
    if (!directoryReady) await loadDirectory(request);
    request.throwIfAborted();
    const result = await resolveAdminPage(session, page, filters.values(), request);
    request.throwIfAborted();
    page = result.page;
    records = result.rows;
    hasNext = result.hasNext;
    render();
  }

  function discardRows() {
    records = [];
    hasNext = false;
    counter.textContent = '';
    rows.replaceChildren();
  }

  async function openRecord(id: string) {
    let event: Event | undefined;
    await run(async () => {
      event = await loadAdminEvent(session, id, signal);
      if (!signal.aborted) message.textContent = '';
    });
    if (event && !signal.aborted) editEvent(event);
  }

  function render() {
    const { categories } = directory;
    rows.replaceChildren();
    for (const event of records) {
      const row = document.createElement('tr');
      if (event.is_draft) row.className = 'event-draft';
      const action = document.createElement('td');
      const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'edit-event';
      edit.title = 'Редактировать'; edit.setAttribute('aria-label', `Редактировать: ${event.title ?? "Без названия"}`);
      edit.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 3 5 5-13 13H3v-5Z"/><path d="m14 5 5 5"/></svg>';
      edit.addEventListener('click', () => void openRecord(event.id));
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'delete-event';
      remove.textContent = 'Удалить'; remove.setAttribute('aria-label', `Удалить: ${event.title}`);
      remove.addEventListener('click', () => {
        if (actions.busy || !window.confirm(`Удалить событие «${event.title ?? "Без названия"}»? Отменить удаление нельзя.`)) return;
        void run(async () => {
          const deletion = client.from('events').delete().eq('id', event.id);
          if (!adminRole) deletion.eq('creator_id', currentProfileId);
          const { data, error } = await deletion.select('id');
          if (signal.aborted) return;
          if (error) throw new Error(`Не удалось удалить событие: ${error.message}`);
          if (!data?.length) throw new Error('Событие не найдено или нет права удаления.');
          await afterWrite(`Событие «${event.title ?? "Без названия"}» удалено.`);
        });
      });
      action.append(edit, remove); row.append(action);
      const state = document.createElement('td');
      const missing = ['title', 'start_date', 'end_date', 'latitude', 'longitude', 'timezone', 'category_id'].filter(key => event[key as keyof AdminRow] === null).map(key => fieldLabels[key]);
      state.textContent = event.is_draft ? `Черновик — заполните: ${missing.join(', ')}` : 'Опубликовано'; row.append(state);
      for (const key of Object.keys(fieldLabels)) {
        const value = key === 'start_time' || key === 'end_time'
          ? editorTime(event, key) || null : event[key as keyof AdminRow];
        const cell = document.createElement('td');
        cell.textContent = key === 'category_id' ? `${categories.find(category => category.id === value)?.name ?? 'Неизвестная категория'} (${value})` : ['creator_id', 'organizer_id'].includes(key) ? profileName(directory, value) : String(value ?? '—');
        row.append(cell);
      }
      rows.append(row);
    }
    const first = page * ADMIN_PAGE_SIZE;
    counter.textContent = records.length
      ? `Страница ${page + 1} · Показаны ${first + 1}–${first + records.length}${hasNext ? ' · Есть ещё' : ''}`
      : 'Ничего не найдено';
  }

  async function reloadAfterWrite() {
    if (signal.aborted) return;
    discardRows();
    try { await refresh(signal); }
    catch (error) {
      if (!signal.aborted) message.textContent += ` Таблица не обновлена: ${(error as Error).message}`;
    }
  }

  async function afterWrite(text: string) {
    if (signal.aborted) return;
    message.textContent = text;
    if (adminRole) {
      const warning = await cleanupImageQueue(
        () => client.rpc('has_pending_image_cleanup'),
        () => { signal.throwIfAborted(); return client.functions.invoke('cleanup-event-images'); },
      );
      if (!signal.aborted && warning) message.textContent += ` ${warning}`;
    }
    await reloadAfterWrite();
  }

  function load(text?: string, target = page, debounce = false) {
    return actions.read(async request => {
      page = target;
      discardRows();
      message.textContent = 'Загружаем события…';
      if (debounce) {
        await new Promise<void>(resolve => setTimeout(resolve, 250));
        request.throwIfAborted();
      }
      await refresh(request);
      if (!request.aborted) message.textContent = text ?? (records.length ? 'Таблица обновлена.' : 'Событий нет.');
    });
  }

  prev.addEventListener('click', () => void load(undefined, page - 1), { signal });
  next.addEventListener('click', () => void load(undefined, page + 1), { signal });
  refreshButton.addEventListener('click', () => void load(), { signal });
  clear.addEventListener('click', () => {
    if (!adminRole || actions.busy || !records.length) return;
    if (!window.confirm('Удалить ВСЕ события из БД, включая другие страницы и события вне фильтра? Отменить удаление нельзя.')) return;
    void run(async () => {
      const { error } = await client.rpc('clear_all_events');
      if (error) throw new Error(`Очистка не выполнена: ${error.message}`);
      if (signal.aborted) return;
      page = 0;
      await afterWrite('Все события удалены.');
    });
  }, { signal });

  return { load, afterWrite, reloadAfterWrite, setCategories };
}
