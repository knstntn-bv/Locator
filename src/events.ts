import { readCategories, readMapEvents } from './data/event-pages';
import { createClient } from '@supabase/supabase-js';

export interface Event {
  visibility: 'public' | 'creator' | 'friends' | 'invite';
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

export async function loadEvents(from: string, until: string, signal: AbortSignal, friendPlans = false): Promise<Event[]> {
  if (!client) throw new Error('Подключите Supabase: заполните .env.local по инструкции в README.');
  try {
    return await readMapEvents(client, from, until, signal, friendPlans);
  } catch {
    signal.throwIfAborted();
    throw new Error('Не удалось загрузить события. Проверьте подключение и SQL-миграции Supabase.');
  }
}

export interface Category { id: string; name: string }

export async function loadCategories(signal?: AbortSignal): Promise<Category[]> {
  if (!client) throw new Error('Подключите Supabase: заполните .env.local по инструкции в README.');
  try {
    return await readCategories(client, signal);
  } catch {
    signal?.throwIfAborted();
    throw new Error('Не удалось загрузить категории. Откройте фильтр ещё раз.');
  }
}
