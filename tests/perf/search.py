"""Only synthetic records in RAM. No files in the search workspace are written."""
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'events-search/scripts'))
from search_state import merge
from search_exports import changes, export_state

def measure(name, fn):
    if '--peak' in sys.argv:
        fn()
        return
    times = []
    for _ in range(31):
        start = time.perf_counter()
        fn()
        times.append(round((time.perf_counter() - start) * 1000, 2))
    cold = times.pop(0)
    times.sort()
    print(n, name, cold, times[14], times[28], flush=True)

now = datetime(2026, 12, 26, tzinfo=timezone.utc)
sizes = [int(sys.argv[2])] if '--peak' in sys.argv else (1000, 10000, 100000)
for n in sizes:
    memory = {'events': [dict(key=str(i), aliases=[], research=[], history=[], exports=[],
                             event=dict(title='Item '+str(i), start_date='2030-01-01', end_date='2030-01-02'))
                         for i in range(n)]}
    body = json.dumps(memory)
    print(n, len(body), flush=True)
    measure('parse', lambda: json.loads(body))
    measure('merge', lambda: merge(memory, [dict(key=str(n-1), event={'title':'Edit'})], 'test'))
    measure('export', lambda: export_state(memory, now))
    current = export_state(memory, now)
    measure('compare', lambda: changes(current, current))
    del current, memory, body
