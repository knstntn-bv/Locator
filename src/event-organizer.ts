import { client, type Event } from './events';
import { avatar, el } from './social-ui';
import { icon } from './ui';
import type { setupSubscriptions } from './subscriptions';

export function appendOrganizer(
  root: HTMLElement, event: Event, subscriptions: Pick<ReturnType<typeof setupSubscriptions>, 'button'>,
  openProfile: (name: string) => void
) {
  const showSubscription = event.event_kind === 'personal';
  if (!event.organizer_id || !client) return;
  const row = document.createElement('div'); row.className = 'event-organizer';
  if (!showSubscription) row.classList.add('event-organizer-preview');
  const name = document.createElement('button'); name.type = 'button'; name.className = 'organizer-name';
  const label = el('span', '', 'Загрузка имени…');
  const placeholder = icon('person');
  name.append(placeholder, label);
  row.append(name);
  if (showSubscription) row.append(subscriptions.button(event.organizer_id));
  root.append(row);
  void client.rpc('event_organizer_name', { event_id: event.id }).then(({ data, error }) => {
    label.textContent = error ? 'Не удалось загрузить имя' : data ? `@${data}` : 'Имя не указано';
    if (data && !error) {
      placeholder.replaceWith(avatar(data));
      name.title = 'Открыть профиль @' + data;
      name.onclick = () => openProfile(data);
    } else name.disabled = true;
  });
}
