import { setupSubscriptions } from '../subscriptions';
import { subscriptionPublisher } from '../subscription-events';
import { dateBounds, dateInputValue } from '../dates';
import { setupProfile } from '../profile';
import { openAuth } from '../auth';
import { closeButton, button } from '../ui';
import { categoryAppearance } from '../category-markers';
import { loadCategories, type Category, type Event } from '../events';

export function setupFilters(toolbar:HTMLElement, mobileLayout:MediaQueryList, hooks: {
  closePreview():void; renderPreview():void; renderMarkers():void; refresh(openLink:boolean):void;
}) {
  const { closePreview, renderPreview, renderMarkers, refresh } = hooks;
  const datesToggle = document.querySelector<HTMLButtonElement>('#dates-toggle')!;
  const categoriesToggle = document.querySelector<HTMLButtonElement>('#categories-toggle')!;
  const datesPanel = document.querySelector<HTMLDialogElement>('#dates-panel')!;
  const categoriesPanel = document.querySelector<HTMLDialogElement>('#categories-panel')!;
  const categoryList = document.querySelector<HTMLElement>('#categories-list')!;
  const categoriesStatus = document.querySelector<HTMLParagraphElement>('#categories-status')!;
  const allCategoriesRow = document.querySelector<HTMLLabelElement>('#all-categories-row')!;
  const allCategories = document.querySelector<HTMLInputElement>('#all-categories')!;
  const start = document.querySelector<HTMLInputElement>('#start')!;
  const end = document.querySelector<HTMLInputElement>('#end')!;
  const today = new Date();
  const weekEnd = new Date(today);
  // Seven calendar days including today; time of day does not affect filtering.
  weekEnd.setDate(weekEnd.getDate() + 6);
  start.value = dateInputValue(today);
  end.value = dateInputValue(weekEnd);

  const profilePanel = document.querySelector<HTMLDialogElement>('#profile-panel')!;
  const panels = [
    { button: document.querySelector<HTMLButtonElement>('#profile-toggle')!, panel: profilePanel },
    { button: datesToggle, panel: datesPanel },
    { button: categoriesToggle, panel: categoriesPanel },
  ];
  let openPanel: HTMLDialogElement | undefined;

  function setOpenPanel(next?: HTMLDialogElement) {
    if (openPanel === profilePanel && next !== profilePanel) resetProfile();
    const previous = openPanel;
    openPanel = next;
    for (const { button, panel } of panels) {
      if (panel.open) panel.close();
      panel.hidden = panel !== next;
      button.setAttribute('aria-expanded', String(panel === next));
    }
    if (next) {
      closePreview();
      next.hidden = false;
      if (mobileLayout.matches || document.querySelector('dialog:modal')) next.showModal(); else next.show();
      next.focus({ preventScroll: true });
    } else if (previous) panels.find(({ panel }) => panel === previous)?.button.focus({ preventScroll: true });
  }
  mobileLayout.addEventListener('change', () => { if (openPanel) setOpenPanel(openPanel); renderPreview(); });
  for (const { panel } of panels) {
    if (panel === profilePanel) panel.prepend(closeButton(() => setOpenPanel()));
    panel.addEventListener('cancel', event => { event.preventDefault(); setOpenPanel(); });
    if (panel !== profilePanel) {
      const footer = document.createElement('footer'); footer.className = 'panel-footer';
      const done = button('Готово', () => setOpenPanel(), 'primary-button');
      const hint = document.createElement('small'); hint.textContent = 'Изменения применяются сразу';
      footer.append(done, hint); panel.append(footer);
    }
  }

  const resetProfile = setupProfile(() => {
    if (openPanel === profilePanel) {
      setOpenPanel();
      document.querySelector<HTMLButtonElement>('#profile-toggle')!.focus();
    }
  });

  for (const { button, panel } of panels) {
    button.addEventListener('click', () => {
      if (panel === profilePanel && button.dataset.signedIn !== 'true') { setOpenPanel(); openAuth(); return; }
      const next = openPanel === panel ? undefined : panel;
      setOpenPanel(next);
      if (!next) button.focus();
      if (next === categoriesPanel) void refreshCategories();
    });
  }
  profilePanel.addEventListener('click', event => {
    if ((event.target as Element).closest('#my-events, #favorite-events')) setOpenPanel();
  }, true);

  document.addEventListener('pointerdown', event => {
    if (!openPanel || !(event.target instanceof Node)) return;
    const r = openPanel.getBoundingClientRect();
    const outside = event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
    if (outside && !toolbar.contains(event.target)) setOpenPanel();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !openPanel) return;
    const toggle = panels.find(({ panel }) => panel === openPanel)?.button;
    setOpenPanel();
    toggle?.focus();
  });

  let categories: Category[] = [];
  let categoriesLoading = false;
  let categoriesLoaded = false;
  const excludedCategories = new Set<string>();

  const friendPlans = document.querySelector<HTMLInputElement>('#friend-plans')!;
  const subscriptionsOnly = document.querySelector<HTMLInputElement>('#subscriptions-only')!;
  friendPlans.onchange = () => {
    if (friendPlans.checked) subscriptionsOnly.checked = false;
    syncCategoryControls();
    void refresh(false);
  };
  subscriptionsOnly.addEventListener('change',()=>{
    if (subscriptionsOnly.checked && friendPlans.checked) {
      friendPlans.checked = false;
      void refresh(false);
    }
  });
  const subscriptions = setupSubscriptions(() => { syncCategoryControls(); renderMarkers(); });

  function syncCategoryControls() {
    const selected = categories.filter(category => !excludedCategories.has(category.id)).length;
    allCategories.checked = selected === categories.length;
    allCategories.indeterminate = selected > 0 && selected < categories.length;
    categoryList.querySelectorAll<HTMLInputElement>('input').forEach(input => {
      input.checked = !excludedCategories.has(input.value);
    });
    categoriesToggle.classList.toggle('is-filtered', selected < categories.length || subscriptionsOnly.checked || friendPlans.checked);
  }

  async function refreshCategories() {
    if (categoriesLoading || categoriesLoaded) return;
    categoriesLoading = true;
    categoriesStatus.textContent = 'Загружаем категории…';
    try {
      categories = await loadCategories();
      categoriesLoaded = true;
      categoriesStatus.textContent = categories.length ? '' : 'Категорий пока нет.';
      allCategoriesRow.hidden = categories.length === 0;
      for (const category of categories) {
        const row = document.createElement('label');
        row.className = 'category-option';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = category.id;
        const { icon } = categoryAppearance(category.name);
        const symbol = document.createElement('span');
        symbol.style.color = 'var(--accent)';
        symbol.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>`;
        row.append(input, symbol, category.name);
        input.addEventListener('change', () => {
          if (input.checked) excludedCategories.delete(category.id);
          else excludedCategories.add(category.id);
          syncCategoryControls();
          renderMarkers();
        });
        categoryList.append(row);
      }
      syncCategoryControls();
    } catch (error) {
      categoriesStatus.textContent = (error as Error).message;
    } finally {
      categoriesLoading = false;
    }
  }

  allCategories.addEventListener('change', () => {
    excludedCategories.clear();
    if (!allCategories.checked) {
      categories.forEach(category => excludedCategories.add(category.id));
    }
    syncCategoryControls();
    renderMarkers();
  });

  function datesChanged() { datesToggle.classList.toggle('is-filtered', start.value !== dateInputValue(today) || end.value !== dateInputValue(weekEnd)); void refresh(false); }
  start.addEventListener('change', datesChanged);
  end.addEventListener('change', datesChanged);

  void refreshCategories();
  return {
    subscriptions, friendPlans, syncCategoryControls, setOpenPanel, profilePanel,
    bounds: () => dateBounds(start.value, end.value),
    include: (event: Event) => !excludedCategories.has(event.category_id) && (!subscriptions.onlySubscriptions() || subscriptions.ids.has(subscriptionPublisher(event) ?? ''))
  };
}
