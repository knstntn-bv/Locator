import { client } from './events';
import { icon } from './ui';

export function setupProfile(close: () => void) {
  const panel = document.querySelector<HTMLElement>('#profile-panel')!;
  const status = panel.querySelector<HTMLElement>('#profile-status')!;
  const heading = panel.querySelector<HTMLElement>('#profile-heading')!;
  const logout = panel.querySelector<HTMLButtonElement>('#logout')!;
  const trigger = document.querySelector<HTMLButtonElement>('#profile-toggle')!;
  for (const [id, symbol] of [['my-events', 'calendar'], ['favorite-events', 'star'], ['my-subscriptions', 'person'], ['logout', 'logout']] as const) {
    panel.querySelector('#' + id)!.prepend(icon(symbol));
  }
  const reset = () => { if (client) status.textContent = ''; };
  if (!client) { trigger.dataset.signedIn = 'false'; return reset; }
  let previous: boolean | undefined;
  let account: string | null | undefined;
  let profileVersion = 0;
  client.auth.onAuthStateChange((_, session) => {
    const signedIn = !!session; trigger.dataset.signedIn = String(signedIn);
    for (const id of ['my-events', 'favorite-events', 'my-subscriptions', 'logout']) panel.querySelector<HTMLElement>('#' + id)!.hidden = !signedIn;
    status.textContent = '';
    if (previous !== undefined && previous !== signedIn) close();
    previous = signedIn;
    const nextAccount = session?.user.id ?? null;
    if (account === nextAccount) return;
    account = nextAccount;
    const version = ++profileVersion;
    heading.textContent = 'Профиль';
    // Supabase queries must run outside its synchronous auth callback.
    if (nextAccount) setTimeout(async () => {
      if (version !== profileVersion) return;
      try {
        const { data, error } = await client!.from('users').select('name').eq('auth_user_id', nextAccount).maybeSingle();
        if (version !== profileVersion) return;
        if (error) throw error;
        if (data?.name) heading.textContent = `@${data.name}`;
      } catch {
        if (version === profileVersion) status.textContent = 'Не удалось загрузить имя пользователя.';
      }
    }, 0);
  });
  logout.onclick = async () => {
    logout.disabled = true;
    try { const { error } = await client!.auth.signOut({ scope: 'local' }); if (error) throw error; close(); }
    catch { status.textContent = 'Не удалось выйти. Попробуйте ещё раз.'; }
    finally { logout.disabled = false; }
  };
  return reset;
}
