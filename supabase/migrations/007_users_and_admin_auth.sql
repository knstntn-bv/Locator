begin;
drop policy "Temporary public event import" on public.events;
drop policy "Temporary public event update" on public.events;
revoke insert on public.events from anon;
revoke update (title, description, start_date, end_date, start_time, end_time, timezone, location_name, latitude, longitude) on public.events from anon;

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

create or replace function public.clear_all_events() returns void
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
commit;
