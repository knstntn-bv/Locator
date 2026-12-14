"""Shared persistent search memory; no database mutations."""
import copy
import json
import re
from pathlib import Path


def read(path, default):
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else copy.deepcopy(default)


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.new')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(path)


def signature(event):
    return (re.sub(r'[^a-zа-я0-9]', '', (event.get('title') or '').casefold().replace('ё', 'е')),
            event.get('start_date'), event.get('start_time'))


def location_text(value):
    """Normalize typography only; building numbers and address parts remain distinct."""
    return ' '.join(re.sub(r'[^\w]+', ' ', (value or '').casefold().replace('ё', 'е')).split())


def merge_locations(memory, records, event_memory, geocoding, run_id):
    """Resolve venue identity before appending observations; never create anonymous venues."""
    result = copy.deepcopy(memory)
    locations = result.setdefault('locations', [])
    events = {key: r['event'] for r in event_memory['events']
              for key in [r['key'], *r.get('aliases', [])]}
    identities = {key: set([r['key'], *r.get('aliases', [])])
                  for r in event_memory['events'] for key in [r['key'], *r.get('aliases', [])]}
    if not isinstance(geocoding, list) or any(not isinstance(g, dict) or not g.get('key') for g in geocoding):
        raise ValueError('geocoding.json must be an array of observations with event keys')
    by_key = {}
    for item in geocoding:
        by_key.setdefault(item['key'], []).append(item)
    inputs = {r['key']: r for r in records}
    for key in by_key:
        inputs.setdefault(key, dict(key=key, event=events.get(key, {})))

    def linked(location, key):
        return bool(set(location.get('event_keys', [])) & identities.get(key, {key}))

    def addresses(location):
        values = [location['address']] if location.get('address') else [
            events.get(k, {}).get('address') for k in location.get('event_keys', [])]
        return {location_text(v) for v in values if v}

    for key, entry in inputs.items():
        event = entry['event']
        name, address = event.get('location_name'), event.get('address')
        observations = by_key.get(key) or [dict(entry.get('geocoding', {}), key=key)]
        for item in observations:
            observation = dict(item, run_id=run_id)
            matches = [loc for loc in locations if linked(loc, key)]
            reason = None
            if not matches and item.get('source_key'):
                matches = [loc for loc in locations if linked(loc, item['source_key'])]
                if len(matches) == 1:
                    source_addresses = addresses(matches[0])
                    if address and source_addresses and location_text(address) not in source_addresses:
                        reason = 'reused_source_address_conflict'
                if not matches:
                    reason = 'unresolved_source_key'
            if not matches and not reason:
                for loc in locations:
                    old_name = loc.get('name_or_address')
                    if location_text(old_name) == location_text(loc.get('address')):
                        old_name = None  # Address-only records do not name a different business.
                    old_addresses = addresses(loc)
                    same_name = bool(name and old_name and location_text(name) == location_text(old_name))
                    same_address = bool(address and location_text(address) in old_addresses)
                    address_conflict = bool(address and old_addresses and not same_address)
                    # Several businesses can occupy the same building; names must not conflict.
                    if (same_name and not address_conflict) or (same_address and not (name and old_name)):
                        matches.append(loc)
            if len(matches) > 1:
                reason = 'ambiguous_location'
            if not matches and item.get('status') == 'reused':
                reason = reason or 'unresolved_reuse_reference'
            if reason or (not matches and not (name or address)):
                pending = dict(observation=observation, event_key=key,
                               location_name=name, address=address,
                               reason=reason or 'missing_location_identity')
                if pending not in result.setdefault('pending_observations', []):
                    result['pending_observations'].append(pending)
                continue
            if matches:
                location = matches[0]
            else:
                location = dict(name_or_address=name or address, address=address,
                                latitude=event.get('latitude'), longitude=event.get('longitude'),
                                event_keys=[], observations=[])
                if event.get('latitude') is not None or event.get('longitude') is not None:
                    location['provenance'] = dict(source_event_key=key, run_id=run_id)
                locations.append(location)
            if key not in location.setdefault('event_keys', []):
                location['event_keys'].append(key)
            if observation not in location.setdefault('observations', []):
                location['observations'].append(observation)
            # Existing (especially user-provided) coordinates and provenance take precedence.
            pair = (event.get('latitude'), event.get('longitude'))
            if all(location.get(f) is None for f in ('latitude', 'longitude')) and all(v is not None for v in pair):
                location.update(latitude=pair[0], longitude=pair[1])
                location.setdefault('provenance', dict(source_event_key=key, run_id=run_id))
            if not location.get('name_or_address'):
                location['name_or_address'] = name or address
            if not location.get('address') and address:
                location['address'] = address
    return result


def merge(memory, records, run_id):
    """Explicit keys win; ambiguous identity is retained for review, not auto-merged."""
    result = copy.deepcopy(memory)
    for item in records:
        key, event = item['key'], item['event']
        match = next((r for r in result['events'] if key in [r['key'], *r.get('aliases', [])]), None)
        if match is None:
            matches = [r for r in result['events'] if signature(r['event']) == signature(event)
                       and (r['event'].get('address') or r['event'].get('location_name')) == (event.get('address') or event.get('location_name'))]
            match = matches[0] if len(matches) == 1 else None
        if match is None:
            match = dict(key=key, aliases=[], event=copy.deepcopy(event), status='found',
                         first_seen_at=item.get('checked_at'), last_checked_at=item.get('checked_at'),
                         history=[], exports=[], research=[])
            result['events'].append(match)
        elif key != match['key'] and key not in match['aliases']:
            match['aliases'].append(key)
        evidence = {k: v for k, v in item.items() if k != 'event'}
        evidence['run_id'] = run_id
        if evidence not in match['research']:
            match['research'].append(evidence)
        if item.get('disposition') == 'possible_rescheduled_existing':
            proposal = dict(run_id=run_id, proposed_event=event, reason='Possible reschedule; manual reconciliation required')
            if proposal not in match['history']:
                match['history'].append(proposal)
            match['status'] = 'deferred'
        else:
            changed = {}
            for field, value in event.items():
                if value is None or value == '':
                    continue
                if field in ('latitude', 'longitude') and match['event'].get(field) is not None:
                    continue  # Preserve existing/user coordinates; reconcile explicitly.
                if value != match['event'].get(field):
                    changed[field] = dict(before=match['event'].get(field), after=value)
                    match['event'][field] = value
            if changed:
                match['history'].append(dict(run_id=run_id, checked_at=item.get('checked_at'), changes=changed))
            match['status'] = 'enriched'
        if item.get('checked_at'):
            match['last_checked_at'] = item['checked_at']
        if item.get('export') and item['export'] not in match['exports']:
            match['exports'].append(item['export'])
        if match['exports'] and match['status'] != 'deferred':
            match['status'] = 'exported'
    return result
