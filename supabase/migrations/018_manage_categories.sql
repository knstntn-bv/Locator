begin;
-- SET DEFAULT reassigns all referencing events atomically, including drafts.
alter table public.events drop constraint events_category_id_fkey;
alter table public.events add constraint events_category_id_fkey
  foreign key (category_id) references public.categories(id) on delete set default;
grant insert, delete on public.categories to authenticated;
create policy "Admin category insert" on public.categories for insert to authenticated
  with check ((select public.is_admin()));
create policy "Admin category delete" on public.categories for delete to authenticated
  using ((select public.is_admin()) and id <> '00000000-0000-4000-8000-000000000100'::uuid);
create function public.protect_default_category() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.id = '00000000-0000-4000-8000-000000000100'::uuid then
    raise exception 'Default category cannot be deleted';
  end if;
  return old;
end;
$$;
revoke all on function public.protect_default_category() from public, anon, authenticated;
create trigger protect_default_category before delete on public.categories
for each row execute function public.protect_default_category();
commit;
