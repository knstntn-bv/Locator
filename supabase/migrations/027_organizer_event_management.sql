begin;
alter policy "Own event update" on public.events
 using (organizer_id = (select public.current_user_id())) with check (organizer_id = (select public.current_user_id()));
alter policy "Own event delete" on public.events using (organizer_id = (select public.current_user_id()));
-- Organizers must be able to read private events and drafts to manage them.
alter policy "Authenticated event read" on public.events using (
 (not is_draft and visibility = 'public') or creator_id = (select public.current_user_id())
 or organizer_id = (select public.current_user_id()) or (select public.is_admin())
);
create or replace function public.protect_user_event() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and not public.is_admin() then
    if new.organizer_id is distinct from public.current_user_id() or (TG_OP = 'INSERT' and new.creator_id is distinct from public.current_user_id()) then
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
create or replace function public.event_organizer_name(event_id uuid) returns text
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
commit;
