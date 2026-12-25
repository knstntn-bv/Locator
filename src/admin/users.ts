import type { AdminSession } from './session';
import { formatUserName, type Directory } from './fields';
import { createActions } from './actions';
import { readAdminUsers } from '../data/event-pages';

export function setupUsers(session: AdminSession, changed: (profiles: Directory['profiles']) => void) {
  const { client, signal, currentProfileId, checkAccess } = session;
  const usersMessage = document.querySelector<HTMLElement>('#users-message')!;
  const userRows = document.querySelector<HTMLElement>('#user-rows')!;
  const refreshUsers = document.querySelector<HTMLButtonElement>('#refresh-users')!;
  const actions = createActions(session, usersMessage);
  actions.register(busy => { refreshUsers.disabled = busy; });
  signal.addEventListener('abort', () => userRows.replaceChildren(), { once: true });

  function loadUsers() {
    return actions.run(async () => {
      usersMessage.textContent = 'Загрузка…';
      userRows.replaceChildren();
      const data = await readAdminUsers(client, signal).catch(error => {
        throw new Error(`Не удалось загрузить пользователей: ${error.message}`);
      });
      if (signal.aborted) return;
      changed(data);
      for (const user of data) {
        const row = document.createElement('tr');
        for (const value of [formatUserName(user.name), user.email ?? '—', user.id, new Date(user.created_at).toLocaleString('ru-RU')]) {
          const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
        }
        const roleCell = document.createElement('td');
        const select = document.createElement('select'); select.setAttribute('aria-label', `Роль: ${user.email ?? user.id}`);
        for (const role of ['user', 'admin', 'curator', 'read-only']) { const option = document.createElement('option'); option.value = option.textContent = role; select.append(option); }
        select.value = user.role; roleCell.append(select); row.append(roleCell);
        const action = document.createElement('td');
        const save = document.createElement('button'); save.textContent = 'Сохранить'; save.disabled = true;
        select.addEventListener('change', () => { save.disabled = select.value === user.role; });
        save.addEventListener('click', () => {
          if (actions.busy) return;
          const self = currentProfileId === user.id;
          if (self && select.value !== 'admin' && !window.confirm('Снять у себя роль администратора? Доступ к админке будет закрыт.')) return;
          void actions.run(async () => {
            const enabled = userRows.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button:enabled,select:enabled');
            enabled.forEach(control => { control.disabled = true; });
            usersMessage.textContent = 'Сохранение…';
            try {
              const { error } = await client.rpc('admin_set_user_role', { target_id: user.id, new_role: select.value });
              if (signal.aborted) return;
              if (error) throw new Error(`Не удалось изменить роль: ${error.message}`);
              user.role = select.value;
              usersMessage.textContent = 'Роль сохранена.';
              if (self && user.role !== 'admin') { userRows.replaceChildren(); await checkAccess(); }
            } finally {
              if (!signal.aborted) {
                enabled.forEach(control => { control.disabled = false; });
                save.disabled = select.value === user.role;
              }
            }
          });
        });
        action.append(save); row.append(action); userRows.append(row);
      }
      usersMessage.textContent = `Пользователей: ${data.length}.`;
    });
  }
  refreshUsers.addEventListener('click', loadUsers, { signal });
  return loadUsers;
}
