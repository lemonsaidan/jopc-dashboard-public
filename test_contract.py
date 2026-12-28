"""Offline contract tests. No credentials, remote hosts or wall-clock sleeps."""
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from collector import validate_budget
from room_reader import make_worker, ROOT
from room_contract import validate, translate
from test_reader import Clock, error


class ContractTests(unittest.TestCase):
    def setUp(self):
        """Inject test time while keeping production validation, mapping and pacing."""
        self.cfg = json.loads((ROOT/'examples/contract.example.json').read_text())
        self.doc = json.loads((ROOT/'examples/contract.page.json').read_text())
        self.room = self.cfg['rooms'][0]
        self.profile = self.cfg['profile']
        validate(self.profile, [self.room])
        self.clock = Clock()
        self.worker = make_worker(self.cfg)
        self.worker.clock = self.clock.now
        self.worker.wait = self.clock.wait

    def page(self, key, cursor):
        """Use a fresh copy so mutation of a later test page cannot affect the first."""
        doc = json.loads(json.dumps(self.doc))
        doc['result']['continuation'] = cursor
        doc['result']['posts'][0]['key'] = key
        return doc

    def test_two_pages_share_budget_and_keep_origin(self):
        cursor = 'https://other.invalid/path?x=a+b&room=wrong'
        with patch('room_reader.read_document', side_effect=[self.page('1', cursor), self.page('2', None)]) as get:
            self.assertTrue(self.worker.cycle())
            url = urlsplit(get.call_args.args[0])
        self.assertEqual(url.hostname, 'example.invalid')
        self.assertEqual(parse_qs(url.query), {'room': ['demo'], 'cursor': [cursor]})
        self.assertEqual(self.clock.t, 5)
        self.assertEqual(self.worker.view()['health']['attempts'], 2)
        rows = self.worker.view()['rooms'][0]['messages']
        self.assertEqual([r['message_id'] for r in rows], ['1', '2'])
        self.assertEqual(rows[0]['sender'], 'Demo desk')
        self.assertTrue(rows[0]['exercise'])

    def test_failed_continuation_preserves_previous_generation(self):
        with patch('room_reader.read_document', side_effect=[self.doc, self.page('2','more'), error(429,125)]):
            self.assertTrue(self.worker.cycle())
            before = self.worker.view()
            self.assertFalse(self.worker.cycle())
        after = self.worker.view()
        self.assertEqual(after['rooms'], before['rooms'])
        self.assertEqual(after['health']['next_in'], 125)
        self.assertEqual(after['health']['state'], 'stale')

    def test_repeated_cursor_is_not_success(self):
        with patch('room_reader.read_document', return_value=self.page('1','same')):
            self.assertFalse(self.worker.cycle())
        self.assertEqual(self.worker.view()['health']['attempts'], 2)

    def test_cap_never_commits_first_page(self):
        self.profile['max_pages'] = 1
        with patch('room_reader.read_document', return_value=self.page('1','more')):
            self.assertFalse(self.worker.cycle())
        self.assertFalse(self.worker.view()['rooms'])

    def test_missing_terminal_marker_wrong_room_unknown_tag(self):
        for key in ['continuation','channel','training']:
            doc = self.page('1',None)
            if key == 'training':
                doc['result']['posts'][0][key] = 'maybe'
            elif key == 'channel':
                doc['result'][key] = 'different'
            else:
                del doc['result'][key]
            with self.assertRaises(ValueError):
                translate(self.profile, self.room, doc)

    def test_capacity_and_parameter_conflicts(self):
        with self.assertRaises(ValueError):
            validate_budget({**self.cfg, 'max_requests_per_minute': 3})
        with self.assertRaises(ValueError):
            validate({**self.profile, 'parameter': 'room'}, [self.room])

    def test_two_rooms_and_second_room_failure(self):
        """Earlier pages of a failed sweep must never be exposed as current."""
        self.cfg['rooms'].append({'room_id':'desk','url':'https://example.invalid/second'})
        second = self.page('1', None)
        second['result']['channel'] = 'desk'
        with patch('room_reader.read_document', side_effect=[self.doc,second,self.doc,self.doc]):
            self.assertTrue(self.worker.cycle())
            self.assertEqual(len(self.worker.view()['rooms']),2)
            self.assertFalse(self.worker.cycle())
            self.assertEqual(self.worker.view()['health']['generation'],1)
