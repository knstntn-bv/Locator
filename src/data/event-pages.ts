import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdminEvent, Category, Event } from '../events.ts';
import { collectPages, PAGE_SIZE } from './pagination.ts';

function countFirst(offset: number) {
  return offset === 0 ? { count: 'exact' as const } : {};
}

export function readMapEvents(db: SupabaseClient, from: string, until: string, signal: AbortSignal, friendPlans: boolean) {
  return collectPages<Event>(PAGE_SIZE, (start, end, request) => {
    const query = db.from('events')
      .select('id,event_kind,visibility,title,description,start_date,end_date,starts_at,ends_at,timezone,location_name,address,category_id,website_url,registration_url,cost,creator_id,organizer_id,latitude,longitude,category:categories(name)', countFirst(start))
      .eq('in_event_audience', true).eq('is_draft', false)
      .lte('start_date', until).gte('end_date', from);
    if (friendPlans) query.eq('in_friend_plans', true);
    return query.order('start_date').order('id').range(start, end).abortSignal(request).returns<Event[]>();
  }, signal);
}

export function readCategories(db: SupabaseClient, signal?: AbortSignal) {
  return collectPages<Category>(PAGE_SIZE, (start, end, request) =>
    db.from('categories').select('id,name', countFirst(start))
      .order('name').order('id').range(start, end).abortSignal(request).returns<Category[]>(), signal);
}

export function readOwnEvents(db: SupabaseClient, organizer: string, signal: AbortSignal) {
  return collectPages<AdminEvent>(PAGE_SIZE, (start, end, request) =>
    db.from('events').select('*', countFirst(start))
      .eq('organizer_id', organizer).eq('event_kind', 'personal')
      .order('start_date', { nullsFirst: true }).order('id')
      .range(start, end).abortSignal(request).returns<AdminEvent[]>(), signal);
}

interface AdminUser {
  id: string;
  name: string | null;
  email: string | null;
  role: string;
  created_at: string;
}

export function readAdminUsers(db: SupabaseClient, signal: AbortSignal) {
  return collectPages<AdminUser>(PAGE_SIZE, (start, end, request) =>
    db.rpc('admin_list_users', {}, countFirst(start)).order('created_at').order('id')
      .range(start, end).abortSignal(request), signal);
}
