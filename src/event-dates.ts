interface EventDates {
  start_date: string;
  end_date: string;
  starts_at: string | null;
  ends_at: string | null;
}

export function formatEventTime(event: Pick<EventDates, 'starts_at' | 'ends_at'>, timeZone?: string): string {
  if (!event.starts_at && !event.ends_at) return '';
  const formatter = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) });
  const from = event.starts_at ? `с ${formatter.format(new Date(event.starts_at))}` : '';
  const to = event.ends_at ? `до ${formatter.format(new Date(event.ends_at))}` : '';
  return `${[from, to].filter(Boolean).join(', ')} (${formatter.resolvedOptions().timeZone})`;
}

export function formatEventDates(event: EventDates, timeZone?: string): string {
  const formatDate = (value: string) => value.split('-').reverse().join('.');
  const start = formatDate(event.start_date);
  const end = formatDate(event.end_date);
  const dates = start === end ? start : `${start} — ${end}`;
  const time = formatEventTime(event, timeZone);
  return time ? `${dates} · ${time}` : dates;
}

// Editable wall time in the event timezone, preserving PostgreSQL microseconds.
export function localClockTime(instant: string | null, timeZone: string): string {
  if (!instant) return '';
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant));
  const part = (type: string) => parts.find(value => value.type === type)!.value;
  const fraction = instant.match(/\.(\d+)/)?.[1];
  return `${part('hour')}:${part('minute')}:${part('second')}${fraction ? `.${fraction}` : ''}`;
}
