import { setupRelationships, type Person } from './people/relationships';
import { renderLists, type Tab } from './people/lists';
import { setupNavigation } from './people/navigation';
import { client, type Event } from './events';
import { openAuth } from './auth';
import { icon, closeOnBackdrop } from './ui';
import { showToast } from './toast';
import type { setupSubscriptions } from './subscriptions';
import { el, button } from './social-ui';
import './people.css';

function badge(node: HTMLElement, count: number) {
  node.hidden = !count;
  node.textContent = String(count);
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
  let inboxVersion = 0, lookupTimer = 0;
  let tab: Tab = 'friends';
  let selectedEvent: Event | undefined;
  let listScroll = 0;
  let pendingProfile = new URL(location.href).searchParams.get('profile');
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
    window.clearTimeout(lookupTimer);
    content.replaceChildren();
    tabs.hidden = !!search.value.trim();
    lookupTimer = window.setTimeout(() => render(search.value.trim() ? 0 : listScroll), 200);
  };
  function reset() {
    request?.abort();
    window.clearTimeout(lookupTimer);
    search.value = ''; tab = 'friends'; navigation.reset();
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
  const navigation = setupNavigation(dialog, content, title, render, hooks, name => {
    if (account) return true;
    pendingProfile = name || null;
    openAuth('Войдите, чтобы открыть профиль.');
    return false;
  });
  const { open, back } = navigation;
  trigger.onclick = () => open('people');
  document.querySelector<HTMLButtonElement>('#my-plans')!.onclick = () => open('plans');
  inbox.onclick = () => open('inbox');

  function refresh() {
    if (dialog.open) render(content.scrollTop);
    else void counts();
  }
  const relationships = setupRelationships(db, dialog, {changed: hooks.changed, refresh, fail});

  function render(scroll = 0) {
    window.clearTimeout(lookupTimer);
    request?.abort();
    request = new AbortController();
    const signal = request.signal;
    const {view,profile,previous} = navigation;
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
    renderLists({
      db: db!, subs, content, signal, removed, relationships, open, counts, fail, refresh,
      dialog, selectedEvent, view, profile, term, tab, scroll, menu: hooks.menu, event: hooks.event,
      requests() { tab = 'requests'; search.value = ''; open('people'); }
    });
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
    dialog.close(); reset(); relationships.reset();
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
      navigation.clearPrevious();
      open('attendees');
    },
    closeAttendees() {
      const {view,previous} = navigation;
      if (dialog.open && (view === 'attendees' || previous === 'attendees')) dialog.close();
    },
    refresh
  };
}
