begin;
-- One replaceable object per profile. Paths use public profile IDs, never Auth IDs.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('avatars','avatars',false,1048576,array['image/jpeg']);

create policy "View profile avatars" on storage.objects for select to authenticated
using (bucket_id='avatars' and (select public.current_user_id()) is not null);
create policy "Upload own avatar" on storage.objects for insert to authenticated
with check (bucket_id='avatars' and name=(select public.current_user_id())::text || '.jpg');
create policy "Replace own avatar" on storage.objects for update to authenticated
using (bucket_id='avatars' and name=(select public.current_user_id())::text || '.jpg')
with check (bucket_id='avatars' and name=(select public.current_user_id())::text || '.jpg');

-- Resolve the usernames already shown on a page in one batch, skipping missing images.
create function public.profile_avatars(profile_names text[])
returns table(profile_name text, object_path text)
language sql stable security definer set search_path = '' as $$
  select u.name, o.name from public.users u
    join storage.objects o on o.bucket_id='avatars' and o.name=u.id::text || '.jpg'
    where (select public.current_user_id()) is not null
      and u.auth_user_id is not null and u.name=any(profile_names[1:100]);
$$;
revoke all on function public.profile_avatars(text[]) from public,anon,authenticated;
grant execute on function public.profile_avatars(text[]) to authenticated;
commit;
