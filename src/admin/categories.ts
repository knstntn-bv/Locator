import type { AdminSession } from './session';
import { createActions } from './actions';
import { DEFAULT_CATEGORY_ID } from '../events-import';
import type { Category } from '../events';
import { readCategories } from '../data/event-pages';

export function setupCategories(session: AdminSession, changed: (categories: Category[]) => void) {
  const { client, signal } = session;
  const categoriesPanel = document.querySelector<HTMLElement>('#categories-panel')!;
  const categoriesMessage = document.querySelector<HTMLElement>('#categories-message')!;
  const categoryForm = document.querySelector<HTMLFormElement>('#category-form')!;
  const categoryRows = document.querySelector<HTMLElement>('#category-rows')!;
  const actions = createActions(session, categoriesMessage);
  actions.register(busy => {
    categoriesPanel.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button')
      .forEach(control => { control.disabled = busy; });
  });
  signal.addEventListener('abort', () => {
    categoryForm.reset();
    categoryRows.replaceChildren();
  }, { once: true });

  async function loadCategories() {
    const data = await readCategories(client, signal);
    if (signal.aborted) return;
    changed(data);
    categoryRows.replaceChildren();
    for (const category of data) {
      const row = document.createElement('tr');
      for (const value of [category.name, category.id]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
      const cell = document.createElement('td');
      if (category.id === DEFAULT_CATEGORY_ID) cell.textContent = 'По умолчанию';
      else {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Удалить';
        button.setAttribute('aria-label', `Удалить категорию: ${category.name}`);
        button.addEventListener('click', () => {
          if (actions.busy || !window.confirm(`Удалить категорию «${category.name}»? У всех её событий будет выбрана категория «Событие».`)) return;
          void categoryAction(async () => {
            const { data, error } = await client.from('categories').delete().eq('id', category.id).select('id');
            if (error) throw new Error(error.message);
            if (!data?.length) throw new Error('Категория не найдена или нет права удаления.');
            if (signal.aborted) return;
            categoriesMessage.textContent = 'Категория удалена, события переведены в «Событие».';
          });
        });
        cell.append(button);
      }
      row.append(cell); categoryRows.append(row);
    }
  }

  function categoryAction(action?: () => Promise<void>) {
    return actions.run(async () => {
      if (!action) {
        categoriesMessage.textContent = '';
        return loadCategories();
      }
      await action();
      if (signal.aborted) return;
      try { await loadCategories(); }
      catch (error) {
        if (!signal.aborted) categoriesMessage.textContent += ` Список не обновлён: ${(error as Error).message}`;
      }
    });
  }

  categoryForm.addEventListener('submit', event => {
    event.preventDefault();
    const input = categoryForm.elements.namedItem('category-name') as HTMLInputElement;
    const name = input.value.trim();
    if (!name) { categoriesMessage.textContent = 'Введите название категории.'; return; }
    void categoryAction(async () => {
      const { error } = await client.from('categories').insert({ name });
      if (error) throw new Error(error.code === '23505' ? 'Категория с таким названием уже существует.' : error.message);
      if (signal.aborted) return;
      input.value = ''; categoriesMessage.textContent = 'Категория добавлена.';
    });
  }, { signal });
  document.querySelector('#refresh-categories')!.addEventListener('click', () => {
    void categoryAction(async () => { categoriesMessage.textContent = 'Список обновлён.'; });
  }, { signal });
  return () => categoryAction();
}
