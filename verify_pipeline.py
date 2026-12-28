"""Exercise the Python reader and browser engine with synthetic local HTTP.

Run python verify_pipeline.py with Python 3.10+ and Node 18+. No external
service is involved. Scheduling uses virtual time. The test measures message
integrity and request counts, not real network latency or provider capacity.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
from threading import Thread
from unittest.mock import patch
from urllib.request import build_opener, ProxyHandler

from room_reader import read_room, snapshot
from test_reader import Clock, config, fake_worker

ROOT = Path(__file__).resolve().parent
ROOMS, SWEEPS, NEW = 10, 12, 50
PERIOD, BUDGET = 30, 30


def message(room, serial):
    """Repeating short IDs across rooms exposes ID-only deduplication."""
    return dict(room_id=str(room), message_id=str(serial), sender='Test desk',
                timestamp=f'2026-12-10T00:{serial//60:02}:{serial%60:02}Z',
                text=f'Exercise request {serial} in room {room}', exercise=serial % 10 == 0)


class Fixture(BaseHTTPRequestHandler):
    """Return two overlapping batches, with a deliberately broken second run."""

    def log_message(self, *_):
        """Suppress per-request access lines in the test report."""

    def do_GET(self):
        room = int(self.path.lstrip('/'))
        end = (self.server.step + 1)*NEW
        rows = [message(room, i) for i in range(max(0, end-2*NEW), end)]
        # Omit the final ID only in room zero. All HTTP statuses stay 200.
        if self.server.drop and room == 0 and self.server.step == SWEEPS-1:
            rows.pop()
        self.server.calls.append(self.server.clock.now())
        body = json.dumps(dict(room_id=str(room), messages=rows)).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def check(condition, message):
    """Fail with a nonzero status even when Python assertions are disabled."""
    if not condition:
        raise RuntimeError(message)


def replay(server, drop):
    """Generate expected IDs independently of the returned HTTP responses."""
    clock, history = Clock(), []
    server.drop, server.calls, server.clock = drop, [], clock

    def fetch(room):
        # A local address is injected here only. The normal configuration
        # parser still rejects an HTTP endpoint and any unlisted host.
        here = f"http://127.0.0.1:{server.server_port}/" + room['room_id']
        return read_room({**room, 'url': here}, None)

    worker = fake_worker(config(ROOMS, PERIOD, BUDGET), fetch, clock)
    with patch('room_reader.build_opener', return_value=build_opener(ProxyHandler({}))):
        for step in range(SWEEPS):
            server.step = step
            check(worker.cycle(), 'A synthetic sweep failed')
            history.append(snapshot(worker))
            # Five other viewers read the cache without triggering more GETs.
            for _ in range(5):
                snapshot(worker)
    expected = [message(r, i) for r in range(ROOMS) for i in range(NEW*SWEEPS)]
    payload = json.dumps(dict(expected=expected, history=history)).encode()
    process = subprocess.run(['node', str(ROOT/'replay.js')], input=payload,
                             stdout=subprocess.PIPE, check=True)
    report = json.loads(process.stdout)
    # Observe requests at the mock provider as well as the collector.
    peak = max(sum(x+60 > t and x <= t for x in server.calls) for t in server.calls)
    check(len(server.calls) == ROOMS*SWEEPS, 'Unexpected requests')
    check(peak <= BUDGET and peak == history[-1]['health']['peak'], 'Rolling budget failed')
    check(len(report['missing']) == int(drop), 'Wrong missing count')
    check(report['equal'] == (not drop), 'Unexpected comparison outcome')
    check(not report['extra'] and not report['changed'] and not report['duplicates'],
          'Unexpected, changed or duplicate records')
    print('Deliberate omission' if drop else 'Complete replay',
          f'| {len(server.calls)} GETs | peak {peak}/60 simulated seconds |',
          f"{report['rawCount']:,} rows | {report['received']:,}/{report['expected']:,} unique |",
          f"{len(report['missing'])} missing | {report['duplicates']} duplicates")
    if drop:
        check(report['missing'] == [f'local / 0 / {NEW*SWEEPS-1}'], 'Wrong missing ID')
        print('Correctly identified', report['missing'][0], 'despite all HTTP 200 responses.')


def main():
    """Confirm both successful ingestion and detection of a silent omission."""
    with ThreadingHTTPServer(('127.0.0.1', 0), Fixture) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            replay(server, False)
            replay(server, True)
        finally:
            server.shutdown()
            thread.join()
    print('PASS | Synthetic local HTTP only. No ChatSurfer access or latency claim.')


if __name__ == '__main__':
    main()
