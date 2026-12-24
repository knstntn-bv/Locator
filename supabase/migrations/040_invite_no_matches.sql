begin;

create or replace function public.set_going(target_event uuid, audience_value text, comment_text text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  e public.events;
  added uuid;
begin
  -- Serialize writers for the same event, including simultaneous first marks.
  select * into e from public.events where id=target_event for update;
  if not found or not going_private.allowed(e,me) or e.end_date < (now() at time zone e.timezone)::date then
    raise exception 'Event unavailable' using errcode='42501';
  end if;
  if e.visibility='invite' then
    if audience_value is not null and audience_value<>'participants' then raise exception 'Fixed audience' using errcode='42501'; end if;
    if me is distinct from e.organizer_id then
      if audience_value is null then raise exception 'Use leave' using errcode='42501'; end if;
      update public.event_going set comment=comment_text where profile_id=me and event_id=e.id and audience='participants';
      if not found then raise exception 'Accept first' using errcode='42501'; end if;
      return;
    end if;
  elsif audience_value='participants' then raise exception 'Invalid audience' using errcode='42501';
  end if;
  if audience_value is null then
    delete from public.event_going where event_id=e.id and profile_id=me;
    return;
  end if;
  update public.event_going set audience=audience_value,comment=comment_text
    where event_id=e.id and profile_id=me;
  if found then return; end if;
  insert into public.event_going(event_id,profile_id,audience,comment)
    values(e.id,me,audience_value,comment_text) returning id into added;
  if e.visibility <> 'invite' and audience_value <> 'self' then
    insert into public.event_notices(owner_id,kind,mark_id,other_mark)
      select g.profile_id,'match',g.id,added from going_private.visible g
      where g.event_id=e.id and g.friend and g.profile_id<>me;
  end if;
end;
$$;

create or replace function public.answer_invitation(target_event uuid,token uuid,operation text) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid := public.current_user_id(); e public.events; who uuid;
begin
  select * into e from public.events where id=target_event for update;
  if not found or me is null or e.visibility<>'invite' or e.is_draft or e.organizer_id is null
      or e.end_date < (now() at time zone e.timezone)::date then raise exception 'Unavailable' using errcode='42501'; end if;
  if operation in ('accept','decline','revoke') then
    delete from public.event_invitations where id=token and event_id=e.id
      and (case when operation='revoke' then me=e.organizer_id and public.current_user_role()<>'read-only' else recipient=me end)
      returning recipient into who;
    if not found then raise exception 'Invitation unavailable' using errcode='42501'; end if;
    if operation='accept' then
      insert into public.event_going(event_id,profile_id,audience) values(e.id,me,'participants');
      insert into public.invitation_updates(event_id,owner_id,actor_id,kind) values(e.id,e.organizer_id,me,'joined');
    end if;
  elsif operation in ('leave','exclude') then
    delete from public.event_going where id=token and event_id=e.id and audience='participants' and profile_id<>e.organizer_id
      and (case when operation='exclude' then me=e.organizer_id and public.current_user_role()<>'read-only' else profile_id=me end)
      returning profile_id into who;
    if not found then raise exception 'Participation unavailable' using errcode='42501'; end if;
    delete from public.invitation_updates where event_id=e.id and owner_id=who;
    if operation='leave' then
      insert into public.invitation_updates(event_id,owner_id,actor_id,kind) values(e.id,e.organizer_id,me,'left');
    end if;
  else raise exception 'Unknown operation'; end if;
end;
$$;

commit;
