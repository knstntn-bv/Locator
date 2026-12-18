begin;
create function public.event_organizer_name(event_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select u.name from public.events e
  join public.users u on u.id = e.organizer_id
  where e.id = event_id and (
    (not e.is_draft and e.visibility = 'public')
    or e.creator_id = public.current_user_id()
    or public.is_admin()
  );
$$;
revoke all on function public.event_organizer_name(uuid) from public, anon, authenticated;
grant execute on function public.event_organizer_name(uuid) to anon, authenticated;

commit;
