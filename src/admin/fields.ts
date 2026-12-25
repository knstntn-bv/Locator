import { labels } from '../event-editor/fields';
import type { Category } from '../events';

export interface Directory {
  categories: Category[];
  profiles: { id: string; name: string | null }[];
}

export const formatUserName = (name: string | null | undefined) => name ? `@${name}` : 'Имя не задано';
export function profileName({ profiles }: Directory, id: unknown) {
  return id == null ? '—' : formatUserName(profiles.find(profile => profile.id === id)?.name);
}

export const fieldLabels: Record<string, string> = {
  id: 'ID', title: labels.title, description: labels.description,
  start_date: labels.start_date, end_date: labels.end_date, start_time: labels.start_time, end_time: labels.end_time,
  timezone: labels.timezone, starts_at: 'Начало (UTC)', ends_at: 'Окончание (UTC)',
  location_name: labels.location_name, address: labels.address, category_id: labels.category_id, visibility: labels.visibility,
  website_url: labels.website_url, registration_url: labels.registration_url, cost: labels.cost,
  creator_id: 'Создатель', organizer_id: 'Организатор', latitude: labels.latitude, longitude: labels.longitude,
};
