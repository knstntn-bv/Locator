import { setupFavorites } from './favorites';
import { createCategoryMarker } from './category-markers';
import { Map, Marker, Popup, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { dateBounds, dateInputValue } from './dates';
import { formatEventDates, formatEventTime } from './event-dates';
import { loadEvents, type Event } from './events';

setWorkerUrl(workerUrl);
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const start = document.querySelector<HTMLInputElement>('#start')!;
const end = document.querySelector<HTMLInputElement>('#end')!;
const today = new Date();
const weekEnd = new Date(today);
// Seven calendar days including today; time of day does not affect filtering.
weekEnd.setDate(weekEnd.getDate() + 6);
start.value = dateInputValue(today);
end.value = dateInputValue(weekEnd);

const map = new Map({
  container: 'map', style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [37.6173, 55.7558], zoom: 11,
});
map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');
map.on('error', () => {
  status.textContent = 'Не удалось загрузить часть карты. Проверьте интернет; события и карта загружаются отдельно.';
});

const favorites = setupFavorites();

let markers: Marker[] = [];
let request: AbortController | undefined;
let version = 0;
let activePopup: Popup | undefined;

function keepPopupInView() {
  const popup = activePopup;
  if (!popup?.isOpen()) return;
  // Measure after MapLibre positions the popup and applies its anchor transform.
  requestAnimationFrame(() => {
    if (popup !== activePopup || !popup.isOpen()) return;
    const card = popup.getElement().getBoundingClientRect();
    const canvas = map.getContainer().getBoundingClientRect();
    const left = Math.max(0, canvas.left) + 12;
    const right = Math.min(window.innerWidth, canvas.right) - 12;
    const offset = card.left < left ? card.left - left : card.right > right ? card.right - right : 0;
    if (Math.abs(offset) > 1) {
      map.panBy([offset, 0], { duration: 220 });
    }
  });
}

map.on('resize', keepPopupInView);

const details = document.createElement('dialog');
details.className = 'event-details';
details.setAttribute('aria-labelledby', 'event-details-title');
document.body.append(details);
details.addEventListener('click', event => {
  if (event.target === details) {
    const rect = details.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) details.close();
  }
});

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
  root.append(title, dates);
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
  root.append(favorites.button(event.id), title, dates);
  if (time.textContent) root.append(time);
  const place = document.createElement('p');
  place.textContent = [event.location_name?.trim(), event.address?.trim()].filter(Boolean).join(', ') || 'Место определяется';
  if (place.textContent) root.append(place);
  return root;
}

async function refresh() {
  const current = ++version;
  request?.abort();
  activePopup?.remove();
  details.close();
  markers.forEach(marker => marker.remove());
  markers = [];
  let bounds;
  try { bounds = dateBounds(start.value, end.value); }
  catch (error) { status.textContent = (error as Error).message; return; }
  request = new AbortController();
  status.textContent = 'Загружаем события…';
  try {
    const events = await loadEvents(bounds.from, bounds.until, request.signal);
    if (current !== version) return;
    markers = events.map(event => {
      const popup = new Popup({ closeButton: false, focusAfterOpen: false, offset: { center: [0, -28], bottom: [0, -56], 'bottom-left': [0, -52], 'bottom-right': [0, -52], top: [0, 4], 'top-left': [0, 4], 'top-right': [0, 4], left: [23, -28], right: [-23, -28] }, maxWidth: 'min(300px, calc(100vw - 32px))' })
        .setDOMContent(popupContent(event));
      popup.on('open', () => {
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
    status.textContent = events.length ? `Событий: ${events.length}. Нажмите на метку, чтобы узнать больше.` : 'В этом интервале событий нет.';
  } catch (error) {
    if (current === version) status.textContent = (error as Error).message;
  }
}

start.addEventListener('change', refresh);
end.addEventListener('change', refresh);
map.on('load', refresh);
