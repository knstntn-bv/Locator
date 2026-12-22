begin;
create function public.current_user_role() returns text
language sql stable security definer set search_path = '' as $$
 select role from public.users where auth_user_id = (select auth.uid());
$$;
revoke all on function public.current_user_role() from public, anon, authenticated;
grant execute on function public.current_user_role() to authenticated;
create policy "Role event insert" on public.events as restrictive for insert to authenticated
 with check ((select public.current_user_role()) in ('admin','user','curator'));
create policy "Role event update" on public.events as restrictive for update to authenticated
 using ((select public.current_user_role()) in ('admin','user') or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())))
 with check ((select public.current_user_role()) in ('admin','user') or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())));
create policy "Role event delete" on public.events as restrictive for delete to authenticated
 using ((select public.current_user_role()) in ('admin','user') or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id())));
create policy "Curator event insert" on public.events for insert to authenticated
 with check ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id()) and image_path is null);
create policy "Curator event update" on public.events for update to authenticated
 using ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id()))
 with check ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id()));
create policy "Curator event delete" on public.events for delete to authenticated
 using ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id()));
create or replace function public.protect_user_event() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and not public.is_admin() then
    if (public.current_user_role() <> 'curator' and new.organizer_id is distinct from public.current_user_id()) or (TG_OP = 'INSERT' and new.creator_id is distinct from public.current_user_id()) then
      raise exception 'Organizer must be the current profile; creator is assigned on insert' using errcode = '42501';
    end if;
    if TG_OP = 'INSERT' then
      if new.image_path is not null then raise exception 'Image editing is administrator only'; end if;
    elsif new.id is distinct from old.id or new.creator_id is distinct from old.creator_id or new.image_path is distinct from old.image_path then
      raise exception 'Protected event field' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

commit;
