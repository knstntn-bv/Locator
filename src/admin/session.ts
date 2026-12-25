import { mountAuth } from '../auth';
import { client } from '../events';

export interface AdminSession {
  client: NonNullable<typeof client>;
  currentProfileId: string;
  adminRole: boolean;
  signal: AbortSignal;
  checkAccess: () => Promise<void>;
}

export function startSession(mount: (session: AdminSession) => void) {
  let active: AbortController | undefined;
  const authDialog = document.querySelector<HTMLDialogElement>('#auth-dialog')!;
  mountAuth(authDialog, () => checkAccess());
  const backToMap = document.createElement('a'); backToMap.href = './'; backToMap.textContent = 'На карту'; authDialog.append(backToMap);
  const authForm = document.querySelector<HTMLFormElement>('#auth-form')!;
  const authMessage = document.querySelector<HTMLElement>('#auth-message')!;
  const logout = document.querySelector<HTMLButtonElement>('#logout')!;
  logout.type = 'button';
  const content = document.querySelector<HTMLElement>('#admin-content')!;
  const retryAccess = document.createElement('button');
  retryAccess.type = 'button';
  retryAccess.textContent = 'Проверить доступ';
  retryAccess.hidden = true;
  authForm.after(retryAccess);
  retryAccess.addEventListener('click', () => { void checkAccess(); });
  let authVersion = 0;
  authDialog.addEventListener('cancel', event => event.preventDefault());
  async function checkAccess() {
    const version = ++authVersion;
    reset();
    retryAccess.disabled = true;
    if (!authDialog.open) authDialog.showModal();
    if (!client) { authMessage.textContent = 'Подключите Supabase по инструкции README.'; return; }
    try {
      const { data: { session }, error } = await client.auth.getSession();
      if (error) throw error;
      if (version !== authVersion) return;
      logout.hidden = !session;
      retryAccess.hidden = !session;
      document.querySelector('#account')!.textContent = session?.user.email ?? '';
      if (!session) { authMessage.textContent = 'Войдите или зарегистрируйтесь.'; return; }
      const { data, error: roleError } = await client.from('users').select('id,role').eq('auth_user_id', session.user.id).single();
      if (version !== authVersion) return;
      if (roleError) throw roleError;
      if (!['admin', 'curator'].includes(data.role)) {
        authMessage.textContent = `Ваша роль: ${data.role}. Админка доступна администраторам и кураторам. Если роль уже изменена, нажмите «Проверить доступ».`;
        // Allow signing out from inside the modal.
        authForm.append(logout);
        return;
      }
      document.querySelector('#account')!.after(logout);
      active = new AbortController();
      mount({
        client, currentProfileId: data.id, adminRole: data.role === 'admin',
        signal: active.signal, checkAccess,
      });
      content.hidden = false;
      authDialog.close();
    } catch (error) {
      if (version !== authVersion) return;
      active?.abort();
      authMessage.textContent = `Не удалось проверить доступ: ${(error as Error).message}`;
    } finally {
      if (version === authVersion) retryAccess.disabled = false;
    }
  }
  function reset() {
    active?.abort();
    active = undefined;
    content.hidden = true;
    document.querySelector('#account')!.textContent = '';
    authMessage.textContent = '';
    logout.hidden = retryAccess.hidden = true;
  }
  logout.addEventListener('click', async () => {
    if (!client) return;
    const version = authVersion;
    const { error } = await client.auth.signOut();
    if (version !== authVersion) return;
    if (error) {
      authMessage.textContent = error.message;
      document.querySelector('#message')!.textContent = error.message;
      return;
    }
    await checkAccess();
  });
  // Defer Supabase calls outside the synchronous auth callback.
  client?.auth.onAuthStateChange(event => {
    if (event !== 'SIGNED_OUT' && event !== 'SIGNED_IN') return;
    reset();
    const version = ++authVersion;
    setTimeout(() => { if (version === authVersion) void checkAccess(); }, 0);
  });
  void checkAccess();
}
