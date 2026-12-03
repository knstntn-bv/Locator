begin;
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
