-- Add event attributes; creator becomes mandatory after the separate backfill.
begin;
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) > 0)
);
-- Reserved ID makes the default independent of the display name.
insert into public.categories (id, name) values ('00000000-0000-4000-8000-000000000100', 'Событие');
alter table public.categories enable row level security;
revoke all on public.categories from anon, authenticated;
grant select on public.categories to anon, authenticated;
create policy "Public category read" on public.categories for select to anon, authenticated using (true);
alter table public.events
  alter column location_name drop not null,
  add column address text,
  add column category_id uuid not null default '00000000-0000-4000-8000-000000000100' references public.categories(id) on delete restrict,
  add column website_url text check (website_url ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$'),
  add column registration_url text check (registration_url ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$'),
  add column cost text,
  add column creator_id uuid default auth.uid() references public.users(id) on delete restrict,
  add column organizer_id uuid references public.users(id) on delete set null;
create index events_category_idx on public.events(category_id);
create index events_creator_idx on public.events(creator_id);
create index events_organizer_idx on public.events(organizer_id);
grant update (address, category_id, website_url, registration_url, cost, organizer_id) on public.events to authenticated;
-- Authenticated inserts must use the current account, even if an explicit ID is supplied.
alter policy "Admin event insert" on public.events with check (
  (select public.is_admin()) and creator_id = (select auth.uid())
);
commit;
