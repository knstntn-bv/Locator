-- Existing profiles are intentionally left unnamed for manual assignment.
begin;
alter table public.users add column name text;
alter table public.users add constraint users_name_format check (name ~ '^[A-Za-zА-Яа-яЁё0-9._-]+$');
create unique index users_name_unique_idx on public.users(lower(name));
-- Enforce names for new writes, while permitting existing unnamed rows until backfill.
alter table public.users add constraint users_name_required check (name is not null) not valid;
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (auth_user_id, role, name)
    values (new.id, 'user', new.raw_user_meta_data ->> 'name');
  return new;
end;
$$;
drop function public.admin_list_users();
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
revoke all on function public.admin_list_users() from public, anon, authenticated;
grant execute on function public.admin_list_users() to authenticated;
commit;
