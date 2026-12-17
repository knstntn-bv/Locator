import { client } from './events';

export function setupFavorites() {
  const ids = new Set<string>();
  const busy = new Set<string>();
  let signedIn = false;
  let ready = false;
  let generation = 0;
  const pendingKey = 'eventr.pendingFavorite';
  const message = document.createElement('p');
  message.className = 'favorite-message';
  message.setAttribute('role', 'status');
  document.querySelector('.panel')!.append(message);
  const star = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m12 2.8 2.85 5.78 6.38.93-4.62 4.5 1.09 6.36L12 17.37l-5.7 3 1.09-6.36-4.62-4.5 6.38-.93Z" /></svg>`;
  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog';
  dialog.innerHTML = `<form><h2>Вход или регистрация</h2><p>Войдите, чтобы сохранить событие в избранном.</p><label>Email<input name="email" type="email" autocomplete="email" required /></label><label>Пароль<input name="password" type="password" autocomplete="current-password" minlength="6" required /></label><label>Имя для регистрации<input name="name" autocomplete="username" pattern="[A-Za-zА-Яа-яЁё0-9._-]+" /></label><p role="status"></p><button type="submit">Войти</button><button type="button" class="register">Зарегистрироваться</button><button type="button" class="cancel">Отмена</button></form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form')!;
  const authMessage = dialog.querySelector('p[role="status"]')!;
  function openAuth() { if (!dialog.open) dialog.showModal(); }
  dialog.querySelector('.cancel')!.addEventListener('click', () => { sessionStorage.removeItem(pendingKey); dialog.close(); });
  dialog.addEventListener('cancel', () => sessionStorage.removeItem(pendingKey));
  function render() {
    document.querySelectorAll<HTMLButtonElement>('[data-favorite]').forEach(button => {
      const id = button.dataset.favorite!;
      const selected = ids.has(id);
      button.innerHTML = star;
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute('aria-label', selected ? 'Убрать из избранного' : 'Добавить в избранное');
      button.title = button.getAttribute('aria-label')!;
      button.disabled = !ready || busy.has(id);
    });
  }
  async function save(id: string, selected: boolean) {
    if (!client || busy.has(id)) return;
    busy.add(id); render();
    const current = generation;
    try {
      const result = selected
        ? await client.from('event_favorites').upsert({ event_id: id }, { onConflict: 'user_id,event_id', ignoreDuplicates: true })
        : await client.from('event_favorites').delete().eq('event_id', id);
      if (result.error) throw result.error;
      if (current !== generation) return;
      if (selected) ids.add(id); else ids.delete(id);
      message.textContent = '';
      if (sessionStorage.getItem(pendingKey) === id) sessionStorage.removeItem(pendingKey);
      render();
    } catch { message.textContent = 'Не удалось сохранить звёздочку. Попробуйте ещё раз.'; }
    finally { busy.delete(id); render(); }
  }
  async function sync() {
    if (!client) { ready = true; render(); return; }
    const current = ++generation;
    ready = false; ids.clear(); render();
    try {
      const { data: { session }, error } = await client.auth.getSession();
      if (error) throw error;
      if (current !== generation) return;
      signedIn = !!session;
      if (session) {
        for (let offset = 0; ; offset += 500) {
          const { data, error } = await client.from('event_favorites').select('event_id').order('event_id').range(offset, offset + 499);
          if (error) throw error;
          if (current !== generation) return;
          data.forEach(row => ids.add(row.event_id));
          if (data.length < 500) break;
        }
        dialog.close();
      }
      ready = true; render();
      const pending = sessionStorage.getItem(pendingKey);
      if (session && pending) await save(pending, true);
    } catch { if (current === generation) { ready = false; message.textContent = 'Не удалось загрузить избранное. Обновите страницу.'; render(); } }
  }
  async function authenticate(register: boolean) {
    if (!client) { authMessage.textContent = 'Подключение Supabase не настроено.'; return; }
    const name = form.elements.namedItem('name') as HTMLInputElement;
    name.required = register;
    if (!form.reportValidity()) return;
    const values = new FormData(form);
    form.querySelectorAll('button').forEach(button => button.disabled = true);
    try {
      const credentials = { email: String(values.get('email')), password: String(values.get('password')) };
      const { data, error } = register ? await client.auth.signUp({ ...credentials, options: { data: { name: name.value } } }) : await client.auth.signInWithPassword(credentials);
      if (error) throw error;
      (form.elements.namedItem('password') as HTMLInputElement).value = '';
      if (!data.session) authMessage.textContent = 'Подтвердите email по письму, затем войдите.';
      else await sync();
    } catch (error) { authMessage.textContent = (error as Error).message; }
    finally { form.querySelectorAll('button').forEach(button => button.disabled = false); }
  }
  form.addEventListener('submit', event => { event.preventDefault(); void authenticate(false); });
  dialog.querySelector('.register')!.addEventListener('click', () => void authenticate(true));
  client?.auth.onAuthStateChange(event => {
    if (['SIGNED_IN', 'SIGNED_OUT', 'INITIAL_SESSION'].includes(event)) setTimeout(() => void sync(), 0);
  });
  void sync();
  return {
    button(id: string) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'favorite-button'; button.dataset.favorite = id;
      button.innerHTML = star;
      button.setAttribute('aria-pressed', String(ids.has(id)));
      button.setAttribute('aria-label', ids.has(id) ? 'Убрать из избранного' : 'Добавить в избранное');
      button.disabled = !ready || busy.has(id);
      button.addEventListener('click', () => {
        if (!signedIn) { sessionStorage.setItem(pendingKey, id); openAuth(); }
        else void save(id, !ids.has(id));
      });
      return button;
    },
  };
}
