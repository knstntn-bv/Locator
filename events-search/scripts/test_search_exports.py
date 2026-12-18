"""Regression checks; all integration writes stay in an isolated temporary project."""
import copy
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from search_exports import active, backlog, changes, export_state, gaps, import_event, moment, require_review, zone
from zoneinfo import ZoneInfoNotFoundError
import finalize_search
import prepare_search
from search_state import write

AT = moment('2026-12-14T15:00:00+03:00')


def record(key='existing', **fields):
    event = dict(title=key, description='Программа с обсуждением работ участников.',
                 start_date='2026-12-20', end_date='2026-12-20', start_time='18:00',
                 end_time='20:00', location_name='Зал', address='Москва, улица, 1',
                 latitude=55.7, longitude=37.6, website_url='https://example.org/event',
                 registration_url='https://example.org/register', cost='Бесплатно')
    event.update(fields)
    return dict(key=key, aliases=[], event=import_event(event), research=[], history=[], exports=[])


def review(fields):
    return dict(checked_at=AT.isoformat(), queries=['Событие Москва дата подробности'],
                sources=[dict(url='https://example.org/event', result='read')],
                field_results={f: dict(status='found', reason='Опубликовано на странице события') for f in fields})


class ExportTests(unittest.TestCase):
    def test_windows_timezone_fallback_uses_instant_and_dst(self):
        winter = moment('2027-01-15T20:00:00+00:00')
        summer = moment('2027-07-15T20:00:00+00:00')
        with patch('search_exports.ZoneInfo', side_effect=ZoneInfoNotFoundError):
            self.assertEqual(winter.astimezone(zone('Europe/Belgrade', winter)).hour, 21)
            self.assertEqual(summer.astimezone(zone('Europe/Belgrade', summer)).hour, 22)
            self.assertEqual(winter.astimezone(zone('Asia/Tomsk', winter)).day, 16)
            event = record(start_date='2027-01-15', end_date='2027-01-15',
                           start_time='22:00', end_time=None)['event']
            event['timezone'] = 'Europe/Belgrade'
            self.assertTrue(active(event, winter))
            event['timezone'] = 'Asia/Tomsk'
            self.assertFalse(active(event, winter))

    def test_time_boundaries(self):
        self.assertFalse(active(record(end_date='2026-12-13')['event'], AT))
        self.assertFalse(active(record(start_date='2026-12-14', end_date='2026-12-14', start_time='14:00', end_time=None)['event'], AT))
        self.assertTrue(active(record(start_date='2026-12-14', end_date='2026-12-14', start_time=None, end_time=None)['event'], AT))
        ongoing = record(start_date='2026-12-01', end_date='2026-12-14', end_time='16:00')
        self.assertTrue(active(ongoing['event'], AT))
        self.assertEqual(export_state(dict(events=[ongoing]), AT)[0]['event']['start_date'], '2026-12-01')
        self.assertFalse(active(ongoing['event'], moment('2026-12-14T16:00:00+03:00')))

    def test_old_incomplete_events_are_always_retried(self):
        old = record(description='', cost=None)
        old['research'] = [dict(information_review=dict(field_results=dict(
            cost=dict(status='not_found', reason='Не опубликовано'))))]
        ended = record('ended', end_date='2026-12-13')
        self.assertEqual(backlog(dict(events=[old, ended]), AT),
                         [dict(key='existing', missing_fields=['description', 'cost'])])

    def test_delta_ignores_service_history_but_includes_new_information(self):
        a = record()
        previous = export_state(dict(events=[a]), AT)
        a['research'].append(dict(notes='Новая проверка без изменения данных'))
        self.assertEqual(changes(previous, export_state(dict(events=[a]), AT)), [])
        a['event']['cost'] = '500 ₽'
        result = changes(previous, export_state(dict(events=[a, record('new')]), AT))
        self.assertEqual([r['change'] for r in result], ['updated', 'new'])
        self.assertEqual(result[0]['changed_fields'], ['cost'])

    def test_failed_access_is_recorded_and_missing_attempt_is_rejected(self):
        r = record(cost=None)
        with self.assertRaises(ValueError):
            require_review(r, ['cost'], AT, AT)
        r['information_review'] = dict(checked_at=AT.isoformat(), queries=['Цена события'],
            sources=[dict(url='https://example.org', result='unavailable')],
            field_results=dict(cost=dict(status='unavailable', reason='Страница недоступна')))
        require_review(r, ['cost'], AT, AT)
        r['information_review']['field_results']['cost']['status'] = 'found'
        with self.assertRaises(ValueError):
            require_review(r, ['cost'], AT, AT)

    def test_finalize_splits_new_updated_unchanged_and_ended_into_three_exports(self):
        project = Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'src').mkdir()
            shutil.copyfile(project / 'src/events-import.ts', root / 'src/events-import.ts')
            search = root / 'events-search'
            write(search / 'events.json', dict(version=1, events=[record(cost=None), record('ended', end_date='2026-12-13'), record('unchanged')]))
            shutil.copyfile(project / 'events-search/categories.json', search / 'categories.json')
            write(search / 'locations.json', dict(locations=[], query_cache={}))
            (root / 'events-import').mkdir()
            with patch.object(prepare_search, 'ROOT', root), patch.object(finalize_search, 'ROOT', root), patch.object(finalize_search, 'SEARCH', search):
                folder = prepare_search.prepare('2026-12-14-test', AT)
                run = json.loads((folder / 'run.json').read_text(encoding='utf-8'))
                run.update(status='complete', final_time_filter_at=AT.isoformat())
                write(folder / 'run.json', run)
                enriched = [record(cost='500 ₽'), record('new')]
                write(folder / 'enriched.json', enriched)
                write(folder / 'candidates.json', [dict(key='new')])
                write(folder / 'index.json', [dict(key='existing', position=1), dict(key='new', position=2)])
                write(folder / 'events-import.json', [r['event'] for r in enriched])
                (folder / 'report.md').write_text('Тестовый отчёт', encoding='utf-8')
                with self.assertRaisesRegex(ValueError, 'information_review'):
                    finalize_search.finalize('2026-12-14-test')
                self.assertTrue(folder.exists())
                self.assertEqual(list((root / 'events-import').iterdir()), [])
                enriched[0]['information_review'] = review(['cost'])
                enriched[1]['information_review'] = review(finalize_search.REVIEW_FIELDS)
                write(folder / 'enriched.json', enriched)
                manifest = finalize_search.finalize('2026-12-14-test')
                self.assertFalse(folder.exists())
                self.assertEqual(set(manifest['exports']), {'full', 'new', 'updated'})
                for kind, titles in [('full', {'existing', 'new', 'unchanged'}), ('new', {'new'}), ('updated', {'existing'})]:
                    rows = json.loads((root / manifest['exports'][kind]['file']).read_text(encoding='utf-8'))
                    self.assertEqual({r['title'] for r in rows}, titles)
                    self.assertEqual(len(rows), len(titles))
                    if kind == 'updated':
                        self.assertEqual(rows[0]['cost'], '500 ₽')
                self.assertEqual(len(list((root / 'events-import').glob('*.json'))), 3)
                self.assertEqual(manifest['changes'][0]['change'], 'updated')
                self.assertTrue((search / 'export-state.json').exists())
                self.assertEqual(len(json.loads((search / 'events.json').read_text(encoding='utf-8'))['events']), 4)
                # Another search with no new facts still exports the complete catalogue.
                second = prepare_search.prepare('2026-12-14-unchanged', AT)
                metadata = json.loads((second / 'run.json').read_text(encoding='utf-8'))
                metadata.update(status='complete', final_time_filter_at=AT.isoformat())
                write(second / 'run.json', metadata)
                for name in ('enriched.json', 'candidates.json', 'index.json', 'events-import.json'):
                    write(second / name, [])
                (second / 'report.md').write_text('Без изменений', encoding='utf-8')
                next_output = finalize_search.finalize('2026-12-14-unchanged')
                for kind in ('new', 'updated'):
                    self.assertEqual(next_output['exports'][kind]['validation']['total'], 0)
                    self.assertEqual(json.loads((root / next_output['exports'][kind]['file']).read_text(encoding='utf-8')), [])
                self.assertEqual(next_output['exports']['full']['validation']['total'], 3)


if __name__ == '__main__':
    unittest.main()
