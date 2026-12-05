-- Unapplied replacement of 014: migrate local clock columns to absolute instants.
begin;
alter table public.events add column starts_at timestamptz, add column ends_at timestamptz;
-- Reject nonexistent local times rather than silently shifting them.
do $$ begin
  if exists (select 1 from public.events where
    (start_time is not null and (((start_date + start_time) at time zone timezone) at time zone timezone) <> start_date + start_time)
    or (end_time is not null and (((end_date + end_time) at time zone timezone) at time zone timezone) <> end_date + end_time)) then
    raise exception 'Existing event has nonexistent local time';
  end if;
end $$;
update public.events set starts_at = (start_date + start_time) at time zone timezone,
  ends_at = (end_date + end_time) at time zone timezone;
alter table public.events drop constraint event_times, drop column start_time, drop column end_time,
  add constraint event_utc_interval check (starts_at is null or ends_at is null or ends_at > starts_at);
grant update (starts_at, ends_at) on public.events to authenticated;
create function public.save_local_events(items jsonb, event_id uuid default null) returns void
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
    if exists (select 1 from jsonb_object_keys(item) k where k not in ('title','description','start_date','end_date','timezone','location_name','address','category_id','website_url','registration_url','cost','organizer_id','latitude','longitude','start_time','end_time')) then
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
      insert into public.events (title, description, start_date, end_date, starts_at, ends_at, timezone, location_name, address, category_id, website_url, registration_url, cost, organizer_id, latitude, longitude) values (row_data.title, row_data.description, row_data.start_date, row_data.end_date, row_data.starts_at, row_data.ends_at, row_data.timezone, row_data.location_name, row_data.address, row_data.category_id, row_data.website_url, row_data.registration_url, row_data.cost, row_data.organizer_id, row_data.latitude, row_data.longitude);
    else
      update public.events set title = row_data.title, description = row_data.description, start_date = row_data.start_date, end_date = row_data.end_date, starts_at = row_data.starts_at, ends_at = row_data.ends_at, timezone = row_data.timezone, location_name = row_data.location_name, address = row_data.address, category_id = row_data.category_id, website_url = row_data.website_url, registration_url = row_data.registration_url, cost = row_data.cost, organizer_id = row_data.organizer_id, latitude = row_data.latitude, longitude = row_data.longitude where id = event_id;
      if not found then raise exception 'Event not found'; end if;
    end if;
  end loop;
end;
$$;
revoke all on function public.save_local_events(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.save_local_events(jsonb, uuid) to authenticated;
commit;
