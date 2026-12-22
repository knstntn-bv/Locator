begin;

alter table public.events add column event_kind text not null default 'general'
  check (event_kind in ('general', 'personal'));
-- Historical entry points were not recorded. Organizer is the best available signal.
update public.events set event_kind = 'personal' where organizer_id is not null;

create table public.user_subscriptions (
  subscriber_id uuid not null default public.current_user_id() references public.users(id) on delete cascade,
  publisher_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (subscriber_id, publisher_id),
  check (subscriber_id <> publisher_id)
);
create index user_subscriptions_publisher_idx on public.user_subscriptions(publisher_id);
alter table public.user_subscriptions enable row level security;
revoke all on public.user_subscriptions from public, anon, authenticated;
grant select, delete on public.user_subscriptions to authenticated;
grant insert (subscriber_id, publisher_id) on public.user_subscriptions to authenticated;
create policy "Read own subscriptions" on public.user_subscriptions for select to authenticated
  using (subscriber_id = (select public.current_user_id()));
create policy "Insert own subscriptions" on public.user_subscriptions for insert to authenticated
  with check (subscriber_id = (select public.current_user_id()));
create policy "Delete own subscriptions" on public.user_subscriptions for delete to authenticated
  using (subscriber_id = (select public.current_user_id()));

-- Reveal names and the incoming-follow flag only for the caller's own subscriptions.
create function public.list_my_subscriptions(page_offset integer default 0, page_size integer default 500)
returns table (id uuid, name text, follows_you boolean)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := public.current_user_id();
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if page_offset < 0 or page_size < 1 or page_size > 500 then raise exception 'Invalid page'; end if;
  return query
    select u.id, u.name, exists (
      select 1 from public.user_subscriptions incoming
      where incoming.subscriber_id = u.id and incoming.publisher_id = caller
    )
    from public.user_subscriptions s join public.users u on u.id = s.publisher_id
    where s.subscriber_id = caller
    order by s.created_at, s.publisher_id offset page_offset limit page_size;
end;
$$;
revoke all on function public.list_my_subscriptions(integer, integer) from public, anon, authenticated;
grant execute on function public.list_my_subscriptions(integer, integer) to authenticated;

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
  if public.current_user_id() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if jsonb_typeof(items) is distinct from 'array' or (event_id is not null and jsonb_array_length(items) <> 1) then
    raise exception 'Expected event array (one event for update)';
  end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) is distinct from 'object' or item ?| array['id','creator_id','starts_at','ends_at'] then
      raise exception 'Invalid event payload';
    end if;
    if exists (select 1 from jsonb_object_keys(item) k where k not in ('title','description','start_date','end_date','timezone','location_name','address','category_id','website_url','registration_url','cost','organizer_id','latitude','longitude','start_time','end_time','image_path','visibility','event_kind')) then
      raise exception 'Unknown event field';
    end if;
    if not public.is_admin() then
      if item ? 'image_path' then raise exception 'Image editing is administrator only'; end if;
      if public.current_user_role() <> 'curator' then
        item := item || jsonb_build_object('organizer_id', public.current_user_id());
      end if;
    end if;
    if event_id is null and item->>'event_kind' = 'personal' then
      item := item || jsonb_build_object('organizer_id', public.current_user_id());
    end if;
    zone := case when item ? 'timezone' then nullif(item->>'timezone','') else 'Europe/Moscow' end;
    if zone is not null and not exists (select 1 from pg_catalog.pg_timezone_names where name = zone) then
      raise exception 'Invalid timezone';
    end if;
    local_start := (item->>'start_date')::date + (item->>'start_time')::time;
    local_end := (item->>'end_date')::date + (item->>'end_time')::time;
    item := item || jsonb_build_object('title', nullif(btrim(item->>'title'),''), 'start_date',nullif(item->>'start_date',''), 'end_date',nullif(item->>'end_date',''));
    payload := jsonb_build_object('visibility','public','description','','timezone',zone,'category_id','00000000-0000-4000-8000-000000000100')
      || (item - 'start_time' - 'end_time')
      || jsonb_build_object('starts_at',local_start at time zone zone,'ends_at',local_end at time zone zone, 'pending_times', jsonb_strip_nulls(jsonb_build_object('start_time', case when local_start is null or zone is null then item->>'start_time' end, 'end_time', case when local_end is null or zone is null then item->>'end_time' end)));
    if (local_start is not null and ((local_start at time zone zone) at time zone zone) <> local_start)
      or (local_end is not null and ((local_end at time zone zone) at time zone zone) <> local_end) then
      raise exception 'Local time does not exist in this timezone';
    end if;
    row_data := jsonb_populate_record(null::public.events, payload);
    if event_id is null then
      insert into public.events (event_kind, visibility, title, description, start_date, end_date, starts_at, ends_at, timezone, location_name, address, category_id, website_url, registration_url, cost, organizer_id, latitude, longitude, image_path, pending_times) values (coalesce(row_data.event_kind, 'general'), row_data.visibility, row_data.title, row_data.description, row_data.start_date, row_data.end_date, row_data.starts_at, row_data.ends_at, row_data.timezone, row_data.location_name, row_data.address, row_data.category_id, row_data.website_url, row_data.registration_url, row_data.cost, row_data.organizer_id, row_data.latitude, row_data.longitude, row_data.image_path, row_data.pending_times);
    else
      update public.events set visibility = case when item ? 'visibility' then row_data.visibility else visibility end, title = row_data.title, description = row_data.description, start_date = row_data.start_date, end_date = row_data.end_date, starts_at = row_data.starts_at, ends_at = row_data.ends_at, timezone = row_data.timezone, location_name = row_data.location_name, address = row_data.address, category_id = row_data.category_id, website_url = row_data.website_url, registration_url = row_data.registration_url, cost = row_data.cost, organizer_id = row_data.organizer_id, latitude = row_data.latitude, longitude = row_data.longitude, pending_times = row_data.pending_times, image_path = case when item ? 'image_path' then row_data.image_path else image_path end where id = event_id;
      if not found then raise exception 'Event not found'; end if;
    end if;
  end loop;
end;
$$;


commit;
