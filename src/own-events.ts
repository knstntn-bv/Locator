import { manageInvitations } from './invitations';
import type { EventPoint } from './new-event';
import { confirmAction, icon, labelTable, listHeader } from './ui';
import { client, loadCategories, type AdminEvent } from './events';
import { localClockTime, formatEventTime } from './event-dates';
import { attachLocationPicker } from './location-picker';
import { attachGeocoding } from './geocoding';
import { showToast } from './toast';

const labels: Record<string, string> = {
  title: 'Название', category_id: 'Категория', visibility: 'Видимость', description: 'Описание',
  start_date: 'Дата начала', end_date: 'Дата окончания',
  start_time: 'Время начала', end_time: 'Время окончания', timezone: 'Часовой пояс события',
  location_name: 'Название локации', address: 'Адрес', latitude: 'Широта', longitude: 'Долгота',
  chat_url:'Ссылка на чат', cost: 'Стоимость', website_url: 'Сайт', registration_url: 'Регистрация',
};

export function setupOwnEvents(changed: () => void) {
  const list = document.createElement('dialog'); list.className = 'favorites-list';
  list.setAttribute('aria-label', 'Мои события');
  const editor = document.createElement('dialog'); editor.className = 'user-event-editor';
  editor.setAttribute('aria-label', 'Редактор события');
  document.body.append(list, editor);
  let version = 0;
  let saving = false;
  let profileId: string | null = null;
  let accountId: string | null | undefined;
  client?.auth.onAuthStateChange((_, session) => {
    const next = session?.user.id ?? null;
    if (next === accountId) return;
    accountId = next;
    ++version; profileId = null; list.close(); editor.close(); list.replaceChildren(); editor.replaceChildren();
  });
  editor.addEventListener('cancel', event => { if (saving) event.preventDefault(); });

  async function edit(event?: AdminEvent, point?: EventPoint) {
    if (!client || !profileId || saving) return;
    const current = version;
    try {
      const [categories, creation, chat] = await Promise.all([
        loadCategories(), event ? null : import('./new-event'),
        event ? client.from('event_chats').select('url').eq('event_id',event.id).maybeSingle() : null
      ]);
      if (chat?.error) throw chat.error;
      if (current !== version || (!point && !list.open) || editor.open) return;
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
        const label = document.createElement('label'); label.textContent = caption;
        if (['title','description','timezone','chat_url','cost','website_url','registration_url','location_name','address'].includes(key)) label.className = 'editor-wide';
        const input = ['category_id','timezone'].includes(key) ? document.createElement('select') : key === 'description' ? document.createElement('textarea') : document.createElement('input');
        input.name = key;
        if (input instanceof HTMLSelectElement) {
          const items = key === 'category_id' ? categories : [...new Set([...Intl.supportedValuesOf('timeZone'),'UTC','Europe/Moscow',event?.timezone ?? 'Europe/Moscow'])].sort().map(id => ({id, name:id}));
          if (event || key !== 'category_id') {
            const empty = document.createElement('option'); empty.value = ''; empty.textContent = 'Не указано'; input.append(empty);
          }
          for (const item of items) { const option = document.createElement('option'); option.value = item.id; option.textContent = item.name; input.append(option); }
        }
        if (input instanceof HTMLInputElement) {
          input.type = key.endsWith('_date') ? 'date' : key.endsWith('_time') ? 'time' : ['latitude','longitude'].includes(key) ? 'number' : key.endsWith('_url') ? 'url' : 'text';
          if (input.type === 'number' || input.type === 'time') input.step = 'any';
          if (input.type === 'number') { input.min = key === 'latitude' ? '-90' : '-180'; input.max = key === 'latitude' ? '90' : '180'; }
        }
        input.value = String(event?.[key as keyof AdminEvent] ?? (key === 'category_id' ? '00000000-0000-4000-8000-000000000100' : key === 'timezone' ? 'Europe/Moscow' : ''));
        if (key === 'chat_url' && input instanceof HTMLInputElement) {
          input.value=chat?.data?.url ?? '';
          input.pattern='https://.+';
          input.placeholder='https://…';
          input.maxLength=2048;
        }
        if (key === 'start_time' || key === 'end_time') {
          const instant = key === 'start_time' ? event?.starts_at : event?.ends_at;
          input.value = instant && event?.timezone ? localClockTime(instant, event.timezone) : event?.pending_times?.[key] ?? '';
        }
        label.append(input);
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
      attachLocationPicker(form, fields, editor); attachGeocoding(form, fields, editor);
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
        const required = ['title','category_id','start_date','end_date','timezone','latitude','longitude'];
        const missing = required.filter(key => !(form.elements.namedItem(key) as HTMLInputElement).value.trim());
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
        if (saving || current !== version || !form.reportValidity()) return;
        const values: Record<string, unknown> = {};
        const data = new FormData(form);
        for (const key of Object.keys(labels)) {
          const value = String(data.get(key) ?? '').trim();
          values[key] = ['latitude','longitude'].includes(key) ? value ? Number(value) : null : key === 'description' ? value : value || null;
        }
        values.organizer_id = profileId;
        saving = true; error.textContent = '';
        form.querySelectorAll('input,select,textarea,button').forEach(el => (el as HTMLInputElement).disabled = true);
        try {
          const { data:id,error: failure } = await client!.rpc('save_event_batch', { items: [{ ...values, ...(!event ? { event_kind: 'personal' } : {}) }], event_id: event?.id ?? null });
          if (failure) throw failure;
          if (current !== version) return;
          const offer = values.visibility==='invite' && (event?.visibility!=='invite' || event.is_draft)
            && values.title && values.latitude!=null && values.longitude!=null && values.start_date && values.category_id
            && values.timezone && values.end_date && String(values.end_date)>=new Intl.DateTimeFormat('sv-SE',{timeZone:String(values.timezone)}).format(new Date());
          editor.close(); showToast('Событие сохранено.', { type: 'success' }); changed(); if (list.open) void load();
          if (offer && id) manageInvitations(id,String(values.title),changed,true);
        } catch (failure) { if (current === version) error.textContent = `Не удалось сохранить: ${(failure as Error).message}`; }
        finally { saving = false; form.querySelectorAll('input,select,textarea,button').forEach(el => (el as HTMLInputElement).disabled = false); }
      };
      const snapshot = () => JSON.stringify([...new FormData(form).entries()]);
      const initialValues = snapshot();
      let confirming = false;
      async function requestClose() {
        if (saving || confirming) return;
        if (snapshot() !== initialValues) {
          confirming = true;
          const leave = await confirmAction('Выйти без сохранения?', 'Внесённые изменения будут потеряны.', 'Выйти');
          confirming = false; if (!leave) return;
        }
        editor.close();
      }
      const onCancel = (event: Event) => { event.preventDefault(); void requestClose(); };
      const onUnload = (event: BeforeUnloadEvent) => {
        if (editor.open && snapshot() !== initialValues) { event.preventDefault(); event.returnValue = ''; }
      };
      editor.addEventListener('cancel', onCancel);
      window.addEventListener('beforeunload', onUnload);
      editor.addEventListener('close', () => { editor.removeEventListener('cancel', onCancel); window.removeEventListener('beforeunload', onUnload); }, { once: true });
      editor.showModal();
    } catch { showToast('Не удалось открыть редактор.', { type: 'error' }); }
  }

  async function load() {
    if (!client) return;
    const current = ++version;
    const title = document.createElement('h2'); title.textContent = 'Мои события';
    const add = document.createElement('button'); add.textContent = 'Добавить событие'; add.disabled = true; add.onclick = () => void edit();
    const status = document.createElement('p'); status.setAttribute('role', 'status'); status.textContent = 'Загружаем…';
    const close = document.createElement('button'); close.textContent = 'Закрыть'; close.className = 'details-close'; close.onclick = () => list.close();
    list.replaceChildren(listHeader(title), add, status, close); if (!list.open) list.showModal();
    try {
      const { data: id, error: profileError } = await client.rpc('current_user_id');
      if (profileError || !id) throw profileError ?? new Error('Войдите в аккаунт');
      if (current !== version || !list.open) return;
      profileId = id;
      const role = await client.rpc('current_user_role');
      if (role.error) throw role.error;
      if (role.data === 'read-only') { status.textContent = 'Для вашей роли доступен только просмотр событий.'; return; }
      const events: AdminEvent[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client.from('events').select('*').eq('organizer_id', id).eq('event_kind', 'personal').order('start_date', { nullsFirst: true }).order('id').range(offset, offset + 499).returns<AdminEvent[]>();
        if (error) throw error;
        if (current !== version || !list.open) return;
        events.push(...data); if (data.length < 500) break;
      }
      add.disabled = false; status.textContent = events.length ? '' : 'Нет доступных событий, где вы указаны организатором.';
      const scroll = document.createElement('div'); scroll.className = 'favorites-table-scroll';
      const table = document.createElement('table'); const head = table.createTHead().insertRow();
      for (const caption of ['Название','Локация','Даты начала–окончания','Часы работы','Статус','Действия']) { const th = document.createElement('th'); th.scope = 'col'; th.textContent = caption; head.append(th); }
      const body = table.createTBody();
      for (const event of events) {
        const row = body.insertRow();
        const open = document.createElement('button'); open.className = 'favorite-event-title'; open.textContent = event.title ?? 'Без названия'; open.onclick = e => { e.stopPropagation(); void edit(event); };
        row.insertCell().append(open); row.onclick = () => void edit(event);
        const date = (value: string | null) => value ? value.split('-').reverse().join('.') : 'Не указана';
        for (const value of [[event.location_name,event.address].filter(Boolean).join(', ') || 'Не указана', `${date(event.start_date)} — ${date(event.end_date)}`, formatEventTime(event) || 'Не указано', event.is_draft ? 'Черновик' : 'Опубликовано']) row.insertCell().textContent = value;
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'icon-button delete-event';
        remove.append(icon('trash')); remove.title = 'Удалить событие';
        remove.setAttribute('aria-label', `Удалить событие «${event.title ?? 'Без названия'}»`);
        remove.onclick = async e => {
          e.stopPropagation(); if (!await confirmAction('Удалить событие?', `«${event.title ?? 'Без названия'}» будет удалено. Отменить удаление нельзя.`)) return;
          if (current !== version || !list.open) return;
          remove.disabled = true;
          try { const { data, error } = await client!.from('events').delete().eq('id',event.id).eq('organizer_id',id).select('id'); if (error || !data?.length) throw error ?? new Error('Нет доступа'); if (current !== version) return; changed(); await load(); }
          catch { showToast('Не удалось удалить событие.', { type: 'error' }); remove.disabled = false; }
        };
        row.insertCell().append(remove);
      }
      if (events.length) { labelTable(table); scroll.append(table); list.insertBefore(scroll, close); }
    } catch { if (current === version) { status.textContent = 'Не удалось загрузить события. Попробуйте открыть список ещё раз.'; showToast(status.textContent, { type:'error' }); } }
  }
  document.querySelector('#my-events')!.addEventListener('click', () => void load());
  return async function createAt(point: EventPoint) {
    if (!client || !accountId || saving || editor.open || list.open) return;
    const current = ++version;
    try {
      const [profile, role] = await Promise.all([client.rpc('current_user_id'), client.rpc('current_user_role')]);
      if (current !== version) return;
      if (profile.error || !profile.data || role.error || !role.data) throw new Error();
      if (role.data === 'read-only') {
        showToast('Для вашей роли доступен только просмотр событий.', { type: 'error' });
        return;
      }
      profileId = profile.data;
      await edit(undefined, point);
    } catch {
      if (current === version) showToast('Не удалось проверить права на создание события.', { type: 'error' });
    }
  };
}
