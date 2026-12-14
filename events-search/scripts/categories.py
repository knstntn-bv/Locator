"""Translate researched category names using the user's target-database registry."""
import copy
from uuid import UUID
from search_state import read


def load_categories(path):
    data = read(path, {})
    categories = data.get('categories', [])
    mapping = {}
    for row in categories:
        name, identifier = row['name'], row['id']
        if not isinstance(name, str) or not name.strip() or str(UUID(identifier)) != identifier:
            raise ValueError('Invalid category registry entry')
        if name in mapping or identifier in mapping.values():
            raise ValueError('Duplicate category name or UUID')
        mapping[name] = identifier
    if mapping.get('Событие') != '00000000-0000-4000-8000-000000000100':
        raise ValueError('Missing category registry or default Событие')
    return mapping


def apply_categories(records, index, rows, mapping):
    """Keep research labels outside import objects; map every export via its stable key."""
    records, index, rows = copy.deepcopy((records, index, rows))
    by_key = {r['key']: r for r in records}
    by_index = {i['key']: i for i in index}
    reverse = {value: name for name, value in mapping.items()}
    for record in records:
        item = by_index.get(record['key'], {})
        # category_name is the reviewed choice; suggestion is only a fallback.
        name = record.get('category_name') or item.get('category_name')
        if record.get('category_name') and item.get('category_name') and record['category_name'] != item['category_name']:
            raise ValueError(f'Conflicting reviewed categories: {record["key"]}')
        name = name or record.get('category_suggestion') or item.get('category_suggestion')
        if not name:
            identifier = record['event'].get('category_id')
            if identifier is not None and identifier not in reverse:
                raise ValueError(f'Unknown category UUID: {identifier}')
            name = reverse.get(identifier, 'Событие')
        if name not in mapping:
            raise ValueError(f'Unknown category name: {name}')
        record['category_name'] = name
        record['event']['category_id'] = mapping[name]
    for item in index:
        record = by_key[item['key']]
        item['category_name'] = record['category_name']
        rows[item['position'] - 1]['category_id'] = record['event']['category_id']
    return records, index, rows
