begin;

alter table public.users drop constraint users_role_check;
alter table public.users add constraint users_role_check
  check (role in ('user', 'admin', 'curator', 'read-only'));

create or replace function public.admin_set_user_role(target_id uuid, new_role text) returns void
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

commit;

