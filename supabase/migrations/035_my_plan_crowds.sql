begin;
create function public.my_plan_page(page_offset integer default 0)
returns table(item jsonb,organizing boolean,audience text,comment text,day_key text,crowd jsonb)
language sql stable set search_path = '' as $$
  select p.*, public.going_summary((p.item->>'id')::uuid) - 'mine'
  from public.plan_page(null,page_offset) p;
$$;
revoke all on function public.my_plan_page(integer) from public,anon,authenticated;
grant execute on function public.my_plan_page(integer) to authenticated;
commit;
