import { setupSubscriptions } from './subscriptions';
import { subscriptionPublisher } from './subscription-events';
import { showToast } from './toast';
import { setupOwnEvents } from './own-events';
import { setupFavoriteList } from './favorite-list';
import { setupFavorites } from './favorites';
import { categoryAppearance, createCategoryMarker } from './category-markers';
import { Map, Marker, Popup, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { dateBounds, dateInputValue } from './dates';
import { formatEventDates, formatEventTime } from './event-dates';
import { client, loadCategories, loadEvents, type Category, type Event } from './events';
import { popupFitBounds, popupPanOffset } from './popup-fit';
import { setupProfile } from './profile';
import { initialLocationView } from './initial-view';

setWorkerUrl(workerUrl);
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const resultCount = document.querySelector<HTMLParagraphElement>('#result-count')!;
const toolbar = document.querySelector<HTMLElement>('.map-toolbar')!;
const datesToggle = document.querySelector<HTMLButtonElement>('#dates-toggle')!;
const categoriesToggle = document.querySelector<HTMLButtonElement>('#categories-toggle')!;
const datesPanel = document.querySelector<HTMLElement>('#dates-panel')!;
const categoriesPanel = document.querySelector<HTMLElement>('#categories-panel')!;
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

function locateOnOpen() {
  if (!navigator.geolocation) return;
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

let popupFitVersion = 0;

function keepPopupInView() {
  const popup = activePopup;
  if (!popup?.isOpen()) return;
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

const profilePanel = document.querySelector<HTMLElement>('#profile-panel')!;
const panels = [
  { button: document.querySelector<HTMLButtonElement>('#profile-toggle')!, panel: profilePanel },
  { button: datesToggle, panel: datesPanel },
  { button: categoriesToggle, panel: categoriesPanel },
];
let openPanel: HTMLElement | undefined;

function setOpenPanel(next?: HTMLElement) {
  if (openPanel === profilePanel && next !== profilePanel) resetProfile();
  openPanel = next;
  for (const { button, panel } of panels) {
    panel.hidden = panel !== next;
    button.setAttribute('aria-expanded', String(panel === next));
  }
  if (next) {
    activePopup?.remove();
    next.focus({ preventScroll: true });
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
    const next = openPanel === panel ? undefined : panel;
    setOpenPanel(next);
    if (!next) button.focus();
    if (next === categoriesPanel) void refreshCategories();
  });
}

document.addEventListener('pointerdown', event => {
  if (!openPanel || !(event.target instanceof Node)) return;
  if (!openPanel.contains(event.target) && !toolbar.contains(event.target)) setOpenPanel();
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
const subscriptions = setupSubscriptions(() => renderMarkers());

function syncCategoryControls() {
  const selected = categories.filter(category => !excludedCategories.has(category.id)).length;
  allCategories.checked = selected === categories.length;
  allCategories.indeterminate = selected > 0 && selected < categories.length;
  categoryList.querySelectorAll<HTMLInputElement>('input').forEach(input => {
    input.checked = !excludedCategories.has(input.value);
  });
  categoriesToggle.classList.toggle('is-filtered', selected < categories.length);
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
      const { color, icon } = categoryAppearance(category.name);
      const symbol = document.createElement('span');
      symbol.style.color = color;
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
setupFavoriteList(showDetails);
setupOwnEvents(() => { void refresh(); });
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
  const name = document.createElement('span'); name.textContent = 'Загрузка имени…';
  row.append(name);
  if (showSubscription) row.append(subscriptions.button(event.organizer_id));
  root.append(row);
  void client.rpc('event_organizer_name', { event_id: event.id }).then(({ data, error }) => {
    // MapLibre keeps popup DOM detached until its marker is opened. Fill it even
    // while detached, otherwise the loading placeholder remains after opening.
    name.textContent = error ? 'Не удалось загрузить имя' : data ? `@${data}` : 'Имя не указано';
    if (data && !error) name.title = `@${data}`;
    if (row.isConnected) keepPopupInView();
  });
}
function showDetails(event: Event) {
  const root = document.createElement('article');
  const close = document.createElement('button');
  close.className = 'details-close';
  close.textContent = 'Закрыть';
  close.addEventListener('click', () => details.close());
  const title = document.createElement('h2');
  title.id = 'event-details-title';
  title.textContent = event.title;
  const dates = document.createElement('p');
  dates.className = 'details-dates';
  dates.textContent = formatEventDates({ ...event, starts_at: null, ends_at: null });
  const time = document.createElement('p');
  time.className = 'details-time';
  time.textContent = formatEventTime(event).replace(/ \([^)]+\)$/, '');
  const place = document.createElement('p');
  if (event.location_name?.trim()) {
    const location = document.createElement('strong');
    location.textContent = event.location_name.trim();
    place.append(location);
  }
  if (event.address?.trim()) {
    const address = document.createElement('span');
    address.textContent = event.address.trim();
    if (place.textContent) place.append(', ');
    place.append(address);
  }
  if (!place.textContent) place.textContent = 'Место определяется';
  const description = document.createElement('p');
  description.textContent = event.description;
  root.append(title);
  if (event.organizer_id) appendOrganizer(root, event, event.event_kind === 'personal');
  root.append(dates);
  if (time.textContent) root.append(time);
  root.append(place, description);
  if (event.cost?.trim()) {
    const cost = document.createElement('p');
    cost.textContent = `Стоимость: ${event.cost.trim()}`;
    root.append(cost);
  }
  for (const [url, icon] of [
    [event.website_url, '🌐'],
    [event.registration_url, '🎟️'],
  ]) {
    if (!url?.trim()) continue;
    let target: URL;
    try { target = new URL(url); } catch { continue; }
    if (!['https:', 'http:'].includes(target.protocol)) continue;
    const row = document.createElement('p');
    const link = document.createElement('a');
    link.href = target.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const symbol = document.createElement('span');
    symbol.textContent = icon!;
    symbol.setAttribute('aria-hidden', 'true');
    link.textContent = url;
    row.append(symbol, ' ', link);
    root.append(row);
  }
  details.replaceChildren(favorites.button(event.id), root, close);
  details.showModal();
}

function popupContent(event: Event) {
  const root = document.createElement('article');
  const title = document.createElement('button');
  title.className = 'popup-title';
  title.textContent = event.title;
  title.addEventListener('click', () => showDetails(event));
  const dates = document.createElement('p');
  dates.textContent = formatEventDates({ ...event, starts_at: null, ends_at: null });
  const time = document.createElement('p');
  time.textContent = formatEventTime(event).replace(/ \([^)]+\)$/, '');
  root.append(favorites.button(event.id), title);
  if (event.organizer_id) appendOrganizer(root, event, false);
  root.append(dates);
  if (time.textContent) root.append(time);
  const place = document.createElement('p');
  place.textContent = [event.location_name?.trim(), event.address?.trim()].filter(Boolean).join(', ') || 'Место определяется';
  if (place.textContent) root.append(place);
  return root;
}

function clearMarkers() {
  activePopup?.remove();
  details.close();
  markers.forEach(marker => marker.remove());
  markers = [];
}

function renderMarkers() {
  if (!loadedEvents) return;
  clearMarkers();
  const events = loadedEvents.filter(event => !excludedCategories.has(event.category_id) && (!subscriptions.onlySubscriptions() || subscriptions.ids.has(subscriptionPublisher(event) ?? '')));
  markers = events.map(event => {
    const popup = new Popup({ closeButton: false, focusAfterOpen: false, offset: { center: [0, -28], bottom: [0, -56], 'bottom-left': [0, -52], 'bottom-right': [0, -52], top: [0, 4], 'top-left': [0, 4], 'top-right': [0, 4], left: [23, -28], right: [-23, -28] }, maxWidth: 'min(300px, calc(100vw - 32px))' })
      .setDOMContent(popupContent(event));
    popup.on('open', () => {
      setOpenPanel();
      activePopup = popup;
      keepPopupInView();
    });
    popup.on('close', () => {
      if (activePopup === popup) activePopup = undefined;
    });
    const marker = new Marker({ element: createCategoryMarker(event.title, event.category?.name), anchor: 'bottom' })
      .setLngLat([event.longitude, event.latitude])
      .setPopup(popup)
      .addTo(map);
    return marker;
  });
  const message = events.length
    ? `Событий: ${events.length}.`
    : loadedEvents.length ? 'Нет событий, соответствующих выбранным фильтрам.' : 'В этом интервале событий нет.';
  resultCount.textContent = message;
  setStatus(message, events.length > 0);
}

async function refresh() {
  const current = ++version;
  request?.abort();
  loadedEvents = undefined;
  clearMarkers();
  resultCount.textContent = '';
  let bounds;
  try { bounds = dateBounds(start.value, end.value); }
  catch (error) { setStatus((error as Error).message); return; }
  request = new AbortController();
  setStatus('Загружаем события…');
  try {
    const events = await loadEvents(bounds.from, bounds.until, request.signal);
    if (current !== version) return;
    loadedEvents = events;
    renderMarkers();
  } catch (error) {
    if (current === version) setStatus((error as Error).message);
  }
}

start.addEventListener('change', refresh);
end.addEventListener('change', refresh);
let mapReady = false;
let mapAccount: string | null | undefined;
client?.auth.onAuthStateChange((_, session) => {
  const next = session?.user.id ?? null;
  if (next === mapAccount) return;
  mapAccount = next;
  // Invalidate in-flight reads and remove private markers before another account can see them.
  ++version;
  request?.abort();
  loadedEvents = undefined;
  clearMarkers();
  resultCount.textContent = '';
  if (mapReady) setTimeout(() => { void refresh(); }, 0);
});
map.on('load', () => { mapReady = true; void refresh(); });
void refreshCategories();
locateOnOpen();
