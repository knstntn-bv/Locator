begin;

create or replace function going_private.event_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' then
    insert into public.event_notices(owner_id,kind,deleted_title)
      select g.profile_id,'deleted',old.title from public.event_going g
      where g.event_id=old.id and going_private.allowed(old,g.profile_id)
        and old.end_date >= (now() at time zone old.timezone)::date;
    return old;
  end if;
  if old.organizer_id is distinct from new.organizer_id or old.visibility is distinct from new.visibility then
    delete from public.event_invitations where event_id=new.id;
  end if;
  if old.visibility<>'invite' and new.visibility='invite' then
    delete from public.event_going where event_id=new.id and profile_id is distinct from new.organizer_id;
    update public.event_going set audience='participants' where event_id=new.id;
  elsif old.visibility='invite' and new.visibility<>'invite' then
    delete from public.event_going g where g.event_id=new.id and not going_private.allowed(new,g.profile_id);
    update public.event_going set audience='self' where event_id=new.id;
  elsif old.visibility is distinct from new.visibility then
    delete from public.event_going g where g.event_id=new.id
      and going_private.allowed(old,g.profile_id) and not going_private.allowed(new,g.profile_id);
  end if;
  if old.organizer_id is distinct from new.organizer_id or old.visibility is distinct from new.visibility
      or old.is_draft is distinct from new.is_draft then
    delete from public.invitation_updates n where n.event_id=new.id
      and n.owner_id is distinct from new.organizer_id and not going_private.allowed(new,n.owner_id);
  end if;
  if not old.is_draft and not new.is_draft and
    (old.start_date,old.end_date,old.starts_at,old.ends_at,old.timezone,old.location_name,old.address,old.latitude,old.longitude)
    is distinct from
    (new.start_date,new.end_date,new.starts_at,new.ends_at,new.timezone,new.location_name,new.address,new.latitude,new.longitude)
  then
    insert into public.event_notices(owner_id,kind,mark_id)
      select g.profile_id,'changed',g.id from going_private.active g where g.event_id=new.id;
  end if;
  return new;
end;
$$;

create or replace view going_private.inbox as
  select n.id,n.kind,u.name,null::uuid as event_id,null::text as title,n.created_at,n.read_at
  from public.friend_notifications n join public.users u on u.id=n.actor_id
  where n.owner_id=public.current_user_id()
  union all
  select n.id,n.kind,other.name,e.id,coalesce(n.deleted_title,e.title),n.created_at,n.read_at
  from public.event_notices n
  left join going_private.visible mine on mine.id=n.mark_id
  left join going_private.visible other on other.id=n.other_mark
  left join public.events e on e.id=mine.event_id
  where n.owner_id=public.current_user_id() and (
    n.kind='deleted' or (mine.id is not null and (n.kind='changed'
      or (other.friend and mine.audience<>'self'))))
  union all
  select i.id,'invite',u.name,e.id,e.title,i.created_at,i.read_at
  from public.event_invitations i join public.events e on e.id=i.event_id join public.users u on u.id=e.organizer_id
  where i.recipient=public.current_user_id() and not e.is_draft and e.end_date >= (now() at time zone e.timezone)::date
  union all
  select n.id,n.kind,u.name,e.id,e.title,n.created_at,n.read_at
  from public.invitation_updates n join public.events e on e.id=n.event_id join public.users u on u.id=n.actor_id
  where n.owner_id=public.current_user_id() and going_private.allowed(e,n.owner_id);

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
      insert into public.event_notices(owner_id,kind,mark_id,other_mark)
        select g.profile_id,'match',g.id,m.id from going_private.visible g
        join public.event_going m on m.event_id=g.event_id and m.profile_id=me
        where g.event_id=e.id and g.friend and g.profile_id not in (me,e.organizer_id);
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

create or replace function going_private.remove_pending() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from public.event_invitations i using public.events e where i.event_id=e.id and
    ((e.organizer_id=old.sender and i.recipient=old.recipient) or
     (e.organizer_id=old.recipient and i.recipient=old.sender));
  delete from public.invitation_updates n using public.events e
    where n.event_id=e.id and e.visibility='friends' and
      ((e.organizer_id=old.sender and n.owner_id=old.recipient) or
       (e.organizer_id=old.recipient and n.owner_id=old.sender));
  return old;
end;
$$;

commit;
