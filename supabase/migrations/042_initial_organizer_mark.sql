begin;

-- Set the default once, only for the organizer creating their own personal event.
create function going_private.initial_organizer_mark() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.event_kind='personal' and new.organizer_id = public.current_user_id() then
    insert into public.event_going(event_id,profile_id,audience)
    values (new.id,new.organizer_id,case new.visibility
      when 'public' then 'all'
      when 'friends' then 'friends'
      when 'creator' then 'self'
      when 'invite' then 'participants'
    end);
  end if;
  return new;
end;
$$;
revoke all on function going_private.initial_organizer_mark() from public,anon,authenticated;
create trigger initial_organizer_mark after insert on public.events
  for each row execute function going_private.initial_organizer_mark();

commit;
