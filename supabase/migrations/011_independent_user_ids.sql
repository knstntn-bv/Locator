-- Preserve existing profile IDs and all event references. New profiles get independent UUIDs.
begin;
alter table public.users add column auth_user_id uuid;
update public.users set auth_user_id = id;
alter table public.users drop constraint users_id_fkey;
alter table public.users alter column id set default gen_random_uuid();
alter table public.users add constraint users_auth_user_id_key unique (auth_user_id);
alter table public.users add constraint users_auth_user_id_fkey foreign key (auth_user_id) references auth.users(id) on delete set null;
create function public.current_user_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.users where auth_user_id = (select auth.uid());
$$;
revoke all on function public.current_user_id() from public, anon, authenticated;
grant execute on function public.current_user_id() to authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (auth_user_id, role) values (new.id, 'user');
  return new;
end;
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users where auth_user_id = (select auth.uid()) and role = 'admin');
$$;
create or replace function public.admin_list_users() returns table (id uuid, email text, role text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  return query select u.id, a.email::text, u.role, u.created_at
    from public.users u left join auth.users a on a.id = u.auth_user_id order by u.created_at, u.id;
end;
$$;
alter policy "Read own user" on public.users using (auth_user_id = (select auth.uid()));
alter table public.events alter column creator_id set default public.current_user_id();
alter policy "Admin event insert" on public.events with check (
  (select public.is_admin()) and creator_id = (select public.current_user_id())
);
commit;
