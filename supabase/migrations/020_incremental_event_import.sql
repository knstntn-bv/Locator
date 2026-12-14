begin;
-- Preview uses a snapshot token; apply is atomic and refuses stale previews.
create function public.event_import_input(e public.events) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'title', e.title, 'description', e.description, 'start_date', e.start_date, 'end_date', e.end_date,
    'timezone', e.timezone, 'location_name', e.location_name, 'address', e.address,
    'category_id', e.category_id, 'website_url', e.website_url, 'registration_url', e.registration_url,
    'cost', e.cost, 'organizer_id', e.organizer_id, 'latitude', e.latitude, 'longitude', e.longitude,
    'start_time', coalesce(to_char(e.starts_at at time zone e.timezone, 'HH24:MI:SS.US'), e.pending_times->>'start_time'),
    'end_time', coalesce(to_char(e.ends_at at time zone e.timezone, 'HH24:MI:SS.US'), e.pending_times->>'end_time')
  );
$$;
create function public.event_import_normalize(value text) returns text
language sql immutable set search_path = '' as $$
  select lower(btrim(regexp_replace(translate(normalize(coalesce(value,''), NFKC), '«»“”„‟‘’', '""""""""'), '\s+', ' ', 'g')));
$$;
create function public.event_import_matches(patch jsonb, existing jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select public.event_import_normalize(patch->>'title') <> ''
    and public.event_import_normalize(patch->>'title') = public.event_import_normalize(existing->>'title')
    and not (public.event_import_normalize(patch->>'address') <> '' and public.event_import_normalize(existing->>'address') <> ''
      and public.event_import_normalize(patch->>'address') <> public.event_import_normalize(existing->>'address'))
    and not (public.event_import_normalize(patch->>'location_name') <> '' and public.event_import_normalize(existing->>'location_name') <> ''
      and public.event_import_normalize(patch->>'location_name') <> public.event_import_normalize(existing->>'location_name'))
    and ((public.event_import_normalize(patch->>'address') <> '' and public.event_import_normalize(patch->>'address') = public.event_import_normalize(existing->>'address'))
      or (public.event_import_normalize(patch->>'location_name') <> '' and public.event_import_normalize(patch->>'location_name') = public.event_import_normalize(existing->>'location_name')));
$$;
create function public.event_import_snapshot() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  select jsonb_build_object(
    'revision', md5(coalesce(jsonb_agg(to_jsonb(e) order by e.id), '[]'::jsonb)::text),
    'records', coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'input', public.event_import_input(e)) order by e.id), '[]'::jsonb)
  ) into result from public.events e;
  return result;
end;
$$;
create function public.apply_event_import(operations jsonb, expected_revision text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  operation jsonb; patch jsonb; existing public.events; before_input jsonb; merged jsonb;
  target_id uuid; targets jsonb := '{}'::jsonb; target text; key text; field_value jsonb;
  n integer := 0; created integer := 0; updated integer := 0; skipped integer := 0; unchanged integer := 0;
begin
  if not public.is_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
  if jsonb_typeof(operations) is distinct from 'array' then raise exception 'Expected operations array'; end if;
  -- Short, explicit table lock prevents imports/edits racing the reviewed snapshot.
  lock table public.events in share row exclusive mode;
  if expected_revision is distinct from (public.event_import_snapshot()->>'revision') then
    raise exception 'Данные изменились после предпросмотра. Перечитайте файл и подтвердите изменения заново.' using errcode = '40001';
  end if;
  for operation in select value from jsonb_array_elements(operations) loop
    n := n + 1;
    if operation->>'action' = 'skip' then skipped := skipped + 1; continue; end if;
    patch := operation->'patch';
    if jsonb_typeof(patch) is distinct from 'object' then raise exception 'Invalid import patch'; end if;
    if exists (select 1 from jsonb_object_keys(patch) k where k not in
      ('title','description','start_date','end_date','start_time','end_time','timezone','location_name','address','category_id','website_url','registration_url','cost','latitude','longitude','organizer_id')) then
      raise exception 'Unknown or protected import field';
    end if;
    patch := patch - 'organizer_id'; -- Never change the organizer through import, including inserts.
    if operation->>'action' = 'create' then
      insert into public.events default values returning id into target_id;
      targets := targets || jsonb_build_object('file:' || (n-1)::text, target_id);
      perform public.save_local_events(jsonb_build_array(patch), target_id);
      created := created + 1;
    elsif operation->>'action' = 'update' then
      target := operation->>'target';
      target_id := case when target like 'file:%' then (targets->>target)::uuid else target::uuid end;
      select * into existing from public.events where id = target_id for update;
      if not found then raise exception 'Import target not found'; end if;
      before_input := public.event_import_input(existing);
      if not public.event_import_matches(patch, before_input) then raise exception 'Event no longer matches import'; end if;
      merged := before_input;
      for key, field_value in select * from jsonb_each(patch) loop
        -- Keep non-empty identity fields; missing identity values can be enriched.
        -- Start-date changes are allowed only after the explicit update choice in preview.
        if key in ('title','location_name','address') and public.event_import_normalize(before_input->>key) <> '' then continue; end if;
        merged := merged || jsonb_build_object(key, field_value);
      end loop;
      perform public.save_local_events(jsonb_build_array(merged), target_id);
      if exists (select 1 from public.events e where e.id = target_id and to_jsonb(e) = to_jsonb(existing)) then
        unchanged := unchanged + 1;
      else updated := updated + 1; end if;
    else raise exception 'Invalid import action'; end if;
  end loop;
  return jsonb_build_object('created',created,'updated',updated,'skipped',skipped,'unchanged',unchanged);
end;
$$;
revoke all on function public.event_import_input(public.events) from public, anon, authenticated;
revoke all on function public.event_import_normalize(text) from public, anon, authenticated;
revoke all on function public.event_import_matches(jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.event_import_snapshot() from public, anon, authenticated;
revoke all on function public.apply_event_import(jsonb,text) from public, anon, authenticated;
grant execute on function public.event_import_input(public.events), public.event_import_normalize(text), public.event_import_matches(jsonb,jsonb), public.event_import_snapshot(), public.apply_event_import(jsonb,text) to authenticated;
commit;
