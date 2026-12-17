begin;

create table public.event_favorites (
  user_id uuid not null default public.current_user_id() references public.users(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
create index event_favorites_event_idx on public.event_favorites(event_id);
alter table public.event_favorites enable row level security;
revoke all on public.event_favorites from public, anon, authenticated;
grant select, delete on public.event_favorites to authenticated;
grant insert (user_id, event_id) on public.event_favorites to authenticated;
create policy "Read own favorites" on public.event_favorites for select to authenticated
  using (user_id = (select public.current_user_id()));
create policy "Insert own favorites" on public.event_favorites for insert to authenticated
  with check (
    user_id = (select public.current_user_id())
    and exists (select 1 from public.events e where e.id = event_id and not e.is_draft)
  );
create policy "Delete own favorites" on public.event_favorites for delete to authenticated
  using (user_id = (select public.current_user_id()));

commit;
