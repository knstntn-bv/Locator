import { openAuth } from './auth';
import { client } from './events';
import { showToast } from './toast';

export function setupSubscriptions(changed: () => void) {
  const ids = new Set<string>();
  const busy = new Set<string>();
  const filter = document.querySelector<HTMLInputElement>('#subscriptions-only')!;
  let profileId: string | null = null;
  let ready = false;
  let version = 0;
  let account: string | null | undefined;

  function render() {
    filter.disabled = !ready || !profileId;
    filter.title = profileId ? '' : 'Войдите, чтобы включить фильтр подписок';
    document.querySelectorAll<HTMLButtonElement>('[data-subscribe]').forEach(button => {
      const id = button.dataset.subscribe!;
      button.textContent = ids.has(id) ? 'Отписаться' : 'Подписаться';
      button.setAttribute('aria-pressed', String(ids.has(id)));
      button.disabled = !ready || busy.has(id) || id === profileId;
      if (id === profileId) { button.textContent = 'Это вы'; button.title = 'Нельзя подписаться на себя'; }
    });
  }

  async function setSubscription(id: string, subscribed: boolean): Promise<boolean> {
    if (!client || !ready || !profileId || busy.has(id)) return false;
    const current = version;
    busy.add(id); render();
    try {
      const result = subscribed
        ? await client.from('user_subscriptions').upsert({ publisher_id: id }, { onConflict: 'subscriber_id,publisher_id', ignoreDuplicates: true })
        : await client.from('user_subscriptions').delete().eq('publisher_id', id);
      if (result.error) throw result.error;
      if (current !== version) return false;
      if (subscribed) ids.add(id); else ids.delete(id);
      render(); if (filter.checked) changed();
      return true;
    } catch {
      if (current === version) showToast('Не удалось изменить подписку. Попробуйте ещё раз.', { type: 'error' });
      return false;
    } finally { if (current === version) { busy.delete(id); render(); } }
  }

  async function sync() {
    const current = ++version;
    ready = false; profileId = null; ids.clear(); busy.clear(); render(); if (filter.checked) changed();
    if (!client) return;
    try {
      const { data: { session }, error } = await client.auth.getSession();
      if (error) throw error;
      if (!session) {
        if (current !== version) return;
        ready = true; filter.checked = false; render(); if (filter.checked) changed(); return;
      }
      const profile = await client.rpc('current_user_id');
      if (profile.error || !profile.data) throw profile.error ?? new Error('Профиль не найден');
      const following = new Set<string>();
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client.from('user_subscriptions').select('publisher_id').order('publisher_id').range(offset, offset + 499);
        if (error) throw error;
        if (current !== version) return;
        data.forEach(row => following.add(row.publisher_id));
        if (data.length < 500) break;
      }
      if (current !== version) return;
      profileId = profile.data;
      following.forEach(id => ids.add(id)); ready = true; render(); if (filter.checked) changed();
    } catch {
      if (current === version) showToast('Не удалось загрузить подписки. Обновите страницу.', { type: 'error' });
    }
  }

  function openLogin() { openAuth('Войдите в аккаунт, чтобы подписаться.'); }

  filter.addEventListener('change', changed);
  client?.auth.onAuthStateChange((_, session) => {
    const next = session?.user.id ?? null;
    if (next === account) return;
    account = next; ++version;
    profileId = null; ready = false; ids.clear(); busy.clear(); filter.checked = false; render();
    setTimeout(() => { void sync(); }, 0);
  });
  render();
  return {
    ids, setSubscription, sync,
    onlySubscriptions: () => filter.checked,
    button(id: string) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'subscribe-button'; button.dataset.subscribe = id;
      button.addEventListener('click', event => { event.stopPropagation(); if (!profileId) openLogin(); else void setSubscription(id, !ids.has(id)); });
      // Initial render also works before the element has been attached to the document.
      button.textContent = ids.has(id) ? 'Отписаться' : 'Подписаться';
      button.disabled = !ready || busy.has(id) || id === profileId;
      if (id === profileId) button.textContent = 'Это вы';
      button.setAttribute('aria-pressed', String(ids.has(id)));
      return button;
    },
  };
}
