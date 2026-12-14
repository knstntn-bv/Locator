import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from categories import apply_categories, load_categories


class CategoryTests(unittest.TestCase):
    def setUp(self):
        self.mapping = load_categories(Path(__file__).resolve().parents[1] / 'categories.json')

    def test_all_ten_categories_have_distinct_uuids(self):
        self.assertEqual(len(self.mapping), 10)
        self.assertEqual(len(set(self.mapping.values())), 10)

    def test_reviewed_category_overrides_old_suggestion_and_maps_export(self):
        records = [dict(key='bingo', category_name='Игра', category_suggestion='Квиз', event=dict(title='МузБинго'))]
        index = [dict(key='bingo', position=1, category_suggestion='Квиз')]
        enriched, result_index, rows = apply_categories(records, index, [dict(title='МузБинго')], self.mapping)
        self.assertEqual(rows[0]['category_id'], self.mapping['Игра'])
        self.assertEqual(enriched[0]['event']['category_id'], rows[0]['category_id'])
        self.assertNotIn('category_name', rows[0])
        self.assertEqual(result_index[0]['category_name'], 'Игра')
        self.assertNotIn('category_id', records[0]['event'])

    def test_index_category_is_used_when_record_has_no_label(self):
        _, _, rows = apply_categories([dict(key='one',event={})],
            [dict(key='one',position=1,category_suggestion='Спектакль')], [{}], self.mapping)
        self.assertEqual(rows[0]['category_id'], self.mapping['Спектакль'])

    def test_unknown_name_and_conflicting_reviewed_names_are_errors(self):
        with self.assertRaises(ValueError):
            apply_categories([dict(key='one',category_name='Лекция',event={})], [], [], self.mapping)
        with self.assertRaises(ValueError):
            apply_categories([dict(key='one',category_name='Игра',event={})],
                             [dict(key='one',position=1,category_name='Квиз')], [{}], self.mapping)

    def test_default_and_known_uuid_and_unknown_uuid(self):
        records, _, _ = apply_categories([dict(key='one',event={})], [], [], self.mapping)
        self.assertEqual(records[0]['event']['category_id'], self.mapping['Событие'])
        records, _, _ = apply_categories([dict(key='one',event=dict(category_id=self.mapping['Концерт']))], [], [], self.mapping)
        self.assertEqual(records[0]['category_name'], 'Концерт')
        with self.assertRaises(ValueError):
            apply_categories([dict(key='one',event=dict(category_id='00000000-0000-4000-8000-000000000999'))], [], [], self.mapping)


if __name__ == '__main__':
    unittest.main()
