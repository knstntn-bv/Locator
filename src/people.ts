import { client, type Event } from './events';
import { openAuth } from './auth';
import { icon, closeOnBackdrop } from './ui';
import { showToast } from './toast';
import { formatEventDates } from './event-dates';
import type { setupSubscriptions } from './subscriptions';
import { el, button, avatar, audienceLabels, type Audience } from './social-ui';
import { compactCrowd, type Crowd } from './going';
import './people.css';

type Tab = 'friends' | 'requests' | 'subscriptions';
type View = 'people' | 'profile' | 'inbox' | 'plans' | 'attendees';
type Plan = {item:Event; organizing:boolean; audience:Audience|null; comment:string|null; day_key:string; crowd?:Crowd};
type Attendee = {name:string; comment:string; friend:boolean};
type Person = {
  id: string; name: string; organized: number; going:number; follows_you: boolean;
  relation: 'none' | 'self' | 'incoming' | 'outgoing' | 'friend';
  retry_at: string | null;
};
type Notice = {
  id: string; name: string | null; kind: 'request' | 'accepted' | 'match' | 'changed' | 'deleted' | 'invite' | 'joined' | 'left';
  event_id: string | null; title: string | null;
  created_at: string; read_at: string | null;
};
type Operation = 'send' | 'withdraw' | 'accept' | 'decline' | 'remove';

function badge(node: HTMLElement, count: number) {
  node.hidden = !count;
  node.textContent = String(count);
}
const plural = new Intl.PluralRules('ru');
function activity(n: number) {
  const form = plural.select(n);
  return n + (form === 'one' ? ' событие' : form === 'few' ? ' события' : ' событий');
}

export function setupPeople(subs: ReturnType<typeof setupSubscriptions>, hooks: {
  menu: () => void; closeMenu: () => void; changed: () => void; event: (event: Event) => void;
}) {
  const db = client;
  if (!db) return;
  const dialog = el('dialog', 'people-dialog');
  dialog.setAttribute('aria-labelledby', 'people-title');
  document.body.append(dialog);
  closeOnBackdrop(dialog);
  const title = el('h2');
  title.id = 'people-title';
  title.tabIndex = -1;
  const header = el('header');
  const controls = el('div', 'people-controls');
  const content = el('div', 'people-scroll');
  const footer = el('footer');
  footer.append(button('Закрыть', () => dialog.close()));
  dialog.append(header, controls, content, footer);
  const trigger = document.querySelector<HTMLButtonElement>('#people-toggle')!;
  const inbox = document.querySelector<HTMLButtonElement>('#inbox-toggle')!;
  const unread = inbox.querySelector<HTMLElement>('.social-count')!;
  const incoming = el('span','social-count');
  incoming.hidden = true;
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Поиск по юзернейму';
  search.setAttribute('aria-label', search.placeholder);
  const field = el('label','people-search');
  field.append(icon('search'), search);
  const tabs = el('div','people-tabs');
  tabs.setAttribute('role','tablist');
  tabs.setAttribute('aria-label','Разделы');
  content.id = 'people-content';
  let account: string | null | undefined;
  let generation = 0, inboxVersion = 0, lookupTimer = 0;
  let view: View = 'people', tab: Tab = 'friends', profile = '';
  let selectedEvent: Event | undefined;
  let previous: View | undefined, previousScroll = 0, listScroll = 0;
  let pendingProfile = new URL(location.href).searchParams.get('profile');
  const busy = new Set<string>();
  const removed = new Map<string,Person>();
  let request: AbortController | undefined;

  function fail() {
    showToast('Не удалось выполнить действие. Попробуйте ещё раз.', {type:'error'});
  }
  async function counts() {
    const version = ++inboxVersion;
    if (!account) return;
    const { data, error } = await db!.rpc('social_inbox');
    if (version !== inboxVersion || error || !data) return;
    badge(unread, data.unread);
    badge(incoming, data.incoming);
    document.querySelector('#profile-toggle')?.classList.toggle('has-unread', !!data.unread);
  }
  const labels = { friends:'Друзья', requests:'Заявки', subscriptions:'Подписки' };
  document.querySelector('#profile-toggle')?.addEventListener('click', () => void counts());
  for (const key of Object.keys(labels) as Tab[]) {
    const b = button(labels[key], () => {
      tab = key;
      render();
    });
    b.dataset.tab = key;
    b.id = 'people-tab-' + key;
    b.setAttribute('role','tab');
    b.setAttribute('aria-controls',content.id);
    if (key === 'requests') b.append(incoming);
    tabs.append(b);
  }
  tabs.onkeydown = e => {
    const items = Array.from(tabs.querySelectorAll('button'));
    const index = items.indexOf(e.target as HTMLButtonElement);
    const next = {ArrowRight:(index+1)%3, ArrowLeft:(index+2)%3, Home:0, End:2}[e.key];
    if (next === undefined) return;
    e.preventDefault();
    items[next].click();
    items[next].focus();
  };
  search.oninput = () => {
    if (!tabs.hidden) listScroll = content.scrollTop;
    request?.abort();
    ++generation;
    window.clearTimeout(lookupTimer);
    content.replaceChildren();
    tabs.hidden = !!search.value.trim();
    lookupTimer = window.setTimeout(() => render(search.value.trim() ? 0 : listScroll), 200);
  };
  function reset() {
    ++generation;
    request?.abort();
    window.clearTimeout(lookupTimer);
    search.value = ''; tab = 'friends'; previous = undefined; profile = '';
    selectedEvent = undefined;
    removed.clear(); listScroll = 0;
    content.replaceChildren();
  }
  dialog.onclose = () => {
    if (dialog.open) return;
    reset();
    const url = new URL(location.href);
    if (url.searchParams.has('profile')) {
      url.searchParams.delete('profile');
      history.replaceState(null, '', url);
    }
    if (!document.querySelector('dialog[open]')) document.querySelector<HTMLElement>('#profile-toggle')?.focus();
  };
  function back() {
    if (view === 'profile' && previous) {
      view = previous;
      previous = undefined;
      render(previousScroll);
      title.focus();
    } else {
      dialog.close();
      if (view !== 'attendees') hooks.menu();
    }
  }
  function open(next: View, name = '') {
    if (!account) {
      pendingProfile = name || null;
      openAuth('Войдите, чтобы открыть профиль.');
      return;
    }
    if (dialog.open && next === 'profile' && view !== 'profile') {
      previous = view; previousScroll = content.scrollTop;
    }
    if (dialog.open && (next === 'profile' || next === 'attendees')) {
      // A card opened from a plan can be above this very dialog.
      dialog.close();
      dialog.showModal();
    }
    view = next; profile = name;
    if (!dialog.open) {
      hooks.closeMenu();
      dialog.showModal();
    }
    render();
    title.focus();
  }
  trigger.onclick = () => open('people');
  document.querySelector<HTMLButtonElement>('#my-plans')!.onclick = () => open('plans');
  inbox.onclick = () => open('inbox');

  async function mutate(p: Person, op: Operation) {
    if (busy.has(p.id)) return;
    busy.add(p.id);
    const owner = account;
    dialog.querySelectorAll<HTMLButtonElement>('[data-pair]').forEach(b => {
      if (b.dataset.pair === p.id) b.disabled = true;
    });
    const {error} = await db!.rpc('change_friendship',{other_id:p.id, operation:op});
    if (account !== owner) return;
    busy.delete(p.id);
    if (error) fail();
    if (dialog.open) render(content.scrollTop);
    else void counts();
    if (op === 'accept' || op === 'remove' || op === 'send' || error) hooks.changed();
  }
  function action(p: Person, text: string, op: Operation, cls = '') {
    const b = button(text, () => void mutate(p,op),cls);
    b.dataset.pair = p.id;
    b.disabled = busy.has(p.id);
    b.setAttribute('aria-label', text + ' · @' + p.name);
    return b;
  }
  function relationship(p: Person, compact = false) {
    const box = el('div','people-actions');
    switch(p.relation) {
      case 'incoming':
        box.append(action(p,'Принять','accept','people-primary'),action(p,'Отклонить','decline'));
        break;
      case 'outgoing':
        box.append(action(p,compact ? 'Отозвать' : 'Отозвать заявку','withdraw'));
        break;
      case 'friend':
        box.append(action(p,'Удалить из друзей','remove','people-danger'));
        break;
      case 'none':
        if (p.retry_at) {
          const retry = new Date(p.retry_at);
          const date = retry.toLocaleDateString('ru', { day: 'numeric', month: 'long' });
          const time = retry.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
          box.append(el('small', '', `Повторная заявка доступна с ${date}, ${time}`));
        } else box.append(action(p,compact ? 'В друзья' : 'Добавить в друзья','send',compact?'people-soft':'people-primary'));
    }
    return box;
  }

  function personRow(p: Person, section: string) {
    const row = el('div','people-row');
    const name = button('', () => open('profile',p.name),'people-name');
    const text = el('span');
    text.append(el('strong','','@'+p.name));
    name.append(avatar(p.name),text);
    row.append(name);
    if (section === 'subscriptions') {
      const undo = removed.has(p.id);
      if (p.follows_you) text.append(el('small','','Подписан на вас'));
      const b = button(undo?'Отменить отписку':'Отписаться',async () => {
        b.disabled = true;
        const version = generation;
        const ok = await subs.setSubscription(p.id,undo);
        if (!ok) { b.disabled = false; return; }
        if (!dialog.open) return;
        if (undo) removed.delete(p.id); else removed.set(p.id,p);
        if (version === generation) row.replaceWith(personRow(p,section));
      }, undo?'people-soft':'');
      b.setAttribute('aria-label',b.textContent+' · @'+p.name);
      row.append(b);
    } else if (section === 'friends') {
      if (subs.ids.has(p.id)) text.append(el('small','','Вы подписаны'));
      const menu = el('div','people-menu');
      menu.hidden = true;
      const more = button('•••', () => {
        menu.hidden = !menu.hidden;
        more.setAttribute('aria-expanded',String(!menu.hidden));
        if (!menu.hidden) {
          menu.classList.toggle('above',row.getBoundingClientRect().bottom + 150 > content.getBoundingClientRect().bottom);
          menu.querySelector('button')?.focus();
        }
      },'people-more');
      more.setAttribute('aria-label','Действия · @'+p.name);
      more.setAttribute('aria-expanded','false');
      function hide() { menu.hidden = true; more.setAttribute('aria-expanded','false'); }
      row.addEventListener('focusout', e => { if (!row.contains(e.relatedTarget as Node | null)) hide(); });
      row.onkeydown = e => {
        if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); hide(); more.focus(); }
      };
      menu.append(button('Открыть профиль', () => open('profile',p.name)),
        button(subs.ids.has(p.id)?'Отписаться':'Подписаться', async () => {
          hide();
          if (await subs.setSubscription(p.id,!subs.ids.has(p.id))) row.replaceWith(personRow(p,section));
        }), action(p,'Удалить из друзей','remove','people-danger'));
      row.append(more,menu);
    } else if (section === 'search' && p.relation !== 'none') {
      text.append(el('small','',p.relation === 'friend' ? 'Вы друзья' : p.relation === 'incoming' ? 'Входящая заявка' : 'Заявка отправлена'));
    } else {
      if (section === 'incoming') row.classList.add('incoming');
      row.append(relationship(p,true));
    }
    if (p.organized && ['friends','subscriptions'].includes(section)) {
      text.append(el('small','people-activity','Организует '+activity(p.organized)));
    }
    if (section === 'friends' && p.going) {
      text.append(el('small','people-activity','Идёт на '+activity(p.going)));
    }
    return row;
  }

  function planRow(plan:Plan) {
    const event = plan.item;
    const b = button('',()=>hooks.event(event),'people-name people-row plan-row');
    const text = el('span');
    text.append(el('strong','',event.title),el('small','',[
      formatEventDates(event,event.timezone),event.location_name || event.address
    ].filter(Boolean).join(' · ')));
    if (plan.organizing || plan.audience) {
      const tags = el('span','plan-tags');
      if (plan.organizing) tags.append(el('span','','Организую'));
      if (plan.audience) tags.append(el('span','','Иду · '+audienceLabels[plan.audience]));
      text.append(tags);
    }
    if (plan.crowd?.total) text.append(compactCrowd(plan.crowd));
    if (plan.comment) text.append(el('span','plan-comment',plan.comment));
    b.append(text,icon('next'));
    return b;
  }

  function noticeRow(n: Notice) {
    const b = button('',async () => {
      const version = generation;
      const {error} = await db!.rpc('read_social_notice',{notification_id:n.id});
      if (version !== generation) return;
      if (error) { fail(); return; }
      if (n.kind === 'request') {
        tab = 'requests'; search.value = ''; open('people');
      } else if (n.kind === 'accepted' && n.name) open('profile',n.name);
      else {
        b.querySelector('.people-dot')?.remove();
        void counts();
        if (!n.event_id) return;
        const result = await db!.rpc('shared_event',{event_id:n.event_id});
        if (version !== generation) return;
        if (result.error) { fail(); return; }
        if (result.data?.status === 'available') hooks.event(result.data.event);
        else { showToast('Событие недоступно.'); render(content.scrollTop); }
      }
    },'people-name people-row');
    const text = el('span');
    const messages = {
      request:'Хочет добавить вас в друзья', accepted:'Заявка принята',
      match:'Тоже идёт на событие «'+n.title+'»', changed:'Изменились время или место события «'+n.title+'»',
      invite:'Приглашает вас на событие «'+n.title+'»', joined:'Подтверждает участие в событии «'+n.title+'»',
      left:'Больше не участвует в событии «'+n.title+'»',
      deleted:'Событие «'+n.title+'» удалено'
    };
    if (n.name) text.append(el('strong','','@'+n.name));
    text.append(el('span','',messages[n.kind]),
      el('small','',new Date(n.created_at).toLocaleString('ru',{dateStyle:'medium',timeStyle:'short'})));
    b.append(n.name ? avatar(n.name) : icon('calendar'),text);
    if (!n.read_at) {
      const dot = el('span','people-dot');
      dot.setAttribute('aria-label','Не прочитано');
      b.append(dot);
    }
    return b;
  }

  function render(scroll = 0) {
    window.clearTimeout(lookupTimer);
    const version = ++generation;
    request?.abort();
    request = new AbortController();
    const signal = request.signal;
    const term = search.value.trim().replace(/^@/,'');
    void counts();
    dialog.dataset.view = view;
    title.textContent = {people:'Люди',inbox:'Уведомления',profile:'Профиль',plans:'Мои планы',attendees:'Кто идёт'}[view];
    header.replaceChildren();
    if (view === 'people' || view === 'plans' || view === 'attendees' || previous) {
      const arrow = button('',back,'people-back');
      arrow.append(icon('back'));
      arrow.setAttribute('aria-label','Назад');
      header.append(arrow);
    }
    header.append(title);
    controls.hidden = view !== 'people';
    if (!field.isConnected) controls.append(field,tabs);
    tabs.hidden = !!term;
    if (view === 'people' && !term) {
      content.setAttribute('role','tabpanel');
      content.setAttribute('aria-labelledby','people-tab-' + tab);
    } else {
      content.removeAttribute('role');
      content.removeAttribute('aria-labelledby');
    }
    tabs.querySelectorAll('button').forEach(b => {
      b.setAttribute('aria-selected',String(b.dataset.tab === tab));
      b.tabIndex = b.dataset.tab === tab ? 0 : -1;
    });
    content.replaceChildren();
    function area(label?: string) {
      const node = el('section');
      if (label) content.append(el('h3','',label));
      content.append(node);
      return node;
    }
    async function page<R>(node: HTMLElement, fetch: (offset:number)=>PromiseLike<{data:unknown;error:unknown}>,
      item:(value:R)=>HTMLElement, empty:string, offset=0, size=50) {
      const status = el('p','people-status','Загружаем…');
      status.setAttribute('role','status');
      node.append(status);
      try {
        const {data,error} = await fetch(offset);
        if (version !== generation) return;
        if (error || !Array.isArray(data)) throw error;
        if (!data.length && !offset) node.append(el('p','people-status',empty));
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
        if (version !== generation) return;
        status.textContent = 'Не удалось загрузить данные.';
        status.append(button('Повторить', () => {
          status.remove(); void page(node,fetch,item,empty,offset,size);
        }));
      }
    }
    const people = (section:string, value:string, offset:number) =>
      db!.rpc('people_with_plans',{section,term:value,page_offset:offset}).abortSignal(signal);
    if (view === 'plans') {
      content.append(el('small','','Время указано для места проведения.'));
      const node = area();
      let last = '';
      void page<Plan>(node,offset=>db!.rpc('my_plan_page',{page_offset:offset}).abortSignal(signal),plan=>{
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
      void page<Attendee>(node,offset=>db!.rpc('going_people',{target_event:id,page_offset:offset}).abortSignal(signal),person=>{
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
          hooks.menu();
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
        void page<Event>(events, offset => db!.rpc('organized_events',{profile_id:p.id,page_offset:offset}).abortSignal(signal),
          event => {
            const b = button('',() => hooks.event(event),'people-name people-row');
            const text = el('span');
            text.append(el('strong','',event.title),el('small','',formatEventDates(event)));
            b.append(icon('calendar'),text);
            return b;
          },'Нет предстоящих событий.');
        const plans = el('div');
        panel.append(el('h3','person-events','Планы'),plans);
        void page<Plan>(plans,offset=>db!.rpc('plan_page',{target_profile:p.id,page_offset:offset}).abortSignal(signal),
          planRow,'Нет доступных планов.');
        return panel;
      },'Профиль недоступен.');
    } else if (view === 'inbox') {
      void page(area(),offset=>db!.rpc('social_notices',{page_offset:offset}).abortSignal(signal),noticeRow,'Уведомлений пока нет.');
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

  document.querySelector<HTMLButtonElement>('#share-profile')!.onclick = async () => {
    const owner = account;
    if (!owner) return;
    const {data,error} = await db.from('users').select('name').eq('auth_user_id',owner).maybeSingle();
    if (owner !== account) return;
    if (error || !data) { fail(); return; }
    const url = new URL(location.href);
    url.search = ''; url.hash = '';
    url.searchParams.set('profile',data.name);
    try {
      if (navigator.share) await navigator.share({title:'@'+data.name,url:url.href});
      else {
        await navigator.clipboard.writeText(url.href);
        showToast('Ссылка скопирована.',{type:'success'});
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError' || owner !== account) return;
      const input = el('input');
      input.readOnly = true; input.value = url.href;
      input.setAttribute('aria-label','Ссылка на профиль');
      document.querySelector('#profile-status')!.replaceChildren(input);
      input.focus(); input.select();
    }
  };

  function followLink() {
    if (pendingProfile === null) return;
    const name = pendingProfile;
    if (account) pendingProfile = null;
    open('profile',name);
  }
  window.addEventListener('popstate',() => {
    pendingProfile = new URL(location.href).searchParams.get('profile');
    if (pendingProfile !== null) followLink();
    else dialog.close();
  });
  db.auth.onAuthStateChange((_,session) => {
    const next = session?.user.id ?? null;
    if (next === account) return;
    account = next; ++inboxVersion;
    dialog.close(); reset(); busy.clear();
    badge(unread,0); badge(incoming,0);
    document.querySelector('#profile-toggle')?.classList.remove('has-unread');
    window.setTimeout(() => {
      if (account !== next) return;
      void counts();
      followLink();
    },0);
  });
  document.addEventListener('visibilitychange',() => {
    if (!document.hidden && account) {
      void subs.sync().then(() => {
        if (dialog.open) render(content.scrollTop);
        else void counts();
        hooks.changed();
      });
    }
  });
  return {
    profile(name:string) { open('profile',name); },
    attendees(event:Event) {
      selectedEvent = event;
      previous = undefined;
      open('attendees');
    },
    closeAttendees() {
      if (dialog.open && (view === 'attendees' || previous === 'attendees')) dialog.close();
    },
    refresh() {
      if (dialog.open) render(content.scrollTop);
      else void counts();
    }
  };
}
