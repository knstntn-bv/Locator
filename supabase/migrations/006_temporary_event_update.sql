-- Temporary unauthenticated editing until user roles are implemented.
begin;
grant update (title, description, start_date, end_date, start_time, end_time,
  timezone, location_name, latitude, longitude) on public.events to anon;
create policy "Temporary public event update" on public.events
  for update to anon using (true) with check (true);
commit;
