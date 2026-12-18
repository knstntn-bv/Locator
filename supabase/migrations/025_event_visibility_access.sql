begin;
alter table public.events alter column visibility set default 'public', alter column visibility set not null, add constraint events_visibility_check check (visibility in ('public', 'creator'));
grant update (visibility) on public.events to authenticated;
alter policy "Public read for POC events" on public.events using (not is_draft and visibility = 'public');
alter policy "Authenticated event read" on public.events using (
  (not is_draft and visibility = 'public') or creator_id = (select public.current_user_id()) or (select public.is_admin())
);

create or replace function public.save_local_events(items jsonb, event_id uuid default null) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  payload jsonb;
  row_data public.events;
  local_start timestamp;
  local_end timestamp;
  zone text;
begin
  if public.current_user_id() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if jsonb_typeof(items) is distinct from 'array' or (event_id is not null and jsonb_array_length(items) <> 1) then
    raise exception 'Expected event array (one event for update)';
  end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) is distinct from 'object' or item ?| array['id','creator_id','starts_at','ends_at'] then
      raise exception 'Invalid event payload';
    end if;
    if exists (select 1 from jsonb_object_keys(item) k where k not in ('title','description','start_date','end_date','timezone','location_name','address','category_id','website_url','registration_url','cost','organizer_id','latitude','longitude','start_time','end_time','image_path','visibility')) then
      raise exception 'Unknown event field';
    end if;
    if not public.is_admin() then
      if item ? 'image_path' then raise exception 'Image editing is administrator only'; end if;
      item := item || jsonb_build_object('organizer_id', public.current_user_id());
    end if;
    zone := case when item ? 'timezone' then nullif(item->>'timezone','') else 'Europe/Moscow' end;
    if zone is not null and not exists (select 1 from pg_catalog.pg_timezone_names where name = zone) then
      raise exception 'Invalid timezone';
    end if;
    local_start := (item->>'start_date')::date + (item->>'start_time')::time;
    local_end := (item->>'end_date')::date + (item->>'end_time')::time;
    item := item || jsonb_build_object('title', nullif(btrim(item->>'title'),''), 'start_date',nullif(item->>'start_date',''), 'end_date',nullif(item->>'end_date',''));
    payload := jsonb_build_object('visibility','public','description','','timezone',zone,'category_id','00000000-0000-4000-8000-000000000100')
      || (item - 'start_time' - 'end_time')
      || jsonb_build_object('starts_at',local_start at time zone zone,'ends_at',local_end at time zone zone, 'pending_times', jsonb_strip_nulls(jsonb_build_object('start_time', case when local_start is null or zone is null then item->>'start_time' end, 'end_time', case when local_end is null or zone is null then item->>'end_time' end)));
    if (local_start is not null and ((local_start at time zone zone) at time zone zone) <> local_start)
      or (local_end is not null and ((local_end at time zone zone) at time zone zone) <> local_end) then
      raise exception 'Local time does not exist in this timezone';
    end if;
    row_data := jsonb_populate_record(null::public.events, payload);
    if event_id is null then
      insert into public.events (visibility, title, description, start_date, end_date, starts_at, ends_at, timezone, location_name, address, category_id, website_url, registration_url, cost, organizer_id, latitude, longitude, image_path, pending_times) values (row_data.visibility, row_data.title, row_data.description, row_data.start_date, row_data.end_date, row_data.starts_at, row_data.ends_at, row_data.timezone, row_data.location_name, row_data.address, row_data.category_id, row_data.website_url, row_data.registration_url, row_data.cost, row_data.organizer_id, row_data.latitude, row_data.longitude, row_data.image_path, row_data.pending_times);
    else
      update public.events set visibility = case when item ? 'visibility' then row_data.visibility else visibility end, title = row_data.title, description = row_data.description, start_date = row_data.start_date, end_date = row_data.end_date, starts_at = row_data.starts_at, ends_at = row_data.ends_at, timezone = row_data.timezone, location_name = row_data.location_name, address = row_data.address, category_id = row_data.category_id, website_url = row_data.website_url, registration_url = row_data.registration_url, cost = row_data.cost, organizer_id = row_data.organizer_id, latitude = row_data.latitude, longitude = row_data.longitude, pending_times = row_data.pending_times, image_path = case when item ? 'image_path' then row_data.image_path else image_path end where id = event_id;
      if not found then raise exception 'Event not found'; end if;
    end if;
  end loop;
end;
$$;
create or replace function public.event_import_input(e public.events) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'visibility', e.visibility, 'title', e.title, 'description', e.description, 'start_date', e.start_date, 'end_date', e.end_date,
    'timezone', e.timezone, 'location_name', e.location_name, 'address', e.address,
    'category_id', e.category_id, 'website_url', e.website_url, 'registration_url', e.registration_url,
    'cost', e.cost, 'organizer_id', e.organizer_id, 'latitude', e.latitude, 'longitude', e.longitude,
    'start_time', coalesce(to_char(e.starts_at at time zone e.timezone, 'HH24:MI:SS.US'), e.pending_times->>'start_time'),
    'end_time', coalesce(to_char(e.ends_at at time zone e.timezone, 'HH24:MI:SS.US'), e.pending_times->>'end_time')
  );
$$;
create or replace function public.apply_event_import(operations jsonb, expected_revision text) returns jsonb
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
      ('title','description','start_date','end_date','start_time','end_time','timezone','location_name','address','category_id','website_url','registration_url','cost','latitude','longitude','organizer_id','visibility')) then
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
commit;
