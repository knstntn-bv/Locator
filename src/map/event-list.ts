import { button, closeOnBackdrop, el, listStatus, retryStatus } from '../ui';
import { formatEventDates, formatEventTime } from '../event-dates';
import type { Event } from '../events';
import { orderedEvents, revisionGuard } from './points';

export function setupMapList(show: (event:Event)=>void, prepare:()=>void) {
  const dialog = el('dialog','map-list');
  const title = el('h2');
  title.id = 'map-list-title';
  title.tabIndex = -1;
  dialog.setAttribute('aria-labelledby',title.id);
  const items = el('div','map-list-items');
  const status = listStatus('');
  const trigger = document.querySelector<HTMLButtonElement>('.map-list-trigger')!;
  trigger.onclick = () => {
    if (!previous) return open('События на карте', events.size, async () => [...events.values()]);
    prepare();
    dialog.showModal();
    items.scrollTop = top;
    previous.focus({preventScroll:true});
    previous = undefined;
    label();
  };
  dialog.append(title, items, status, button('Закрыть',()=>dialog.close()));
  closeOnBackdrop(dialog);
  document.body.append(dialog);
  let events = new Map<string,Event>();
  let previous: HTMLButtonElement | undefined;
  let top = 0;
  const guard = revisionGuard();
  function label() {
    trigger.title = previous ? 'Назад к списку' : 'События на карте (' + events.size + ')';
    trigger.setAttribute('aria-label',trigger.title);
  }
  dialog.onclose = () => {
    if (dialog.open) return;
    guard.invalidate();
    if (!previous) {
      items.replaceChildren();
      if (!trigger.disabled && !document.querySelector('dialog[open]')) trigger.focus();
    }
  };
  function reset(next = new Map<string,Event>()) {
    guard.invalidate();
    events = next;
    previous = undefined;
    trigger.disabled = !events.size;
    label();
    dialog.close();
    items.replaceChildren();
    title.textContent = status.textContent = '';
  }
  function open(heading:string, count:number, read:()=>Promise<Event[]>) {
    prepare();
    guard.invalidate();
    const active = guard.capture();
    previous = undefined;
    label();
    title.textContent = heading + ' (' + count + ')';
    items.replaceChildren();
    if (!dialog.open) dialog.showModal();
    title.focus();
    async function load() {
      status.textContent = 'Загрузка…';
      try {
        const rows = orderedEvents(await read());
        if (!active() || !dialog.open) return;
        let offset = 0;
        function page() {
          const first = offset;
          for (const event of rows.slice(offset,offset+30)) {
            const row = button('',()=>{
              previous = row;
              top = items.scrollTop;
              label();
              dialog.close();
              show(event);
            });
            row.append(el('strong','',event.title),el('small','',[
              formatEventDates(event),formatEventTime(event),event.location_name || event.address
            ].filter(Boolean).join(' · ')));
            items.append(row);
            offset++;
          }
          status.textContent = 'Показано ' + offset + ' из ' + rows.length;
          if (offset < rows.length) items.append(button('Показать ещё',()=>{items.lastElementChild?.remove();page();}));
          if (first) (items.children[first] as HTMLElement).focus();
        }
        page();
      } catch {
        if (active() && dialog.open) retryStatus(status,'Не удалось открыть группу.',load);
      }
    }
    void load();
  }
  return {trigger,reset,open,remove(){reset();trigger.remove();dialog.remove();}};
}
