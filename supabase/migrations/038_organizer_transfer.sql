-- Unanswered invitations do not transfer to a new organizer.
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
    delete from public.invitation_updates where event_id=new.id;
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
