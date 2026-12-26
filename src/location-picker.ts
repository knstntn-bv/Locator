import type { Marker as MapMarker } from 'maplibre-gl';
import { showToast } from './toast';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';

export function attachLocationPicker(form: HTMLFormElement, container: HTMLElement, editor: HTMLDialogElement) {
  const button = document.createElement('button'); button.type = 'button'; button.className = 'location-picker-button'; button.textContent = 'Указать на карте';
  container.append(button);
  button.addEventListener('click', async () => {
    if (button.hasAttribute('aria-busy') || !editor.open) return;
    const active = () => editor.open && !button.disabled && form.contains(button) && button.isConnected;
    button.setAttribute('aria-busy', 'true');
    let library: typeof import('maplibre-gl');
    try {
      library = await import('maplibre-gl');
    } catch {
      if (active()) {
        showToast('Не удалось загрузить карту. Попробуйте ещё раз.', { type: 'error' });
        button.focus();
      }
      return;
    } finally {
      button.removeAttribute('aria-busy');
    }
    if (!active()) return;
    const { Map, Marker, NavigationControl, setWorkerUrl } = library;
    setWorkerUrl(workerUrl);
    const latitude = form.elements.namedItem('latitude') as HTMLInputElement;
    const longitude = form.elements.namedItem('longitude') as HTMLInputElement;
    const valid = latitude.value.trim() !== '' && longitude.value.trim() !== '' && Number.isFinite(Number(latitude.value)) && Math.abs(Number(latitude.value)) <= 90 && Number.isFinite(Number(longitude.value)) && Math.abs(Number(longitude.value)) <= 180;
    let selected: [number, number] | undefined = valid ? [Number(longitude.value), Number(latitude.value)] : undefined;
    const dialog = document.createElement('dialog'); dialog.className = 'location-picker';
    const heading = document.createElement('h2'); heading.id = 'location-picker-title'; heading.textContent = 'Указать координаты на карте'; dialog.setAttribute('aria-labelledby', heading.id);
    const hint = document.createElement('p'); hint.textContent = 'Нажмите на нужное место. Метку можно перетаскивать.';
    const canvas = document.createElement('div'); canvas.className = 'location-picker-map';
    const status = document.createElement('p'); status.setAttribute('role', 'status');
    const actions = document.createElement('div'); actions.className = 'edit-actions';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Отмена';
    const apply = document.createElement('button'); apply.type = 'button'; apply.textContent = 'Использовать координаты'; apply.disabled = !selected;
    actions.append(cancel, apply); dialog.append(heading, hint, canvas, status, actions); document.body.append(dialog); dialog.showModal();
    const map = new Map({ container: canvas, style: 'https://tiles.openfreemap.org/styles/liberty', center: selected ?? [37.6173, 55.7558], zoom: selected ? 15 : 10 });
    map.addControl(new NavigationControl(), 'top-right');
    let marker: MapMarker | undefined;
    const choose = (point: [number, number]) => {
      selected = [((point[0] + 180) % 360 + 360) % 360 - 180, point[1]];
      if (!marker) {
        marker = new Marker({ draggable: true, color: '#176b73' }).setLngLat(selected).addTo(map);
        marker.on('dragend', () => { const position = marker!.getLngLat(); choose([position.lng, position.lat]); });
      } else marker.setLngLat(selected);
      status.textContent = `Широта: ${selected[1].toFixed(6)}, долгота: ${selected[0].toFixed(6)}`; apply.disabled = false;
    };
    if (selected) choose(selected);
    map.on('click', event => choose([event.lngLat.lng, event.lngLat.lat]));
    map.on('error', () => { hint.textContent = 'Не удалось загрузить часть карты. Проверьте подключение к интернету.'; });
    cancel.addEventListener('click', () => dialog.close());
    apply.addEventListener('click', () => {
      if (!selected || !editor.open) return;
      latitude.value = selected[1].toFixed(6); longitude.value = selected[0].toFixed(6);
      latitude.dispatchEvent(new Event('input', { bubbles: true })); dialog.close();
    });
    const closePicker = () => dialog.close(); editor.addEventListener('close', closePicker, { once: true });
    dialog.addEventListener('close', () => { editor.removeEventListener('close', closePicker); map.remove(); dialog.remove(); button.focus(); }, { once: true });
  });
}
