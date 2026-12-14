"""Validate and preserve one completed search, then remove its temporary files."""
import argparse
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path
from search_state import read, write, merge, merge_locations
from categories import load_categories, apply_categories

ROOT = Path(__file__).resolve().parents[2]
SEARCH = ROOT / 'event-search'


def copy_checked(source, target):
    # Refuse overwrites. A failed/incomplete finalization can be inspected safely.
    if target.exists():
        raise ValueError(f'Already exists: {target}')
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    if hashlib.sha256(source.read_bytes()).digest() != hashlib.sha256(target.read_bytes()).digest():
        raise ValueError(f'Copy verification failed: {target}')


def validate_import(path):
    validation = subprocess.run([
        'node', '--experimental-strip-types', '--input-type=module', '-e',
        "import fs from 'node:fs'; import {parseEvents,missingEventFields} from './src/events-import.ts'; "
        "const rows=parseEvents(fs.readFileSync(process.argv[1],'utf8'),true); "
        "console.log(JSON.stringify({total:rows.length,drafts:rows.filter(r=>missingEventFields(r).length).length}));",
        str(path),
    ], cwd=ROOT, check=True, capture_output=True, text=True)
    return json.loads(validation.stdout)


def finalize(run_id):
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}-[a-zA-Z0-9_-]+', run_id):
        raise ValueError('Run ID must be YYYY-MM-DD-name')
    tmp = (SEARCH / 'tmp').resolve()
    folder = tmp / run_id
    if folder.resolve().parent != tmp or folder.is_symlink():
        raise ValueError('Run must be a direct child of event-search/tmp')
    required = ['run.json', 'candidates.json', 'enriched.json', 'index.json', 'events-import.json', 'report.md']
    for name in required:
        path = folder / name
        if not path.is_file():
            raise ValueError(f'Missing required file: {path}')
    # Reject symlinks/junctions anywhere before copying or deleting anything.
    paths = list(folder.rglob('*'))
    for path in [folder, *paths]:
        if path.is_symlink() or getattr(path, 'is_junction', lambda: False)() or not path.resolve().is_relative_to(tmp / run_id):
            raise ValueError(f'Unsafe path: {path}')
    run = json.loads((folder / 'run.json').read_text(encoding='utf-8'))
    if run.get('status') != 'complete':
        raise ValueError('Only a completed search can be finalized')
    for name in required:
        if name.endswith('.json'):
            json.loads((folder / name).read_text(encoding='utf-8'))
    # Validate raw text before JSON rewriting can hide duplicate keys or bad types.
    validate_import(folder / 'events-import.json')
    outputs = ROOT / 'events-import'
    final_json = outputs / f'{run_id}.json'
    final_report = outputs / f'{run_id}.md'
    if final_json.exists() or final_report.exists():
        raise ValueError('Output/history already exists; refusing overwrite and keeping tmp')
    enriched = read(folder / 'enriched.json', [])
    index = read(folder / 'index.json', [])
    candidates = read(folder / 'candidates.json', [])
    rows = read(folder / 'events-import.json', [])
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise ValueError('events-import.json must be an array of event objects')
    if not isinstance(enriched, list) or not isinstance(index, list):
        raise ValueError('enriched.json and index.json must be arrays')
    keys = [item['key'] for item in enriched]
    if len(set(keys)) != len(keys):
        raise ValueError('Duplicate research keys')
    if not isinstance(candidates, list) or not {item['key'] for item in candidates}.issubset(keys):
        raise ValueError('Every candidate needs an enriched or deferred research record before cleanup')
    if sorted(item['position'] for item in index) != list(range(1, len(rows) + 1)):
        raise ValueError('Export index must cover every output row exactly once')
    for item in index:
        if item['key'] not in keys:
            raise ValueError('Export index references missing enriched event')
    if len({item['key'] for item in index}) != len(index):
        raise ValueError('An event key may appear only once in the export index')
    enriched, index, rows = apply_categories(enriched, index, rows, load_categories(SEARCH / 'categories.json'))
    write(folder / 'events-import.json', rows)
    counts = validate_import(folder / 'events-import.json')
    write(folder / 'enriched.json', enriched)
    write(folder / 'index.json', index)
    for item in enriched:
        entry = next((i for i in index if i['key'] == item['key']), None)
        if entry:
            item['export'] = dict(file=final_json.relative_to(ROOT).as_posix(), position=entry['position'])
    memory = merge(read(SEARCH / 'events.json', {'version': 1, 'events': []}), enriched, run_id)
    locations = merge_locations(
        read(SEARCH / 'locations.json', {'version': 1, 'locations': [], 'query_cache': {}}),
        enriched, memory, read(folder / 'geocoding.json', []), run_id)
    copy_checked(folder / 'events-import.json', final_json)
    copy_checked(folder / 'report.md', final_report)
    manifest = dict(run_id=run_id, import_file=final_json.relative_to(ROOT).as_posix(),
                    report_file=final_report.relative_to(ROOT).as_posix(), validation=counts,
                    import_sha256=hashlib.sha256(final_json.read_bytes()).hexdigest())
    # Persist useful evidence before cleaning temporary files. Each write is atomic.
    write(SEARCH / 'events.json', memory)
    write(SEARCH / 'locations.json', locations)
    write(SEARCH / 'last-run.json', dict(**{k: v for k, v in run.items() if k not in ('outputs', 'candidates', 'finalized')},
                                       outputs=manifest, candidates=candidates, finalized=True))
    # Delete only the checked run directory, never tmp as a whole or other runs.
    for path in sorted(paths, key=lambda p: len(p.parts), reverse=True):
        if path.is_dir():
            path.rmdir()
        else:
            path.unlink()
    folder.rmdir()
    print(json.dumps(manifest, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run_id', help='Completed directory name under event-search/tmp')
    finalize(parser.parse_args().run_id)
