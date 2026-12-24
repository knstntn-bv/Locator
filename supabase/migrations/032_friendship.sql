begin;
-- One unordered pair, with the original direction retained for pending requests.
create table public.friendships (
  sender uuid not null references public.users(id) on delete cascade,
  recipient uuid not null references public.users(id) on delete cascade,
  requested_at timestamptz not null default now(),
  accepted_at timestamptz,
  check (sender <> recipient)
);
create unique index friendship_pair on public.friendships(least(sender, recipient), greatest(sender, recipient));
create index friendship_sender on public.friendships(sender);
create index friendship_recipient on public.friendships(recipient);

create table public.friend_cooldowns (
  sender uuid not null references public.users(id) on delete cascade,
  recipient uuid not null references public.users(id) on delete cascade,
  retry_at timestamptz not null,
  primary key(sender, recipient)
);

create table public.friend_notifications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  actor_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('request','accepted')),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index friend_notifications_owner on public.friend_notifications(owner_id, created_at desc);
alter table public.friendships enable row level security;
alter table public.friend_cooldowns enable row level security;
alter table public.friend_notifications enable row level security;
-- Only the functions below can write relationships or read another profile.
revoke all on public.friendships, public.friend_cooldowns, public.friend_notifications from public, anon, authenticated;
grant select on public.friend_notifications to authenticated;
create policy "My notifications" on public.friend_notifications for select to authenticated
  using (owner_id = (select public.current_user_id()));

create function public.is_my_friend(other_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.friendships f
    where least(sender,recipient) = least(public.current_user_id(),other_id)
      and greatest(sender,recipient) = greatest(public.current_user_id(),other_id)
      and accepted_at is not null
  );
$$;

create function public.change_friendship(other_id uuid, operation text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  pair public.friendships%rowtype;
begin
  if me is null or me = other_id or not exists (
    select from public.users where id = other_id and auth_user_id is not null
  ) then raise exception 'Invalid profile'; end if;

  -- Both directions take the same lock, even before a row exists.
  perform pg_advisory_xact_lock(hashtextextended(least(me,other_id)::text || greatest(me,other_id)::text, 0));
  select * into pair from public.friendships
    where least(sender,recipient) = least(me,other_id)
      and greatest(sender,recipient) = greatest(me,other_id) for update;
  if operation = 'send' and pair.sender is null then
    if exists (select from public.friend_cooldowns where sender = me and recipient = other_id and retry_at > now())
      then raise exception 'Retry later'; end if;
    insert into public.friendships(sender, recipient) values (me, other_id);
    insert into public.friend_notifications(owner_id,actor_id,kind) values(other_id,me,'request');
  elsif operation in ('accept','send') and pair.recipient = me and pair.accepted_at is null then
    update public.friendships set accepted_at = now() where sender = other_id and recipient = me;
    delete from public.friend_notifications where owner_id = me and actor_id = other_id and kind = 'request';
    insert into public.friend_notifications(owner_id,actor_id,kind) values(other_id,me,'accepted');
  elsif (operation = 'withdraw' and pair.sender = me or operation = 'decline' and pair.recipient = me)
        and pair.accepted_at is null then
    delete from public.friendships where sender = pair.sender and recipient = pair.recipient;
    delete from public.friend_notifications where owner_id = pair.recipient and actor_id = pair.sender and kind = 'request';
    if operation = 'decline' then
      insert into public.friend_cooldowns values(other_id,me,now() + interval '168 hours')
        on conflict(sender,recipient) do update set retry_at = excluded.retry_at;
    end if;
  elsif operation = 'remove' and pair.accepted_at is not null then
    delete from public.friendships where sender = pair.sender and recipient = pair.recipient;
  else
    raise exception 'Relationship changed';
  end if;
end;
$$;

create function public.read_friend_notification(notification_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.friend_notifications set read_at = now()
    where owner_id = public.current_user_id() and id = notification_id and read_at is null;
$$;

create function public.friend_inbox() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'incoming', (select count(*) from public.friendships where recipient = public.current_user_id() and accepted_at is null),
    'unread', (select count(*) from public.friend_notifications where owner_id = public.current_user_id() and read_at is null)
  );
$$;

create function public.notification_page(page_offset integer default 0)
returns table(id uuid, actor_id uuid, name text, kind text, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select n.id, n.actor_id, u.name, n.kind, n.created_at, n.read_at
    from public.friend_notifications n join public.users u on u.id = n.actor_id
    where n.owner_id = public.current_user_id()
    order by n.created_at desc, n.id limit 50 offset page_offset;
$$;

revoke all on function public.is_my_friend(uuid), public.change_friendship(uuid,text),
  public.read_friend_notification(uuid), public.friend_inbox(), public.notification_page(integer) from public, anon;
grant execute on function public.is_my_friend(uuid), public.change_friendship(uuid,text),
  public.read_friend_notification(uuid), public.friend_inbox(), public.notification_page(integer) to authenticated;

alter table public.events drop constraint events_visibility_check;
alter table public.events add constraint events_visibility_check check (visibility in ('public', 'creator', 'friends'));
drop policy "Authenticated event read" on public.events;
create policy "Authenticated event read" on public.events for select to authenticated using ((not is_draft and (visibility = 'public' or (visibility = 'friends' and public.is_my_friend(organizer_id)))) or organizer_id = (select public.current_user_id()) or (select public.is_admin()) or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())));
create or replace function public.event_audience_visible(event_visibility text, event_organizer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select event_visibility = 'public' or event_organizer = public.current_user_id()
   or (event_visibility = 'friends' and public.is_my_friend(event_organizer));
$$;
create or replace function public.event_organizer_name(event_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select u.name from public.events e
  join public.users u on u.id = e.organizer_id
  where e.id = event_id and (
    (not e.is_draft and public.event_audience_visible(e.visibility,e.organizer_id))
    or e.creator_id = public.current_user_id()
    or e.organizer_id = public.current_user_id()
    or public.is_admin()
  );
$$;

-- PostgREST computed field for both top-level and embedded event queries.
create function public.in_event_audience(public.events) returns boolean
language sql stable set search_path = '' as $$
  select not $1.is_draft and public.event_audience_visible($1.visibility,$1.organizer_id);
$$;
revoke all on function public.in_event_audience(public.events) from public;
grant execute on function public.in_event_audience(public.events) to authenticated, anon;

create function public.people_page(section text, term text default '', page_offset integer default 0)
returns table(id uuid, name text, relation text, retry_at timestamptz, follows_you boolean, organized bigint)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := public.current_user_id();
begin
  if me is null then raise exception 'Authentication required'; end if;
  return query
    with candidates as materialized (
      select u.id, u.name, case
        when u.id = me then 'self'
        when f.accepted_at is not null then 'friend'
        when f.sender = me then 'outgoing'
        when f.recipient = me then 'incoming'
        else 'none' end as state
      from public.users u
      left join public.friendships f on least(f.sender,f.recipient) = least(me,u.id)
        and greatest(f.sender,f.recipient) = greatest(me,u.id)
      where (u.auth_user_id is not null or section = 'subscriptions') and case section
        when 'profile' then lower(u.name) = lower(term)
        when 'search' then u.id <> me and term <> '' and
          (lower(u.name) = lower(term) or (length(term) >= 3 and starts_with(lower(u.name),lower(term))))
        when 'friends' then f.accepted_at is not null
        when 'incoming' then f.recipient = me and f.accepted_at is null
        when 'outgoing' then f.sender = me and f.accepted_at is null
        when 'subscriptions' then exists(select from public.user_subscriptions s where s.subscriber_id = me and s.publisher_id = u.id)
        else false end
      order by (lower(u.name) = lower(term)) desc, lower(u.name), u.id
      limit 50 offset page_offset
    )
    select c.id, c.name, c.state, d.retry_at,
      section = 'subscriptions' and exists(select from public.user_subscriptions s where s.subscriber_id = c.id and s.publisher_id = me),
      (select count(*) from public.events e where e.organizer_id = c.id and public.in_event_audience(e)
        and e.end_date >= (now() at time zone e.timezone)::date)
    from candidates c left join public.friend_cooldowns d on d.sender = me and d.recipient = c.id and d.retry_at > now()
    order by (lower(c.name) = lower(term)) desc, lower(c.name), c.id;
end;
$$;

create function public.organized_events(profile_id uuid, page_offset integer default 0)
returns setof public.events language sql stable set search_path = '' as $$
  select e.* from public.events e where e.organizer_id = profile_id
    and public.in_event_audience(e) and e.end_date >= (now() at time zone e.timezone)::date
    order by e.start_date, e.id limit 50 offset page_offset;
$$;
revoke all on function public.people_page(text,text,integer), public.organized_events(uuid,integer) from public, anon;
grant execute on function public.people_page(text,text,integer), public.organized_events(uuid,integer) to authenticated;
commit;
