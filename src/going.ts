import { invitationActions, type InvitationInfo } from './invitations';
import { client, type Event } from './events';
import { openAuth, setupAuth } from './auth';
import { icon, confirmAction } from './ui';
import { avatar, button, el, audienceLabels, type Audience } from './social-ui';
import { formatEventDates } from './event-dates';
import { showToast } from './toast';
import './going.css';

interface Mark { audience: Audience; comment: string }
export interface Crowd { total: number; names: string[] }
interface Summary extends Crowd, InvitationInfo { mine: Mark | null }

function goingSummary(id: string) {
  return client!.rpc('going_summary', { target_event: id });
}

function crowdRow({ names, total }: Crowd) {
  const row = el('span', 'going-crowd');
  const chain = el('span', 'going-avatars');
  chain.append(...names.map(avatar));
  row.append(chain, el('b', '', String(total)));
  return row;
}

export async function showGoingPreview(title: HTMLElement, id: string, signal: AbortSignal, fit: () => void) {
  if (!client) return;
  const { data, error } = await goingSummary(id).abortSignal(signal);
  if (signal.aborted || error || !title.isConnected) return;
  renderGoingPreview(title, data);
  fit();
}

export function renderGoingPreview(title: HTMLElement, data: Summary | null) {
  const root = title.parentElement!;
  root.querySelector('.preview-mine')?.remove();
  root.querySelector('.going-crowd')?.remove();
  if (data?.mine) {
    const mark = icon('check');
    mark.classList.add('preview-mine');
    mark.title = 'Я иду';
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', mark.title);
    title.before(mark);
  }
  if (data?.total) title.after(compactCrowd(data));
}

export function compactCrowd(data: Crowd) {
  const row = crowdRow(data);
  row.prepend(icon('people'));
  row.setAttribute('role', 'img');
  row.setAttribute('aria-label', 'Людей с отметкой «Иду» — ' + data.total);
  return row;
}

export function setupGoing(details: HTMLDialogElement, hooks: {
  attendees: (event: Event) => void;
  summary: (eventId: string, summary: Summary | null) => void;
  changed: () => void;
  resume: (event: Event) => void;
}) {
  const db = client;
  const editor = el('dialog','going-editor');
  editor.setAttribute('aria-labelledby','going-title');
  document.body.append(editor);
  let account: string | null | undefined;
  let version = 0;
  let pending: string | undefined;
  let resumeId: string | undefined;
  let reload: (() => void) | undefined;

  function reset() {
    version++;
    reload = undefined;
    editor.close();
    editor.replaceChildren();
  }
  details.addEventListener('close', () => { if (!details.open) reset(); });
  db?.auth.onAuthStateChange((_,session) => {
    const next = session?.user.id ?? null;
    if (account === next) return;
    account = next;
    reset();
    resumeId = undefined;
    const target = pending;
    pending = undefined;
    if (!target || !next) return;
    resumeId = target;
    window.setTimeout(async () => {
      const {data,error} = await db.rpc('shared_event',{event_id:target});
      if (account !== next) return;
      if (error || data?.status !== 'available') {
        resumeId = undefined;
        showToast('Событие недоступно.',{type:'error'});
        return;
      }
      hooks.resume(data.event);
    },0);
  });

  function edit(event: Event, summary: Summary) {
    const {mine} = summary;
    const owner = account;
    const fixed = !!summary.invite;
    const title = el('h2','',fixed && mine ? 'Комментарий' : mine ? 'Изменить отметку' : 'Иду');
    title.id = 'going-title';
    title.tabIndex = -1;
    const form = el('form');
    const body = el('div','going-fields');
    const group = el('fieldset');
    group.append(el('legend','','Кто увидит отметку'));
    const hints = {self:'Отметку видите только вы',friends:'Вы и ваши друзья',all:'Все, кто вошёл в Eventr'};
    const initial = fixed ? 'participants' : mine?.audience ?? 'friends';
    let selected = initial;
    if (!fixed) for (const value of ['self','friends','all'] as const) {
      const label = el('label');
      const radio = el('input');
      radio.type = 'radio'; radio.name = 'audience'; radio.value = value;
      radio.checked = value === initial;
      radio.onchange = () => { selected = value; };
      const text = el('span');
      text.append(el('strong','',audienceLabels[value]),el('small','',hints[value]));
      label.append(radio,text);
      group.append(label);
    }
    const label = el('label','going-comment','Комментарий');
    const input = el('textarea');
    input.placeholder = 'Необязательно';
    input.value = mine?.comment ?? '';
    const counter = el('small','going-limit');
    counter.id = 'going-limit';
    input.setAttribute('aria-describedby',counter.id);
    label.append(input);
    const error = el('p','going-error');
    error.setAttribute('role','alert');
    body.append(el('strong','',event.title),el('small','',formatEventDates(event,event.timezone)),
      ...(fixed ? [] : [group]),el('small','',fixed ? 'Отметку и комментарий видят организатор и участники события.' : 'Отметку и комментарий увидят только те, кому доступно событие.'),label,counter,error);
    const footer = el('footer');
    const save = el('button','primary-button','Сохранить');
    save.type = 'submit';
    let saving = false;
    async function cancel() {
      if (saving) return;
      const dirty = selected !== initial || input.value !== (mine?.comment ?? '');
      if (dirty && !await confirmAction('Выйти без сохранения?', 'Внесённые изменения будут потеряны.', 'Выйти')) return;
      if (form.isConnected) editor.close();
    }
    function validate() {
      const count = Array.from(input.value).length;
      counter.textContent = count + ' / 500';
      save.disabled = saving || count > 500;
      counter.classList.toggle('over-limit',count>500);
      input.setAttribute('aria-invalid',String(count>500));
    }
    input.oninput = validate;
    validate();
    async function submit(remove: boolean) {
      if (saving || owner !== account || !db || (!remove && save.disabled)) return;
      if (remove && !await confirmAction('Снять отметку «Иду»?', 'Отметка и комментарий будут удалены. Избранное сохранится.', 'Снять')) return;
      if (!form.isConnected || owner !== account) return;
      saving = true;
      error.textContent = '';
      for (const ctl of form.querySelectorAll<HTMLButtonElement|HTMLInputElement|HTMLTextAreaElement>('button,input,textarea')) ctl.disabled = true;
      const result = await db.rpc('set_going',{
        target_event:event.id, audience_value:remove ? null : selected, comment_text:remove ? '' : input.value
      });
      if (owner !== account) return;
      if (result.error) {
        if (result.error.code === '42501') {
          if (form.isConnected) { editor.close(); details.close(); }
          showToast('Событие больше недоступно.',{type:'error'});
          hooks.changed();
          return;
        }
        saving = false;
        for (const ctl of form.querySelectorAll<HTMLButtonElement|HTMLInputElement|HTMLTextAreaElement>('button,input,textarea')) ctl.disabled = false;
        validate();
        error.textContent = 'Не удалось сохранить. Попробуйте ещё раз.';
        error.scrollIntoView({block:'nearest'});
        return;
      }
      if (form.isConnected) {
        hooks.summary(event.id, {
          ...summary, mine: remove ? null : { audience: selected, comment: input.value }
        });
        editor.close();
        reload?.();
      }
      hooks.changed();
    }
    if (mine && (!fixed || summary.host)) body.append(button('Снять отметку',()=>void submit(true),'going-remove'));
    footer.append(button('Отмена',cancel),save);
    form.append(title,body,footer);
    form.onsubmit = e => { e.preventDefault(); void submit(false); };
    editor.oncancel = e => { e.preventDefault(); cancel(); };
    editor.onclick = e => {
      if (e.target !== editor) return;
      const r = editor.getBoundingClientRect();
      if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) cancel();
    };
    editor.replaceChildren(form);
    editor.showModal();
    title.focus();
  }

  function mount(event:Event,slot:HTMLElement,people:HTMLElement) {
    if (!db) return;
    reset();
    function load() {
      const current = ++version;
      const restore = slot.contains(document.activeElement);
      people.replaceChildren();
      slot.replaceChildren();
      if (!account) {
        slot.append(button('Иду',()=>{
          pending = event.id;
          openAuth('Войдите, чтобы добавить событие в планы.');
          setupAuth().addEventListener('close',()=>{ pending = undefined; },{once:true});
        },'going-action primary-button'));
        return;
      }
      const loading = el('button','going-action','Загружаем…');
      loading.disabled = true;
      slot.append(loading);
      void goingSummary(event.id).then(({data,error})=>{
        if (current !== version || !details.open || !slot.isConnected) return;
        if (error) {
          slot.replaceChildren(button('Повторить загрузку планов',load,'going-action'));
          return;
        }
        hooks.summary(event.id, data);
        if (!data) {
          if (resumeId === event.id) resumeId = undefined;
          slot.replaceChildren();
          return;
        }
        const {mine,total,names} = data as Summary;
        const action = button('',()=>edit(event,data),'going-action '+(mine?'marked':'primary-button'));
        if (mine) {
          const summary = el('span','going-own');
          summary.append(el('strong','','Иду · '+audienceLabels[mine.audience]));
          if (mine.comment) summary.append(el('small','',mine.comment));
          action.append(icon('check'),summary,icon('edit'));
          action.title = data.invite && !data.host ? 'Изменить комментарий' : 'Изменить отметку';
        } else action.textContent = 'Иду';
        slot.replaceChildren(action);
        if (data.pending) slot.replaceChildren();
        invitationActions(event.id,event.title,data,slot,lost=>{
          if (current!==version || !details.open) return;
          if(lost) {
            hooks.summary(event.id,null);
            details.close();
          } else load();
          hooks.changed();
        });
        if (restore && action.isConnected) action.focus({preventScroll:true});
        if (total) {
          const list = button('',()=>hooks.attendees(event),'going-chain');
          const form = new Intl.PluralRules('ru').select(total);
          list.setAttribute('aria-label','Кто идёт, '+total+(form==='few'?' человека':' человек')+', открыть список');
          list.append(el('strong','','Кто идёт'),crowdRow({names,total}),icon('next'));
          people.append(list);
        }
        if (event.id === resumeId) {
          resumeId = undefined;
          if (!data.pending) edit(event,data);
        }
      });
    }
    reload = load;
    load();
  }
  return { mount, refresh:()=>reload?.(), editing:()=>editor.open, resuming:()=>!!resumeId || !!pending };
}
