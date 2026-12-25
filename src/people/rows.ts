import type { client, Event } from '../events';
import { showToast } from '../toast';
import { formatEventDates } from '../event-dates';
import type { setupSubscriptions } from '../subscriptions';
import { el, button, avatar, audienceLabels, type Audience } from '../social-ui';
import { compactCrowd, type Crowd } from '../going';
import { icon } from '../ui';
import type { Person, setupRelationships } from './relationships';

export type Plan = {item:Event; organizing:boolean; audience:Audience|null; comment:string|null; day_key:string; crowd?:Crowd};
type Notice = {
  id: string; name: string | null; kind: 'request' | 'accepted' | 'match' | 'changed' | 'deleted' | 'invite' | 'joined' | 'left';
  event_id: string | null; title: string | null;
  created_at: string; read_at: string | null;
};
const plural = new Intl.PluralRules('ru');
function activity(n: number) {
  const form = plural.select(n);
  return n + (form === 'one' ? ' событие' : form === 'few' ? ' события' : ' событий');
}

export function setupRows(context: {
  db: NonNullable<typeof client>; content: HTMLElement; signal: AbortSignal;
  removed: Map<string,Person>; subs: ReturnType<typeof setupSubscriptions>;
  relationships: ReturnType<typeof setupRelationships>;
  open(view:'profile', name:string):void; requests():void;
  event(event:Event):void; counts():void; refresh():void; fail():void;
}) {
  const { db, content, signal, removed, subs, open, counts, fail } = context;
  const { action, relationship } = context.relationships;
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
        const ok = await subs.setSubscription(p.id,undo);
        if (!ok) { b.disabled = false; return; }
        if (signal.aborted) return;
        if (undo) removed.delete(p.id); else removed.set(p.id,p);
        row.replaceWith(personRow(p,section));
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
          if (await subs.setSubscription(p.id,!subs.ids.has(p.id)) && !signal.aborted) row.replaceWith(personRow(p,section));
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
    const b = button('',()=>context.event(event),'people-name people-row plan-row');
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
      const {error} = await db.rpc('read_social_notice',{notification_id:n.id});
      if (signal.aborted) return;
      if (error) { fail(); return; }
      if (n.kind === 'request') {
        context.requests();
      } else if (n.kind === 'accepted' && n.name) open('profile',n.name);
      else {
        b.querySelector('.people-dot')?.remove();
        void counts();
        if (!n.event_id) return;
        const result = await db.rpc('shared_event',{event_id:n.event_id});
        if (signal.aborted) return;
        if (result.error) { fail(); return; }
        if (result.data?.status === 'available') context.event(result.data.event);
        else { showToast('Событие недоступно.'); context.refresh(); }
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
  return { personRow, planRow, noticeRow };
}
