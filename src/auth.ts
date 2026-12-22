import { client } from './events';
import { closeButton, closeOnBackdrop } from './ui';

/** Shared form for map, favorites, subscriptions and the admin access gate. */
export function mountAuth(dialog: HTMLDialogElement, onSuccess?: () => void | Promise<void>) {
  dialog.classList.add('account-dialog');
  dialog.innerHTML = `<h2 id="auth-title" tabindex="-1" autofocus>Войдите в Eventr</h2><p class="auth-context"></p>
    <nav class="auth-tabs" aria-label="Вход и регистрация"><button type="button" id="login-tab" aria-pressed="true">Вход</button><button type="button" id="register-tab" aria-pressed="false">Регистрация</button></nav>
    <form id="auth-form"><label id="name-label" hidden>Имя<span class="username-input"><span aria-hidden="true">@</span><input name="name" autocomplete="username" disabled></span><small>Буквы, цифры, точки, дефисы и подчёркивания. Без @ и пробелов.</small></label><label>Email<input name="email" type="email" autocomplete="email" autocapitalize="none" required></label><label>Пароль<input name="password" type="password" autocomplete="current-password" minlength="6" required></label><p id="auth-message" role="status" aria-live="polite"></p><button class="primary-button" type="submit" id="login">Войти</button></form>`;
  dialog.setAttribute('aria-labelledby', 'auth-title');
  const form = dialog.querySelector<HTMLFormElement>('form')!;
  const name = form.elements.namedItem('name') as HTMLInputElement;
  const password = form.elements.namedItem('password') as HTMLInputElement;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const message = dialog.querySelector<HTMLElement>('#auth-message')!;
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('.auth-tabs button')];
  let busy = false; let registering = false;
  function mode(register: boolean, force = false) {
    if (busy && !force) return;
    registering = register; name.disabled = !register; name.required = register;
    name.closest('label')!.hidden = !register;
    password.value = ''; password.autocomplete = register ? 'new-password' : 'current-password';
    tabs.forEach((tab, index) => tab.setAttribute('aria-pressed', String((index === 1) === register)));
    submit.textContent = register ? 'Зарегистрироваться' : 'Войти'; message.textContent = '';
  }
  tabs[0].onclick = () => mode(false); tabs[1].onclick = () => mode(true);
  form.onsubmit = async event => {
    event.preventDefault(); if (busy || !form.reportValidity()) return;
    if (!client) { message.textContent = 'Подключение к сервису входа недоступно.'; return; }
    if (registering && !/^[A-Za-zА-Яа-яЁё0-9._-]+$/.test(name.value.trim())) { message.textContent = 'Проверьте имя. Введите его без @ и пробелов.'; name.focus(); return; }
    const credentials = { email: String(new FormData(form).get('email')).trim(), password: password.value };
    busy = true; tabs.forEach(tab => tab.disabled = true); submit.disabled = true;
    form.querySelectorAll('input').forEach(input => input.readOnly = true); message.textContent = 'Подождите…';
    try {
      const { data, error } = registering
        ? await client.auth.signUp({ ...credentials, options: { emailRedirectTo: location.origin + location.pathname + location.search, data: { name: name.value.trim() } } })
        : await client.auth.signInWithPassword(credentials);
      if (error) message.textContent = error.code === 'invalid_credentials' ? 'Неверный email или пароль.' : error.message;
      else if (!data.session) { mode(false, true); message.textContent = 'Подтвердите регистрацию по ссылке из письма, затем войдите.'; }
      else { password.value = ''; await onSuccess?.(); }
    } catch { message.textContent = 'Не удалось подключиться. Попробуйте ещё раз.'; }
    finally { busy = false; tabs.forEach(tab => tab.disabled = false); submit.disabled = false; form.querySelectorAll('input').forEach(input => input.readOnly = false); if (!dialog.open) mode(false); }
  };
  dialog.addEventListener('close', () => { form.reset(); password.value = ''; if (!busy) mode(false); });
  return { form, message };
}

let accountDialog: HTMLDialogElement | undefined;
export function setupAuth() {
  if (accountDialog) return accountDialog;
  const dialog = document.createElement('dialog'); accountDialog = dialog;
  mountAuth(dialog, () => dialog.close('signed-in'));
  dialog.prepend(closeButton(() => dialog.close()));
  document.body.append(dialog); closeOnBackdrop(dialog);
  client?.auth.onAuthStateChange((_, session) => { if (session && dialog.open) dialog.close('signed-in'); });
  dialog.addEventListener('close', () => { if (dialog.returnValue !== 'signed-in') sessionStorage.removeItem('eventr.pendingFavorite'); });
  return dialog;
}
export function openAuth(context = '') {
  const dialog = setupAuth();
  dialog.querySelector<HTMLElement>('.auth-context')!.textContent = context;
  if (!dialog.open) { dialog.returnValue = ''; dialog.showModal(); }
}
