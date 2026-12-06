begin;
create or replace function public.clear_all_events() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  -- Explicit predicate is required by safe-update protection. ID is never NULL.
  delete from public.events where id is not null;
end;
$$;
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
commit;
