begin;
-- Going marks and internal event notices. All client access goes through scoped RPCs.
create schema going_private;
revoke all on schema going_private from public, anon, authenticated;

create table public.event_going (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  profile_id uuid not null references public.users(id) on delete cascade,
  audience text not null default 'friends' check (audience in ('self','friends','all')),
  comment text not null default '' check (char_length(comment) <= 500),
  created_at timestamptz not null default clock_timestamp(),
  unique(event_id, profile_id)
);
create index going_profile on public.event_going(profile_id,event_id);
alter table public.event_going enable row level security;

-- A removed mark must not revive an old match when the user marks the event again.
create table public.event_notices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('match','changed','deleted')),
  mark_id uuid references public.event_going(id) on delete cascade,
  other_mark uuid references public.event_going(id) on delete cascade,
  deleted_title text,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  check ((kind='deleted') = (deleted_title is not null)),
  check ((kind='deleted') = (mark_id is null)),
  check ((kind='match') = (other_mark is not null))
);
create index event_notices_owner on public.event_notices(owner_id,created_at desc);
create index notices_mark on public.event_notices(mark_id);
create index notices_other on public.event_notices(other_mark);
alter table public.event_notices enable row level security;
revoke all on public.event_going,public.event_notices from public,anon,authenticated;

create function going_private.friends(a uuid,b uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(select from public.friendships f where f.accepted_at is not null
    and ((f.sender=a and f.recipient=b) or (f.sender=b and f.recipient=a)));
$$;

create function going_private.allowed(e public.events,viewer uuid) returns boolean
language sql stable set search_path = '' as $$
  select viewer is not null and not e.is_draft and
    (e.visibility='public' or e.organizer_id is not distinct from viewer
      or (e.visibility='friends' and going_private.friends(viewer,e.organizer_id)));
$$;

-- Also check the author's access. A friendship break hides a mark without deleting it.
create view going_private.active as
  select g.*,u.name from public.event_going g
  join public.users u on u.id=g.profile_id and u.auth_user_id is not null
  join public.events e on e.id=g.event_id
  where going_private.allowed(e,g.profile_id) and e.end_date >= (now() at time zone e.timezone)::date;

create view going_private.visible as
  select g.*,public.is_my_friend(g.profile_id) as friend
  from going_private.active g join public.events e on e.id=g.event_id
  where going_private.allowed(e,public.current_user_id())
    and (g.profile_id=public.current_user_id() or g.audience='all'
      or (g.audience='friends' and public.is_my_friend(g.profile_id)));

create function public.set_going(target_event uuid, audience_value text, comment_text text default '')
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
  if audience_value is null then
    delete from public.event_going where event_id=e.id and profile_id=me;
    return;
  end if;
  update public.event_going set audience=audience_value,comment=comment_text
    where event_id=e.id and profile_id=me;
  if found then return; end if;
  insert into public.event_going(event_id,profile_id,audience,comment)
    values(e.id,me,audience_value,comment_text) returning id into added;
  if audience_value <> 'self' then
    insert into public.event_notices(owner_id,kind,mark_id,other_mark)
      select g.profile_id,'match',g.id,added from going_private.visible g
      where g.event_id=e.id and g.friend and g.profile_id<>me;
  end if;
end;
$$;

create function public.going_summary(target_event uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with marks as materialized (select * from going_private.visible where event_id=target_event),
  others as (select * from marks where profile_id<>public.current_user_id())
  select jsonb_build_object(
    'mine',(select jsonb_build_object('audience',audience,'comment',comment) from marks where profile_id=public.current_user_id()),
    'total',(select count(*) from others),
    'names',array(select name from others order by friend desc,lower(name),profile_id limit 4))
  from public.events e where e.id=target_event and going_private.allowed(e,public.current_user_id())
    and e.end_date >= (now() at time zone e.timezone)::date;
$$;

create function public.going_people(target_event uuid,page_offset integer default 0)
returns table(name text,comment text,friend boolean)
language sql stable security definer set search_path = '' as $$
  select g.name,g.comment,g.friend from going_private.visible g
    where g.event_id=target_event and g.profile_id<>public.current_user_id()
    order by g.friend desc,lower(g.name),g.profile_id limit 50 offset page_offset;
$$;

create function public.people_with_plans(section text,term text default '',page_offset integer default 0)
returns table(id uuid,name text,relation text,retry_at timestamptz,follows_you boolean,organized bigint,going bigint)
language sql stable security definer set search_path = '' as $$
  select p.*,case when $1='friends' then
    (select count(*) from going_private.visible g where g.profile_id=p.id) else 0 end
  from public.people_page($1,$2,$3) p;
$$;

-- NULL means the viewer's own plans, with organization included even without a mark.
create function public.plan_page(target_profile uuid default null,page_offset integer default 0)
returns table(item jsonb,organizing boolean,audience text,comment text,day_key text)
language sql stable security definer set search_path = '' as $$
  with plans as (
    select e as ev,g.audience,g.comment,
      (now() at time zone e.timezone)::date as today
    from public.events e left join going_private.visible g
      on g.event_id=e.id and g.profile_id=coalesce(target_profile,public.current_user_id())
    where going_private.allowed(e,public.current_user_id())
      and e.end_date >= (now() at time zone e.timezone)::date
      and (g.id is not null or (target_profile is null and e.organizer_id=public.current_user_id()))
  )
  select (to_jsonb(p.ev)-'pending_times') || jsonb_build_object('category',jsonb_build_object('name',c.name)),
    target_profile is null and (p.ev).organizer_id is not distinct from public.current_user_id(),
    case when target_profile is null then p.audience end, p.comment,
    case (p.ev).start_date-p.today when 0 then 'today' when 1 then 'tomorrow'
      else case when (p.ev).start_date<p.today then 'ongoing' else (p.ev).start_date::text end end
  from plans p join public.categories c on c.id=(p.ev).category_id
  order by case (p.ev).start_date-p.today when 0 then 0 when 1 then 1
    else case when (p.ev).start_date<p.today then 2 else 3 end end,
    (p.ev).start_date, (p.ev).starts_at at time zone (p.ev).timezone nulls last, (p.ev).id
  limit 50 offset page_offset;
$$;

-- Computed PostgREST filter. Never trust a client-supplied organizer or visibility.
create function public.in_friend_plans(public.events) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from public.events e where e.id=$1.id and public.in_event_audience(e)
    and e.end_date >= (now() at time zone e.timezone)::date
    and (e.organizer_id=public.current_user_id() or public.is_my_friend(e.organizer_id)
      or exists(select from going_private.visible g where g.event_id=e.id and g.friend)));
$$;

create function going_private.event_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' then
    insert into public.event_notices(owner_id,kind,deleted_title)
      select g.profile_id,'deleted',old.title from public.event_going g
      where g.event_id=old.id and going_private.allowed(old,g.profile_id)
        and old.end_date >= (now() at time zone old.timezone)::date;
    return old;
  end if;
  if old.visibility is distinct from new.visibility then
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
create trigger going_before_delete before delete on public.events
  for each row execute function going_private.event_change();
create trigger going_after_update after update on public.events
  for each row execute function going_private.event_change();

create function going_private.profile_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.events e where e.organizer_id=old.id and
    e.end_date >= (now() at time zone e.timezone)::date;
  delete from public.event_going g using public.events e where g.profile_id=old.id and g.event_id=e.id
    and e.end_date >= (now() at time zone e.timezone)::date;
  return old;
end;
$$;
create trigger going_account_removed after update of auth_user_id on public.users
  for each row when (old.auth_user_id is not null and new.auth_user_id is null)
  execute function going_private.profile_removed();
create trigger going_profile_removed before delete on public.users
  for each row execute function going_private.profile_removed();

create view going_private.inbox as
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
      or (other.friend and mine.audience<>'self'))));

create function public.social_inbox() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.friend_inbox() || jsonb_build_object('unread',
    (select count(*) from going_private.inbox where read_at is null));
$$;
create function public.social_notices(page_offset integer default 0)
returns table(id uuid,kind text,name text,event_id uuid,title text,created_at timestamptz,read_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select * from going_private.inbox n order by n.created_at desc,n.id limit 50 offset page_offset;
$$;
create function public.read_social_notice(notification_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.read_friend_notification(notification_id);
  update public.event_notices set read_at=now() where owner_id=public.current_user_id()
    and id=notification_id and read_at is null;
end;
$$;

revoke all on all functions in schema going_private from public,anon,authenticated;
revoke all on all tables in schema going_private from public,anon,authenticated;
revoke all on function public.set_going(uuid,text,text),public.going_summary(uuid),public.going_people(uuid,integer),
  public.people_with_plans(text,text,integer),public.plan_page(uuid,integer),public.in_friend_plans(public.events),
  public.social_inbox(),public.social_notices(integer),public.read_social_notice(uuid) from public,anon,authenticated;
grant execute on function public.set_going(uuid,text,text),public.going_summary(uuid),public.going_people(uuid,integer),
  public.people_with_plans(text,text,integer),public.plan_page(uuid,integer),public.in_friend_plans(public.events),
  public.social_inbox(),public.social_notices(integer),public.read_social_notice(uuid) to authenticated;
commit;
