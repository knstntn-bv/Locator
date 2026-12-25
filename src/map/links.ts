import type { Map } from 'maplibre-gl';
import { client, type Event } from '../events';
import { validEventId } from '../event-sharing';

type SharedResult = { status: string; event?: Event };

export async function readSharedEvent(signal: AbortSignal): Promise<SharedResult | undefined> {
  const id = new URL(location.href).searchParams.get('event');
  if (id === null) return;
  if (!validEventId(id) || !client) return { status: 'unavailable' };
  const response = await client.rpc('shared_event', { event_id: id }).abortSignal(signal);
  if (response.error) throw new Error('Не удалось открыть ссылку. Проверьте подключение и миграцию 031.');
  return response.data;
}

export function setupLinks(map: Map, hooks: {
  locateOnOpen():void; refresh():void; showDetails(event:Event):void; closeDetails():void;
}) {
  let sharedCentered = false;
  let resetOnClose = false;
  function showSharedNotice(isPrivate: boolean) {
    const heading = document.createElement('h2'); heading.id = 'shared-notice-title';
    heading.textContent = isPrivate ? 'Это закрытое событие' : 'Событие недоступно';
    const text = document.createElement('p'); text.textContent = 'Но у нас есть ещё много интересного!';
    const button = document.createElement('button'); button.textContent = 'Посмотреть'; button.onclick = () => notice.close();
    resetOnClose = true;
    notice.replaceChildren(heading, text, button);
    if (!notice.open) notice.showModal();
    button.focus();
  }
  const notice = document.createElement('dialog'); notice.className = 'event-details';
  notice.setAttribute('aria-labelledby', 'shared-notice-title'); document.body.append(notice);
  notice.addEventListener('close', () => {
    if (notice.open || !resetOnClose) return;
    const url = new URL(location.href); url.searchParams.delete('event'); history.replaceState(null, '', url);
    sharedCentered = false;
    map.jumpTo({ center: [37.6173, 55.7558], zoom: 11 });
    hooks.locateOnOpen(); hooks.refresh();
  });
  function reset() {
    resetOnClose = false;
    notice.close();
  }
  window.addEventListener('popstate', () => {
    reset();
    hooks.closeDetails();
    sharedCentered = false;
    hooks.refresh();
  });
  function open(result?: SharedResult) {
    if (!result) return;
    if (result.status === 'available' && result.event) {
      const shared = result.event;
      if (!sharedCentered) { map.jumpTo({ center: [shared.longitude, shared.latitude], zoom: 14 }); sharedCentered = true; }
      hooks.showDetails(shared);
    } else showSharedNotice(result.status === 'private');
  }
  return { open, reset };
}
