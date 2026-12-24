import { addressToFill, type AddressComponents } from './geocoding-address';
export interface GeocodingResult extends AddressComponents { lat: number; lon: number; formatted: string }
export async function geocode(text: string, apiKey: string, signal?: AbortSignal): Promise<GeocodingResult[]> {
  const url = new URL('https://api.geoapify.com/v1/geocode/search');
  url.search = new URLSearchParams({ text, apiKey, format: 'json', limit: '5', lang: 'ru' }).toString();
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Geoapify: ошибка запроса (${response.status}).`);
  const data = await response.json();
  if (!Array.isArray(data.results)) throw new Error('Geoapify вернул некорректный ответ.');
  return data.results.filter((item: GeocodingResult) => typeof item.lat === 'number' && Number.isFinite(item.lat) && Math.abs(item.lat) <= 90 && typeof item.lon === 'number' && Number.isFinite(item.lon) && Math.abs(item.lon) <= 180 && typeof item.formatted === 'string');
}

export function attachGeocoding(form: HTMLFormElement, container: HTMLElement, dialog: HTMLDialogElement) {
  const apiKey = import.meta.env.VITE_GEOAPIFY_API_KEY;
  const panel = document.createElement('div'); panel.className = 'geocoding-panel';
  const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Определить координаты';
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  const results = document.createElement('div'); results.className = 'geocoding-results';
  const credit = document.createElement('a'); credit.href = 'https://www.geoapify.com/'; credit.target = '_blank'; credit.rel = 'noopener noreferrer'; credit.textContent = 'Powered by Geoapify';
  panel.append(button, status, results, credit); container.append(panel);
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  let request: AbortController | undefined;
  const reset = () => { request?.abort(); request = undefined; results.replaceChildren(); status.textContent = ''; button.disabled = !apiKey; };
  field('address').addEventListener('input', reset);
  field('location_name').addEventListener('input', reset);
  dialog.addEventListener('close', reset, { once: true });
  button.disabled = !apiKey;
  if (!apiKey) status.textContent = 'Для поиска координат настройте ключ Geoapify.';
  button.addEventListener('click', async () => {
    const emptyAddressBeforeSearch = !field('address').value.trim();
    const text = [field('location_name').value.trim(), field('address').value.trim()].filter(Boolean).join(', ');
    if (!text) { status.textContent = 'Введите адрес или название локации. Для точного поиска укажите город.'; return; }
    reset(); const current = new AbortController(); request = current;
    button.disabled = true; status.textContent = 'Ищем место…';
    const timeout = setTimeout(() => current.abort(), 15000);
    try {
      const found = await geocode(text, apiKey, current.signal);
      if (request !== current || !dialog.open) return;
      status.textContent = found.length ? 'Выберите подходящее место — координаты будут подставлены в форму.' : 'Место не найдено. Уточните адрес или добавьте город.';
      for (const place of found) {
        const choice = document.createElement('button'); choice.type = 'button';
        choice.textContent = `${place.formatted} (${place.lat}, ${place.lon})`;
        choice.addEventListener('click', () => {
          field('latitude').value = String(place.lat); field('longitude').value = String(place.lon);
          const address = addressToFill(field('address').value, emptyAddressBeforeSearch, place);
          if (address) field('address').value = address;
          field('latitude').dispatchEvent(new Event('input', { bubbles: true }));
          status.textContent = `${address ? 'Адрес заполнен. ' : ''}Координаты выбраны: ${place.formatted}. Сохраните событие, чтобы записать их в БД.`;
        });
        results.append(choice);
      }
    } catch (error) {
      if (request === current && dialog.open) status.textContent = current.signal.aborted ? 'Время ожидания истекло. Повторите поиск.' : error instanceof TypeError ? 'Не удалось связаться с Geoapify. Проверьте подключение.' : (error as Error).message;
    } finally { clearTimeout(timeout); if (request === current) { button.disabled = false; } }
  });
}
