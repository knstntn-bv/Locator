import { listHeader, labelTable, closeOnBackdrop, button as action, listStatus, retryStatus, eventTitle } from './ui';
import { client, type Event } from './events';
import { formatEventDates, formatEventTime } from './event-dates';
import { showToast } from './toast';

export function setupFavoriteList(openEvent: (event: Event) => void) {
  const button = document.querySelector<HTMLButtonElement>('#favorite-events')!;
  const dialog = document.createElement('dialog');
  dialog.className = 'favorites-list';
  dialog.setAttribute('aria-labelledby', 'favorites-title');
  document.body.append(dialog);
  let version = 0;
  client?.auth.onAuthStateChange(() => { ++version; dialog.close(); dialog.replaceChildren(); });
  closeOnBackdrop(dialog);
  async function load() {
    if (!client) return;
    const current = ++version;
    const title = document.createElement('h2');
    title.id = 'favorites-title'; title.textContent = 'Избранные события';
    const status = listStatus('Загружаем избранное…');
    const close = action('Закрыть', () => dialog.close(), 'details-close');
    dialog.replaceChildren(listHeader(title), status, close); if (!dialog.open) dialog.showModal();
    try {
      const events: Event[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client.from('event_favorites')
          .select('event_id,event:events!inner(*)').eq('event.is_draft', false).eq('event.in_event_audience', true)
          .order('created_at', { ascending: false }).order('event_id').range(offset, offset + 499)
          .returns<{ event_id: string; event: Event }[]>();
        if (error) throw error;
        if (current !== version || !dialog.open) return;
        events.push(...data.map(row => row.event));
        if (data.length < 500) break;
      }
      status.textContent = events.length ? '' : 'В избранном пока нет доступных событий.';
      if (!events.length) return;
      const scroll = document.createElement('div'); scroll.className = 'favorites-table-scroll';
      const table = document.createElement('table');
      const head = table.createTHead().insertRow();
      for (const label of ['Название', 'Локация', 'Даты начала–окончания', 'Часы работы']) {
        const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = label; head.append(cell);
      }
      const body = table.createTBody();
      for (const event of events) {
        const row = body.insertRow();
        eventTitle(row, event.title, () => openEvent(event));
        for (const value of [
          [event.location_name, event.address].filter(Boolean).join(', ') || 'Место определяется',
          formatEventDates({ ...event, starts_at: null, ends_at: null }),
          formatEventTime(event) || 'Время не указано',
        ]) row.insertCell().textContent = value;
      }
      labelTable(table); scroll.append(table); dialog.insertBefore(scroll, close);
    } catch {
      if (current !== version || !dialog.open) return;
      retryStatus(status, 'Не удалось загрузить список.', load);
      showToast('Не удалось загрузить избранные события.', { type: 'error' });
    }
  }
  button.addEventListener('click', load);
  return () => { if (dialog.open) void load(); };
}
