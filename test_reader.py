"""No provider accounts, service URLs or third-party packages are needed.

Run python -m unittest -v test_reader.py. The real HTTP server is used on
loopback only. Pacing and cooldown tests advance a virtual clock.
"""

from datetime import datetime, timezone, timedelta
from email.utils import format_datetime
import io
import json
import os
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.request import build_opener, ProxyHandler

from collector import Collector, retry_seconds, validate_budget
import room_reader as reader


class Clock:
    """Advance deterministic virtual time in place of sleep."""

    def __init__(self):
        self.t = 0.0

    def now(self):
        return self.t

    def wait(self, seconds):
        self.t += seconds
        return False

    def utc(self):
        return datetime(2026, 12, 10, tzinfo=timezone.utc) + timedelta(seconds=self.t)


def config(count=3, period=30, budget=30):
    """The reserved test domain is never contacted by these tests."""
    return dict(allowed_host='example.test', bearer_auth=False, poll_seconds=period,
                max_requests_per_minute=budget,
                rooms=[dict(room_id=str(i), url=f'https://example.test/{i}') for i in range(count)])


def fake_worker(settings, fetch, clock):
    """Inject time and transport while retaining the actual production scheduler."""
    return Collector(settings, fetch, clock=clock.now, wait=clock.wait, wall=clock.utc)


def error(code, delay=None):
    """Match urllib's HTTPError interface, including optional Retry-After."""
    headers = {} if delay is None else {'Retry-After': str(delay)}
    return HTTPError('https://example.test', code, 'simulated', headers, None)


class AdapterTests(unittest.TestCase):
    """Validate a whole snapshot before it enters the shared cache."""

    def setUp(self):
        self.room = reader.snapshot(None)['rooms'][0]
        self.settings = {**self.room, 'url': 'https://example.test/field'}
        self.row = self.room['messages'][0]

    def test_get_and_local_credential(self):
        """Only the outbound request should carry the dummy token."""
        cfg = {**config(1), 'rooms': [self.settings], 'bearer_auth': True}
        raw = io.BytesIO(json.dumps(self.room).encode())
        raw.status, raw.headers = 200, {}
        opener = Mock()
        opener.open.return_value = raw
        with patch.dict(os.environ, {'REVIEW_API_TOKEN': 'local-dummy'}), patch.object(
                reader, 'build_opener', return_value=opener):
            worker = reader.make_worker(cfg)
            self.assertTrue(worker.cycle())
        req = opener.open.call_args.args[0]
        self.assertEqual(req.get_method(), 'GET')
        self.assertEqual(req.get_header('Authorization'), 'Bearer local-dummy')
        self.assertNotIn('local-dummy', json.dumps(worker.view()))
        self.assertNotIn('example.test', json.dumps(worker.view()))

    def test_missing_token_stops_before_io(self):
        with patch.dict(os.environ, {}, clear=True), self.assertRaises(ValueError):
            reader.make_worker({**config(), 'bearer_auth': True})

    def test_reject_example_duplicated_rooms_and_bad_hosts(self):
        """Exercise the configuration gate without attempting a connection."""
        with self.assertRaises(ValueError):
            reader.read_config(reader.ROOT / 'examples' / 'reader.example.json')
        with tempfile.TemporaryDirectory() as d:
            file = Path(d) / 'config.json'
            file.write_text(json.dumps(config()), encoding='utf-8')
            self.assertEqual(reader.read_config(file), config())
            for k, bad in [('url', 'https://other.test/1'), ('room_id', '1'),
                           ('url', 'http://example.test/1'), ('url', 'https://example.test/1')]:
                cfg = config()
                cfg['rooms'][0][k] = bad
                file.write_text(json.dumps(cfg), encoding='utf-8')
                with self.assertRaises(ValueError):
                    reader.read_config(file)

    def test_paging_wrong_room_or_invalid_fields(self):
        """A 200 response can still be unusable or incomplete."""
        for bad in ({'nextCursor': 'next', 'messages': []}, {'truncated': True, 'messages': []},
                    {'room_id': 'bad', 'messages': []}, {'total': 9, 'messages': []},
                    [{'room_id': 'other'}], {'unknown': []}, [{'text': 'no key'}],
                    [{**self.row, 'exercise': 'maybe'}], [{**self.row, 'timestamp': '12:00'}],
                    [{**self.row, 'lat': 112}]):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                reader.normalize_room(self.settings, bad)
        with self.assertRaises(ValueError):
            reader.normalize_room(self.settings, [self.row], record_limit=1)
        self.assertEqual(reader.normalize_room(self.settings, [])['messages'], [])

    def test_partial_http_and_oversize(self):
        """A next link, partial status or cut-off body invalidates the sweep."""
        for code, headers, body in ((206, {}, b'[]'), (200, {'Link': '<x>; rel="next"'}, b'[]'),
                                    (200, {'Content-Length': '10'}, b'[]'), (200, {}, b'[    ]')):
            raw = io.BytesIO(body)
            raw.status, raw.headers = code, headers
            opener = Mock()
            opener.open.return_value = raw
            with patch.object(reader, 'build_opener', return_value=opener), patch.object(
                    reader, 'MAX_BODY', 4), self.assertRaises(ValueError):
                reader.read_room(self.settings, None)

    def test_large_ids_remain_exact(self):
        msg = {**self.row, 'message_id': 2**60+1, 'internal': 'omit'}
        result = reader.normalize_room(self.settings, [msg])['messages'][0]
        self.assertEqual(result['message_id'], str(2**60+1))
        self.assertNotIn('internal', result)


class ReaderTests(unittest.TestCase):
    """Check scheduling and recovery independently of browser rendering."""

    def test_reject_impossible_plan(self):
        for cfg in (config(10, 30, 19), config(2, 0), config(2, 30, 0), {}):
            with self.assertRaises(ValueError):
                validate_budget(cfg)

    def test_rolling_limit(self):
        """Count starts independently, including fractional spacing."""
        clock, starts = Clock(), []
        worker = fake_worker(config(7, 60, 7), lambda r: starts.append(clock.t) or r, clock)
        for _ in range(12):
            self.assertTrue(worker.cycle())
        self.assertEqual(len(starts), 84)
        for t in starts:
            self.assertLessEqual(sum(x+60 > t and x <= t for x in starts), 7)

    def test_one_failed_room_preserves_last_generation_and_recovers(self):
        worker = fake_worker(config(), lambda r: {'version': 1}, Clock())
        self.assertTrue(worker.cycle())
        prior = worker.view()

        def fail_second(room):
            if room['room_id'] == '1':
                raise TimeoutError()
            return {'version': 2}

        worker.fetch = fail_second
        self.assertFalse(worker.cycle())
        self.assertEqual(worker.view()['rooms'], prior['rooms'])
        self.assertEqual(worker.view()['health']['state'], 'stale')
        self.assertEqual(worker.view()['health']['attempts'], 5)
        worker.fetch = lambda r: {'version': 3}
        self.assertTrue(worker.cycle())
        self.assertEqual(worker.view()['rooms'], [{'version': 3}]*3)
        self.assertEqual(worker.view()['health']['state'], 'ready')

    def test_throttle_pauses_all_rooms(self):
        """A 429 in room one delays every request, including room two."""
        clock, starts = Clock(), []

        def fetch(room):
            starts.append(clock.t)
            if len(starts) == 1:
                raise error(429, 125)
            return room

        worker = fake_worker(config(2), fetch, clock)
        self.assertFalse(worker.cycle())
        self.assertEqual(worker.view()['health']['next_in'], 125)
        self.assertTrue(worker.cycle())
        self.assertEqual(starts, [0, 125, 127])
        self.assertEqual(worker.view()['health']['throttles'], 1)

    def test_http_date_and_bad_delay(self):
        now = Clock().utc()
        self.assertEqual(retry_seconds(format_datetime(now+timedelta(seconds=90)), now), 90)
        self.assertEqual(retry_seconds('bad', now), 0)

    def test_service_failure_backoff(self):
        clock = Clock()
        worker = fake_worker(config(), Mock(side_effect=error(503)), clock)
        for start in (0, 30, 90, 210):
            self.assertFalse(worker.cycle())
            self.assertEqual(clock.t, start)

    def test_access_denial_stops_further_attempts(self):
        for code in (401, 403):
            worker = fake_worker(config(), Mock(side_effect=error(code)), Clock())
            self.assertFalse(worker.cycle())
            self.assertFalse(worker.cycle())
            self.assertEqual(worker.view()['health']['state'], 'stopped')
            self.assertEqual(worker.view()['health']['attempts'], 1)

    def test_slow_sweep_and_stale_age(self):
        """Three 12 s requests violate a 30 s sweep target despite a low rate."""
        clock = Clock()
        worker = fake_worker(config(), lambda r: clock.wait(12) or r, clock)
        worker.cycle()
        worker.cycle()
        self.assertEqual(worker.view()['health']['slow'], 2)
        self.assertEqual(worker.view()['health']['worst_gap'], 36)
        clock.wait(61)
        self.assertEqual(worker.view()['health']['state'], 'stale')

    def test_25_cache_reads_do_not_multiply_calls(self):
        """Use the real loopback handler. Verify static assets and allowlist."""
        worker = fake_worker(config(2), lambda r: {'messages': []}, Clock())
        worker.cycle()
        with reader.ThreadingHTTPServer(('127.0.0.1', 0), reader.LocalReview) as server:
            server.worker = worker
            url = f'http://127.0.0.1:{server.server_port}/'
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            local = build_opener(ProxyHandler({}))
            try:
                for _ in range(25):
                    with local.open(url+'review-feed', timeout=3) as response:
                        self.assertEqual(json.load(response)['health']['attempts'], 2)
                for file in reader.PUBLIC_FILES:
                    with local.open(url+file, timeout=3) as response:
                        self.assertGreater(len(response.read()), 0)
                with self.assertRaises(HTTPError) as denied:
                    local.open(url+'examples/reader.example.json', timeout=3)
                self.assertEqual(denied.exception.code, 404)
            finally:
                server.shutdown()
                thread.join()


if __name__ == '__main__':
    unittest.main()
