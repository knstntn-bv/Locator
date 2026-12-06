-- Allow administrators to delete individual events; ordinary users cannot delete.
begin;
grant delete on public.events to authenticated;
create policy "Admin event delete" on public.events for delete to authenticated
  using ((select public.is_admin()));
commit;
