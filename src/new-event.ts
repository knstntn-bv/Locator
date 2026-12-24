import lookup from '@photostructure/tz-lookup';

export type EventPoint = { lat: number; lng: number };

export function localDay(timeZone: string, now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone }).format(now);
}

export function prepareNewEvent(form: HTMLFormElement, fields: HTMLElement, point?: EventPoint) {
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const zone = form.elements.namedItem('timezone') as HTMLSelectElement;
  const lat = input('latitude'), lng = input('longitude');
  const start = input('start_date'), end = input('end_date');
  const picker = fields.querySelector<HTMLButtonElement>('.location-picker-button')!;
  const place = document.createElement('small');
  place.className = 'event-point editor-wide';
  const extra = document.createElement('details');
  extra.className = 'event-extra editor-wide';
  const summary = document.createElement('summary');
  summary.textContent = 'Время, чат и другие детали';
  const grid = document.createElement('div');
  extra.append(summary, grid);
  const label = (name: string) => input(name).closest('label')!;
  grid.append(label('start_time'), label('end_time'), label('timezone'), label('description'),
    label('location_name'), label('address'), fields.querySelector('.geocoding-panel')!,
    label('latitude'), label('longitude'), label('chat_url'), label('cost'), label('website_url'), label('registration_url'));
  const category = label('category_id');
  category.classList.add('editor-wide');
  fields.replaceChildren(label('title'), picker, place, label('start_date'), label('end_date'),
    fields.querySelector('.event-audience')!, category, extra);
  extra.addEventListener('invalid', () => { extra.open = true; }, true);

  if (point) {
    lat.value = point.lat.toFixed(6);
    lng.value = point.lng.toFixed(6);
  }
  let customZone = false, customDay = false, customEnd = false;
  function syncDay() {
    if (!customDay) {
      try { start.value = zone.value ? localDay(zone.value) : ''; }
      catch (error) {
        if (!(error instanceof RangeError)) throw error;
        // An older browser may not know a newly introduced IANA zone.
        zone.value = '';
        start.value = '';
        extra.open = true;
      }
    }
    if (!customEnd) end.value = start.value;
  }
  function syncPoint() {
    const valid = lat.value && lng.value && lat.validity.valid && lng.validity.valid;
    picker.textContent = valid ? 'Изменить точку на карте' : 'Указать на карте';
    if (!customZone) {
      const value = valid ? lookup(lat.valueAsNumber, lng.valueAsNumber) : '';
      // The browser's list can omit aliases and fixed-offset zones.
      if (value && !Array.from(zone.options).some(option => option.value === value)) {
        zone.add(new Option(value, value));
      }
      zone.value = value;
    }
    syncDay();
    place.hidden = !valid;
    place.textContent = valid ? [lat.value + ', ' + lng.value, zone.value].filter(Boolean).join(' · ') : '';
  }
  for (const field of [lat, lng]) field.addEventListener('input', syncPoint);
  zone.addEventListener('change', () => { customZone = !!zone.value; syncPoint(); });
  start.addEventListener('input', () => { customDay = true; syncDay(); });
  end.addEventListener('input', () => { customEnd = end.value !== start.value; });
  syncPoint();
}
