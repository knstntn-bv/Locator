import { type Map, type LngLat, Marker, Popup } from 'maplibre-gl';
import { createCategoryMarker } from '../category-markers';
import { button } from '../ui';
import type { Event } from '../events';
import type { setupFavorites } from '../favorites';
import { showGoingPreview, renderGoingPreview } from '../going';
import { infoRow } from './details';
import { formatEventDates, formatEventTime } from '../event-dates';
import { popupFitBounds, popupPanOffset } from '../popup-fit';

export function setupMarkers(map: Map, toolbar: HTMLElement, mobileLayout: MediaQueryList,
  favorites: ReturnType<typeof setupFavorites>, hooks: {
    signedIn():boolean; showDetails(event: Event):void; setOpenPanel():void;
    pick(point: LngLat):boolean; include(event: Event):boolean; setStatus(message:string, results:boolean):void;
  }) {
  const { showDetails, setOpenPanel, setStatus } = hooks;
  const resultCount = document.querySelector<HTMLParagraphElement>('#result-count')!;
  let markers: Marker[] = [];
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

  let popupFitVersion = 0;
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
  let previewRequest: AbortController | undefined;
  function popupContent(event: Event) {
    const root = document.createElement('article');
    const title = button(event.title, () => showDetails(event), 'popup-title');
    root.append(favorites.button(event.id), title);
    if (hooks.signedIn()) {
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
    resultCount.textContent = '';
  }

  function renderMarkers(loadedEvents: Event[]) {
    clearMarkers();
    const events = loadedEvents.filter(hooks.include);
    markers = events.map(event => {
      const popup = new Popup({ closeButton: false, focusAfterOpen: false, offset: { center: [0, -28], bottom: [0, -56], 'bottom-left': [0, -52], 'bottom-right': [0, -52], top: [0, 4], 'top-left': [0, 4], 'top-right': [0, 4], left: [23, -28], right: [-23, -28] }, maxWidth: 'min(360px, calc(100vw - 32px))' });
      const element = createCategoryMarker(event.title, event.category?.name);
      element.tabIndex = 0; element.setAttribute('role', 'button');
      const marker = new Marker({ element, anchor: 'bottom' })
        .setLngLat([event.longitude, event.latitude]).addTo(map);
      element.addEventListener('click', click => {
        click.stopPropagation();
      if (hooks.pick(marker.getLngLat().wrap())) return;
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
  function summary(id: string, data: Parameters<typeof renderGoingPreview>[1]) {
    if (selectedPreview?.event.id !== id) return;
    previewRequest?.abort();
    renderGoingPreview(selectedPreview.content.querySelector<HTMLElement>('.popup-title')!, data);
    keepPopupInView();
  }
  return { summary, closePreview, renderPreview, renderMarkers, clearMarkers };
}
