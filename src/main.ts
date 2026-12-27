import { setupAuth } from './auth';
import { setupOwnEvents } from './own-events';
import { setupFavoriteList } from './favorite-list';
import { setupFavorites } from './favorites';
import { Map, NavigationControl, GeolocateControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { setupGoing } from './going';
import { setupPeople } from './people';
import { client, type Event } from './events';
import { initialLocationView } from './initial-view';
import { setupFilters } from './map/filters';
import { setupMarkers } from './map/markers';
import { setupDetails } from './map/details';
import { setupLinks } from './map/links';
import { setupSource } from './map/source';
import { mapMode } from './map/points';
import { setupPoint } from './map/point';

setWorkerUrl(workerUrl);
setupAuth();
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const toolbar = document.querySelector<HTMLElement>('.map-toolbar')!;
function setStatus(message: string, hasResults = false) {
  status.textContent = message;
  status.classList.toggle('has-results', hasResults);
}

const mode = mapMode(new URLSearchParams(location.search).get('markers'), import.meta.env.VITE_MAP_MARKERS_MODE);
if (mode === 'dom') toolbar.querySelector('.map-list-trigger')?.remove();
const loading = document.querySelector('#map-loading')!;
const map = new Map({
  ...(mode === 'dom' ? {} : { fadeDuration: 0 }),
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
      if (cancelled || new URL(location.href).searchParams.has('event')) return;
      const view = initialLocationView(coords.longitude, coords.latitude, container.clientWidth, container.clientHeight);
      map.jumpTo(view);
    }, cleanup, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
  } catch {
    // Geolocation may also be blocked by the browser or embedding policy.
    cleanup();
  }
}

map.on('error', ({ error }) => {
  loading.remove();
  if (import.meta.env.DEV) {
    console.error('MapLibre', error);
    if (new URLSearchParams(location.search).has('debugMap')) {
      let output = document.querySelector<HTMLElement>('#map-debug');
      if (!output) {
        output = document.createElement('output');
        output.id = 'map-debug';
        output.style.cssText = 'position:fixed;bottom:1rem;left:2%;width:96%;max-height:35vh;overflow:auto;overflow-wrap:anywhere;white-space:pre-wrap;background:white;color:black;padding:8px;box-sizing:border-box;z-index:9999';
        document.body.append(output);
      }
      const message = String(error?.message || error).replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/g, '$1');
      output.textContent = [message, ...output.textContent.split('\n').filter(line => line && line !== message)].slice(0, 3).join('\n');
    }
  }
  setStatus('Не удалось загрузить часть карты. Проверьте интернет; события и карта загружаются отдельно.');
});

const mobileLayout = window.matchMedia('(max-width: 600px)');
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

let mapReady = false;
let mapAccount: string | null | undefined;
const favorites = setupFavorites();
const details = document.createElement('dialog');
details.className = 'event-details';
const filters = setupFilters(toolbar, mobileLayout, {
  closePreview: () => markers.closePreview(),
  renderPreview: () => markers.renderPreview(),
  renderMarkers: () => source.render(),
  refresh,
});
const { subscriptions, friendPlans, syncCategoryControls, setOpenPanel, profilePanel } = filters;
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
    card.revalidate();
    if (mapReady) void refresh(false);
  },
});
const going = setupGoing(details,{
  attendees: event => people?.attendees(event),
  summary: (id, data) => markers.summary(id, data),
  changed() {
    people?.refresh();
    if (friendPlans.checked || details.dataset.invitation === 'true') void refresh(false);
  },
  resume: showDetails,
});
const createAt = setupOwnEvents(() => { people?.refresh(); void refresh(false); });
const point = setupPoint(map, createAt, () => { markers.closePreview(); setOpenPanel(); });
const card = setupDetails(details, favorites, subscriptions, going, {
  setOpenPanel, profile: name => people?.profile(name), closeAttendees: () => people?.closeAttendees(),
});
function showDetails(event: Event): void { card.showDetails(event); }

const markers = setupMarkers(map, mode, toolbar, mobileLayout, favorites, {
  signedIn: () => !!mapAccount, showDetails, setOpenPanel, pick: point.pick, include: filters.include, setStatus,
});
const links = setupLinks(map, {
  locateOnOpen, showDetails, closeDetails: () => details.close(),
  refresh: () => { if (mapReady) void refresh(); },
});
const source = setupSource({
  bounds: filters.bounds, friendsOnly: () => friendPlans.checked, status: setStatus,
  clear: markers.clearMarkers, render: markers.renderMarkers, open: links.open,
});
function refresh(openLink = true): Promise<void> { return source.refresh(openLink); }

client?.auth.onAuthStateChange((_, session) => {
  const next = session?.user.id ?? null;
  if (next === mapAccount) return;
  mapAccount = next;
  point.changeSession(!!next);
  friendPlans.checked = false;
  friendPlans.disabled = !next;
  syncCategoryControls();
  details.close();
  details.replaceChildren();
  links.reset();
  source.changeSession(mapReady, !going.resuming());
});
toolbar.querySelector('.toolbar-actions')!.removeAttribute('inert');
map.on('load', () => { loading.remove(); mapReady = true; void refresh(); });
locateOnOpen();
