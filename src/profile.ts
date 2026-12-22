import { client } from './events';

export function setupProfile(close: () => void) {
  const panel = document.querySelector<HTMLElement>('#profile-panel')!;
  const access = panel.querySelector<HTMLElement>('#account-access')!;
  const status = panel.querySelector<HTMLElement>('#profile-status')!;
  const logout = panel.querySelector<HTMLButtonElement>('#logout')!;
  const form = panel.querySelector<HTMLFormElement>('#auth-form')!;
  const message = panel.querySelector<HTMLElement>('#auth-message')!;
  const name = form.querySelector<HTMLInputElement>('[name=name]')!;
  const password = form.querySelector<HTMLInputElement>('[name=password]')!;
  const login = form.querySelector<HTMLButtonElement>('#login')!;
  const loginTab = panel.querySelector<HTMLButtonElement>('#login-tab')!;
  const registerTab = panel.querySelector<HTMLButtonElement>('#register-tab')!;
  let signedIn: boolean | undefined;
  let busy = false;

  function mode(register: boolean) {
    loginTab.setAttribute('aria-pressed', String(!register));
    registerTab.setAttribute('aria-pressed', String(register));
    name.disabled = !register;
    name.required = register;
    name.closest('label')!.hidden = !register;
    password.autocomplete = register ? 'new-password' : 'current-password';
    password.value = '';
    login.textContent = register ? 'Зарегистрироваться' : 'Войти';
    message.textContent = '';
  }

  function reset() {
    form.reset();
    if (!busy) mode(false);
    if (signedIn !== undefined) status.textContent = '';
  }

  if (!client) {
    status.textContent = 'Вход недоступен. Проверьте подключение к Supabase.';
    return reset;
  }
  const auth = client.auth;
  auth.onAuthStateChange((_, session) => {
    const next = !!session;
    if (signedIn === next) return;
    const initial = signedIn === undefined;
    signedIn = next;
    access.hidden = next;
    logout.hidden = !next;
    panel.querySelector<HTMLButtonElement>('#my-events')!.hidden = !next;
    panel.querySelector<HTMLButtonElement>('#favorite-events')!.hidden = !next;
    panel.querySelector<HTMLButtonElement>('#my-subscriptions')!.hidden = !next;
    reset();
    if (!initial) close();
  });

  loginTab.onclick = () => mode(false);
  registerTab.onclick = () => mode(true);

  function setBusy(value: boolean) {
    busy = value;
    login.disabled = loginTab.disabled = registerTab.disabled = logout.disabled = value;
    form.querySelectorAll('input').forEach(input => { input.readOnly = value; });
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || signedIn !== false) return;
    const register = name.required;
    if (register && !/^[A-Za-zА-Яа-яЁё0-9._-]+$/.test(name.value)) {
      message.textContent = 'Проверьте имя. Введите его без @ и пробелов.';
      return;
    }
    const credentials = { email: String(new FormData(form).get('email')).trim(), password: password.value };
    setBusy(true);
    message.textContent = 'Подождите…';
    try {
      const { data, error } = register
        ? await auth.signUp({ ...credentials, options: { emailRedirectTo: window.location.origin + window.location.pathname + window.location.search, data: { name: name.value } } })
        : await auth.signInWithPassword(credentials);
      if (error) {
        message.textContent = error.code === 'invalid_credentials' ? 'Неверный email или пароль.' : error.message;
      } else if (register && !data.session) {
        mode(false);
        message.textContent = 'Подтвердите регистрацию по ссылке из письма, затем войдите.';
      }
    } catch {
      message.textContent = 'Не удалось подключиться. Попробуйте ещё раз.';
    } finally {
      setBusy(false);
      if (panel.hidden || signedIn) reset();
    }
  };

  logout.onclick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await auth.signOut({ scope: 'local' });
      if (error) throw error;
    } catch {
      status.textContent = 'Не удалось выйти. Попробуйте ещё раз.';
    } finally {
      setBusy(false);
    }
  };
  return reset;
}
