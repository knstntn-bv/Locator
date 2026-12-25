-- Cumulative application schema for a NEW Supabase project only.
-- Structure current through: 042_initial_organizer_mark.sql (004 contains seed data only).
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
  visibility text not null default 'public' constraint events_visibility_check check (visibility in ('public', 'creator', 'friends','invite')),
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
-- One unordered pair, with the original direction retained for pending requests.
create table public.friendships (
  sender uuid not null references public.users(id) on delete cascade,
  recipient uuid not null references public.users(id) on delete cascade,
  requested_at timestamptz not null default now(),
  accepted_at timestamptz,
  check (sender <> recipient)
);
create unique index friendship_pair on public.friendships(least(sender, recipient), greatest(sender, recipient));
create index friendship_sender on public.friendships(sender);
create index friendship_recipient on public.friendships(recipient);

create table public.friend_cooldowns (
  sender uuid not null references public.users(id) on delete cascade,
  recipient uuid not null references public.users(id) on delete cascade,
  retry_at timestamptz not null,
  primary key(sender, recipient)
);

create table public.friend_notifications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  actor_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('request','accepted')),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index friend_notifications_owner on public.friend_notifications(owner_id, created_at desc);
alter table public.friendships enable row level security;
alter table public.friend_cooldowns enable row level security;
alter table public.friend_notifications enable row level security;
-- Only the functions below can write relationships or read another profile.
revoke all on public.friendships, public.friend_cooldowns, public.friend_notifications from public, anon, authenticated;
grant select on public.friend_notifications to authenticated;
create policy "My notifications" on public.friend_notifications for select to authenticated
  using (owner_id = (select public.current_user_id()));

create function public.is_my_friend(other_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.friendships f
    where least(sender,recipient) = least(public.current_user_id(),other_id)
      and greatest(sender,recipient) = greatest(public.current_user_id(),other_id)
      and accepted_at is not null
  );
$$;

create function public.change_friendship(other_id uuid, operation text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  pair public.friendships%rowtype;
begin
  if me is null or me = other_id or not exists (
    select from public.users where id = other_id and auth_user_id is not null
  ) then raise exception 'Invalid profile'; end if;

  -- Both directions take the same lock, even before a row exists.
  perform pg_advisory_xact_lock(hashtextextended(least(me,other_id)::text || greatest(me,other_id)::text, 0));
  select * into pair from public.friendships
    where least(sender,recipient) = least(me,other_id)
      and greatest(sender,recipient) = greatest(me,other_id) for update;
  if operation = 'send' and pair.sender is null then
    if exists (select from public.friend_cooldowns where sender = me and recipient = other_id and retry_at > now())
      then raise exception 'Retry later'; end if;
    insert into public.friendships(sender, recipient) values (me, other_id);
    insert into public.friend_notifications(owner_id,actor_id,kind) values(other_id,me,'request');
  elsif operation in ('accept','send') and pair.recipient = me and pair.accepted_at is null then
    update public.friendships set accepted_at = now() where sender = other_id and recipient = me;
    delete from public.friend_notifications where owner_id = me and actor_id = other_id and kind = 'request';
    insert into public.friend_notifications(owner_id,actor_id,kind) values(other_id,me,'accepted');
  elsif (operation = 'withdraw' and pair.sender = me or operation = 'decline' and pair.recipient = me)
        and pair.accepted_at is null then
    delete from public.friendships where sender = pair.sender and recipient = pair.recipient;
    delete from public.friend_notifications where owner_id = pair.recipient and actor_id = pair.sender and kind = 'request';
    if operation = 'decline' then
      insert into public.friend_cooldowns values(other_id,me,now() + interval '168 hours')
        on conflict(sender,recipient) do update set retry_at = excluded.retry_at;
    end if;
  elsif operation = 'remove' and pair.accepted_at is not null then
    delete from public.friendships where sender = pair.sender and recipient = pair.recipient;
  else
    raise exception 'Relationship changed';
  end if;
end;
$$;

create function public.read_friend_notification(notification_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.friend_notifications set read_at = now()
    where owner_id = public.current_user_id() and id = notification_id and read_at is null;
$$;

create function public.friend_inbox() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'incoming', (select count(*) from public.friendships where recipient = public.current_user_id() and accepted_at is null),
    'unread', (select count(*) from public.friend_notifications where owner_id = public.current_user_id() and read_at is null)
  );
$$;

create function public.notification_page(page_offset integer default 0)
returns table(id uuid, actor_id uuid, name text, kind text, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select n.id, n.actor_id, u.name, n.kind, n.created_at, n.read_at
    from public.friend_notifications n join public.users u on u.id = n.actor_id
    where n.owner_id = public.current_user_id()
    order by n.created_at desc, n.id limit 50 offset page_offset;
$$;

revoke all on function public.is_my_friend(uuid), public.change_friendship(uuid,text),
  public.read_friend_notification(uuid), public.friend_inbox(), public.notification_page(integer) from public, anon;
grant execute on function public.is_my_friend(uuid), public.change_friendship(uuid,text),
  public.read_friend_notification(uuid), public.friend_inbox(), public.notification_page(integer) to authenticated;

create table public.event_going (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  profile_id uuid not null references public.users(id) on delete cascade,
  audience text not null default 'friends' check (audience in ('self','friends','all','participants')),
  comment text not null default '' check (char_length(comment) <= 500),
  created_at timestamptz not null default clock_timestamp(),
  unique(event_id, profile_id)
);
create index going_profile on public.event_going(profile_id,event_id);
alter table public.event_going enable row level security;
-- Only unanswered invitations live here. Participation lives in event_going.
create table public.event_invitations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  recipient uuid not null references public.users on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  unique(event_id,recipient)
);
create index invitations_recipient on public.event_invitations(recipient);
create table public.invitation_updates (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  owner_id uuid not null references public.users on delete cascade,
  actor_id uuid not null references public.users on delete cascade,
  kind text not null check (kind in ('joined','left')),
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz
);
create index invitation_updates_owner on public.invitation_updates(owner_id,created_at desc);
create index invitation_updates_event on public.invitation_updates(event_id);
alter table public.event_invitations enable row level security;
alter table public.invitation_updates enable row level security;
revoke all on public.event_invitations,public.invitation_updates from public,anon,authenticated;

-- Chat URLs must never be embedded in the events row, even for public events.
create table public.event_chats (
  event_id uuid primary key references public.events on delete cascade,
  url text not null check (url ~ '^https://[^/[:space:]?#]+[^[:space:]]*$' and length(url)<=2048)
);
alter table public.event_chats enable row level security;
revoke all on public.event_chats from public,anon,authenticated;
grant select,insert,update,delete on public.event_chats to authenticated;
create policy "Manage own event chat" on public.event_chats to authenticated
  using (public.current_user_role()<>'read-only' and exists(
    select from public.events e where e.id=event_id and e.organizer_id=public.current_user_id()));

create function public.invited_to(target_event uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.event_invitations where event_id=target_event and recipient=public.current_user_id())
    or exists(select from public.event_going where event_id=target_event and profile_id=public.current_user_id() and audience='participants');
$$;
revoke all on function public.invited_to(uuid) from public,anon,authenticated;
grant execute on function public.invited_to(uuid) to anon,authenticated;

create policy "Authenticated event read" on public.events for select to authenticated using ((not is_draft and ((visibility='invite' and public.invited_to(id)) or visibility = 'public' or (visibility = 'friends' and public.is_my_friend(organizer_id)))) or organizer_id = (select public.current_user_id()) or (select public.is_admin()) or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())));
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
create function public.save_event_batch(items jsonb, event_id uuid default null) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  payload jsonb;
  row_data public.events;
  local_start timestamp;
  local_end timestamp;
  zone text;
  saved_id uuid;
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
    if exists (select 1 from jsonb_object_keys(item) k where k not in ('title','description','start_date','end_date','timezone','location_name','address','category_id','website_url','registration_url','cost','organizer_id','latitude','longitude','start_time','end_time','image_path','visibility','event_kind','chat_url')) then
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
      insert into public.events (event_kind, visibility, title, description, start_date, end_date, starts_at, ends_at, timezone, location_name, address, category_id, website_url, registration_url, cost, organizer_id, latitude, longitude, image_path, pending_times) values (coalesce(row_data.event_kind, 'general'), row_data.visibility, row_data.title, row_data.description, row_data.start_date, row_data.end_date, row_data.starts_at, row_data.ends_at, row_data.timezone, row_data.location_name, row_data.address, row_data.category_id, row_data.website_url, row_data.registration_url, row_data.cost, row_data.organizer_id, row_data.latitude, row_data.longitude, row_data.image_path, row_data.pending_times) returning id into saved_id;
    else
      update public.events set visibility = case when item ? 'visibility' then row_data.visibility else visibility end, title = row_data.title, description = row_data.description, start_date = row_data.start_date, end_date = row_data.end_date, starts_at = row_data.starts_at, ends_at = row_data.ends_at, timezone = row_data.timezone, location_name = row_data.location_name, address = row_data.address, category_id = row_data.category_id, website_url = row_data.website_url, registration_url = row_data.registration_url, cost = row_data.cost, organizer_id = row_data.organizer_id, latitude = row_data.latitude, longitude = row_data.longitude, pending_times = row_data.pending_times, image_path = case when item ? 'image_path' then row_data.image_path else image_path end where id = event_id returning id into saved_id;
      if not found then raise exception 'Event not found'; end if;
    end if;
    if item ? 'chat_url' then
      if not exists(select from public.events e where e.id=saved_id and e.organizer_id=public.current_user_id()) then
        raise exception 'Only organizer may edit chat' using errcode='42501';
      end if;
      delete from public.event_chats c where c.event_id=saved_id;
      if nullif(item->>'chat_url','') is not null then
        insert into public.event_chats(event_id,url) values(saved_id,item->>'chat_url');
      end if;
    end if;
  end loop;
  return saved_id;
end;
$$;
revoke all on function public.save_event_batch(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.save_event_batch(jsonb,uuid) to authenticated;
create function public.save_local_events(items jsonb,event_id uuid default null) returns void
language plpgsql security invoker set search_path='' as $$
begin
  perform public.save_event_batch(items,event_id);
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
    'title', e.title, 'description', e.description, 'start_date', e.start_date, 'end_date', e.end_date,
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
      ('title','description','start_date','end_date','start_time','end_time','timezone','location_name','address','category_id','website_url','registration_url','cost','latitude','longitude','organizer_id')) then
      raise exception 'Unknown or protected import field';
    end if;
    patch := patch - 'organizer_id'; -- Never change the organizer through import, including inserts.
    if operation->>'action' = 'create' then
      insert into public.events (visibility) values ('public') returning id into target_id;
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
 select event_visibility = 'public' or event_organizer = public.current_user_id()
   or (event_visibility = 'friends' and public.is_my_friend(event_organizer));
$$;
revoke all on function public.event_audience_visible(text,uuid) from public;
grant execute on function public.event_audience_visible(text,uuid) to anon, authenticated;
create policy "Insert own favorites" on public.event_favorites for insert to authenticated
  with check (
    user_id = (select public.current_user_id())
    and exists (select 1 from public.events e where e.id = event_id and not e.is_draft and (public.event_audience_visible(e.visibility,e.organizer_id) or (e.visibility='invite' and public.invited_to(e.id))))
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
    (not e.is_draft and (public.event_audience_visible(e.visibility,e.organizer_id) or (e.visibility='invite' and public.invited_to(e.id))))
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
 if not coalesce((public.event_audience_visible(e.visibility,e.organizer_id) or (e.visibility='invite' and public.invited_to(e.id))),false) then
   return jsonb_build_object('status','private');
 end if;
 select name into category_name from public.categories where id = e.category_id;
 return jsonb_build_object('status','available','event', (to_jsonb(e) - 'pending_times') || jsonb_build_object('category',jsonb_build_object('name',category_name)));
end;
$$;
revoke all on function public.shared_event(uuid) from public, anon, authenticated;
grant execute on function public.shared_event(uuid) to anon, authenticated;

-- PostgREST computed field for both top-level and embedded event queries.
create function public.in_event_audience(public.events) returns boolean
language sql stable set search_path = '' as $$
  select not $1.is_draft and (public.event_audience_visible($1.visibility,$1.organizer_id) or ($1.visibility='invite' and public.invited_to($1.id)));
$$;
revoke all on function public.in_event_audience(public.events) from public;
grant execute on function public.in_event_audience(public.events) to authenticated, anon;

create function public.people_page(section text, term text default '', page_offset integer default 0)
returns table(id uuid, name text, relation text, retry_at timestamptz, follows_you boolean, organized bigint)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := public.current_user_id();
begin
  if me is null then raise exception 'Authentication required'; end if;
  return query
    with candidates as materialized (
      select u.id, u.name, case
        when u.id = me then 'self'
        when f.accepted_at is not null then 'friend'
        when f.sender = me then 'outgoing'
        when f.recipient = me then 'incoming'
        else 'none' end as state
      from public.users u
      left join public.friendships f on least(f.sender,f.recipient) = least(me,u.id)
        and greatest(f.sender,f.recipient) = greatest(me,u.id)
      where (u.auth_user_id is not null or section = 'subscriptions') and case section
        when 'profile' then lower(u.name) = lower(term)
        when 'search' then u.id <> me and term <> '' and
          (lower(u.name) = lower(term) or (length(term) >= 3 and starts_with(lower(u.name),lower(term))))
        when 'friends' then f.accepted_at is not null
        when 'incoming' then f.recipient = me and f.accepted_at is null
        when 'outgoing' then f.sender = me and f.accepted_at is null
        when 'subscriptions' then exists(select from public.user_subscriptions s where s.subscriber_id = me and s.publisher_id = u.id)
        else false end
      order by (lower(u.name) = lower(term)) desc, lower(u.name), u.id
      limit 50 offset page_offset
    )
    select c.id, c.name, c.state, d.retry_at,
      section = 'subscriptions' and exists(select from public.user_subscriptions s where s.subscriber_id = c.id and s.publisher_id = me),
      (select count(*) from public.events e where e.organizer_id = c.id and public.in_event_audience(e)
        and e.end_date >= (now() at time zone e.timezone)::date)
    from candidates c left join public.friend_cooldowns d on d.sender = me and d.recipient = c.id and d.retry_at > now()
    order by (lower(c.name) = lower(term)) desc, lower(c.name), c.id;
end;
$$;

create function public.organized_events(profile_id uuid, page_offset integer default 0)
returns setof public.events language sql stable set search_path = '' as $$
  select e.* from public.events e where e.organizer_id = profile_id
    and public.in_event_audience(e) and e.end_date >= (now() at time zone e.timezone)::date
    order by e.start_date, e.id limit 50 offset page_offset;
$$;
revoke all on function public.people_page(text,text,integer), public.organized_events(uuid,integer) from public, anon;
grant execute on function public.people_page(text,text,integer), public.organized_events(uuid,integer) to authenticated;

-- Going marks and internal event notices. All client access goes through scoped RPCs.
create schema going_private;
revoke all on schema going_private from public, anon, authenticated;

-- Set the default once, only for the organizer creating their own personal event.
create function going_private.initial_organizer_mark() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.event_kind='personal' and new.organizer_id = public.current_user_id() then
    insert into public.event_going(event_id,profile_id,audience)
    values (new.id,new.organizer_id,case new.visibility
      when 'public' then 'all'
      when 'friends' then 'friends'
      when 'creator' then 'self'
      when 'invite' then 'participants'
    end);
  end if;
  return new;
end;
$$;
revoke all on function going_private.initial_organizer_mark() from public,anon,authenticated;
create trigger initial_organizer_mark after insert on public.events
  for each row execute function going_private.initial_organizer_mark();



-- A removed mark must not revive an old match when the user marks the event again.
create table public.event_notices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('match','changed','deleted')),
  mark_id uuid references public.event_going(id) on delete cascade,
  other_mark uuid references public.event_going(id) on delete cascade,
  deleted_title text,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  check ((kind='deleted') = (deleted_title is not null)),
  check ((kind='deleted') = (mark_id is null)),
  check ((kind='match') = (other_mark is not null))
);
create index event_notices_owner on public.event_notices(owner_id,created_at desc);
create index notices_mark on public.event_notices(mark_id);
create index notices_other on public.event_notices(other_mark);
alter table public.event_notices enable row level security;
revoke all on public.event_going,public.event_notices from public,anon,authenticated;

create function going_private.friends(a uuid,b uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(select from public.friendships f where f.accepted_at is not null
    and ((f.sender=a and f.recipient=b) or (f.sender=b and f.recipient=a)));
$$;

-- This function runs only inside security-definer functions and views.
create function going_private.member(e public.events,viewer uuid) returns boolean
language sql stable set search_path='' as $$
  select viewer is not null and (e.organizer_id is not distinct from viewer or exists(
    select from public.event_going where event_id=e.id and profile_id=viewer and audience='participants'));
$$;
create function going_private.allowed(e public.events,viewer uuid) returns boolean
language sql stable set search_path = '' as $$
  select viewer is not null and not e.is_draft and
    (e.visibility='public' or e.organizer_id is not distinct from viewer
      or (e.visibility='invite' and (going_private.member(e,viewer) or exists(
        select from public.event_invitations where event_id=e.id and recipient=viewer)))
      or (e.visibility='friends' and going_private.friends(viewer,e.organizer_id)));
$$;

-- Also check the author's access. A friendship break hides a mark without deleting it.
create view going_private.active as
  select g.*,u.name from public.event_going g
  join public.users u on u.id=g.profile_id and u.auth_user_id is not null
  join public.events e on e.id=g.event_id
  where going_private.allowed(e,g.profile_id) and e.end_date >= (now() at time zone e.timezone)::date;

create view going_private.visible as
  select g.*,public.is_my_friend(g.profile_id) as friend
  from going_private.active g join public.events e on e.id=g.event_id
  where going_private.allowed(e,public.current_user_id())
    and (g.profile_id=public.current_user_id() or g.audience='all'
      or (g.audience='participants' and going_private.member(e,public.current_user_id()))
      or (g.audience='friends' and public.is_my_friend(g.profile_id)));

create function public.set_going(target_event uuid, audience_value text, comment_text text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  e public.events;
  added uuid;
begin
  -- Serialize writers for the same event, including simultaneous first marks.
  select * into e from public.events where id=target_event for update;
  if not found or not going_private.allowed(e,me) or e.end_date < (now() at time zone e.timezone)::date then
    raise exception 'Event unavailable' using errcode='42501';
  end if;
  if e.visibility='invite' then
    if audience_value is not null and audience_value<>'participants' then raise exception 'Fixed audience' using errcode='42501'; end if;
    if me is distinct from e.organizer_id then
      if audience_value is null then raise exception 'Use leave' using errcode='42501'; end if;
      update public.event_going set comment=comment_text where profile_id=me and event_id=e.id and audience='participants';
      if not found then raise exception 'Accept first' using errcode='42501'; end if;
      return;
    end if;
  elsif audience_value='participants' then raise exception 'Invalid audience' using errcode='42501';
  end if;
  if audience_value is null then
    delete from public.event_going where event_id=e.id and profile_id=me;
    return;
  end if;
  update public.event_going set audience=audience_value,comment=comment_text
    where event_id=e.id and profile_id=me;
  if found then return; end if;
  insert into public.event_going(event_id,profile_id,audience,comment)
    values(e.id,me,audience_value,comment_text) returning id into added;
  if e.visibility <> 'invite' and audience_value <> 'self' then
    insert into public.event_notices(owner_id,kind,mark_id,other_mark)
      select g.profile_id,'match',g.id,added from going_private.visible g
      where g.event_id=e.id and g.friend and g.profile_id<>me;
  end if;
end;
$$;

create function public.going_summary(target_event uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with marks as materialized (select * from going_private.visible where event_id=target_event),
  others as (select * from marks where profile_id<>public.current_user_id())
  select (case when e.visibility='invite' then jsonb_build_object(
    'invite',true,
    'host',e.organizer_id=public.current_user_id(),
    'pending',(select id from public.event_invitations where event_id=e.id and recipient=public.current_user_id()),
    'token',(select id from marks where profile_id=public.current_user_id() and audience='participants'),
    'counts',case when e.organizer_id=public.current_user_id() then jsonb_build_array(
      (select count(*) from marks where profile_id<>e.organizer_id),
      (select count(*) from public.event_invitations where event_id=e.id)) end) else '{}'::jsonb end) ||
    jsonb_strip_nulls(jsonb_build_object('chat',case when e.visibility<>'invite' or going_private.member(e,public.current_user_id())
      then (select url from public.event_chats where event_id=e.id) end)) || jsonb_build_object(
    'mine',(select jsonb_build_object('audience',audience,'comment',comment) from marks where profile_id=public.current_user_id()),
    'total',(select count(*) from others),
    'names',array(select name from others order by friend desc,lower(name),profile_id limit 4))
  from public.events e where e.id=target_event and going_private.allowed(e,public.current_user_id())
    and e.end_date >= (now() at time zone e.timezone)::date;
$$;

create function public.going_people(target_event uuid,page_offset integer default 0)
returns table(name text,comment text,friend boolean)
language sql stable security definer set search_path = '' as $$
  select g.name,g.comment,g.friend from going_private.visible g
    where g.event_id=target_event and g.profile_id<>public.current_user_id()
    order by g.friend desc,lower(g.name),g.profile_id limit 50 offset page_offset;
$$;

create function public.people_with_plans(section text,term text default '',page_offset integer default 0)
returns table(id uuid,name text,relation text,retry_at timestamptz,follows_you boolean,organized bigint,going bigint)
language sql stable security definer set search_path = '' as $$
  select p.*,case when $1='friends' then
    (select count(*) from going_private.visible g where g.profile_id=p.id) else 0 end
  from public.people_page($1,$2,$3) p;
$$;

-- NULL means the viewer's own plans, with organization included even without a mark.
create function public.plan_page(target_profile uuid default null,page_offset integer default 0)
returns table(item jsonb,organizing boolean,audience text,comment text,day_key text)
language sql stable security definer set search_path = '' as $$
  with plans as (
    select e as ev,g.audience,g.comment,
      (now() at time zone e.timezone)::date as today
    from public.events e left join going_private.visible g
      on g.event_id=e.id and g.profile_id=coalesce(target_profile,public.current_user_id())
    where going_private.allowed(e,public.current_user_id())
      and e.end_date >= (now() at time zone e.timezone)::date
      and (g.id is not null or (target_profile is null and e.organizer_id=public.current_user_id()))
  )
  select (to_jsonb(p.ev)-'pending_times') || jsonb_build_object('category',jsonb_build_object('name',c.name)),
    target_profile is null and (p.ev).organizer_id is not distinct from public.current_user_id(),
    case when target_profile is null then p.audience end, p.comment,
    case (p.ev).start_date-p.today when 0 then 'today' when 1 then 'tomorrow'
      else case when (p.ev).start_date<p.today then 'ongoing' else (p.ev).start_date::text end end
  from plans p join public.categories c on c.id=(p.ev).category_id
  order by case (p.ev).start_date-p.today when 0 then 0 when 1 then 1
    else case when (p.ev).start_date<p.today then 2 else 3 end end,
    (p.ev).start_date, (p.ev).starts_at at time zone (p.ev).timezone nulls last, (p.ev).id
  limit 50 offset page_offset;
$$;

-- Computed PostgREST filter. Never trust a client-supplied organizer or visibility.
create function public.in_friend_plans(public.events) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from public.events e where e.id=$1.id and public.in_event_audience(e)
    and e.end_date >= (now() at time zone e.timezone)::date
    and (e.organizer_id=public.current_user_id() or (public.is_my_friend(e.organizer_id) and (e.visibility<>'invite' or going_private.member(e,public.current_user_id())))
      or exists(select from going_private.visible g where g.event_id=e.id and g.friend)));
$$;

create function going_private.event_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' then
    insert into public.event_notices(owner_id,kind,deleted_title)
      select g.profile_id,'deleted',old.title from public.event_going g
      where g.event_id=old.id and going_private.allowed(old,g.profile_id)
        and old.end_date >= (now() at time zone old.timezone)::date;
    return old;
  end if;
  if old.organizer_id is distinct from new.organizer_id or old.visibility is distinct from new.visibility then
    delete from public.event_invitations where event_id=new.id;
  end if;
  if old.visibility<>'invite' and new.visibility='invite' then
    delete from public.event_going where event_id=new.id and profile_id is distinct from new.organizer_id;
    update public.event_going set audience='participants' where event_id=new.id;
  elsif old.visibility='invite' and new.visibility<>'invite' then
    delete from public.event_going g where g.event_id=new.id and not going_private.allowed(new,g.profile_id);
    update public.event_going set audience='self' where event_id=new.id;
  elsif old.visibility is distinct from new.visibility then
    delete from public.event_going g where g.event_id=new.id
      and going_private.allowed(old,g.profile_id) and not going_private.allowed(new,g.profile_id);
  end if;
  if old.organizer_id is distinct from new.organizer_id or old.visibility is distinct from new.visibility
      or old.is_draft is distinct from new.is_draft then
    delete from public.invitation_updates n where n.event_id=new.id
      and n.owner_id is distinct from new.organizer_id and not going_private.allowed(new,n.owner_id);
  end if;
  if not old.is_draft and not new.is_draft and
    (old.start_date,old.end_date,old.starts_at,old.ends_at,old.timezone,old.location_name,old.address,old.latitude,old.longitude)
    is distinct from
    (new.start_date,new.end_date,new.starts_at,new.ends_at,new.timezone,new.location_name,new.address,new.latitude,new.longitude)
  then
    insert into public.event_notices(owner_id,kind,mark_id)
      select g.profile_id,'changed',g.id from going_private.active g where g.event_id=new.id;
  end if;
  return new;
end;
$$;
create trigger going_before_delete before delete on public.events
  for each row execute function going_private.event_change();
create trigger going_after_update after update on public.events
  for each row execute function going_private.event_change();

create function going_private.profile_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.events e where e.organizer_id=old.id and
    e.end_date >= (now() at time zone e.timezone)::date;
  delete from public.event_going g using public.events e where g.profile_id=old.id and g.event_id=e.id
    and e.end_date >= (now() at time zone e.timezone)::date;
  delete from public.event_invitations where recipient=old.id;
  return old;
end;
$$;
create trigger going_account_removed after update of auth_user_id on public.users
  for each row when (old.auth_user_id is not null and new.auth_user_id is null)
  execute function going_private.profile_removed();
create trigger going_profile_removed before delete on public.users
  for each row execute function going_private.profile_removed();

create view going_private.inbox as
  select n.id,n.kind,u.name,null::uuid as event_id,null::text as title,n.created_at,n.read_at
  from public.friend_notifications n join public.users u on u.id=n.actor_id
  where n.owner_id=public.current_user_id()
  union all
  select n.id,n.kind,other.name,e.id,coalesce(n.deleted_title,e.title),n.created_at,n.read_at
  from public.event_notices n
  left join going_private.visible mine on mine.id=n.mark_id
  left join going_private.visible other on other.id=n.other_mark
  left join public.events e on e.id=mine.event_id
  where n.owner_id=public.current_user_id() and (
    n.kind='deleted' or (mine.id is not null and (n.kind='changed'
      or (other.friend and mine.audience<>'self'))))
  union all
  select i.id,'invite',u.name,e.id,e.title,i.created_at,i.read_at
  from public.event_invitations i join public.events e on e.id=i.event_id join public.users u on u.id=e.organizer_id
  where i.recipient=public.current_user_id() and not e.is_draft and e.end_date >= (now() at time zone e.timezone)::date
  union all
  select n.id,n.kind,u.name,e.id,e.title,n.created_at,n.read_at
  from public.invitation_updates n join public.events e on e.id=n.event_id join public.users u on u.id=n.actor_id
  where n.owner_id=public.current_user_id() and going_private.allowed(e,n.owner_id);

create function public.social_inbox() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.friend_inbox() || jsonb_build_object('unread',
    (select count(*) from going_private.inbox where read_at is null));
$$;
create function public.social_notices(page_offset integer default 0)
returns table(id uuid,kind text,name text,event_id uuid,title text,created_at timestamptz,read_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select * from going_private.inbox n order by n.created_at desc,n.id limit 50 offset page_offset;
$$;
create function public.read_social_notice(notification_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.event_invitations set read_at=now() where id=notification_id and recipient=public.current_user_id() and read_at is null;
  update public.invitation_updates set read_at=now() where id=notification_id and owner_id=public.current_user_id() and read_at is null;
  perform public.read_friend_notification(notification_id);
  update public.event_notices set read_at=now() where owner_id=public.current_user_id()
    and id=notification_id and read_at is null;
end;
$$;

revoke all on all functions in schema going_private from public,anon,authenticated;
revoke all on all tables in schema going_private from public,anon,authenticated;
revoke all on function public.set_going(uuid,text,text),public.going_summary(uuid),public.going_people(uuid,integer),
  public.people_with_plans(text,text,integer),public.plan_page(uuid,integer),public.in_friend_plans(public.events),
  public.social_inbox(),public.social_notices(integer),public.read_social_notice(uuid) from public,anon,authenticated;
grant execute on function public.set_going(uuid,text,text),public.going_summary(uuid),public.going_people(uuid,integer),
  public.people_with_plans(text,text,integer),public.plan_page(uuid,integer),public.in_friend_plans(public.events),
  public.social_inbox(),public.social_notices(integer),public.read_social_notice(uuid) to authenticated;

-- One replaceable object per profile. Paths use public profile IDs, never Auth IDs.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('avatars','avatars',false,1048576,array['image/jpeg']);

create policy "View profile avatars" on storage.objects for select to authenticated
using (bucket_id='avatars' and (select public.current_user_id()) is not null);
create policy "Upload own avatar" on storage.objects for insert to authenticated
with check (bucket_id='avatars' and name=(select public.current_user_id())::text || '.jpg');
create policy "Replace own avatar" on storage.objects for update to authenticated
using (bucket_id='avatars' and name=(select public.current_user_id())::text || '.jpg')
with check (bucket_id='avatars' and name=(select public.current_user_id())::text || '.jpg');

-- Resolve the usernames already shown on a page in one batch, skipping missing images.
create function public.profile_avatars(profile_names text[])
returns table(profile_name text, object_path text)
language sql stable security definer set search_path = '' as $$
  select u.name, o.name from public.users u
    join storage.objects o on o.bucket_id='avatars' and o.name=u.id::text || '.jpg'
    where (select public.current_user_id()) is not null
      and u.auth_user_id is not null and u.name=any(profile_names[1:100]);
$$;
revoke all on function public.profile_avatars(text[]) from public,anon,authenticated;
grant execute on function public.profile_avatars(text[]) to authenticated;

create function public.my_plan_page(page_offset integer default 0)
returns table(item jsonb,organizing boolean,audience text,comment text,day_key text,crowd jsonb)
language sql stable set search_path = '' as $$
  select p.*, summary.value - array['mine','token','chat','host','counts','pending','invite']
  from public.plan_page(null,page_offset) p
    cross join lateral public.going_summary((p.item->>'id')::uuid) summary(value);
$$;
revoke all on function public.my_plan_page(integer) from public,anon,authenticated;
grant execute on function public.my_plan_page(integer) to authenticated;
create function public.invitation_people(target_event uuid,section text,term text default '',page_offset integer default 0)
returns table(id uuid,name text,token uuid)
language plpgsql stable security definer set search_path='' as $$
declare me uuid := public.current_user_id();
begin
  if me is null or not exists(select from public.events e where e.id=target_event and e.organizer_id=me
      and e.visibility='invite' and not e.is_draft and e.end_date >= (now() at time zone e.timezone)::date)
    then raise exception 'Unavailable' using errcode='42501'; end if;
  return query select u.id,u.name,coalesce(i.id,g.id)
    from public.users u
    left join public.event_invitations i on i.event_id=target_event and i.recipient=u.id
    left join public.event_going g on g.event_id=target_event and g.profile_id=u.id
    where u.id<>me and u.auth_user_id is not null and strpos(lower(u.name),lower(term))>0 and
      case section when 'pending' then i.id is not null when 'members' then g.audience='participants'
        when 'friends' then i.id is null and g.id is null and public.is_my_friend(u.id) else false end
    order by lower(u.name),u.id limit 50 offset page_offset;
end;
$$;

create function public.invite_friends(target_event uuid,recipients uuid[]) returns setof uuid
language plpgsql security definer set search_path='' as $$
declare me uuid := public.current_user_id(); who uuid;
begin
  perform from public.events e where e.id=target_event and e.organizer_id=me and e.visibility='invite'
    and not e.is_draft and e.end_date >= (now() at time zone e.timezone)::date for update;
  if not found or public.current_user_role()='read-only' then raise exception 'Unavailable' using errcode='42501'; end if;
  for who in select distinct unnest(recipients) order by 1 loop
    perform from public.friendships f where f.accepted_at is not null and
      ((f.sender=me and f.recipient=who) or (f.sender=who and f.recipient=me)) for key share;
    if found and exists(select from public.users where id=who and auth_user_id is not null)
        and not exists(select from public.event_going where profile_id=who and event_id=target_event) then
      insert into public.event_invitations(event_id,recipient) values(target_event,who) on conflict do nothing;
      return next who;
    end if;
  end loop;
end;
$$;

-- Token identifies a particular invitation or mark, so stale clicks cannot affect a later invitation.
create function public.answer_invitation(target_event uuid,token uuid,operation text) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid := public.current_user_id(); e public.events; who uuid;
begin
  select * into e from public.events where id=target_event for update;
  if not found or me is null or e.visibility<>'invite' or e.is_draft or e.organizer_id is null
      or e.end_date < (now() at time zone e.timezone)::date then raise exception 'Unavailable' using errcode='42501'; end if;
  if operation in ('accept','decline','revoke') then
    delete from public.event_invitations where id=token and event_id=e.id
      and (case when operation='revoke' then me=e.organizer_id and public.current_user_role()<>'read-only' else recipient=me end)
      returning recipient into who;
    if not found then raise exception 'Invitation unavailable' using errcode='42501'; end if;
    if operation='accept' then
      insert into public.event_going(event_id,profile_id,audience) values(e.id,me,'participants');
      insert into public.invitation_updates(event_id,owner_id,actor_id,kind) values(e.id,e.organizer_id,me,'joined');
    end if;
  elsif operation in ('leave','exclude') then
    delete from public.event_going where id=token and event_id=e.id and audience='participants' and profile_id<>e.organizer_id
      and (case when operation='exclude' then me=e.organizer_id and public.current_user_role()<>'read-only' else profile_id=me end)
      returning profile_id into who;
    if not found then raise exception 'Participation unavailable' using errcode='42501'; end if;
    delete from public.invitation_updates where event_id=e.id and owner_id=who;
    if operation='leave' then
      insert into public.invitation_updates(event_id,owner_id,actor_id,kind) values(e.id,e.organizer_id,me,'left');
    end if;
  else raise exception 'Unknown operation'; end if;
end;
$$;

create function going_private.remove_pending() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from public.event_invitations i using public.events e where i.event_id=e.id and
    ((e.organizer_id=old.sender and i.recipient=old.recipient) or
     (e.organizer_id=old.recipient and i.recipient=old.sender));
  delete from public.invitation_updates n using public.events e
    where n.event_id=e.id and e.visibility='friends' and
      ((e.organizer_id=old.sender and n.owner_id=old.recipient) or
       (e.organizer_id=old.recipient and n.owner_id=old.sender));
  return old;
end;
$$;
create trigger cancel_pending after delete on public.friendships for each row
  when (old.accepted_at is not null) execute function going_private.remove_pending();
revoke all on function going_private.remove_pending(),going_private.member(public.events,uuid) from public,anon,authenticated;
revoke all on function public.invitation_people(uuid,text,text,integer),public.invite_friends(uuid,uuid[]),
  public.answer_invitation(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.invitation_people(uuid,text,text,integer),public.invite_friends(uuid,uuid[]),
  public.answer_invitation(uuid,uuid,text) to authenticated;
commit;
