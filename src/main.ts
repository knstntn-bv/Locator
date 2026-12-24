import { eventLink, validEventId } from './event-sharing';
import { openAuth, setupAuth } from './auth';
import { icon, closeButton } from './ui';
import { setupSubscriptions } from './subscriptions';
import { subscriptionPublisher } from './subscription-events';
import { showToast } from './toast';
import { setupOwnEvents } from './own-events';
import { setupFavoriteList } from './favorite-list';
import { setupFavorites } from './favorites';
import { categoryAppearance, createCategoryMarker } from './category-markers';
import { Map, Marker, Popup, NavigationControl, GeolocateControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { setupGoing, showGoingPreview, renderGoingPreview } from './going';
import { setupPeople } from './people';
import { dateBounds, dateInputValue } from './dates';
import { formatEventDates, formatEventTime } from './event-dates';
import { client, loadCategories, loadEvents, type Category, type Event } from './events';
import { popupFitBounds, popupPanOffset } from './popup-fit';
import { setupProfile } from './profile';
import { initialLocationView } from './initial-view';

setWorkerUrl(workerUrl);
setupAuth();
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const resultCount = document.querySelector<HTMLParagraphElement>('#result-count')!;
const toolbar = document.querySelector<HTMLElement>('.map-toolbar')!;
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

function setStatus(message: string, hasResults = false) {
  status.textContent = message;
  status.classList.toggle('has-results', hasResults);
}

const map = new Map({
  container: 'map', style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [37.6173, 55.7558], zoom: 11,
});
map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');
map.addControl(new GeolocateControl({ positionOptions: { enableHighAccuracy: true }, fitBoundsOptions: { maxZoom: 15 }, trackUserLocation: false }), 'bottom-right');

function locateOnOpen() {
  if (new URL(location.href).searchParams.has('event') || !navigator.geolocation) return;
  const container = map.getContainer();
  // Don't unexpectedly reset the camera if permission/location arrives after
  // the user has already started interacting with the map.
  const inputEvents = ['pointerdown', 'wheel', 'keydown'];
  let cancelled = false;
  function cleanup() {
    inputEvents.forEach(type => container.removeEventListener(type, cancel, true));
  }
  function cancel() {
    cancelled = true;
    cleanup();
  }
  inputEvents.forEach(type => container.addEventListener(type, cancel, { capture: true, passive: true }));
  try {
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      cleanup();
      if (cancelled) return;
      const view = initialLocationView(coords.longitude, coords.latitude, container.clientWidth, container.clientHeight);
      map.jumpTo(view);
    }, cleanup, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
  } catch {
    // Geolocation may also be blocked by the browser or embedding policy.
    cleanup();
  }
}

map.on('error', () => {
  setStatus('Не удалось загрузить часть карты. Проверьте интернет; события и карта загружаются отдельно.');
});

const favorites = setupFavorites();

let markers: Marker[] = [];
let request: AbortController | undefined;
let version = 0;
let activePopup: Popup | undefined;
let selectedPreview: { event: Event; marker: Marker; popup: Popup; content: HTMLElement } | undefined;
const mobilePreview = document.createElement('section');
mobilePreview.className = 'mobile-event-preview'; mobilePreview.hidden = true;
mobilePreview.setAttribute('aria-label', 'Превью события');
document.body.append(mobilePreview);
const previewSize = new ResizeObserver(entries => {
  const height = entries[0]?.target.getBoundingClientRect().height ?? 0;
  document.documentElement.style.setProperty('--preview-height', `${height}px`);
});

const mobileLayout = window.matchMedia('(max-width: 600px)');
let popupFitVersion = 0;
function fitViewport() {
  document.documentElement.style.setProperty('--viewport-height', `${window.visualViewport?.height ?? window.innerHeight}px`);
  document.documentElement.style.setProperty('--viewport-top', `${window.visualViewport?.offsetTop ?? 0}px`);
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.matches('.user-event-editor input, .user-event-editor textarea, .account-dialog input, .people-search input') && (window.visualViewport?.height ?? innerHeight) < innerHeight * .85) {
    requestAnimationFrame(() => active.scrollIntoView({ block: 'nearest' }));
  }
}
window.visualViewport?.addEventListener('resize', fitViewport);
window.visualViewport?.addEventListener('scroll', fitViewport);
window.addEventListener('resize', fitViewport); fitViewport();

function keepPopupInView() {
  const popup = activePopup;
  if (!popup?.isOpen() || mobileLayout.matches) return;
  const version = ++popupFitVersion;
  // MapLibre chooses the anchor automatically. Pass it the same usable area
  // as our final position check (including space taken by the toolbar).
  const canvas = map.getContainer().getBoundingClientRect();
  const bounds = popupFitBounds(canvas, { width: window.innerWidth, height: window.innerHeight }, toolbar.getBoundingClientRect().bottom);
  popup.setPadding({
    top: bounds.top - canvas.top,
    right: canvas.right - bounds.right,
    bottom: canvas.bottom - bounds.bottom,
    left: bounds.left - canvas.left,
  });

  function fit(attempt = 0) {
    requestAnimationFrame(() => {
      if (popup !== activePopup || !popup?.isOpen() || version !== popupFitVersion) return;
      const offset = popupPanOffset(popup.getElement().getBoundingClientRect(), bounds);
      if (Math.max(...offset.map(Math.abs)) <= 1) return;
      // The automatic anchor can change while the camera moves. Check once
      // the movement is complete, allowing a few small follow-up corrections.
      if (attempt < 3) map.once('moveend', () => fit(attempt + 1));
      map.panBy(offset, { duration: attempt === 0 ? 220 : 0 });
    });
  }

  fit();
}

map.on('resize', keepPopupInView);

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
    const done = document.createElement('button'); done.type = 'button'; done.className = 'primary-button'; done.textContent = 'Готово'; done.onclick = () => setOpenPanel();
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
let loadedEvents: Event[] | undefined;
let shared: Event | undefined;
let sharedCentered = false;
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

const details = document.createElement('dialog');
details.className = 'event-details';
const reloadFavorites = setupFavoriteList(showDetails);
const people = setupPeople(subscriptions, {
  event: event => {
    // A profile may itself have been opened over a different event.
    details.close();
    showDetails(event);
  },
  menu: () => setOpenPanel(profilePanel),
  closeMenu: () => setOpenPanel(),
  changed: () => {
    reloadFavorites();
    if (details.open && details.dataset.eventId && client) {
      const id = details.dataset.eventId;
      const card = details.firstElementChild;
      void client.rpc('shared_event', {event_id: id}).then(({data, error}) => {
        if (!details.open || details.firstElementChild !== card) return;
        if (error || data?.status !== 'available') {
          details.close();
          people?.closeAttendees();
        } else if (going.editing()) going.refresh();
        else showDetails(data.event,true);
      });
    }
    if (mapReady) void refresh(false);
  },
});
const going = setupGoing(details,{
  attendees: event => people?.attendees(event),
  summary(id, data) {
    if (selectedPreview?.event.id !== id) return;
    previewRequest?.abort();
    renderGoingPreview(selectedPreview.content.querySelector<HTMLElement>('.popup-title')!, data);
    keepPopupInView();
  },
  changed() {
    people?.refresh();
    if (friendPlans.checked) void refresh(false);
  },
  resume: showDetails,
});
const createAt = setupOwnEvents(() => { people?.refresh(); void refresh(false); });
const pointControl = document.createElement('div');
pointControl.className = 'maplibregl-ctrl maplibregl-ctrl-group create-at-point';
pointControl.hidden = true;
const choosePoint = document.createElement('button');
const pointHint = document.createElement('span');
pointHint.setAttribute('role','status');
pointHint.textContent = 'Нажмите на карту, чтобы создать событие';
pointControl.append(pointHint, choosePoint);
map.addControl({ onAdd: () => pointControl, onRemove: () => pointControl.remove() }, 'bottom-right');
function pickPoint(active: boolean) {
  if (active) { closePreview(); setOpenPanel(); }
  pointHint.hidden = !active;
  map.getContainer().classList.toggle('choosing-point', active);
  choosePoint.title = active ? 'Отменить выбор точки' : 'Создать событие на карте';
  choosePoint.setAttribute('aria-label', choosePoint.title);
  choosePoint.setAttribute('aria-pressed', String(active));
  choosePoint.replaceChildren(active ? '×' : icon('addEvent'));
}
pickPoint(false);
choosePoint.onclick = () => pickPoint(pointHint.hidden);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pointHint.hidden) pickPoint(false); });
map.on('click', e => {
  if (pointHint.hidden) return;
  pickPoint(false);
  void createAt(e.lngLat.wrap());
});
details.setAttribute('aria-labelledby', 'event-details-title');
document.body.append(details);
details.addEventListener('click', event => {
  if (event.target === details) {
    const rect = details.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) details.close();
  }
});

function appendOrganizer(root: HTMLElement, event: Event, showSubscription = true) {
  if (!event.organizer_id || !client) return;
  const row = document.createElement('div'); row.className = 'event-organizer';
  if (!showSubscription) row.classList.add('event-organizer-preview');
  const name = document.createElement('button'); name.type = 'button'; name.className = 'organizer-name'; name.textContent = 'Загрузка имени…';
  row.append(icon('person'), name);
  if (showSubscription) row.append(subscriptions.button(event.organizer_id));
  root.append(row);
  void client.rpc('event_organizer_name', { event_id: event.id }).then(({ data, error }) => {
    // MapLibre keeps popup DOM detached until its marker is opened. Fill it even
    // while detached, otherwise the loading placeholder remains after opening.
    name.textContent = error ? 'Не удалось загрузить имя' : data ? `@${data}` : 'Имя не указано';
    if (data && !error) {
      name.title = 'Открыть профиль @' + data;
      name.onclick = () => people?.profile(data);
    } else name.disabled = true;
    if (row.isConnected) keepPopupInView();
  });
}
function infoRow(symbol: 'calendar' | 'location', primary: string, secondary = '') {
  const row = document.createElement('div'); row.className = 'event-info';
  const text = document.createElement('div');
  const strong = document.createElement('strong'); strong.textContent = primary; text.append(strong);
  if (secondary) { const small = document.createElement('span'); small.textContent = secondary; text.append(small); }
  row.append(icon(symbol), text); return row;
}
function showDetails(event: Event, revalidate = false) {
  const before = revalidate ? details.querySelector('.dialog-body')?.scrollTop : 0;
  details.dataset.eventId = event.id;
  if (!revalidate) setOpenPanel();
  const header = document.createElement('header'); header.className = 'dialog-header';
  const title = document.createElement('h2'); title.id = 'event-details-title'; title.textContent = event.title;
  title.tabIndex = -1;
  const actions = document.createElement('div'); actions.className = 'header-actions';
  const share = document.createElement('button'); share.type = 'button'; share.className = 'icon-button share-event';
  share.setAttribute('aria-label', 'Поделиться событием'); share.title = 'Поделиться';
  share.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m9 10 6-4M9 14l6 4"/></svg>';
  share.onclick = async () => {
    const url = eventLink(location.href, event.id);
    try {
      if (navigator.share) await navigator.share({ title: event.title, url });
      else { await navigator.clipboard.writeText(url); showToast('Ссылка скопирована.', { type: 'success' }); }
    } catch (error) {
      if ((error as Error).name === 'AbortError') return;
      const input = document.createElement('input'); input.readOnly = true; input.value = url; input.setAttribute('aria-label', 'Ссылка на событие');
      const old = body.querySelector('.share-link'); old?.remove(); input.className = 'share-link'; body.prepend(input); input.focus(); input.select();
      showToast('Скопируйте ссылку из поля.');
    }
  };
  actions.append(share, favorites.button(event.id)); header.append(title, actions);
  const body = document.createElement('article'); body.className = 'dialog-body';
  if (event.category?.name) { const badge = document.createElement('span'); badge.className = 'category-badge'; badge.textContent = event.category.name; body.append(badge); }
  if (event.organizer_id) appendOrganizer(body, event, event.event_kind === 'personal');
  const facts = document.createElement('section'); facts.className = 'event-facts';
  facts.append(infoRow('calendar', formatEventDates({ ...event, starts_at: null, ends_at: null }), formatEventTime(event).replace(/ \([^)]+\)$/, '')),
    infoRow('location', event.location_name?.trim() || (event.address?.trim() ? 'Место проведения' : 'Место определяется'), event.address?.trim() || ''));
  const mark = document.createElement('div');
  const attendees = document.createElement('div');
  body.append(facts,mark);
  if (event.description?.trim()) {
    const heading = document.createElement('h3'); heading.textContent = 'О событии';
    const description = document.createElement('p'); description.className = 'event-description'; description.textContent = event.description;
    body.append(heading, description);
  }
  body.append(attendees);
  if (event.cost?.trim()) {
    const row = document.createElement('div'); row.className = 'cost-row';
    const label = document.createElement('strong'); label.textContent = 'Стоимость';
    const value = document.createElement('span'); value.className = 'category-badge'; value.textContent = event.cost.trim(); row.append(label, value); body.append(row);
  }
  const links = document.createElement('div'); links.className = 'event-links';
  for (const [url, caption] of [[event.website_url, 'Сайт события'], [event.registration_url, 'Регистрация у организатора']]) {
    if (!url?.trim()) continue;
    let target: URL; try { target = new URL(url); } catch { continue; }
    if (!['https:', 'http:'].includes(target.protocol)) continue;
    const link = document.createElement('a'); link.href = target.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
    const text = document.createElement('span'); text.textContent = caption; link.append(icon('external'), text); links.append(link);
  }
  if (links.childElementCount) {
    const hint = document.createElement('small'); hint.textContent = 'Ссылки откроются на внешних сайтах'; links.append(hint); body.append(links);
  }
  const footer = document.createElement('footer'); footer.className = 'dialog-footer';
  const close = document.createElement('button'); close.textContent = 'Закрыть'; close.onclick = () => details.close(); footer.append(close);
  details.replaceChildren(header, body, footer);
  if (!details.open) details.showModal();
  if (before) body.scrollTop = before;
  going.mount(event,mark,attendees);
  if (!revalidate) title.focus({ preventScroll: true });
}
let previewRequest: AbortController | undefined;
function popupContent(event: Event) {
  const root = document.createElement('article');
  const title = document.createElement('button'); title.className = 'popup-title'; title.textContent = event.title;
  title.addEventListener('click', () => showDetails(event));
  root.append(favorites.button(event.id), title);
  if (mapAccount) {
    previewRequest = new AbortController();
    void showGoingPreview(title,event.id,previewRequest.signal,keepPopupInView);
  }
  const dates = formatEventDates({ ...event, starts_at: null, ends_at: null });
  const time = formatEventTime(event).replace(/ \([^)]+\)$/, '');
  root.append(infoRow('calendar', [dates, time].filter(Boolean).join(' · ')),
    infoRow('location', event.location_name?.trim() || 'Место определяется', event.address?.trim() || ''));
  return root;
}

function closePreview() {
  previewRequest?.abort();
  previewRequest = undefined;
  const popup = activePopup; activePopup = undefined;
  popup?.remove();
  selectedPreview?.marker.getElement().classList.remove('is-selected');
  selectedPreview = undefined;
  previewSize.disconnect();
  mobilePreview.hidden = true; mobilePreview.replaceChildren();
  document.body.classList.remove('has-preview');
}
function renderPreview() {
  const preview = selectedPreview;
  if (!preview) return;
  // Detach the desktop popup before moving its shared content to the mobile shell.
  const previous = activePopup; activePopup = undefined; previous?.remove();
  previewSize.disconnect();
  mobilePreview.hidden = true; mobilePreview.replaceChildren();
  if (mobileLayout.matches) {
    mobilePreview.replaceChildren(preview.content); mobilePreview.hidden = false;
    previewSize.observe(mobilePreview);
  } else {
    activePopup = preview.popup;
    preview.popup.setDOMContent(preview.content).setLngLat(preview.marker.getLngLat()).addTo(map);
    previewSize.observe(preview.popup.getElement());
    keepPopupInView();
  }
}
function openPreview(event: Event, marker: Marker, popup: Popup) {
  if (selectedPreview?.event.id === event.id) { closePreview(); return; }
  closePreview(); setOpenPanel();
  selectedPreview = { event, marker, popup, content: popupContent(event) };
  selectedPreview.content.classList.add('event-preview');
  marker.getElement().classList.add('is-selected');
  document.body.classList.add('has-preview');
  renderPreview();
}
map.on('click', () => { if (mobileLayout.matches) closePreview(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && mobileLayout.matches && selectedPreview && !document.querySelector('dialog[open]')) {
    const marker = selectedPreview.marker; closePreview(); marker.getElement().focus();
  }
});
function clearMarkers() {
  closePreview();
  markers.forEach(marker => marker.remove());
  markers = [];
}

function renderMarkers() {
  if (!loadedEvents) return;
  clearMarkers();
  const events = loadedEvents.filter(event => !excludedCategories.has(event.category_id) && (!subscriptions.onlySubscriptions() || subscriptions.ids.has(subscriptionPublisher(event) ?? '')));
  markers = events.map(event => {
    const popup = new Popup({ closeButton: false, focusAfterOpen: false, offset: { center: [0, -28], bottom: [0, -56], 'bottom-left': [0, -52], 'bottom-right': [0, -52], top: [0, 4], 'top-left': [0, 4], 'top-right': [0, 4], left: [23, -28], right: [-23, -28] }, maxWidth: 'min(360px, calc(100vw - 32px))' });
    const element = createCategoryMarker(event.title, event.category?.name);
    element.tabIndex = 0; element.setAttribute('role', 'button');
    const marker = new Marker({ element, anchor: 'bottom' })
      .setLngLat([event.longitude, event.latitude]).addTo(map);
    element.addEventListener('click', click => {
      click.stopPropagation();
      if (!pointHint.hidden) {
        pickPoint(false);
        void createAt(marker.getLngLat().wrap());
        return;
      }
      openPreview(event, marker, popup);
      if (click.detail === 0 && mobileLayout.matches) mobilePreview.querySelector<HTMLButtonElement>('.popup-title')?.focus({ preventScroll: true });
    });
    element.addEventListener('keydown', key => {
      if (key.key === 'Enter' || key.key === ' ') { key.preventDefault(); key.stopPropagation(); element.click(); }
    });
    popup.on('close', () => { if (activePopup === popup) closePreview(); });
    return marker;
  });
  const message = events.length
    ? `Событий: ${events.length}.`
    : loadedEvents.length ? 'Нет событий, соответствующих выбранным фильтрам.' : 'В этом интервале событий нет.';
  resultCount.textContent = message;
  setStatus(message, events.length > 0);
}

async function refresh(openLink = true) {
  const current = ++version;
  request?.abort();
  loadedEvents = undefined; shared = undefined;
  clearMarkers();
  resultCount.textContent = '';
  let bounds;
  try { bounds = dateBounds(start.value, end.value); }
  catch (error) { setStatus((error as Error).message); return; }
  request = new AbortController();
  setStatus('Загружаем события…');
  try {
    const events = await loadEvents(bounds.from, bounds.until, request.signal, friendPlans.checked);
    if (current !== version) return;
    const id = new URL(location.href).searchParams.get('event');
    let result: { status: string; event?: Event } | undefined;
    if (openLink && id !== null) {
      if (validEventId(id) && client) {
        const response = await client.rpc('shared_event', { event_id: id }).abortSignal(request.signal);
        if (response.error) throw new Error('Не удалось открыть ссылку. Проверьте подключение и миграцию 031.');
        result = response.data;
      } else result = { status: 'unavailable' };
    }
    if (current !== version) return;
    shared = result?.status === 'available' ? result.event : undefined;
    loadedEvents = shared && !friendPlans.checked ? [...events.filter(event => event.id !== shared!.id), shared] : events;
    renderMarkers();
    if (!openLink) return;
    if (shared) {
      if (!sharedCentered) { map.jumpTo({ center: [shared.longitude, shared.latitude], zoom: 14 }); sharedCentered = true; }
      showDetails(shared);
    } else if (result) showSharedNotice(result.status === 'private');
  } catch (error) {
    if (current === version) setStatus((error as Error).message);
  }
}

function datesChanged() { datesToggle.classList.toggle('is-filtered', start.value !== dateInputValue(today) || end.value !== dateInputValue(weekEnd)); void refresh(false); }
start.addEventListener('change', datesChanged);
end.addEventListener('change', datesChanged);
let mapReady = false;
let mapAccount: string | null | undefined;
client?.auth.onAuthStateChange((_, session) => {
  const next = session?.user.id ?? null;
  if (next === mapAccount) return;
  mapAccount = next;
  pickPoint(false);
  pointControl.hidden = true;
  if (next) setTimeout(async () => {
    const { data, error } = await client!.rpc('current_user_role');
    if (mapAccount === next && !error && data && data !== 'read-only') pointControl.hidden = false;
  }, 0);
  friendPlans.checked = false;
  friendPlans.disabled = !next;
  syncCategoryControls();
  details.close();
  details.replaceChildren();
  // Invalidate in-flight reads and remove private markers before another account can see them.
  ++version;
  request?.abort();
  loadedEvents = undefined; shared = undefined;
  clearMarkers();
  resultCount.textContent = '';
  const openLink = !going.resuming();
  if (mapReady) setTimeout(() => { void refresh(openLink); }, 0);
});
map.on('load', () => { mapReady = true; void refresh(); });
void refreshCategories();
locateOnOpen();

function showSharedNotice(isPrivate: boolean) {
  const heading = document.createElement('h2'); heading.id = 'shared-notice-title';
  heading.textContent = isPrivate ? 'Это закрытое событие' : 'Событие недоступно';
  const text = document.createElement('p'); text.textContent = 'Но у нас есть ещё много интересного!';
  const button = document.createElement('button'); button.textContent = 'Посмотреть'; button.onclick = () => notice.close();
  notice.replaceChildren(heading, text, button); notice.showModal(); button.focus();
}
const notice = document.createElement('dialog'); notice.className = 'event-details';
notice.setAttribute('aria-labelledby', 'shared-notice-title'); document.body.append(notice);
notice.addEventListener('close', () => {
  const url = new URL(location.href); url.searchParams.delete('event'); history.replaceState(null, '', url);
  shared = undefined; sharedCentered = false;
  map.jumpTo({ center: [37.6173, 55.7558], zoom: 11 });
  locateOnOpen(); void refresh();
});
window.addEventListener('popstate', () => { details.close(); sharedCentered = false; if (mapReady) void refresh(); });
