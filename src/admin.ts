import './style.css';
import './admin.css';
import { startSession } from './admin/session';
import { createActions } from './admin/actions';
import { setupUsers } from './admin/users';
import { setupCategories } from './admin/categories';
import { setupImport } from './admin/import';
import { setupTable } from './admin/event-table';
import { setupEditor } from './admin/event-editor';
import type { Directory } from './admin/fields';

startSession(session => {
  const { signal, adminRole } = session;
  const directory: Directory = { categories: [], profiles: [] };
  const actions = createActions(session, document.querySelector<HTMLElement>('#message')!);
  const table = setupTable(session, actions, directory, event => openEditor(event));
  const openEditor = setupEditor(session, actions, directory, table.afterWrite);
  document.querySelector('#file')!.closest('section')!.hidden = !adminRole;
  if (adminRole) setupImport(session, actions, table.reloadAfterWrite);

  const tabs = {
    events: () => table.load('События обновлены.'),
    users: adminRole ? setupUsers(session, profiles => { directory.profiles = profiles; }) : null,
    categories: adminRole ? setupCategories(session, table.setCategories) : null,
  };
  const names = ['events', 'users', 'categories'] as const;
  function showTab(tab: typeof names[number]) {
    for (const name of names) {
      document.querySelector<HTMLElement>(`#${name}-panel`)!.hidden = name !== tab;
      document.querySelector(`#${name}-tab`)!.setAttribute('aria-pressed', String(name === tab));
    }
  }
  for (const name of names) {
    const button = document.querySelector<HTMLButtonElement>(`#${name}-tab`)!;
    const load = tabs[name];
    button.hidden = !load;
    if (load) button.addEventListener('click', () => {
      showTab(name);
      void load();
    }, { signal });
  }
  showTab('events');
  void table.load('События загружены.');
});
