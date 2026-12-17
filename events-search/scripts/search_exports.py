"""Time filtering, enrichment backlog and reproducible import comparisons."""
import copy
import re
import subprocess
from functools import lru_cache
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

IMPORT_DEFAULTS = dict(title=None, description='', start_date=None, end_date=None,
                      start_time=None, end_time=None, timezone='Europe/Moscow',
                      location_name=None, address=None, latitude=None, longitude=None,
                      category_id='00000000-0000-4000-8000-000000000100',
                      website_url=None, registration_url=None, cost=None, organizer_id=None)
REVIEW_FIELDS = ('description', 'website_url', 'registration_url', 'cost',
                 'location_name', 'address', 'start_date', 'end_date',
                 'start_time', 'end_time', 'latitude', 'longitude')


def moment(value):
    result = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if result.tzinfo is None:
        raise ValueError('Search timestamps must include a UTC offset')
    return result


@lru_cache(maxsize=256)
def _intl_zone(name, instant):
    # Node's ICU database is available with the project's JSON validator on Windows.
    # Resolve at the actual instant: Belgrade's winter and summer offsets differ.
    result = subprocess.run(['node', '-e',
        "const [z,t]=process.argv.slice(1);const p=new Intl.DateTimeFormat('en',"
        "{timeZone:z,timeZoneName:'longOffset'}).formatToParts(new Date(t));"
        "process.stdout.write(p.find(x=>x.type==='timeZoneName').value);",
        name, instant], check=True, capture_output=True, text=True)
    offset = result.stdout.strip()
    if offset == 'GMT':
        return timezone.utc
    match = re.fullmatch(r'GMT([+-])(\d{2}):(\d{2})', offset)
    if not match:
        raise ValueError(f'Unsupported timezone offset: {offset}')
    minutes = (int(match[2]) * 60 + int(match[3])) * (1 if match[1] == '+' else -1)
    return timezone(timedelta(minutes=minutes))


def zone(name, at=None):
    if name == 'Europe/Moscow':
        return timezone(timedelta(hours=3))
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError:
        instant = (at or datetime.now(timezone.utc)).astimezone(timezone.utc)
        return _intl_zone(name, instant.isoformat())


def placeholder(event):
    normalize = lambda s: re.sub(r'[^\w]', '', (s or '').casefold())
    return not normalize(event.get('description')) or normalize(event.get('description')) == normalize(event.get('title'))


def import_event(event):
    result = dict(IMPORT_DEFAULTS, **event)
    unknown = set(result) - set(IMPORT_DEFAULTS)
    if unknown:
        raise ValueError(f'Unknown import fields: {sorted(unknown)}')
    if placeholder(result):
        result['description'] = ''
    return result


def active(event, at):
    """Unknown dates remain drafts; completed sessions never enter either export."""
    local = at.astimezone(zone(event.get('timezone') or 'Europe/Moscow', at))
    today = local.date().isoformat()
    end = event.get('end_date') or event.get('start_date')
    if not end:
        return True
    if end != today:
        return end > today
    if event.get('end_time'):
        return event['end_time'] > local.strftime('%H:%M')
    if event.get('start_date') == today and event.get('start_time'):
        return event['start_time'] > local.strftime('%H:%M')
    return True  # Current day with unknown hours: report the uncertainty.


def gaps(record):
    event = record['event']
    # Only explicit not_required decisions persist; not_found must be tried again.
    exempt = set()
    for research in record.get('research', []):
        review = research.get('information_review', {})
        for field, decision in review.get('field_results', {}).items():
            if decision.get('status') == 'not_required' and decision.get('reason'):
                exempt.add(field)
            else:
                exempt.discard(field)
    return [f for f in REVIEW_FIELDS if f not in exempt and
            (placeholder(event) if f == 'description' else event.get(f) in (None, ''))]


def backlog(memory, at):
    return [dict(key=r['key'], missing_fields=gaps(r)) for r in memory['events']
            if active(r['event'], at) and gaps(r)]


def export_state(memory, at):
    result = []
    identities = set()
    for record in memory['events']:
        if not active(record['event'], at):
            continue
        event = import_event(record['event'])
        # Do not silently drop distinct events just because titles or venues match.
        identity = (event['title'], event['start_date'], event['end_date'],
                    event['start_time'], event['location_name'], event['address'])
        if identity in identities:
            raise ValueError(f'Duplicate session must be reconciled before export: {record["key"]}')
        identities.add(identity)
        result.append(dict(key=record['key'], event=event))
    return sorted(result, key=lambda r: (r['event']['start_date'] or '9999',
                  r['event']['start_time'] or '', r['key']))


def changes(previous, current):
    old = {r['key']: import_event(r['event']) for r in previous}
    result = []
    for row in current:
        before = old.get(row['key'])
        fields = [k for k, v in row['event'].items() if before is None or before.get(k) != v]
        if fields:
            result.append(dict(**copy.deepcopy(row), change='new' if before is None else 'updated',
                               changed_fields=fields))
    return result


def require_review(record, fields, started, finished):
    review = record.get('information_review', {})
    if not fields:
        return
    try:
        checked = moment(review['checked_at'])
    except (KeyError, TypeError, ValueError):
        raise ValueError(f'{record["key"]}: missing dated information_review') from None
    if not started <= checked <= finished:
        raise ValueError(f'{record["key"]}: review belongs to another search')
    if not review.get('queries') or not all(isinstance(q, str) and q.strip() for q in review['queries']):
        raise ValueError(f'{record["key"]}: actual search queries are required')
    sources = review.get('sources', [])
    if not sources or any(not isinstance(s, dict) or not str(s.get('url', '')).startswith(('https://', 'http://'))
                          or s.get('result') not in ('read', 'unavailable') for s in sources):
        raise ValueError(f'{record["key"]}: page reads or failed access attempts are required')
    results = review.get('field_results', {})
    for field in fields:
        decision = results.get(field, {})
        status = decision.get('status')
        if status not in ('found', 'not_found', 'unavailable', 'not_required') or not decision.get('reason'):
            raise ValueError(f'{record["key"]}: no research result for {field}')
        if status == 'found' and (record['event'].get(field) in (None, '') or
                                  (field == 'description' and placeholder(record['event']))):
            raise ValueError(f'{record["key"]}: {field} marked found but not filled')
        if status == 'found' and not any(s['result'] == 'read' for s in sources):
            raise ValueError(f'{record["key"]}: found data requires a read page')
