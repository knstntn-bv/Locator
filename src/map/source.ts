import { loadEvents, type Event } from '../events';
import type { dateBounds } from '../dates';
import { readSharedEvent } from './links';

export function setupSource(hooks: {
  bounds(): ReturnType<typeof dateBounds>; friendsOnly(): boolean;
  clear(): void; render(events: Event[]): void; status(message: string): void;
  open(result: Awaited<ReturnType<typeof readSharedEvent>>): void;
}) {
  let loadedEvents: Event[] | undefined;
  let request: AbortController | undefined;
  let version = 0;

  function invalidate() {
    ++version;
    request?.abort();
    loadedEvents = undefined;
    hooks.clear();
    hooks.status('');
  }
  function render() {
    if (loadedEvents) hooks.render(loadedEvents);
  }
  async function refresh(openLink = true) {
    invalidate();
    const current = version;
    request = new AbortController();
    const { signal } = request;
    try {
      const bounds = hooks.bounds();
      const friends = hooks.friendsOnly();
      hooks.status('Загружаем события…');
      const events = await loadEvents(bounds.from, bounds.until, signal, friends);
      if (current !== version) return;
      const result = openLink ? await readSharedEvent(signal) : undefined;
      if (current !== version) return;
      const shared = result?.status === 'available' ? result.event : undefined;
      loadedEvents = shared && !friends ? [...events.filter(event => event.id !== shared.id), shared] : events;
      render();
      if (result) hooks.open(result);
    } catch (error) {
      if (current === version) hooks.status((error as Error).message);
    }
  }
  function changeSession(ready: boolean, openLink: boolean) {
    invalidate();
    const current = version;
    if (ready) setTimeout(() => { if (version === current) void refresh(openLink); }, 0);
  }
  return { refresh, render, changeSession };
}
