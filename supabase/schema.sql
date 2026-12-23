-- Cumulative application schema for a NEW Supabase project only.
-- Structure current through: 031_event_sharing.sql (004 contains seed data only).
-- Requires Supabase Storage (storage.buckets, storage.objects) and service_role for cleanup.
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
  event_kind text not null default 'general' check (event_kind in ('general', 'personal')),
  id uuid primary key default gen_random_uuid(),
  visibility text not null default 'public' constraint events_visibility_check check (visibility in ('public', 'creator')),
  title text check (length(trim(title)) > 0),
  pending_times jsonb not null default '{}'::jsonb,
  is_draft boolean generated always as (title is null or start_date is null or end_date is null or latitude is null or longitude is null or timezone is null or category_id is null) stored,
  description text not null default '',
  image_path text unique check (image_path ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'),
  start_date date,
  end_date date,
  timezone text default 'Europe/Moscow',
  starts_at timestamptz,
  ends_at timestamptz,

  location_name text,
  address text,
  category_id uuid default '00000000-0000-4000-8000-000000000100' references public.categories(id) on delete set default,
  website_url text check (website_url ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$'),
  registration_url text check (registration_url ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$'),
  cost text,
  creator_id uuid not null,
  organizer_id uuid,
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  constraint event_utc_interval check (starts_at is null or ends_at is null or ends_at > starts_at),
  constraint event_dates check (end_date >= start_date)
);

create index events_dates_idx on public.events (start_date, end_date);
alter table public.events enable row level security;
revoke all on table public.events from anon, authenticated;
grant select on table public.events to anon;
create policy "Public read for POC events" on public.events for select to anon using (not is_draft and visibility = 'public');

create table public.users (
  id uuid primary key default gen_random_uuid(),
  name text not null constraint users_name_format check (name ~ '^[A-Za-zА-Яа-яЁё0-9._-]+$'),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  role text not null default 'user' check (role in ('user', 'admin', 'curator', 'read-only')),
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
create function public.current_user_role() returns text
language sql stable security definer set search_path = '' as $$
 select role from public.users where auth_user_id = (select auth.uid());
$$;
revoke all on function public.current_user_role() from public, anon, authenticated;
grant execute on function public.current_user_role() to authenticated;
create policy "Authenticated event read" on public.events for select to authenticated using ((not is_draft and visibility = 'public') or organizer_id = (select public.current_user_id()) or (select public.is_admin()) or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())));
create policy "Admin event insert" on public.events for insert to authenticated with check ((select public.is_admin()) and creator_id = (select public.current_user_id()));
create policy "Admin event update" on public.events for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

grant delete on public.events to authenticated;
create policy "Admin event delete" on public.events for delete to authenticated
  using ((select public.is_admin()));

create function public.clear_all_events() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  delete from public.events where id is not null;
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
  if new_role is null or new_role not in ('user', 'admin', 'curator', 'read-only') then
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
-- Requires Supabase Storage. Apply instead of the unexecuted embedded-image version.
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
grant update (pending_times) on public.events to authenticated;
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
grant insert, delete on public.categories to authenticated;
create policy "Admin category insert" on public.categories for insert to authenticated
  with check ((select public.is_admin()));
create policy "Admin category delete" on public.categories for delete to authenticated
  using ((select public.is_admin()) and id <> '00000000-0000-4000-8000-000000000100'::uuid);
create function public.protect_default_category() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.id = '00000000-0000-4000-8000-000000000100'::uuid then
    raise exception 'Default category cannot be deleted';
  end if;
  return old;
end;
$$;
revoke all on function public.protect_default_category() from public, anon, authenticated;
create trigger protect_default_category before delete on public.categories
for each row execute function public.protect_default_category();
create function public.has_pending_image_cleanup() returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  return exists (select 1 from public.event_image_cleanup where delete_after <= now());
end;
$$;
revoke all on function public.has_pending_image_cleanup() from public, anon, authenticated;
grant execute on function public.has_pending_image_cleanup() to authenticated;
-- Preview uses a snapshot token; apply is atomic and refuses stale previews.
create function public.event_import_input(e public.events) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'visibility', e.visibility, 'title', e.title, 'description', e.description, 'start_date', e.start_date, 'end_date', e.end_date,
    'timezone', e.timezone, 'location_name', e.location_name, 'address', e.address,
    'category_id', e.category_id, 'website_url', e.website_url, 'registration_url', e.registration_url,
    'cost', e.cost, 'organizer_id', e.organizer_id, 'latitude', e.latitude, 'longitude', e.longitude,
    'start_time', coalesce(to_char(e.starts_at at time zone e.timezone, 'HH24:MI:SS.US'), e.pending_times->>'start_time'),
    'end_time', coalesce(to_char(e.ends_at at time zone e.timezone, 'HH24:MI:SS.US'), e.pending_times->>'end_time')
  );
$$;
create function public.event_import_normalize(value text) returns text
language sql immutable set search_path = '' as $$
  select lower(btrim(regexp_replace(translate(normalize(coalesce(value,''), NFKC), '«»“”„‟‘’', '""""""""'), '\s+', ' ', 'g')));
$$;
create function public.event_import_matches(patch jsonb, existing jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select public.event_import_normalize(patch->>'title') <> ''
    and public.event_import_normalize(patch->>'title') = public.event_import_normalize(existing->>'title')
    and not (public.event_import_normalize(patch->>'address') <> '' and public.event_import_normalize(existing->>'address') <> ''
      and public.event_import_normalize(patch->>'address') <> public.event_import_normalize(existing->>'address'))
    and not (public.event_import_normalize(patch->>'location_name') <> '' and public.event_import_normalize(existing->>'location_name') <> ''
      and public.event_import_normalize(patch->>'location_name') <> public.event_import_normalize(existing->>'location_name'))
    and ((public.event_import_normalize(patch->>'address') <> '' and public.event_import_normalize(patch->>'address') = public.event_import_normalize(existing->>'address'))
      or (public.event_import_normalize(patch->>'location_name') <> '' and public.event_import_normalize(patch->>'location_name') = public.event_import_normalize(existing->>'location_name')));
$$;
create function public.event_import_snapshot() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  select jsonb_build_object(
    'revision', md5(coalesce(jsonb_agg(to_jsonb(e) order by e.id), '[]'::jsonb)::text),
    'records', coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'input', public.event_import_input(e)) order by e.id), '[]'::jsonb)
  ) into result from public.events e;
  return result;
end;
$$;
create function public.apply_event_import(operations jsonb, expected_revision text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  operation jsonb; patch jsonb; existing public.events; before_input jsonb; merged jsonb;
  target_id uuid; targets jsonb := '{}'::jsonb; target text; key text; field_value jsonb;
  n integer := 0; created integer := 0; updated integer := 0; skipped integer := 0; unchanged integer := 0;
begin
  if not public.is_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  if jsonb_typeof(operations) is distinct from 'array' then raise exception 'Expected operations array'; end if;
  -- Short, explicit table lock prevents imports/edits racing the reviewed snapshot.
  lock table public.events in share row exclusive mode;
  if expected_revision is distinct from (public.event_import_snapshot()->>'revision') then
    raise exception 'Данные изменились после предпросмотра. Перечитайте файл и подтвердите изменения заново.' using errcode = '40001';
  end if;
  for operation in select value from jsonb_array_elements(operations) loop
    n := n + 1;
    if operation->>'action' = 'skip' then skipped := skipped + 1; continue; end if;
    patch := operation->'patch';
    if jsonb_typeof(patch) is distinct from 'object' then raise exception 'Invalid import patch'; end if;
    if exists (select 1 from jsonb_object_keys(patch) k where k not in
      ('title','description','start_date','end_date','start_time','end_time','timezone','location_name','address','category_id','website_url','registration_url','cost','latitude','longitude','organizer_id','visibility')) then
      raise exception 'Unknown or protected import field';
    end if;
    patch := patch - 'organizer_id'; -- Never change the organizer through import, including inserts.
    if operation->>'action' = 'create' then
      insert into public.events default values returning id into target_id;
      targets := targets || jsonb_build_object('file:' || (n-1)::text, target_id);
      perform public.save_local_events(jsonb_build_array(patch), target_id);
      created := created + 1;
    elsif operation->>'action' = 'update' then
      target := operation->>'target';
      target_id := case when target like 'file:%' then (targets->>target)::uuid else target::uuid end;
      select * into existing from public.events where id = target_id for update;
      if not found then raise exception 'Import target not found'; end if;
      before_input := public.event_import_input(existing);
      if not public.event_import_matches(patch, before_input) then raise exception 'Event no longer matches import'; end if;
      merged := before_input;
      for key, field_value in select * from jsonb_each(patch) loop
        -- Keep non-empty identity fields; missing identity values can be enriched.
        -- Start-date changes are allowed only after the explicit update choice in preview.
        if key in ('title','location_name','address') and public.event_import_normalize(before_input->>key) <> '' then continue; end if;
        merged := merged || jsonb_build_object(key, field_value);
      end loop;
      perform public.save_local_events(jsonb_build_array(merged), target_id);
      if exists (select 1 from public.events e where e.id = target_id and to_jsonb(e) = to_jsonb(existing)) then
        unchanged := unchanged + 1;
      else updated := updated + 1; end if;
    else raise exception 'Invalid import action'; end if;
  end loop;
  return jsonb_build_object('created',created,'updated',updated,'skipped',skipped,'unchanged',unchanged);
end;
$$;
revoke all on function public.event_import_input(public.events) from public, anon, authenticated;
revoke all on function public.event_import_normalize(text) from public, anon, authenticated;
revoke all on function public.event_import_matches(jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.event_import_snapshot() from public, anon, authenticated;
revoke all on function public.apply_event_import(jsonb,text) from public, anon, authenticated;
grant execute on function public.event_import_input(public.events), public.event_import_normalize(text), public.event_import_matches(jsonb,jsonb), public.event_import_snapshot(), public.apply_event_import(jsonb,text) to authenticated;
-- Personal favorites; no social visibility or UPDATE access.
create table public.event_favorites (
  user_id uuid not null default public.current_user_id() references public.users(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
create index event_favorites_event_idx on public.event_favorites(event_id);
alter table public.event_favorites enable row level security;
revoke all on public.event_favorites from public, anon, authenticated;
grant select, delete on public.event_favorites to authenticated;
grant insert (user_id, event_id) on public.event_favorites to authenticated;
create policy "Read own favorites" on public.event_favorites for select to authenticated
  using (user_id = (select public.current_user_id()));
create function public.event_audience_visible(event_visibility text, event_organizer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select event_visibility = 'public' or event_organizer = public.current_user_id();
$$;
revoke all on function public.event_audience_visible(text,uuid) from public;
grant execute on function public.event_audience_visible(text,uuid) to anon, authenticated;
create policy "Insert own favorites" on public.event_favorites for insert to authenticated
  with check (
    user_id = (select public.current_user_id())
    and exists (select 1 from public.events e where e.id = event_id and not e.is_draft and public.event_audience_visible(e.visibility,e.organizer_id))
  );
create policy "Delete own favorites" on public.event_favorites for delete to authenticated
  using (user_id = (select public.current_user_id()));

create policy "Own event insert" on public.events for insert to authenticated
 with check (creator_id = (select public.current_user_id()) and organizer_id = (select public.current_user_id()) and image_path is null);
create policy "Own event update" on public.events for update to authenticated
 using (organizer_id = (select public.current_user_id())) with check (organizer_id = (select public.current_user_id()));
create policy "Own event delete" on public.events for delete to authenticated using (organizer_id = (select public.current_user_id()));
create function public.protect_user_event() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and not public.is_admin() then
    if (public.current_user_role() <> 'curator' and new.organizer_id is distinct from public.current_user_id()) or (TG_OP = 'INSERT' and new.creator_id is distinct from public.current_user_id()) then
      raise exception 'Organizer must be the current profile; creator is assigned on insert' using errcode = '42501';
    end if;
    if TG_OP = 'INSERT' then
      if new.image_path is not null then raise exception 'Image editing is administrator only'; end if;
    elsif new.id is distinct from old.id or new.creator_id is distinct from old.creator_id or new.image_path is distinct from old.image_path then
      raise exception 'Protected event field' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.protect_user_event() from public, anon, authenticated;
create trigger protect_user_event before insert or update on public.events for each row execute function public.protect_user_event();

grant update (visibility) on public.events to authenticated;
create function public.event_organizer_name(event_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select u.name from public.events e
  join public.users u on u.id = e.organizer_id
  where e.id = event_id and (
    (not e.is_draft and e.visibility = 'public')
    or e.creator_id = public.current_user_id()
    or e.organizer_id = public.current_user_id()
    or public.is_admin()
  );
$$;
revoke all on function public.event_organizer_name(uuid) from public, anon, authenticated;
grant execute on function public.event_organizer_name(uuid) to anon, authenticated;

create policy "Role event insert" on public.events as restrictive for insert to authenticated
 with check ((select public.current_user_role()) in ('admin','user','curator'));
create policy "Role event update" on public.events as restrictive for update to authenticated
 using ((select public.current_user_role()) in ('admin','user') or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())))
 with check ((select public.current_user_role()) in ('admin','user') or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())));
create policy "Role event delete" on public.events as restrictive for delete to authenticated
 using ((select public.current_user_role()) in ('admin','user') or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())));
create policy "Curator event insert" on public.events for insert to authenticated
 with check ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id()) and image_path is null);
create policy "Curator event update" on public.events for update to authenticated
 using ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id()))
 with check ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id()));
create policy "Curator event delete" on public.events for delete to authenticated
 using ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id()));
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

create function public.shared_event(event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e public.events; category_name text;
begin
 select * into e from public.events where id = event_id;
 if not found or e.is_draft then return jsonb_build_object('status','unavailable'); end if;
 if not coalesce(public.event_audience_visible(e.visibility,e.organizer_id),false) then
   return jsonb_build_object('status','private');
 end if;
 select name into category_name from public.categories where id = e.category_id;
 return jsonb_build_object('status','available','event', (to_jsonb(e) - 'pending_times') || jsonb_build_object('category',jsonb_build_object('name',category_name)));
end;
$$;
revoke all on function public.shared_event(uuid) from public, anon, authenticated;
grant execute on function public.shared_event(uuid) to anon, authenticated;
commit;
