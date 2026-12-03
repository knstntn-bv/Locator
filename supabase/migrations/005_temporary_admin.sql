-- Temporary unauthenticated admin access, explicitly enabled for the prototype.
begin;
grant insert on public.events to anon;
create policy "Temporary public event import" on public.events for insert to anon with check (true);

create function public.clear_all_events() returns void
language sql security definer set search_path = ''
as $$ delete from public.events; $$;
revoke all on function public.clear_all_events() from public;
grant execute on function public.clear_all_events() to anon;
commit;
