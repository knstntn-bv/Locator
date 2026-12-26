import { indexEvents, type mapMode, nearestLongitude } from './points';
import { setupLayers } from './layers';
import { setupMapList } from './event-list';
import './markers.css';
import { type Map, LngLat, Marker, Popup } from 'maplibre-gl';
import { createCategoryMarker } from '../category-markers';
import { button } from '../ui';
import type { Event } from '../events';
import type { setupFavorites } from '../favorites';
import { showGoingPreview, renderGoingPreview } from '../going';
import { infoRow } from './details';
import { formatEventDates, formatEventTime } from '../event-dates';
import { popupFitBounds, popupPanOffset } from '../popup-fit';

export function setupMarkers(map: Map, mode: ReturnType<typeof mapMode>, toolbar: HTMLElement, mobileLayout: MediaQueryList,
  favorites: ReturnType<typeof setupFavorites>, hooks: {
    signedIn():boolean; showDetails(event: Event):void; setOpenPanel():void;
    pick(point: LngLat):boolean; include(event: Event):boolean; setStatus(message:string, results:boolean):void;
  }) {
  const { showDetails, setOpenPanel, setStatus } = hooks;
  const resultCount = document.querySelector<HTMLParagraphElement>('#result-count')!;
  let markers: Marker[] = [];
  const list = mode === 'dom' ? undefined : setupMapList(event => {
    const point = new LngLat(nearestLongitude(event.longitude,map.getCenter().lng),event.latitude);
    if (hooks.pick(point.wrap())) return;
    map.jumpTo({center:point,zoom:Math.max(map.getZoom(),17)});
    openPreview(event,point,list!.trigger,true);
  },()=>{ closePreview(); setOpenPanel(); });
  const layers = list && setupLayers(map, mode==='clusters', {
    pick:hooks.pick, close:closePreview,
    preview:(event,point)=>openPreview(event,point,list.trigger,false),
    group:(count,read)=>list.open('События рядом',count,read),
  });
  let activePopup: Popup | undefined;
  let selectedPreview: { event: Event; point: LngLat; origin: HTMLElement; popup: Popup; content: HTMLElement } | undefined;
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
    if (selectedPreview) {
      selectedPreview.origin.classList.remove('is-selected');
      layers?.select('');
    }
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
      preview.popup.setDOMContent(preview.content).setLngLat(preview.point).addTo(map);
      previewSize.observe(preview.popup.getElement());
      keepPopupInView();
    }
  }
  function openPreview(event: Event, point: LngLat, origin: HTMLElement, focus:boolean) {
    if (selectedPreview?.event.id === event.id) { closePreview(); return; }
    closePreview(); setOpenPanel();
    const popup = new Popup({ closeOnClick: false, closeButton: false, focusAfterOpen: false, offset: { center: [0, -28], bottom: [0, -56], 'bottom-left': [0, -52], 'bottom-right': [0, -52], top: [0, 4], 'top-left': [0, 4], 'top-right': [0, 4], left: [23, -28], right: [-23, -28] }, maxWidth: 'min(360px, calc(100vw - 32px))' });
    popup.on('close', () => { if (activePopup === popup) closePreview(); });
    const content = popupContent(event);
    selectedPreview = {event,point,origin,popup,content};
    content.classList.add('event-preview');
    origin.classList.add('is-selected');
    layers?.select(event.id);
    document.body.classList.add('has-preview');
    renderPreview();
    if (focus) content.querySelector<HTMLButtonElement>('.popup-title')?.focus({preventScroll:true});
  }
  function background(e: import('maplibre-gl').MapMouseEvent) {
    if (!hooks.pick(e.lngLat.wrap())) closePreview();
  }
  if (!layers) map.on('click',background);
  function escape(event:KeyboardEvent) {
    if (event.key === 'Escape' && selectedPreview && !document.querySelector('dialog[open]')) {
      const {origin} = selectedPreview;
      closePreview();
      origin.focus({preventScroll:true});
    }
  }
  document.addEventListener('keydown',escape);
  map.once('remove',()=>{
    document.removeEventListener('keydown',escape);
    map.off('resize',keepPopupInView);
    map.off('click',background);
    previewRequest?.abort();
    document.body.classList.remove('has-preview');
    previewSize.disconnect();
    mobilePreview.remove();
    list?.remove();
    layers?.remove();
  });
  function resetView() {
    const focus = document.activeElement;
    const restore = focus?.closest('.event-preview,.map-list,.map-list-trigger,.event-marker');
    closePreview();
    if (restore) map.getCanvas().focus({preventScroll:true});
    markers.forEach(marker => marker.remove());
    markers = [];
    resultCount.textContent = '';
  }

  function clearMarkers() {
    resetView();
    list?.reset();
    layers?.clear();
  }

  function renderMarkers(loadedEvents: Event[]) {
    resetView();
    const index = indexEvents(loadedEvents,hooks.include);
    const events = [...index.values()];
    if (layers) {
      list!.reset(index);
      layers.render(index);
    } else {
      markers = events.map(event => {
        const element = createCategoryMarker(event.title, event.category?.name);
        element.tabIndex = 0; element.setAttribute('role', 'button');
        const marker = new Marker({ element, anchor: 'bottom' })
          .setLngLat([event.longitude, event.latitude]).addTo(map);
        element.addEventListener('click', click => {
          click.stopPropagation();
          if (hooks.pick(marker.getLngLat().wrap())) return;
          openPreview(event,marker.getLngLat(),element,click.detail===0 && mobileLayout.matches);
        });
        element.addEventListener('keydown', key => {
          if (key.key === 'Enter' || key.key === ' ') { key.preventDefault(); key.stopPropagation(); element.click(); }
        });
        return marker;
      });
    }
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
