begin;
alter policy "Authenticated event read" on public.events using (
  (not is_draft and visibility = 'public') or organizer_id = (select public.current_user_id())
  or (select public.is_admin())
  or ((select public.current_user_role()) = 'curator' and creator_id = (select public.current_user_id()))
);
create function public.event_audience_visible(event_visibility text, event_organizer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select event_visibility = 'public' or event_organizer = public.current_user_id();
$$;
revoke all on function public.event_audience_visible(text,uuid) from public;
grant execute on function public.event_audience_visible(text,uuid) to anon, authenticated;
alter policy "Insert own favorites" on public.event_favorites with check (
 user_id = (select public.current_user_id()) and exists (
 select 1 from public.events e where e.id = event_id and not e.is_draft
 and public.event_audience_visible(e.visibility,e.organizer_id))
);
create function public.shared_event(event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e public.events; category_name text;
begin
 select * into e from public.events where id = event_id;
 if not found or e.is_draft then return jsonb_build_object('status','unavailable'); end if;
 if not coalesce(public.event_audience_visible(e.visibility,e.organizer_id),false) then
   return jsonb_build_object('status','private');
 end if;
 select name into category_name from public.categories where id = e.category_id;
 return jsonb_build_object('status','available','event', (to_jsonb(e) - 'pending_times') || jsonb_build_object('category',jsonb_build_object('name',category_name)));
end;
$$;
revoke all on function public.shared_event(uuid) from public, anon, authenticated;
grant execute on function public.shared_event(uuid) to anon, authenticated;
commit;
