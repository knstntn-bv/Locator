begin;
-- Requires Supabase Storage. Apply instead of the unexecuted embedded-image version.
alter table public.events add column image_path text unique check (image_path ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$');
grant update (image_path) on public.events to authenticated;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-images', 'event-images', true, 5242880, array['image/jpeg','image/png','image/webp']);
create policy "Admin upload event image" on storage.objects for insert to authenticated
with check (bucket_id = 'event-images' and (select public.is_admin()));
create policy "Admin read event image" on storage.objects for select to authenticated
using (bucket_id = 'event-images' and (select public.is_admin()));
-- Deletion is performed by the cleanup worker through the Storage API, never SQL.
create table public.event_image_cleanup (
  path text primary key,
  delete_after timestamptz not null default now()
);
alter table public.event_image_cleanup enable row level security;
revoke all on public.event_image_cleanup from anon, authenticated;
create function public.reserve_event_image(path text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Administrator access required'; end if;
  if path is null or path !~ '^[0-9a-f-]{36}\.(jpg|png|webp)$' then raise exception 'Invalid image path'; end if;
  insert into public.event_image_cleanup(path, delete_after) values(path, now() + interval '1 day');
end;
$$;
revoke all on function public.reserve_event_image(text) from public, anon, authenticated;
grant execute on function public.reserve_event_image(text) to authenticated;
create function public.queue_event_image_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.image_path is not null then
    if TG_OP = 'DELETE' or old.image_path is distinct from new.image_path then
      insert into public.event_image_cleanup(path) values(old.image_path)
        on conflict(path) do update set delete_after = now();
    end if;
  end if;
  return null;
end;
$$;
revoke all on function public.queue_event_image_cleanup() from public, anon, authenticated;
create trigger event_image_cleanup after delete or update of image_path on public.events
for each row execute function public.queue_event_image_cleanup();
create or replace function public.save_local_events(items jsonb, event_id uuid default null) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  payload jsonb;
  row_data public.events;
  local_start timestamp;
  local_end timestamp;
  zone text;
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if jsonb_typeof(items) is distinct from 'array' or (event_id is not null and jsonb_array_length(items) <> 1) then
    raise exception 'Expected event array (one event for update)';
  end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) is distinct from 'object' or item ?| array['id','creator_id','starts_at','ends_at'] then
      raise exception 'Invalid event payload';
    end if;
    if exists (select 1 from jsonb_object_keys(item) k where k not in ('title','description','start_date','end_date','timezone','location_name','address','category_id','website_url','registration_url','cost','organizer_id','latitude','longitude','start_time','end_time','image_path')) then
      raise exception 'Unknown event field';
    end if;
    zone := coalesce(item->>'timezone', 'Europe/Moscow');
    if not exists (select 1 from pg_catalog.pg_timezone_names where name = zone) then
      raise exception 'Invalid timezone';
    end if;
    local_start := (item->>'start_date')::date + (item->>'start_time')::time;
    local_end := (item->>'end_date')::date + (item->>'end_time')::time;
    payload := jsonb_build_object('description','','timezone',zone,'category_id','00000000-0000-4000-8000-000000000100')
      || (item - 'start_time' - 'end_time')
      || jsonb_build_object('starts_at',local_start at time zone zone,'ends_at',local_end at time zone zone);
    if (local_start is not null and ((local_start at time zone zone) at time zone zone) <> local_start)
      or (local_end is not null and ((local_end at time zone zone) at time zone zone) <> local_end) then
      raise exception 'Local time does not exist in this timezone';
    end if;
    row_data := jsonb_populate_record(null::public.events, payload);
    if event_id is null then
      insert into public.events (title, description, start_date, end_date, starts_at, ends_at, timezone, location_name, address, category_id, website_url, registration_url, cost, organizer_id, latitude, longitude, image_path) values (row_data.title, row_data.description, row_data.start_date, row_data.end_date, row_data.starts_at, row_data.ends_at, row_data.timezone, row_data.location_name, row_data.address, row_data.category_id, row_data.website_url, row_data.registration_url, row_data.cost, row_data.organizer_id, row_data.latitude, row_data.longitude, row_data.image_path);
    else
      update public.events set title = row_data.title, description = row_data.description, start_date = row_data.start_date, end_date = row_data.end_date, starts_at = row_data.starts_at, ends_at = row_data.ends_at, timezone = row_data.timezone, location_name = row_data.location_name, address = row_data.address, category_id = row_data.category_id, website_url = row_data.website_url, registration_url = row_data.registration_url, cost = row_data.cost, organizer_id = row_data.organizer_id, latitude = row_data.latitude, longitude = row_data.longitude, image_path = case when item ? 'image_path' then row_data.image_path else image_path end where id = event_id;
      if not found then raise exception 'Event not found'; end if;
    end if;
  end loop;
end;
$$;
commit;
