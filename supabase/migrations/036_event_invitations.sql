begin;

alter table public.events drop constraint events_visibility_check, add constraint events_visibility_check check (visibility in ('public','friends','creator','invite'));

alter table public.event_going drop constraint event_going_audience_check, add constraint event_going_audience_check check (audience in ('self','all','friends','participants'));

-- Only unanswered invitations live here. Participation lives in event_going.
create table public.event_invitations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  recipient uuid not null references public.users on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  unique(event_id,recipient)
);
create index invitations_recipient on public.event_invitations(recipient);
create table public.invitation_updates (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  owner_id uuid not null references public.users on delete cascade,
  actor_id uuid not null references public.users on delete cascade,
  kind text not null check (kind in ('joined','left')),
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz
);
create index invitation_updates_owner on public.invitation_updates(owner_id,created_at desc);
create index invitation_updates_event on public.invitation_updates(event_id);
alter table public.event_invitations enable row level security;
alter table public.invitation_updates enable row level security;
revoke all on public.event_invitations,public.invitation_updates from public,anon,authenticated;

-- Chat URLs must never be embedded in the events row, even for public events.
create table public.event_chats (
  event_id uuid primary key references public.events on delete cascade,
  url text not null check (url ~ '^https://[^/[:space:]?#]+[^[:space:]]*$' and length(url)<=2048)
);
alter table public.event_chats enable row level security;
revoke all on public.event_chats from public,anon,authenticated;
grant select,insert,update,delete on public.event_chats to authenticated;
create policy "Manage own event chat" on public.event_chats to authenticated
  using (public.current_user_role()<>'read-only' and exists(
    select from public.events e where e.id=event_id and e.organizer_id=public.current_user_id()));

create function public.invited_to(target_event uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.event_invitations where event_id=target_event and recipient=public.current_user_id())
    or exists(select from public.event_going where event_id=target_event and profile_id=public.current_user_id() and audience='participants');
$$;
revoke all on function public.invited_to(uuid) from public,anon,authenticated;
grant execute on function public.invited_to(uuid) to anon,authenticated;


-- This function runs only inside security-definer functions and views.
create function going_private.member(e public.events,viewer uuid) returns boolean
language sql stable set search_path='' as $$
  select viewer is not null and (e.organizer_id is not distinct from viewer or exists(
    select from public.event_going where event_id=e.id and profile_id=viewer and audience='participants'));
$$;


alter policy "Authenticated event read" on public.events to authenticated using ((not is_draft and ((visibility='invite' and public.invited_to(id)) or visibility = 'public' or (visibility = 'friends' and public.is_my_friend(organizer_id)))) or organizer_id = (select public.current_user_id()) or (select public.is_admin()) or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())));

alter policy "Insert own favorites" on public.event_favorites to authenticated
  with check (
    user_id = (select public.current_user_id())
    and exists (select 1 from public.events e where e.id = event_id and not e.is_draft and (public.event_audience_visible(e.visibility,e.organizer_id) or (e.visibility='invite' and public.invited_to(e.id))))
  );

create or replace function public.event_organizer_name(event_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select u.name from public.events e
  join public.users u on u.id = e.organizer_id
  where e.id = event_id and (
    (not e.is_draft and (public.event_audience_visible(e.visibility,e.organizer_id) or (e.visibility='invite' and public.invited_to(e.id))))
    or e.creator_id = public.current_user_id()
    or e.organizer_id = public.current_user_id()
    or public.is_admin()
  );
$$;

create or replace function public.shared_event(event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e public.events; category_name text;
begin
 select * into e from public.events where id = event_id;
 if not found or e.is_draft then return jsonb_build_object('status','unavailable'); end if;
 if not coalesce((public.event_audience_visible(e.visibility,e.organizer_id) or (e.visibility='invite' and public.invited_to(e.id))),false) then
   return jsonb_build_object('status','private');
 end if;
 select name into category_name from public.categories where id = e.category_id;
 return jsonb_build_object('status','available','event', (to_jsonb(e) - 'pending_times') || jsonb_build_object('category',jsonb_build_object('name',category_name)));
end;
$$;

create or replace function public.in_event_audience(public.events) returns boolean
language sql stable set search_path = '' as $$
  select not $1.is_draft and (public.event_audience_visible($1.visibility,$1.organizer_id) or ($1.visibility='invite' and public.invited_to($1.id)));
$$;

create or replace function public.save_event_batch(items jsonb, event_id uuid default null) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  payload jsonb;
  row_data public.events;
  local_start timestamp;
  local_end timestamp;
  zone text;
  saved_id uuid;
begin
  if public.current_user_id() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if jsonb_typeof(items) is distinct from 'array' or (event_id is not null and jsonb_array_length(items) <> 1) then
    raise exception 'Expected event array (one event for update)';
  end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) is distinct from 'object' or item ?| array['id','creator_id','starts_at','ends_at'] then
      raise exception 'Invalid event payload';
    end if;
    if exists (select 1 from jsonb_object_keys(item) k where k not in ('title','description','start_date','end_date','timezone','location_name','address','category_id','website_url','registration_url','cost','organizer_id','latitude','longitude','start_time','end_time','image_path','visibility','event_kind','chat_url')) then
      raise exception 'Unknown event field';
    end if;
    if not public.is_admin() then
      if item ? 'image_path' then raise exception 'Image editing is administrator only'; end if;
      if public.current_user_role() <> 'curator' then
        item := item || jsonb_build_object('organizer_id', public.current_user_id());
      end if;
    end if;
    if event_id is null and item->>'event_kind' = 'personal' then
      item := item || jsonb_build_object('organizer_id', public.current_user_id());
    end if;
    zone := case when item ? 'timezone' then nullif(item->>'timezone','') else 'Europe/Moscow' end;
    if zone is not null and not exists (select 1 from pg_catalog.pg_timezone_names where name = zone) then
      raise exception 'Invalid timezone';
    end if;
    local_start := (item->>'start_date')::date + (item->>'start_time')::time;
    local_end := (item->>'end_date')::date + (item->>'end_time')::time;
    item := item || jsonb_build_object('title', nullif(btrim(item->>'title'),''), 'start_date',nullif(item->>'start_date',''), 'end_date',nullif(item->>'end_date',''));
    payload := jsonb_build_object('visibility','public','description','','timezone',zone,'category_id','00000000-0000-4000-8000-000000000100')
      || (item - 'start_time' - 'end_time')
      || jsonb_build_object('starts_at',local_start at time zone zone,'ends_at',local_end at time zone zone, 'pending_times', jsonb_strip_nulls(jsonb_build_object('start_time', case when local_start is null or zone is null then item->>'start_time' end, 'end_time', case when local_end is null or zone is null then item->>'end_time' end)));
    if (local_start is not null and ((local_start at time zone zone) at time zone zone) <> local_start)
      or (local_end is not null and ((local_end at time zone zone) at time zone zone) <> local_end) then
      raise exception 'Local time does not exist in this timezone';
    end if;
    row_data := jsonb_populate_record(null::public.events, payload);
    if event_id is null then
      insert into public.events (event_kind, visibility, title, description, start_date, end_date, starts_at, ends_at, timezone, location_name, address, category_id, website_url, registration_url, cost, organizer_id, latitude, longitude, image_path, pending_times) values (coalesce(row_data.event_kind, 'general'), row_data.visibility, row_data.title, row_data.description, row_data.start_date, row_data.end_date, row_data.starts_at, row_data.ends_at, row_data.timezone, row_data.location_name, row_data.address, row_data.category_id, row_data.website_url, row_data.registration_url, row_data.cost, row_data.organizer_id, row_data.latitude, row_data.longitude, row_data.image_path, row_data.pending_times) returning id into saved_id;
    else
      update public.events set visibility = case when item ? 'visibility' then row_data.visibility else visibility end, title = row_data.title, description = row_data.description, start_date = row_data.start_date, end_date = row_data.end_date, starts_at = row_data.starts_at, ends_at = row_data.ends_at, timezone = row_data.timezone, location_name = row_data.location_name, address = row_data.address, category_id = row_data.category_id, website_url = row_data.website_url, registration_url = row_data.registration_url, cost = row_data.cost, organizer_id = row_data.organizer_id, latitude = row_data.latitude, longitude = row_data.longitude, pending_times = row_data.pending_times, image_path = case when item ? 'image_path' then row_data.image_path else image_path end where id = event_id returning id into saved_id;
      if not found then raise exception 'Event not found'; end if;
    end if;
    if item ? 'chat_url' then
      if not exists(select from public.events e where e.id=saved_id and e.organizer_id=public.current_user_id()) then
        raise exception 'Only organizer may edit chat' using errcode='42501';
      end if;
      delete from public.event_chats c where c.event_id=saved_id;
      if nullif(item->>'chat_url','') is not null then
        insert into public.event_chats(event_id,url) values(saved_id,item->>'chat_url');
      end if;
    end if;
  end loop;
  return saved_id;
end;
$$;
revoke all on function public.save_event_batch(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.save_event_batch(jsonb,uuid) to authenticated;
create or replace function public.save_local_events(items jsonb,event_id uuid default null) returns void
language plpgsql security invoker set search_path='' as $$
begin
  perform public.save_event_batch(items,event_id);
end;
$$;

create or replace function going_private.allowed(e public.events,viewer uuid) returns boolean
language sql stable set search_path = '' as $$
  select viewer is not null and not e.is_draft and
    (e.visibility='public' or e.organizer_id is not distinct from viewer
      or (e.visibility='invite' and (going_private.member(e,viewer) or exists(
        select from public.event_invitations where event_id=e.id and recipient=viewer)))
      or (e.visibility='friends' and going_private.friends(viewer,e.organizer_id)));
$$;

create or replace view going_private.visible as
  select g.*,public.is_my_friend(g.profile_id) as friend
  from going_private.active g join public.events e on e.id=g.event_id
  where going_private.allowed(e,public.current_user_id())
    and (g.profile_id=public.current_user_id() or g.audience='all'
      or (g.audience='participants' and going_private.member(e,public.current_user_id()))
      or (g.audience='friends' and public.is_my_friend(g.profile_id)));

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
  if audience_value <> 'self' then
    insert into public.event_notices(owner_id,kind,mark_id,other_mark)
      select g.profile_id,'match',g.id,added from going_private.visible g
      where g.event_id=e.id and g.friend and g.profile_id<>me;
  end if;
end;
$$;

create or replace function public.going_summary(target_event uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with marks as materialized (select * from going_private.visible where event_id=target_event),
  others as (select * from marks where profile_id<>public.current_user_id())
  select (case when e.visibility='invite' then jsonb_build_object(
    'invite',true,
    'host',e.organizer_id=public.current_user_id(),
    'pending',(select id from public.event_invitations where event_id=e.id and recipient=public.current_user_id()),
    'token',(select id from marks where profile_id=public.current_user_id() and audience='participants'),
    'counts',case when e.organizer_id=public.current_user_id() then jsonb_build_array(
      (select count(*) from marks where profile_id<>e.organizer_id),
      (select count(*) from public.event_invitations where event_id=e.id)) end) else '{}'::jsonb end) ||
    jsonb_strip_nulls(jsonb_build_object('chat',case when e.visibility<>'invite' or going_private.member(e,public.current_user_id())
      then (select url from public.event_chats where event_id=e.id) end)) || jsonb_build_object(
    'mine',(select jsonb_build_object('audience',audience,'comment',comment) from marks where profile_id=public.current_user_id()),
    'total',(select count(*) from others),
    'names',array(select name from others order by friend desc,lower(name),profile_id limit 4))
  from public.events e where e.id=target_event and going_private.allowed(e,public.current_user_id())
    and e.end_date >= (now() at time zone e.timezone)::date;
$$;

create or replace function public.going_people(target_event uuid,page_offset integer default 0)
returns table(name text,comment text,friend boolean)
language sql stable security definer set search_path = '' as $$
  select g.name,g.comment,g.friend from going_private.visible g
    where g.event_id=target_event and (g.audience='participants' or g.profile_id<>public.current_user_id())
    order by g.friend desc,lower(g.name),g.profile_id limit 50 offset page_offset;
$$;

create or replace function public.in_friend_plans(public.events) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from public.events e where e.id=$1.id and public.in_event_audience(e)
    and e.end_date >= (now() at time zone e.timezone)::date
    and (e.organizer_id=public.current_user_id() or (public.is_my_friend(e.organizer_id) and (e.visibility<>'invite' or going_private.member(e,public.current_user_id())))
      or exists(select from going_private.visible g where g.event_id=e.id and g.friend)));
$$;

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
    delete from public.event_invitations i where i.event_id=new.id and (
      old.visibility is distinct from new.visibility or i.recipient=new.organizer_id
      or not going_private.friends(new.organizer_id,i.recipient));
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

create or replace function going_private.profile_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.events e where e.organizer_id=old.id and
    e.end_date >= (now() at time zone e.timezone)::date;
  delete from public.event_going g using public.events e where g.profile_id=old.id and g.event_id=e.id
    and e.end_date >= (now() at time zone e.timezone)::date;
  delete from public.event_invitations where recipient=old.id;
  return old;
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
  where n.owner_id=public.current_user_id() and e.organizer_id=n.owner_id and not e.is_draft;

create or replace function public.read_social_notice(notification_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.event_invitations set read_at=now() where id=notification_id and recipient=public.current_user_id() and read_at is null;
  update public.invitation_updates set read_at=now() where id=notification_id and owner_id=public.current_user_id() and read_at is null;
  perform public.read_friend_notification(notification_id);
  update public.event_notices set read_at=now() where owner_id=public.current_user_id()
    and id=notification_id and read_at is null;
end;
$$;

create or replace function public.my_plan_page(page_offset integer default 0)
returns table(item jsonb,organizing boolean,audience text,comment text,day_key text,crowd jsonb)
language sql stable set search_path = '' as $$
  select p.*, summary.value - array['mine','token','chat','host','counts','pending','invite']
  from public.plan_page(null,page_offset) p
    cross join lateral public.going_summary((p.item->>'id')::uuid) summary(value);
$$;

create function public.invitation_people(target_event uuid,section text,term text default '',page_offset integer default 0)
returns table(id uuid,name text,token uuid)
language plpgsql stable security definer set search_path='' as $$
declare me uuid := public.current_user_id();
begin
  if me is null or not exists(select from public.events e where e.id=target_event and e.organizer_id=me
      and e.visibility='invite' and not e.is_draft and e.end_date >= (now() at time zone e.timezone)::date)
    then raise exception 'Unavailable' using errcode='42501'; end if;
  return query select u.id,u.name,coalesce(i.id,g.id)
    from public.users u
    left join public.event_invitations i on i.event_id=target_event and i.recipient=u.id
    left join public.event_going g on g.event_id=target_event and g.profile_id=u.id
    where u.id<>me and u.auth_user_id is not null and strpos(lower(u.name),lower(term))>0 and
      case section when 'pending' then i.id is not null when 'members' then g.audience='participants'
        when 'friends' then i.id is null and g.id is null and public.is_my_friend(u.id) else false end
    order by lower(u.name),u.id limit 50 offset page_offset;
end;
$$;

create function public.invite_friends(target_event uuid,recipients uuid[]) returns setof uuid
language plpgsql security definer set search_path='' as $$
declare me uuid := public.current_user_id(); who uuid;
begin
  perform from public.events e where e.id=target_event and e.organizer_id=me and e.visibility='invite'
    and not e.is_draft and e.end_date >= (now() at time zone e.timezone)::date for update;
  if not found or public.current_user_role()='read-only' then raise exception 'Unavailable' using errcode='42501'; end if;
  for who in select distinct unnest(recipients) order by 1 loop
    perform from public.friendships f where f.accepted_at is not null and
      ((f.sender=me and f.recipient=who) or (f.sender=who and f.recipient=me)) for key share;
    if found and exists(select from public.users where id=who and auth_user_id is not null)
        and not exists(select from public.event_going where profile_id=who and event_id=target_event) then
      insert into public.event_invitations(event_id,recipient) values(target_event,who) on conflict do nothing;
      return next who;
    end if;
  end loop;
end;
$$;

-- Token identifies a particular invitation or mark, so stale clicks cannot affect a later invitation.
create function public.answer_invitation(target_event uuid,token uuid,operation text) returns void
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
    if operation='leave' then
      insert into public.invitation_updates(event_id,owner_id,actor_id,kind) values(e.id,e.organizer_id,me,'left');
    end if;
  else raise exception 'Unknown operation'; end if;
end;
$$;

create function going_private.remove_pending() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from public.event_invitations i using public.events e where i.event_id=e.id and
    ((e.organizer_id=old.sender and i.recipient=old.recipient) or
     (e.organizer_id=old.recipient and i.recipient=old.sender));
  return old;
end;
$$;
create trigger cancel_pending after delete on public.friendships for each row
  when (old.accepted_at is not null) execute function going_private.remove_pending();
revoke all on function going_private.remove_pending(),going_private.member(public.events,uuid) from public,anon,authenticated;
revoke all on function public.invitation_people(uuid,text,text,integer),public.invite_friends(uuid,uuid[]),
  public.answer_invitation(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.invitation_people(uuid,text,text,integer),public.invite_friends(uuid,uuid[]),
  public.answer_invitation(uuid,uuid,text) to authenticated;

commit;
