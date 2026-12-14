import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from search_state import merge, merge_locations
import finalize_search
import prepare_search
from search_exports import moment, REVIEW_FIELDS


class SearchMemoryTests(unittest.TestCase):
    def test_merge_preserves_coordinates_and_export_history(self):
        event = dict(title='Игра', start_date='2027-01-01', start_time=None,
                     location_name='Клуб', latitude=55.7, longitude=37.6)
        record = dict(key='event-1', event=event, export=dict(file='events-import/first.json', position=1))
        first = merge({'version': 1, 'events': []}, [record], 'first')
        update = dict(key='event-1', event=dict(event, description='Новая программа', latitude=1.0),
                      export=dict(file='events-import/second.json', position=1))
        second = merge(first, [update], 'second')
        self.assertEqual(second['events'][0]['event']['latitude'], 55.7)
        self.assertEqual(len(second['events'][0]['exports']), 2)
        self.assertEqual(merge(second, [update], 'second'), second)

    def test_reschedule_is_proposal_not_replacement(self):
        old = dict(key='stable', event=dict(title='Митап', start_date='2027-01-01'))
        memory = merge({'events': []}, [old], 'old')
        update = dict(key='stable', event=dict(title='Митап', start_date='2027-01-02'),
                      disposition='possible_rescheduled_existing')
        result = merge(memory, [update], 'new')['events'][0]
        self.assertEqual(result['event']['start_date'], '2027-01-01')
        self.assertEqual(result['status'], 'deferred')
        self.assertEqual(result['history'][0]['proposed_event']['start_date'], '2027-01-02')

    def test_finalize_saves_shared_memory_and_removes_only_completed_run(self):
        project = Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            search = root / 'events-search'
            folder = search / 'tmp/2027-01-01-test'
            search.mkdir(parents=True)
            (search / 'categories.json').write_bytes((project / 'events-search/categories.json').read_bytes())
            sibling = search / 'tmp/2027-01-01-other'
            sibling.mkdir(parents=True)
            (sibling / 'keep').write_text('unfinished')
            (root / 'src').mkdir()
            (root / 'events-import').mkdir()
            (root / 'src/events-import.ts').write_bytes((project / 'src/events-import.ts').read_bytes())
            event = dict(title='Игра', start_date='2027-01-02', end_date='2027-01-02', description='', location_name='Клуб')
            checked_at = '2027-01-01T12:00:00+03:00'
            with patch.object(prepare_search, 'ROOT', root):
                prepare_search.prepare(folder.name, moment(checked_at))
            run = json.loads((folder / 'run.json').read_text(encoding='utf-8'))
            run.update(status='complete', final_time_filter_at=checked_at)
            review = dict(checked_at=checked_at, queries=['Игра Клуб январь 2027'],
                          sources=[dict(url='https://example.org/event', result='read')],
                          field_results={field: dict(status='found' if event.get(field) else 'not_found',
                              reason='Проверена страница события') for field in REVIEW_FIELDS})
            files = {'run.json': run, 'candidates.json': [{'key': 'one'}],
                     'enriched.json': [{'key': 'one', 'event': event, 'category_name': 'Квиз',
                                        'information_review': review}],
                     'index.json': [{'position': 1, 'key': 'one'}], 'events-import.json': [event],
                     'geocoding.json': [dict(key='one', status='reused', source_key='old')]}
            (search / 'locations.json').write_text(json.dumps(dict(locations=[dict(
                name_or_address='Клуб', latitude=55.7, longitude=37.6, event_keys=['old'])])), encoding='utf-8')
            for name, value in files.items():
                (folder / name).write_text(json.dumps(value), encoding='utf-8')
            (folder / 'report.md').write_text('Отчёт', encoding='utf-8')
            with patch.object(finalize_search, 'ROOT', root), patch.object(finalize_search, 'SEARCH', search):
                finalize_search.finalize(folder.name)
                with self.assertRaises(ValueError):
                    finalize_search.finalize('../history')
            self.assertFalse(folder.exists())
            self.assertTrue((sibling / 'keep').exists())
            self.assertFalse((search / 'history').exists())
            self.assertEqual(len(json.loads((search / 'events.json').read_text(encoding='utf-8'))['events']), 1)
            self.assertTrue(json.loads((search / 'last-run.json').read_text(encoding='utf-8'))['finalized'])
            self.assertTrue((root / 'events-import/2027-01-01-test-incremental.json').exists())
            exported = json.loads((root / 'events-import/2027-01-01-test-full.json').read_text(encoding='utf-8'))
            self.assertEqual(exported[0]['category_id'], '5a8fbaf3-87ff-4154-9286-c55dd26c1f36')
            locations = json.loads((search / 'locations.json').read_text(encoding='utf-8'))['locations']
            self.assertEqual(len(locations), 1)
            self.assertEqual(locations[0]['event_keys'], ['old', 'one'])
            self.assertEqual(locations[0]['observations'][0]['source_key'], 'old')


class LocationMemoryTests(unittest.TestCase):
    def combine(self, locations, records, observations=None, previous=None):
        memory = dict(locations=locations, query_cache={'keep': {'raw': 'response'}})
        events = dict(events=[* (previous or []), *[
            dict(key=r['key'], event=r['event'], aliases=r.get('aliases', [])) for r in records]])
        return merge_locations(memory, records, events, observations or [], 'test')

    def test_reused_source_links_multiple_sessions_and_preserves_coordinates(self):
        location = dict(name_or_address='Unlock Cafe', event_keys=['original'], latitude=55.75,
                        longitude=37.63, provenance={'coordinate_source': 'user'})
        records = [dict(key=key, event=dict(location_name='Unlock Cafe', latitude=1, longitude=2))
                   for key in ['session-1', 'session-2']]
        observations = [dict(key=r['key'], status='reused', source_key='original') for r in records]
        result = self.combine([location], records, observations)
        self.assertEqual(len(result['locations']), 1)
        merged = result['locations'][0]
        self.assertEqual(merged['event_keys'], ['original', 'session-1', 'session-2'])
        self.assertEqual((merged['latitude'], merged['longitude']), (55.75, 37.63))
        self.assertEqual(merged['provenance'], {'coordinate_source': 'user'})
        self.assertEqual(len(merged['observations']), 2)
        self.assertEqual(location['event_keys'], ['original'])  # No mutation of input.
        events = dict(events=[dict(key=r['key'],event=r['event']) for r in records])
        self.assertEqual(merge_locations(result, records, events, observations, 'test'), result)

    def test_existing_event_alias_resolves_location(self):
        records = [dict(key='canonical', aliases=['old'], event=dict(location_name='Club'))]
        result = self.combine([dict(name_or_address='Club',event_keys=['old'])],records)
        self.assertEqual(len(result['locations']), 1)
        self.assertIn('canonical',result['locations'][0]['event_keys'])

    def test_matching_name_and_address_work_without_geocoding(self):
        records = [dict(key='new',event=dict(location_name=' Бар «ЛЁД» ',address='Москва, улица А, 1'))]
        result = self.combine([dict(name_or_address='бар лед', address='москва улица а 1',event_keys=['old'])],records)
        self.assertEqual(len(result['locations']),1)
        self.assertIn('new',result['locations'][0]['event_keys'])

    def test_distinct_venues_at_one_address_are_not_merged(self):
        records=[dict(key='new',event=dict(location_name='Кафе',address='Москва, А, 1'))]
        result=self.combine([dict(name_or_address='Музей',address='Москва, А, 1',event_keys=['old'])],records)
        self.assertEqual(len(result['locations']),2)
        self.assertEqual(result['locations'][1]['name_or_address'],'Кафе')

    def test_same_name_at_different_building_is_separate(self):
        result=self.combine([dict(name_or_address='Клуб',address='Москва, А, 1',event_keys=['old'])],
                            [dict(key='new',event=dict(location_name='Клуб',address='Москва, А, 1А'))])
        self.assertEqual(len(result['locations']),2)

    def test_ambiguous_match_retains_observation_without_anonymous_duplicate(self):
        locations=[dict(name_or_address='Клуб',address=f'Адрес {i}',event_keys=[str(i)]) for i in [1,2]]
        records=[dict(key='new',event=dict(location_name='Клуб'))]
        result=self.combine(locations,records)
        self.assertEqual(len(result['locations']),2)
        self.assertEqual(result['pending_observations'][0]['reason'],'ambiguous_location')

    def test_reuse_with_conflicting_address_does_not_attach_or_create_venue(self):
        records=[dict(key='new',event=dict(location_name='Клуб',address='Адрес 2'))]
        result=self.combine([dict(name_or_address='Клуб',address='Адрес 1',event_keys=['old'])],records,
                            [dict(key='new',status='reused',source_key='old')])
        self.assertEqual(len(result['locations']),1)
        self.assertNotIn('new',result['locations'][0]['event_keys'])
        self.assertEqual(result['pending_observations'][0]['reason'],'reused_source_address_conflict')

    def test_missing_venue_is_retained_outside_location_registry(self):
        result=self.combine([], [dict(key='new',event={})])
        self.assertEqual(result['locations'],[])
        self.assertEqual(result['pending_observations'][0]['event_key'],'new')

    def test_address_only_record_can_match_named_venue(self):
        records=[dict(key='new',event=dict(location_name='Клуб',address='Москва, А, 1'))]
        result=self.combine([dict(name_or_address='Москва, А, 1',address='Москва, А, 1',event_keys=['old'])],records)
        self.assertEqual(len(result['locations']),1)
        self.assertIn('new',result['locations'][0]['event_keys'])

    def test_missing_reuse_source_does_not_create_empty_duplicate(self):
        records=[dict(key='new',event=dict(location_name='Клуб'))]
        result=self.combine([],records,[dict(key='new',status='reused',source_key='missing')])
        self.assertEqual(result['locations'],[])
        self.assertEqual(result['pending_observations'][0]['reason'],'unresolved_source_key')


if __name__ == '__main__':
    unittest.main()
