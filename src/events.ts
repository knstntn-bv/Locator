import { createClient } from '@supabase/supabase-js';

export interface Event {
  id: string;
  title: string;
  description: string;
  start_date: string;
  end_date: string;
  timezone: string;
  starts_at: string | null;
  ends_at: string | null;
  location_name: string | null;
  address: string | null;
  category_id: string;
  website_url: string | null;
  registration_url: string | null;
  cost: string | null;
  creator_id: string;
  organizer_id: string | null;
  latitude: number;
  longitude: number;
}

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const client = url && key ? createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
}) : null;

export async function loadEvents(from: string, until: string, signal: AbortSignal): Promise<Event[]> {
  if (!client) throw new Error('Подключите Supabase: заполните .env.local по инструкции в README.');
  // Return every overlapping event, including long-running ones. Page past the API row cap.
  const events: Event[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from('events')
      .select('*')
      .lte('start_date', until).gte('end_date', from)
      .order('start_date').order('id').range(offset, offset + pageSize - 1).abortSignal(signal);
    if (error) throw new Error('Не удалось загрузить события. Проверьте подключение и SQL-миграции Supabase.');
    events.push(...data as Event[]);
    if (data.length < pageSize) return events;
  }
}
