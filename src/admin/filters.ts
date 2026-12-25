import type { Category } from '../events';
import type { PageFilters } from './page';

export function setupFilters(signal: AbortSignal, changed: (debounce: boolean) => void) {
  const form = document.querySelector<HTMLFormElement>('#event-filters')!;
  const title = form.querySelector<HTMLInputElement>('#filter-title')!;
  const category = form.querySelector<HTMLSelectElement>('#filter-category')!;
  const status = form.querySelector<HTMLSelectElement>('#filter-status')!;
  const from = form.querySelector<HTMLInputElement>('#filter-from')!;
  const until = form.querySelector<HTMLInputElement>('#filter-until')!;
  const note = document.querySelector<HTMLElement>('#period-note')!;

  function values(): PageFilters {
    note.hidden = !from.value && !until.value;
    return {
      title: title.value.trim(), category: category.value,
      status: status.value === 'draft' || status.value === 'published' ? status.value : undefined,
      from: from.value, until: until.value,
    };
  }

  function setCategories(categories: Category[]) {
    const selected = category.value;
    category.replaceChildren(new Option('Все категории', ''));
    for (const item of categories) category.add(new Option(item.name, item.id));
    if (categories.some(item => item.id === selected)) category.value = selected;
    return category.value !== selected;
  }

  title.addEventListener('input', () => changed(true), { signal });
  for (const input of [category, status, from, until]) {
    input.addEventListener('change', () => changed(false), { signal });
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    changed(false);
  }, { signal });
  form.addEventListener('reset', () => queueMicrotask(() => {
    if (!signal.aborted) changed(false);
  }), { signal });
  signal.addEventListener('abort', () => {
    form.reset();
    setCategories([]);
    note.hidden = true;
  }, { once: true });

  return {
    values, setCategories,
    disable(disabled: boolean) {
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input,select,button')
        .forEach(control => { control.disabled = disabled; });
    },
  };
}
