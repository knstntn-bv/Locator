import { openAuth } from './auth';
import { showToast } from './toast';
import { client } from './events';

export function setupFavorites() {
  const ids = new Set<string>();
  const busy = new Set<string>();
  let signedIn = false;
  let ready = false;
  let generation = 0;
  const pendingKey = 'eventr.pendingFavorite';
  const star = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m12 2.8 2.85 5.78 6.38.93-4.62 4.5 1.09 6.36L12 17.37l-5.7 3 1.09-6.36-4.62-4.5 6.38-.93Z" /></svg>`;
  function openLogin() { openAuth('Войдите, чтобы сохранить событие в избранном.'); }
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
      if (sessionStorage.getItem(pendingKey) === id) sessionStorage.removeItem(pendingKey);
      render();
    } catch { showToast('Не удалось сохранить звёздочку. Попробуйте ещё раз.', { type: 'error' }); }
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
      }
      ready = true; render();
      const pending = sessionStorage.getItem(pendingKey);
      if (session && pending) await save(pending, true);
    } catch { if (current === generation) { ready = false; showToast('Не удалось загрузить избранное. Обновите страницу.', { type: 'error' }); render(); } }
  }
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
        if (!signedIn) { sessionStorage.setItem(pendingKey, id); openLogin(); }
        else void save(id, !ids.has(id));
      });
      return button;
    },
  };
}
