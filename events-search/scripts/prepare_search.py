"""Freeze a baseline and list incomplete unfinished events before searching."""
import argparse
import re
from datetime import datetime, timezone
from pathlib import Path
from search_state import read, write
from search_exports import backlog, export_state

ROOT = Path(__file__).resolve().parents[2]


def prepare(run_id, at=None):
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}-[a-zA-Z0-9_-]+', run_id):
        raise ValueError('Run ID must be YYYY-MM-DD-name')
    at = at or datetime.now(timezone.utc)
    folder = ROOT / 'events-search' / 'tmp' / run_id
    if folder.exists():
        raise ValueError('Run already exists; resume it without replacing the baseline')
    memory = read(ROOT / 'events-search/events.json', {'version': 1, 'events': []})
    previous = read(ROOT / 'events-search/export-state.json', None)
    baseline = dict(memory=memory, previous=previous or dict(events=export_state(memory, at)),
                    bootstrap=previous is None)
    write(folder / 'baseline.json', baseline)
    write(folder / 'recheck-plan.json', backlog(memory, at))
    write(folder / 'run.json', dict(protocol_version=2, run_id=run_id, status='in_progress',
                                  timezone='Europe/Moscow', started_at=at.isoformat()))
    return folder


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run_id')
    args = parser.parse_args()
    print(prepare(args.run_id))
