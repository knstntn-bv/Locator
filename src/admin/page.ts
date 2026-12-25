import type { AdminSession } from './session.ts';
import type { AdminEvent } from '../events.ts';

export const ADMIN_PAGE_SIZE = 50;
export type AdminRow = Omit<AdminEvent, 'event_kind' | 'image_path' | 'category'>;
export interface PageFilters {
  title?: string;
  category?: string;
  status?: 'draft' | 'published';
  from?: string;
  until?: string;
}

// Columns displayed in the table, plus draft status and pending wall times.
const columns = 'id,title,description,start_date,end_date,timezone,starts_at,ends_at,location_name,address,category_id,visibility,website_url,registration_url,cost,creator_id,organizer_id,latitude,longitude,is_draft,pending_times';

type Access = Pick<AdminSession, 'client' | 'adminRole' | 'currentProfileId'>;

export async function loadAdminPage(access: Access, page: number, size: number, filters: PageFilters, signal: AbortSignal) {
  if (!Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(size) || size < 1) {
    throw new RangeError('Некорректная страница событий.');
  }
  if (filters.from && filters.until && filters.from > filters.until) {
    throw new Error('Дата окончания периода раньше даты начала.');
  }
  const query = access.client.from('events').select(columns);
  if (!access.adminRole) query.eq('creator_id', access.currentProfileId);
  const title = filters.title?.trim();
  if (title) query.ilike('title', '%' + title.replace(/[\\%_]/g, '\\$&') + '%');
  if (filters.category) query.eq('category_id', filters.category);
  if (filters.status) query.eq('is_draft', filters.status === 'draft');
  if (filters.from) query.gte('end_date', filters.from);
  if (filters.until) query.lte('start_date', filters.until);
  // A one-sided period also excludes drafts with an incomplete interval.
  if (filters.from && !filters.until) query.not('start_date', 'is', null);
  if (filters.until && !filters.from) query.not('end_date', 'is', null);

  const first = page * size;
  const { data, error } = await query.order('start_date', { nullsFirst: false }).order('id')
    .range(first, first + size).abortSignal(signal).returns<AdminRow[]>();
  signal.throwIfAborted();
  // PostgREST may reject an offset beyond the new end after another user deletes rows.
  if (page > 0 && error?.code === 'PGRST103') return { rows: [], hasNext: false };
  if (error) throw new Error(error.message);
  return { rows: data.slice(0, size), hasNext: data.length > size };
}

export async function resolveAdminPage(access: Access, page: number, filters: PageFilters, signal: AbortSignal) {
  const fetchPage = (index: number) => loadAdminPage(access, index, ADMIN_PAGE_SIZE, filters, signal);
  let result = await fetchPage(page);
  if (!page || result.rows.length) return { ...result, page };

  // Usually only the last row disappeared. If many pages vanished, find
  // the last nonempty one without fetching every intervening page.
  let low = 0;
  let high = page - 1;
  let target = high;
  while (low <= high) {
    result = await fetchPage(target);
    if (!result.rows.length) high = target - 1;
    else if (result.hasNext) low = target + 1;
    else return { ...result, page: target };
    target = Math.floor((low + high) / 2);
  }
  // The result set changed again during the search, or it is now empty.
  return { ...await fetchPage(0), page: 0 };
}

export async function loadAdminEvent(access: Access, id: string, signal: AbortSignal): Promise<AdminEvent> {
  const query = access.client.from('events').select('*').eq('id', id);
  if (!access.adminRole) query.eq('creator_id', access.currentProfileId);
  const { data, error } = await query.abortSignal(signal).maybeSingle();
  signal.throwIfAborted();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Событие удалено или доступ изменился. Обновите список.');
  return data;
}
