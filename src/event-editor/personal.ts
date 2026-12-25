import { manageInvitations } from '../invitations';
import type { EventPoint } from '../new-event';
import { confirmAction } from '../ui';
import { client, loadCategories, type AdminEvent } from '../events';
import { attachLocationFields, createField, editorFormData, labels } from './fields';
import { personalParams } from './values';
import { requiredFields } from './validation';
import { showToast } from '../toast';

export function setupPersonalEditor(changed: () => void, reloadList: () => void) {
  const editor = document.createElement('dialog'); editor.className = 'user-event-editor';
  editor.setAttribute('aria-label', 'Редактор события');
  document.body.append(editor);
  let saving = false;
  let opening = 0;
  let listeners: AbortController | undefined;
  function reset() {
    opening++;
    saving = false;
    listeners?.abort();
    editor.close();
    editor.replaceChildren();
  }

  async function edit(profileId: string, signal: AbortSignal, event?: AdminEvent, point?: EventPoint) {
    if (!client || saving || editor.open || signal.aborted) return;
    const current = ++opening;
    const active = () => current === opening && !signal.aborted;
    try {
      const [categories, creation, chat] = await Promise.all([
        loadCategories(signal), event ? null : import('../new-event'),
        event ? client.from('event_chats').select('url').eq('event_id',event.id).maybeSingle() : null
      ]);
      if (chat?.error) throw chat.error;
      if (!active() || editor.open) return;
      const form = document.createElement('form');
      const heading = document.createElement('h2'); heading.textContent = event ? 'Редактировать событие' : 'Создать событие';
      const hint = document.createElement('p'); hint.setAttribute('role', 'status');
      const fields = document.createElement('div'); fields.className = 'user-event-fields';
      const error = document.createElement('p'); error.className = 'editor-error'; error.setAttribute('role', 'alert');
      for (const [key, caption] of Object.entries(labels)) {
        const section = ({ title: 'Основное', start_date: 'Когда', location_name: 'Где', chat_url: 'Стоимость и ссылки' } as Record<string, string>)[key];
        if (section) { const heading = document.createElement('h3'); heading.className = 'editor-section'; heading.textContent = section; fields.append(heading); }
        if (key === 'visibility') {
          const group = document.createElement('fieldset');
          group.className = 'editor-wide event-audience';
          const legend = document.createElement('legend'); legend.textContent = caption;
          group.append(legend);
          for (const [value, text] of [['creator','Только я'], ['friends','Друзьям'], ['public','Всем'], ['invite','По приглашению']]) {
            const option = document.createElement('label');
            const radio = document.createElement('input');
            radio.type = 'radio'; radio.name = key; radio.value = value;
            radio.checked = value === (event?.visibility ?? 'creator');
            option.append(radio, text); group.append(option);
          }
          const note = document.createElement('small');
          note.textContent = 'Событие увидят ваши друзья. Одной подписки недостаточно.';
          const inviteNote = document.createElement('small');
          inviteNote.className='invite-note';
          inviteNote.textContent=event?.visibility==='invite' ? 'Управлять приглашениями можно в карточке события.' :
            event ? 'После сохранения прежние отметки других людей будут удалены. Вы сможете пригласить друзей.' :
              'После создания события вы сможете пригласить друзей.';
          group.append(note,inviteNote); fields.append(group);
          continue;
        }
        const { label, input } = createField(key, caption, { event, categories, personal: true });
        if (key === 'chat_url' && input instanceof HTMLInputElement) {
          input.value=chat?.data?.url ?? '';
          input.pattern='https://.+';
          input.placeholder='https://…';
          input.maxLength=2048;
        }
        if (key==='chat_url') {
          const note=document.createElement('small');
          note.className='chat-hint';
          label.append(note);
        }
        fields.append(label);
      }
      if(event?.visibility==='invite' && !event.is_draft && event.end_date && event.timezone &&
        event.end_date>=new Intl.DateTimeFormat('sv-SE',{timeZone:event.timezone}).format(new Date())) {
        const manage=document.createElement('button');
        manage.type='button';manage.textContent='Приглашения';manage.className='editor-wide';
        manage.onclick=()=>manageInvitations(event.id,event.title!,changed);
        fields.querySelector('.event-audience')!.after(manage);
      }
      const actions = document.createElement('div'); actions.className = 'edit-actions';
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Отмена'; cancel.onclick = () => { void requestClose(); };
      const save = document.createElement('button'); save.textContent = 'Сохранить'; actions.append(cancel, save);
      const header = document.createElement('header'); header.className = 'editor-header';
      header.append(heading);
      form.append(header, hint, fields, error, actions); editor.replaceChildren(form);
      attachLocationFields(form, fields, editor);
      const linksSection = Array.from(fields.querySelectorAll('.editor-section')).at(-1)!;
      for (const selector of ['.location-picker-button', '.geocoding-panel']) {
        const control = fields.querySelector(selector); if (control) fields.insertBefore(control, linksSection);
      }
      creation?.prepareNewEvent(form, fields, point);
      const updateStatus = () => {
        const visibility=(form.elements.namedItem('visibility') as RadioNodeList).value;
        const chatHints:Record<string,string>={
          creator:'Ссылку видите только вы.',friends:'Ссылку видят ваши друзья.',
          public:'Ссылку видят все вошедшие пользователи.',invite:'Ссылка доступна вам и принявшим приглашение.'
        };
        fields.querySelector('.chat-hint')!.textContent=chatHints[visibility]+' Используйте HTTPS.';
        const missing = requiredFields.filter(key => !(form.elements.namedItem(key) as HTMLInputElement).value.trim());
        if (!event) {
          const needsPoint = missing.includes('latitude') || missing.includes('longitude');
          const prompt = needsPoint ? 'Выберите точку на карте.' :
            missing.includes('title') ? 'Введите название события.' :
            missing.includes('timezone') ? 'Выберите часовой пояс в деталях события.' :
            missing.length ? 'Проверьте даты и категорию.' : '';
          const markHints:Record<string,string>={
            creator:'Вашу отметку «Иду» увидите только вы.',
            friends:'Вашу отметку «Иду» увидят друзья.',
            public:'Вашу отметку «Иду» увидят все вошедшие пользователи.',
            invite:'Вашу отметку «Иду» увидят только принявшие приглашение.'
          };
          hint.textContent = prompt || markHints[visibility];
          save.textContent = missing.length ? 'В черновики' : 'Создать';
          return;
        }
        hint.textContent = missing.length ? `Черновик. Для публикации заполните: ${missing.map(key => labels[key]).join(', ')}.` : 'После сохранения событие будет опубликовано.';
      };
      form.addEventListener('input', updateStatus); form.addEventListener('change', updateStatus); updateStatus();
      form.onsubmit = async e => {
        e.preventDefault();
        if (saving || !active() || !form.reportValidity()) return;
        const params = personalParams(editorFormData(form), event?.id ?? null, profileId);
        const [values] = params.items;
        saving = true; error.textContent = '';
        form.querySelectorAll('input,select,textarea,button').forEach(el => (el as HTMLInputElement).disabled = true);
        try {
          const { data:id,error: failure } = await client!.rpc('save_event_batch', params);
          if (failure) throw failure;
          if (!active()) return;
          const offer = values.visibility==='invite' && (event?.visibility!=='invite' || event.is_draft)
            && values.title && values.latitude!=null && values.longitude!=null && values.start_date && values.category_id
            && values.timezone && values.end_date && String(values.end_date)>=new Intl.DateTimeFormat('sv-SE',{timeZone:String(values.timezone)}).format(new Date());
          editor.close(); showToast('Событие сохранено.', { type: 'success' }); changed(); reloadList();
          if (offer && id) manageInvitations(id,String(values.title),changed,true);
        } catch (failure) { if (active()) error.textContent = `Не удалось сохранить: ${(failure as Error).message}`; }
        finally { if (current === opening) saving = false; form.querySelectorAll('input,select,textarea,button').forEach(el => (el as HTMLInputElement).disabled = false); }
      };
      const snapshot = () => JSON.stringify([...new FormData(form).entries()]);
      const initialValues = snapshot();
      let confirming = false;
      async function requestClose() {
        if (saving || confirming) return;
        if (snapshot() !== initialValues) {
          confirming = true;
          const leave = await confirmAction('Выйти без сохранения?', 'Внесённые изменения будут потеряны.', 'Выйти');
          confirming = false; if (!leave || !active()) return;
        }
        editor.close();
      }
      const onCancel = (event: Event) => { event.preventDefault(); void requestClose(); };
      const onUnload = (event: BeforeUnloadEvent) => {
        if (editor.open && snapshot() !== initialValues) { event.preventDefault(); event.returnValue = ''; }
      };
      listeners?.abort();
      const scope = listeners = new AbortController();
      editor.addEventListener('cancel', onCancel, { signal: scope.signal });
      window.addEventListener('beforeunload', onUnload, { signal: scope.signal });
      editor.addEventListener('close', () => {
        if (!editor.open) scope.abort();
      }, { signal: scope.signal });
      editor.showModal();
    } catch {
      if (active()) showToast('Не удалось открыть редактор.', { type: 'error' });
    }
  }
  return { edit, reset, get busy() { return editor.open || saving; } };
}
