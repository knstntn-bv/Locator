-- Cumulative application schema for a NEW Supabase project only.
-- Structure current through: 008_admin_users.sql (004 contains seed data only).
-- Requires Supabase-provided roles anon and authenticated auth.users, auth.uid() and gen_random_uuid().
-- Alternative to applying structural migrations, not an additional migration.
-- Seed data is intentionally excluded; apply the compatible seed separately.
begin;

create table public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  description text not null default '',
  start_date date not null,
  end_date date not null,
  start_time time without time zone,
  end_time time without time zone,
  timezone text not null default 'Europe/Moscow',
  location_name text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  constraint event_dates check (end_date >= start_date),
  constraint event_times check (
    end_date > start_date or start_time is null or end_time is null or end_time > start_time
  )
);

create index events_dates_idx on public.events (start_date, end_date);
alter table public.events enable row level security;
revoke all on table public.events from anon, authenticated;
grant select on table public.events to anon;
create policy "Public read for POC events" on public.events for select to anon using (true);

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);
alter table public.users enable row level security;
revoke all on public.users from anon, authenticated;
grant select on public.users to authenticated;
create policy "Read own user" on public.users for select to authenticated using (id = (select auth.uid()));

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id, role) values (new.id, 'user');
  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();
insert into public.users (id) select id from auth.users on conflict (id) do nothing;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users where id = (select auth.uid()) and role = 'admin');
$$;
revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;
grant select, insert on public.events to authenticated;
grant update (title, description, start_date, end_date, start_time, end_time, timezone, location_name, latitude, longitude) on public.events to authenticated;
create policy "Authenticated event read" on public.events for select to authenticated using (true);
create policy "Admin event insert" on public.events for insert to authenticated with check ((select public.is_admin()));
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
create function public.admin_list_users() returns table (id uuid, email text, role text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  return query select u.id, a.email::text, u.role, u.created_at
    from public.users u join auth.users a on a.id = u.id order by u.created_at, u.id;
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
commit;
