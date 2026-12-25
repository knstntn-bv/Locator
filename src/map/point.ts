import type { Map, LngLat } from 'maplibre-gl';
import { icon } from '../ui';
import { client } from '../events';
import type { setupOwnEvents } from '../own-events';

export function setupPoint(map: Map, createAt: ReturnType<typeof setupOwnEvents>, prepare: () => void) {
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
    if (active) prepare();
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
  function pick(point: LngLat) {
    if (pointHint.hidden) return false;
    pickPoint(false);
    void createAt(point);
    return true;
  }
  map.on('click', e => { pick(e.lngLat.wrap()); });
  let epoch = 0;
  function changeSession(signedIn: boolean) {
    const current = ++epoch;
    pickPoint(false);
    pointControl.hidden = true;
    if (signedIn) setTimeout(async () => {
      const { data, error } = await client!.rpc('current_user_role');
      if (current === epoch && !error && data && data !== 'read-only') pointControl.hidden = false;
    }, 0);
  }
  return { pick, changeSession };
}
