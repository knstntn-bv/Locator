import type { Event } from '../events';
import type { FeatureCollection, Point } from 'geojson';

export function mapMode(parameter: string | null, configured?: string) {
  for (const value of [parameter, configured]) {
    if (value === 'dom' || value === 'layers' || value === 'clusters') return value;
  }
  return 'clusters';
}

export function indexEvents(rows: Event[], include: (event: Event) => boolean) {
  const events = new Map<string, Event>();
  for (const event of rows) if (include(event)) events.set(event.id, event);
  return events;
}

export function points(events: Iterable<Event>, revision: number, image: (event:Event)=>string,
  category?: (event:Event)=>number): FeatureCollection<Point> {
  return { type: 'FeatureCollection', features: Array.from(events, event => ({
    type: 'Feature', id: event.id,
    geometry: { type: 'Point', coordinates: [event.longitude, event.latitude] },
    properties: { key: event.id, pin: image(event), revision, ...(category && {category:category(event)}) }
  })) };
}

export function nearestLongitude(lng:number, center:number) {
  return lng + 360 * Math.round((center-lng)/360);
}

export function orderedEvents(rows: Iterable<Event>) {
  return Array.from(rows).sort((a,b) => a.start_date.localeCompare(b.start_date)
    || (a.starts_at ?? '').localeCompare(b.starts_at ?? '') || a.title.localeCompare(b.title,'ru')
    || a.id.localeCompare(b.id));
}

export function revisionGuard() {
  let revision = 0;
  return {
    invalidate() { revision++; },
    capture() {
      const current = revision;
      return () => revision === current;
    }
  };
}
