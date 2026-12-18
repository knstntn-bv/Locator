"""Publish full, new and updated exports only after the enrichment audit passes."""
import argparse
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path
from search_state import read, write, merge, merge_locations
from categories import load_categories, apply_categories
from search_exports import backlog, export_state, changes, moment, active, require_review, REVIEW_FIELDS, placeholder, zone

ROOT = Path(__file__).resolve().parents[2]
SEARCH = ROOT / 'events-search'


def validate_import(path):
    result = subprocess.run([
        'node', '--experimental-strip-types', '--input-type=module', '-e',
        "import fs from 'node:fs'; import {parseEvents,missingEventFields} from './src/events-import.ts'; "
        "const rows=parseEvents(fs.readFileSync(process.argv[1],'utf8'),true); "
        "console.log(JSON.stringify({total:rows.length,drafts:rows.filter(r=>missingEventFields(r).length).length}));",
        str(path)], cwd=ROOT, check=True, capture_output=True, text=True)
    return json.loads(result.stdout)


def finalize(run_id):
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}-[a-zA-Z0-9_-]+', run_id):
        raise ValueError('Run ID must be YYYY-MM-DD-name')
    tmp = (SEARCH / 'tmp').resolve()
    folder = tmp / run_id
    if folder.resolve().parent != tmp or folder.is_symlink():
        raise ValueError('Unsafe run directory')
    required = ['run.json', 'baseline.json', 'recheck-plan.json', 'candidates.json',
                'enriched.json', 'index.json', 'events-import.json', 'report.md']
    for name in required:
        if not (folder / name).is_file():
            raise ValueError(f'Missing required file: {name}; start with prepare_search.py')
    for path in [folder, *folder.rglob('*')]:
        if path.is_symlink() or getattr(path, 'is_junction', lambda: False)() or not path.resolve().is_relative_to(folder):
            raise ValueError(f'Unsafe path: {path}')
    run = read(folder / 'run.json', {})
    if run.get('protocol_version') != 2 or run.get('status') != 'complete':
        raise ValueError('A completed protocol_version=2 search is required')
    started = moment(run['started_at'])
    finished = moment(run['final_time_filter_at'])
    if finished < started:
        raise ValueError('Final time precedes search start')
    baseline = read(folder / 'baseline.json', {})
    original = read(SEARCH / 'events.json', {'version': 1, 'events': []})
    if original != baseline['memory']:
        raise ValueError('Registry changed during search; reconcile and restart without losing research')
    plan = backlog(original, started)
    if read(folder / 'recheck-plan.json', []) != plan:
        raise ValueError('Recheck plan does not match the frozen registry baseline')
    validate_import(folder / 'events-import.json')
    enriched, index, rows = (read(folder / f, []) for f in ('enriched.json', 'index.json', 'events-import.json'))
    candidates = read(folder / 'candidates.json', [])
    if not all(isinstance(v, list) for v in (enriched, index, rows, candidates)):
        raise ValueError('Working data must be arrays')
    keys = [r['key'] for r in enriched]
    if len(set(keys)) != len(keys) or not {r['key'] for r in candidates}.issubset(keys):
        raise ValueError('Every candidate needs a unique researched or deferred record')
    if sorted(r['position'] for r in index) != list(range(1, len(rows) + 1)):
        raise ValueError('Working export index must cover every row')
    if len({r['key'] for r in index}) != len(index) or any(r['key'] not in keys for r in index):
        raise ValueError('Invalid export index keys')
    enriched, index, rows = apply_categories(enriched, index, rows, load_categories(SEARCH / 'categories.json'))
    records = {r['key']: r for r in enriched}
    for item in index:
        if rows[item['position'] - 1] != records[item['key']]['event']:
            raise ValueError('Working JSON and enriched event disagree')
    memory = merge(original, enriched, run_id)
    identities = {k: r for r in memory['events'] for k in [r['key'], *r.get('aliases', [])]}
    for task in plan:
        current = identities[task['key']]
        if not active(current['event'], finished):
            continue
        record = next((records[k] for k in [current['key'], *current.get('aliases', [])] if k in records), None)
        if record is None:
            raise ValueError(f'Missing repeated enrichment: {task["key"]}')
        require_review(record, task['missing_fields'], started, finished)
    old_keys = {k for r in original['events'] for k in [r['key'], *r.get('aliases', [])]}
    for record in enriched:
        if record['key'] not in old_keys and active(record['event'], finished):
            require_review(record, REVIEW_FIELDS, started, finished)
        current = identities[record['key']]
        if record.get('disposition') != 'possible_rescheduled_existing':
            current['category_name'] = record['category_name']
            if placeholder(current['event']) and current['event'].get('description'):
                current.setdefault('history', []).append(dict(
                    run_id=run_id, checked_at=record.get('checked_at'),
                    changes={'description': {'before': current['event']['description'], 'after': ''}},
                    reason='Title-only description cleared after information review'))
                current['event']['description'] = ''
    full = export_state(memory, finished)
    previous = baseline['previous']['events']
    # Preserve stable identity when an existing canonical key was supplied via an alias.
    previous = [dict(r, key=identities[r['key']]['key']) if r['key'] in identities else r for r in previous]
    delta = changes(previous, full)
    batches = {'full': full,
               'new': [r for r in delta if r['change'] == 'new'],
               'updated': [r for r in delta if r['change'] == 'updated']}
    locations = merge_locations(read(SEARCH / 'locations.json', {'version': 1, 'locations': [], 'query_cache': {}}),
                                enriched, memory, read(folder / 'geocoding.json', []), run_id)
    outputs = ROOT / 'events-import'
    files = {kind: outputs / f'{run_id}-{kind}.json' for kind in batches}
    report_path = outputs / f'{run_id}.md'
    if any(p.exists() for p in [*files.values(), report_path]):
        raise ValueError('Output already exists; keeping temporary research')
    manifest = dict(run_id=run_id, report_file=report_path.relative_to(ROOT).as_posix(), exports={})
    for kind, entries in batches.items():
        staged = folder / f'{kind}.json'
        write(staged, [r['event'] for r in entries])
        counts = validate_import(staged)
        manifest['exports'][kind] = dict(file=files[kind].relative_to(ROOT).as_posix(),
                                        validation=counts, sha256=hashlib.sha256(staged.read_bytes()).hexdigest())
        for pos, entry in enumerate(entries, 1):
            identities[entry['key']].setdefault('exports', []).append(dict(file=manifest['exports'][kind]['file'], position=pos))
    manifest['changes'] = [dict(key=r['key'], change=r['change'], changed_fields=r['changed_fields']) for r in delta]
    manifest['rechecked'] = [t['key'] for t in plan if active(identities[t['key']]['event'], finished)]
    report = (folder / 'report.md').read_text(encoding='utf-8')
    report += '\n\n## Автоматическая проверка выпуска\n\n'
    for kind in batches:
        item = manifest['exports'][kind]
        report += f'- [{kind}]({files[kind].name}): {item["validation"]["total"]} событий, {item["validation"]["drafts"]} черновиков.\n'
    report += '\nfull — накопительный набор всех незавершившихся событий; new — только новые; updated — только изменённые известные карточки. new и updated не пересекаются и содержат целые карточки, а не патчи. При загрузке проверить план добавлений и обновлений импортёра. Использовать либо full, либо new и updated; совместная загрузка full с ними повторит карточки.\n\n'
    report += '| Набор | № | Ключ | Изменение |\n| --- | --- | --- | --- |\n'
    delta_keys = {r['key']: r['change'] for r in delta}
    for kind, entries in batches.items():
        for pos, entry in enumerate(entries, 1):
            report += f'| {kind} | {pos} | {entry["key"]} | {delta_keys.get(entry["key"], "unchanged")} |\n'
    unknown = [r['key'] for r in full if not r['event']['start_date'] or
               (r['event']['end_date'] == finished.astimezone(zone(r['event']['timezone'], finished)).date().isoformat()
                and not r['event']['end_time'])]
    report += '\nДаты/окончание требуют уточнения: ' + (', '.join(unknown) or 'нет') + '.\n'
    # All checks finish before publishing or changing shared memory.
    for kind, target in files.items():
        shutil.copyfile(folder / f'{kind}.json', target)
        if hashlib.sha256(target.read_bytes()).hexdigest() != manifest['exports'][kind]['sha256']:
            raise ValueError('Output copy verification failed')
    report_path.write_text(report, encoding='utf-8')
    write(SEARCH / 'events.json', memory)
    write(SEARCH / 'locations.json', locations)
    write(SEARCH / 'export-state.json', dict(version=1, run_id=run_id, checked_at=finished.isoformat(), events=full))
    write(SEARCH / 'last-run.json', dict(**{k: v for k, v in run.items() if k not in ('outputs', 'candidates', 'finalized')},
                                       outputs=manifest, candidates=candidates, finalized=True))
    for path in sorted(folder.rglob('*'), key=lambda p: len(p.parts), reverse=True):
        if path.is_dir():
            path.rmdir()
        else:
            path.unlink()
    folder.rmdir()
    print(json.dumps(manifest, ensure_ascii=False))
    return manifest


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run_id')
    finalize(parser.parse_args().run_id)
