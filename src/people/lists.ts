import type { Event } from '../events';
import { avatar } from '../social-ui';
import { icon, button, el, listStatus, retryStatus } from '../ui';
import { formatEventDates } from '../event-dates';
import { setupRows, type Plan } from './rows';
import type { Person } from './relationships';
import type { setupNavigation } from './navigation';

export type Tab = 'friends' | 'requests' | 'subscriptions';
type Attendee = {name:string; comment:string; friend:boolean};

function setupPages(content: HTMLElement, signal: AbortSignal, scroll: number) {
  function area(label?: string) {
    const node = el('section');
    if (label) content.append(el('h3','',label));
    content.append(node);
    return node;
  }
  async function page<R>(node: HTMLElement, fetch: (offset:number)=>PromiseLike<{data:unknown;error:unknown}>,
    item:(value:R)=>HTMLElement, empty:string, offset=0, size=50) {
    const status = listStatus('Загружаем…', 'people-status');
    node.append(status);
    try {
      const {data,error} = await fetch(offset);
      if (signal.aborted) return;
      if (error || !Array.isArray(data)) throw error;
      if (!data.length && !offset) node.append(listStatus(empty, 'people-status'));
      for (const value of data) node.append(item(value));
      status.remove();
      if (data.length === size) {
        const more = button('Показать ещё', () => {
          more.remove();
          void page(node,fetch,item,empty,offset+size,size);
        },'people-load');
        node.append(more);
      }
      if (scroll) content.scrollTop = scroll;
    } catch {
      if (signal.aborted) return;
      retryStatus(status, 'Не удалось загрузить данные.', () => {
        status.remove();
        void page(node,fetch,item,empty,offset,size);
      });
    }
  }
  return { area, page };
}

export function renderLists(context: Parameters<typeof setupRows>[0] & {
  dialog: HTMLDialogElement; menu():void; selectedEvent?: Event;
  view: ReturnType<typeof setupNavigation>['view']; profile:string; term:string; tab:Tab; scroll:number;
}) {
  const { db, content, signal, scroll, selectedEvent, view, profile, term, tab, open, subs, dialog, removed } = context;
  const { relationship } = context.relationships;
  const { area, page } = setupPages(content, signal, scroll);
  const { personRow, planRow, noticeRow } = setupRows(context);
  const people = (section:string, value:string, offset:number) =>
    db.rpc('people_with_plans',{section,term:value,page_offset:offset}).abortSignal(signal);
  if (view === 'plans') {
    content.append(el('small','','Время указано для места проведения.'));
    const node = area();
    let last = '';
    void page<Plan>(node,offset=>db.rpc('my_plan_page',{page_offset:offset}).abortSignal(signal),plan=>{
      if (last !== plan.day_key) {
        last = plan.day_key;
        const day = last==='today' ? 'Сегодня' : last==='tomorrow' ? 'Завтра' : last==='ongoing' ? 'Уже идут' :
          new Date(last+'T12:00:00').toLocaleDateString('ru',{day:'numeric',month:'long',year:'numeric'});
        node.append(el('h3','going-group',day));
      }
      return planRow(plan);
    },'Здесь появятся события, которые вы организуете или на которые идёте.');
  } else if (view === 'attendees' && selectedEvent) {
    content.append(el('strong','',selectedEvent.title),el('small','',formatEventDates(selectedEvent,selectedEvent.timezone)));
    const node = area();
    let group: boolean | undefined;
    const id = selectedEvent.id;
    const invited = selectedEvent.visibility==='invite';
    void page<Attendee>(node,offset=>db.rpc('going_people',{target_event:id,page_offset:offset}).abortSignal(signal),person=>{
      if (!invited && person.friend !== group) {
        group = person.friend;
        node.append(el('h3','going-group',group?'Друзья':'Другие пользователи'));
      }
      const b = button('',()=>open('profile',person.name),'people-name people-row plan-row');
      const text = el('span');
      text.append(el('strong','','@'+person.name));
      if (person.comment) text.append(el('span','plan-comment',person.comment));
      b.append(avatar(person.name),text,icon('next'));
      return b;
    },'Нет доступных отметок.');
  } else if (view === 'profile') {
    void page<Person>(area(), () => people('profile',profile,0), p => {
      if (p.relation === 'self') {
        dialog.close();
        context.menu();
        return el('div');
      }
      const panel = el('div','person-profile');
      const status = p.relation === 'friend'?'Вы друзья':p.relation === 'outgoing'?'Заявка отправлена':
        p.relation === 'incoming'?'Входящая заявка':'';
      panel.append(avatar(p.name),el('h3','','@'+p.name));
      if (status) panel.append(el('p','',status));
      panel.append(relationship(p),subs.button(p.id));
      panel.append(el('h3','person-events','Организует'));
      const events = el('div');
      panel.append(events);
      void page<Event>(events, offset => db.rpc('organized_events',{profile_id:p.id,page_offset:offset}).abortSignal(signal),
        event => {
          const b = button('',() => context.event(event),'people-name people-row');
          const text = el('span');
          text.append(el('strong','',event.title),el('small','',formatEventDates(event)));
          b.append(icon('calendar'),text);
          return b;
        },'Нет предстоящих событий.');
      const plans = el('div');
      panel.append(el('h3','person-events','Планы'),plans);
      void page<Plan>(plans,offset=>db.rpc('plan_page',{target_profile:p.id,page_offset:offset}).abortSignal(signal),
        planRow,'Нет доступных планов.');
      return panel;
    },'Профиль недоступен.');
  } else if (view === 'inbox') {
    void page(area(),offset=>db.rpc('social_notices',{page_offset:offset}).abortSignal(signal),noticeRow,'Уведомлений пока нет.');
  } else {
    function list(section:string, empty:string, label?:string) {
      const node = area(label);
      if (section === 'subscriptions') {
        for (const p of removed.values()) {
          if (subs.ids.has(p.id)) removed.delete(p.id);
          else node.append(personRow(p,section));
        }
      }
      void page<Person>(node,offset => people(section,term,offset),p=>personRow(p,section),empty);
    }
    if (term) list('search','Никого не нашли.','Результаты поиска');
    else if (tab === 'requests') {
      list('incoming','Нет входящих заявок.','Входящие');
      list('outgoing','Нет исходящих заявок.','Исходящие');
    } else if (tab === 'friends') list(tab,'Найдите друзей по юзернейму.');
    else list(tab,removed.size?'':'Вы пока ни на кого не подписаны.');
  }
}
