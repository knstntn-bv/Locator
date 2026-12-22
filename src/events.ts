import { createClient } from '@supabase/supabase-js';

export interface Event {
  visibility: 'public' | 'creator';
  event_kind: 'general' | 'personal';
  id: string;
  image_path?: string | null;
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
  category?: { name: string } | null;
  website_url: string | null;
  registration_url: string | null;
  cost: string | null;
  creator_id: string;
  organizer_id: string | null;
  latitude: number;
  longitude: number;
}

export type AdminEvent = Omit<Event, 'title' | 'start_date' | 'end_date' | 'latitude' | 'longitude' | 'timezone' | 'category_id'> & { title: string | null; start_date: string | null; end_date: string | null; latitude: number | null; longitude: number | null; timezone: string | null; category_id: string | null; is_draft: boolean; pending_times: { start_time?: string; end_time?: string } };

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const client = url && key ? createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
}) : null;

export async function loadEvents(from: string, until: string, signal: AbortSignal): Promise<Event[]> {
  if (!client) throw new Error('Подключите Supabase: заполните .env.local по инструкции в README.');
  const { data: { session }, error: sessionError } = await client.auth.getSession();
  if (sessionError) throw new Error('Не удалось проверить вход. Попробуйте ещё раз.');
  let profileId: string | null = null;
  if (session) {
    const { data, error } = await client.rpc('current_user_id').abortSignal(signal);
    if (error) throw new Error('Не удалось проверить профиль пользователя.');
    profileId = data;
  }
  // Admin RLS allows moderation, but the map shows private events only to their creator.
  const visibilityFilter = profileId
    ? `visibility.eq.public,and(visibility.eq.creator,creator_id.eq.${profileId})`
    : 'visibility.eq.public';
  // Return every overlapping event, including long-running ones. Page past the API row cap.
  const events: Event[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from('events')
      .select('id,event_kind,visibility,title,description,start_date,end_date,starts_at,ends_at,timezone,location_name,address,category_id,website_url,registration_url,cost,creator_id,organizer_id,latitude,longitude,category:categories(name)')
      .or(visibilityFilter).eq('is_draft', false).lte('start_date', until).gte('end_date', from)
      .order('start_date').order('id').range(offset, offset + pageSize - 1).abortSignal(signal).returns<Event[]>();
    if (error) throw new Error('Не удалось загрузить события. Проверьте подключение и SQL-миграции Supabase.');
    events.push(...data);
    if (data.length < pageSize) return events;
  }
}

export interface Category { id: string; name: string }

export async function loadCategories(): Promise<Category[]> {
  if (!client) throw new Error('Подключите Supabase: заполните .env.local по инструкции в README.');
  const categories: Category[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from('categories').select('id,name')
      .order('name').order('id').range(offset, offset + pageSize - 1).returns<Category[]>();
    if (error) throw new Error('Не удалось загрузить категории. Откройте фильтр ещё раз.');
    categories.push(...data);
    if (data.length < pageSize) return categories;
  }
}
