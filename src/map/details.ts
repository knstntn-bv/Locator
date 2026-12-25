import { eventLink } from '../event-sharing';
import { button, icon, closeOnBackdrop } from '../ui';
import { client, type Event } from '../events';
import type { setupGoing } from '../going';
import type { setupFavorites } from '../favorites';
import type { setupSubscriptions } from '../subscriptions';
import { appendOrganizer } from '../event-organizer';
import { showToast } from '../toast';
import { formatEventDates, formatEventTime } from '../event-dates';

export function infoRow(symbol: 'calendar' | 'location', primary: string, secondary = '') {
  const row = document.createElement('div'); row.className = 'event-info';
  const text = document.createElement('div');
  const strong = document.createElement('strong'); strong.textContent = primary; text.append(strong);
  if (secondary) { const small = document.createElement('span'); small.textContent = secondary; text.append(small); }
  row.append(icon(symbol), text); return row;
}

export function setupDetails(details: HTMLDialogElement, favorites: ReturnType<typeof setupFavorites>,
  subscriptions: ReturnType<typeof setupSubscriptions>, going: ReturnType<typeof setupGoing>,
  hooks: { setOpenPanel():void; profile(name:string):void; closeAttendees():void }) {
  details.setAttribute('aria-labelledby', 'event-details-title');
  document.body.append(details);
  closeOnBackdrop(details);

  function showDetails(event: Event, revalidate = false) {
    const before = revalidate ? details.querySelector('.dialog-body')?.scrollTop : 0;
    details.dataset.eventId = event.id;
    details.dataset.invitation = String(event.visibility === 'invite');
    if (!revalidate) hooks.setOpenPanel();
    const header = document.createElement('header'); header.className = 'dialog-header';
    const title = document.createElement('h2'); title.id = 'event-details-title'; title.textContent = event.title;
    title.tabIndex = -1;
    const actions = document.createElement('div'); actions.className = 'header-actions';
    const share = document.createElement('button'); share.type = 'button'; share.className = 'icon-button share-event';
    share.setAttribute('aria-label', 'Поделиться событием'); share.title = 'Поделиться';
    share.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m9 10 6-4M9 14l6 4"/></svg>';
    share.onclick = async () => {
      const url = eventLink(location.href, event.id);
      try {
        if (navigator.share) await navigator.share({ title: event.title, url });
        else { await navigator.clipboard.writeText(url); showToast('Ссылка скопирована.', { type: 'success' }); }
      } catch (error) {
        if ((error as Error).name === 'AbortError') return;
        const input = document.createElement('input'); input.readOnly = true; input.value = url; input.setAttribute('aria-label', 'Ссылка на событие');
        const old = body.querySelector('.share-link'); old?.remove(); input.className = 'share-link'; body.prepend(input); input.focus(); input.select();
        showToast('Скопируйте ссылку из поля.');
      }
    };
    actions.append(share, favorites.button(event.id)); header.append(title, actions);
    const body = document.createElement('article'); body.className = 'dialog-body';
    if (event.category?.name) { const badge = document.createElement('span'); badge.className = 'category-badge'; badge.textContent = event.category.name; body.append(badge); }
    if (event.visibility === 'invite') {
      const visibility=document.createElement('span');
      visibility.className='category-badge';visibility.textContent='По приглашению';body.append(' ',visibility);
    }
    appendOrganizer(body, event, subscriptions, hooks.profile);
    const facts = document.createElement('section'); facts.className = 'event-facts';
    facts.append(infoRow('calendar', formatEventDates({ ...event, starts_at: null, ends_at: null }), formatEventTime(event).replace(/ \([^)]+\)$/, '')),
      infoRow('location', event.location_name?.trim() || (event.address?.trim() ? 'Место проведения' : 'Место определяется'), event.address?.trim() || ''));
    const mark = document.createElement('div');
    const attendees = document.createElement('div');
    body.append(facts,mark);
    if (event.description?.trim()) {
      const heading = document.createElement('h3'); heading.textContent = 'О событии';
      const description = document.createElement('p'); description.className = 'event-description'; description.textContent = event.description;
      body.append(heading, description);
    }
    body.append(attendees);
    if (event.cost?.trim()) {
      const row = document.createElement('div'); row.className = 'cost-row';
      const label = document.createElement('strong'); label.textContent = 'Стоимость';
      const value = document.createElement('span'); value.className = 'category-badge'; value.textContent = event.cost.trim(); row.append(label, value); body.append(row);
    }
    const links = document.createElement('div'); links.className = 'event-links';
    for (const [url, caption] of [[event.website_url, 'Сайт события'], [event.registration_url, 'Регистрация у организатора']]) {
      if (!url?.trim()) continue;
      let target: URL; try { target = new URL(url); } catch { continue; }
      if (!['https:', 'http:'].includes(target.protocol)) continue;
      const link = document.createElement('a'); link.href = target.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      const text = document.createElement('span'); text.textContent = caption; link.append(icon('external'), text); links.append(link);
    }
    if (links.childElementCount) {
      const hint = document.createElement('small'); hint.textContent = 'Ссылки откроются на внешних сайтах'; links.append(hint); body.append(links);
    }
    const footer = document.createElement('footer'); footer.className = 'dialog-footer';
    footer.append(button('Закрыть', () => details.close()));
    details.replaceChildren(header, body, footer);
    if (!details.open) details.showModal();
    if (before) body.scrollTop = before;
    going.mount(event,mark,attendees);
    if (!revalidate) title.focus({ preventScroll: true });
  }

  function revalidate() {
    if (details.open && details.dataset.eventId && client) {
      const id = details.dataset.eventId;
      const card = details.firstElementChild;
      void client.rpc('shared_event', {event_id: id}).then(({data, error}) => {
        if (!details.open || details.firstElementChild !== card) return;
        if (error || data?.status !== 'available') {
          details.close();
          hooks.closeAttendees();
        } else if (going.editing()) going.refresh();
        else showDetails(data.event,true);
      });
    }
  }
  return { showDetails, revalidate };
}
