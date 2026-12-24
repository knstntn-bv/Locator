create or replace function public.going_people(target_event uuid,page_offset integer default 0)
returns table(name text,comment text,friend boolean)
language sql stable security definer set search_path = '' as $$
  select g.name,g.comment,g.friend from going_private.visible g
    where g.event_id=target_event and g.profile_id<>public.current_user_id()
    order by g.friend desc,lower(g.name),g.profile_id limit 50 offset page_offset;
$$;
