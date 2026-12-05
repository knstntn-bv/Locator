-- Cumulative application schema for a NEW Supabase project only.
-- Structure current through: 014_event_utc_times.sql (004 contains seed data only).
-- Requires Supabase-provided roles anon and authenticated auth.users, auth.uid() and gen_random_uuid().
-- Alternative to applying structural migrations, not an additional migration.
-- Seed data is intentionally excluded; apply the compatible seed separately.
begin;

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) > 0)
);
-- Reserved ID makes the default independent of the display name.
insert into public.categories (id, name) values ('00000000-0000-4000-8000-000000000100', 'Событие');
alter table public.categories enable row level security;
revoke all on public.categories from anon, authenticated;
grant select on public.categories to anon, authenticated;
create policy "Public category read" on public.categories for select to anon, authenticated using (true);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  description text not null default '',
  start_date date not null,
  end_date date not null,
  timezone text not null default 'Europe/Moscow',
  starts_at timestamptz,
  ends_at timestamptz,

  location_name text,
  address text,
  category_id uuid not null default '00000000-0000-4000-8000-000000000100' references public.categories(id) on delete restrict,
  website_url text check (website_url ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$'),
  registration_url text check (registration_url ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$'),
  cost text,
  creator_id uuid not null,
  organizer_id uuid,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  constraint event_utc_interval check (starts_at is null or ends_at is null or ends_at > starts_at),
  constraint event_dates check (end_date >= start_date)
);

create index events_dates_idx on public.events (start_date, end_date);
alter table public.events enable row level security;
revoke all on table public.events from anon, authenticated;
grant select on table public.events to anon;
create policy "Public read for POC events" on public.events for select to anon using (true);

create table public.users (
  id uuid primary key default gen_random_uuid(),
  name text not null constraint users_name_format check (name ~ '^[A-Za-zА-Яа-яЁё0-9._-]+$'),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);
create unique index users_name_unique_idx on public.users(lower(name));
alter table public.events add foreign key (creator_id) references public.users(id) on delete restrict;
alter table public.events add foreign key (organizer_id) references public.users(id) on delete set null;
create index events_category_idx on public.events(category_id);
create index events_creator_idx on public.events(creator_id);
create index events_organizer_idx on public.events(organizer_id);
alter table public.users enable row level security;
revoke all on public.users from anon, authenticated;
grant select on public.users to authenticated;
create policy "Read own user" on public.users for select to authenticated using (auth_user_id = (select auth.uid()));

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (auth_user_id, role, name)
    values (new.id, 'user', new.raw_user_meta_data ->> 'name');
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();
-- Existing Auth accounts must have valid unique raw_user_meta_data.name before deployment.
insert into public.users (auth_user_id, name) select id, raw_user_meta_data ->> 'name' from auth.users on conflict (auth_user_id) do nothing;

create function public.current_user_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.users where auth_user_id = (select auth.uid());
$$;
revoke all on function public.current_user_id() from public, anon, authenticated;
grant execute on function public.current_user_id() to authenticated;

alter table public.events alter column creator_id set default public.current_user_id();

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users where auth_user_id = (select auth.uid()) and role = 'admin');
$$;
revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;
grant select, insert on public.events to authenticated;
grant update (title, description, start_date, end_date, starts_at, ends_at, timezone, location_name, latitude, longitude, address, category_id, website_url, registration_url, cost, organizer_id) on public.events to authenticated;
create policy "Authenticated event read" on public.events for select to authenticated using (true);
create policy "Admin event insert" on public.events for insert to authenticated with check ((select public.is_admin()) and creator_id = (select public.current_user_id()));
create policy "Admin event update" on public.events for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create function public.clear_all_events() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  delete from public.events;
end;
$$;
revoke all on function public.clear_all_events() from public, anon, authenticated;
grant execute on function public.clear_all_events() to authenticated;
create function public.admin_list_users() returns table (id uuid, email text, role text, created_at timestamptz, name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  return query select u.id, a.email::text, u.role, u.created_at, u.name
    from public.users u left join auth.users a on a.id = u.auth_user_id order by u.created_at, u.id;
end;
$$;
create function public.admin_set_user_role(target_id uuid, new_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if new_role is null or new_role not in ('user', 'admin') then
    raise exception 'Invalid role' using errcode = '22023';
  end if;
  update public.users set role = new_role where id = target_id;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.admin_list_users() from public, anon, authenticated;
revoke all on function public.admin_set_user_role(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;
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
