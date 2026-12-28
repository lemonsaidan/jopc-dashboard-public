"""Optional, read-only adapter for approved JSON snapshots. Python 3.10+.

This is a generic interface, not a ChatSurfer API specification.
Only the local process reads the configured HTTPS credentials.
With --config collection starts immediately, even with no open tab.
Without configuration the only source is the bundled fictional example.
"""
import argparse
import room_contract
from datetime import datetime
import math
import re
from threading import Thread
from collector import Collector, validate_budget
import json
import os
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

# Resolve paths from this script so PowerShell can start in another directory.
ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / 'dist'
DEMO = ROOT / 'examples' / 'rooms.json'
MAX_BODY = 8 * 1024 * 1024
# Allow only frontend assets. Add new scripts here and in dist/index.html.
# Never expose local settings, examples, test logs or the source repository.
PUBLIC_FILES = {
    'verification.js': 'text/javascript',
    'index.html': 'text/html; charset=utf-8', 'style.css': 'text/css',
    'app.js': 'text/javascript', 'engine.js': 'text/javascript',
    'boundaries.js': 'text/javascript', 'map.js': 'text/javascript',
    'fixtures.js': 'text/javascript', 'weather/index.html': 'text/html; charset=utf-8',
    'weather/app.js': 'text/javascript', 'weather/us-states.json': 'application/json',
}


class NoRedirect(HTTPRedirectHandler):
    """A login redirect or different origin must never inherit the bearer token."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError('Redirects are not supported.')


def read_config(path):
    """Validate every configured room before enabling external access.

    The UI cannot supply a hostname or URL. Keep credentials outside the
    configuration. The default expects a complete room. A profile can map pages.
    """
    cfg = json.loads(Path(path).read_text(encoding='utf-8-sig'))
    rooms = cfg.get('rooms')
    if not isinstance(rooms, list) or not rooms:
        raise ValueError('Configure at least one approved room.')
    ids, links = set(), set()
    for room in rooms:
        rid = room.get('room_id')
        if not isinstance(rid, str) or not rid.strip() or rid.strip() != rid or rid in ids:
            raise ValueError('Each room needs its own room_id.')
        ids.add(rid)
        if room['url'] in links:
            raise ValueError('Each room needs its own URL.')
        links.add(room['url'])
        url = urlsplit(room['url'])
        if (url.scheme != 'https' or not url.hostname or url.username is not None
                or url.password is not None or url.fragment):
            raise ValueError('Use approved HTTPS URLs without embedded credentials.')
        if url.hostname.endswith('.invalid') or url.hostname != cfg.get('allowed_host'):
            raise ValueError('Every room URL must use the configured allowed_host.')
    if type(cfg.get('bearer_auth')) is not bool:
        raise ValueError('Set bearer_auth to true or false explicitly.')
    if 'profile' in cfg:
        room_contract.validate(cfg['profile'], rooms)
    validate_budget(cfg)
    return cfg


def normalize_room(room, document, record_limit=None):
    """Map a documented provider response to the internal message schema.

    Change field aliases here and in dist/engine.js when the official
    contract arrives. Never treat only the first page as a complete room.
    A silent truncation without any marker still requires reconciliation
    against an independent expected list in Feed checks.
    """
    if isinstance(document, dict):
        if any(document.get(key) for key in ('next', 'next_page', 'nextCursor', 'has_more',
                                              'next_cursor', 'nextPage', 'hasMore', 'partial',
                                              'truncated', 'continuationToken')):
            raise ValueError('Pagination requires the documented cursor contract.')
        if str(document.get('room_id', room['room_id'])) != str(room['room_id']):
            raise ValueError('Room mismatch.')
        records = document.get('messages')
    else:
        records = document
    if not isinstance(records, list):
        raise ValueError('Expected a message array.')
    # A full page is ambiguous until the provider specifies a reliable end marker.
    if record_limit is not None and len(records) >= record_limit:
        raise ValueError('Possible truncation at the configured record limit.')
    if isinstance(document, dict):
        for key in ('total', 'totalCount', 'total_count'):
            if key in document and document[key] != len(records):
                raise ValueError('Declared count differs from returned count.')
    checked = []
    for item in records:
        if not isinstance(item, dict):
            raise ValueError('Expected a message object.')
        if str(item.get('room_id', room['room_id'])) != str(room['room_id']):
            raise ValueError('Message is from another room.')
        # Check required data before publishing. A bad field in one room
        # should not make the rest of the sweep appear healthy.
        mid = item.get('message_id', item.get('id'))
        text = item.get('text', item.get('message'))
        stamp = item.get('timestamp', item.get('sent'))
        if type(mid) not in (str, int) or not str(mid).strip():
            raise ValueError('Missing message identity.')
        if not isinstance(text, str) or not text.strip() or not isinstance(stamp, str):
            raise ValueError('Missing text or source timestamp.')
        if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)", stamp):
            raise ValueError('Use a full ISO timestamp with timezone.')
        datetime.fromisoformat(stamp.replace('Z', '+00:00'))
        tag = item.get('exercise')
        if tag is not None and str(tag).strip().lower() not in ('', 'true', 'false', '0', '1', 'yes', 'no'):
            raise ValueError('Unknown exercise flag.')
        lat = item.get('lat', item.get('latitude'))
        lon = item.get('lon', item.get('longitude', item.get('lng')))
        if lat not in (None, '') or lon not in (None, ''):
            for v, bound in ((lat, 90), (lon, 180)):
                if type(v) not in (str, int, float) or not math.isfinite(float(v)) or abs(float(v)) > bound:
                    raise ValueError('Invalid coordinate.')
        # Pass an explicit list of fields. Opaque identifiers become strings
        # before JavaScript can round an integer larger than 2**53.
        fields = ('sender', 'username',
                  'event', 'thread', 'location', 'lat', 'lon',
                  'latitude', 'longitude', 'lng', 'exercise')
        row = {k: item[k] for k in fields if k in item}
        row.update(message_id=str(mid).strip(), text=text, timestamp=stamp)
        checked.append(row)
    return {'room_id': room['room_id'], 'room_name': room.get('room_name') or room['room_id'],
            'messages': checked}


def read_room(room, token, timeout=8, record_limit=None):
    """One GET per reserved slot. Keep retries in collector.py.

    Replace authentication here only when the approved method is known.
    The request timeout is a socket timeout, not a deadline for a full sweep.
    """
    document = read_document(room['url'], token, timeout)
    return normalize_room(room, document, record_limit)


def read_document(url, token, timeout):
    """Perform one bounded HTTPS operation for either response shape."""
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    request = Request(url, headers=headers, method='GET')
    with build_opener(NoRedirect()).open(request, timeout=timeout) as response:
        if response.status != 200 or re.search(r'rel\s*=\s*"?next\b', response.headers.get('Link', ''), re.I):
            raise ValueError('Partial response or next page.')
        length = response.headers.get('Content-Length')
        data = response.read(MAX_BODY + 1)
    if len(data) > MAX_BODY or (length is not None and int(length) != len(data)):
        raise ValueError('Oversized or truncated response.')
    # Reject non-finite JSON values before publishing a generation.
    document = json.loads(data)
    json.dumps(document, allow_nan=False)
    return document


def make_worker(config):
    """Resolve the secret locally once. Only the GET callback receives it."""
    token = os.environ.get('REVIEW_API_TOKEN') if config['bearer_auth'] else None
    if config['bearer_auth'] and not token:
        raise ValueError('Supply REVIEW_API_TOKEN through the approved local environment.')

    def fetch(room):
        if 'profile' in config:
            # Bind the same token and timeout for every page. No second
            # worker or independent request budget is created.
            def get(url):
                return read_document(url, token, config.get('timeout_seconds', 8))

            return room_contract.collect(config['profile'], room, get, worker.reserve,
                                         normalize_room, config.get('record_limit'))
        return read_room(room, token, config.get('timeout_seconds', 8), config.get('record_limit'))

    worker = Collector(config, fetch)
    return worker


def snapshot(worker):
    """Cache reads do not spend quota. Demo mode has no network worker."""
    if worker is None:
        return {'sample': True, 'rooms': json.loads(DEMO.read_text(encoding='utf-8'))}
    return worker.view()


class LocalReview(BaseHTTPRequestHandler):
    """Serve only loopback traffic and never proxy arbitrary browser URLs."""

    def log_message(self, *_):
        """Suppress request logging, including query strings."""

    def respond(self, status, body=b'', mime='text/plain'):
        """Prevent browser caching and cross-origin embedding of room data."""
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        """Reject unexpected Host headers and return only allowlisted assets or cached data."""
        port = self.server.server_port
        if self.headers.get('Host') not in (f'127.0.0.1:{port}', f'localhost:{port}'):
            return self.respond(403)
        name = urlsplit(self.path).path.removeprefix('/') or 'index.html'
        if name == 'review-feed':
            if self.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin':
                return self.respond(403)
            try:
                data = json.dumps(snapshot(self.server.worker), allow_nan=False).encode()
            except Exception as exc:
                # Do not log upstream URLs, credentials, or message bodies.
                print('Snapshot failed:', type(exc).__name__, file=sys.stderr)
                return self.respond(502, b'Room snapshot unavailable')
            return self.respond(200, data, 'application/json')
        if name not in PUBLIC_FILES:
            return self.respond(404)
        return self.respond(200, (ASSETS / name).read_bytes(), PUBLIC_FILES[name])


def main():
    """Start a single reader, open the page and shut down cleanly on Ctrl+C."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, help='Local JSON configuration for authorized HTTPS snapshots')
    parser.add_argument('--port', type=int, default=8000)
    parser.add_argument('--no-browser', action='store_true')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--check-once', action='store_true',
                      help='Read all configured rooms once, print counts only, then exit')
    mode.add_argument('--validate-page', type=Path,
                      help='Offline only. Map one saved JSON page for the first configured room')
    args = parser.parse_args()
    if (args.check_once or args.validate_page) and not args.config:
        parser.error('Provide --config for this check.')
    if args.validate_page:
        # This path never constructs a worker, opens a socket or needs a key.
        try:
            cfg = json.loads(args.config.read_text(encoding='utf-8-sig'))
            room_contract.validate(cfg['profile'], cfg['rooms'])
            room = cfg['rooms'][0]
            doc = json.loads(args.validate_page.read_text(encoding='utf-8-sig'))
            items, cursor = room_contract.translate(cfg['profile'], room, doc)
            result = normalize_room(room, items, cfg.get('record_limit'))
        except (ValueError, OSError, KeyError, TypeError, IndexError, AttributeError):
            parser.error('Page or field mapping invalid. No network request made.')
        print('Offline page valid. Records:', len(result['messages']), 'More pages:', cursor is not None)
        return
    try:
        worker = make_worker(read_config(args.config)) if args.config else None
    except (ValueError, OSError, KeyError, AttributeError, TypeError) as exc:
        parser.error(str(exc) if type(exc) is ValueError else 'Check the reader configuration.')
    if args.check_once:
        # Do not print secrets, URLs, room IDs, cursors or message content.
        ok = worker.cycle()
        view = worker.view()
        print('Requests:', view['health']['attempts'], 'Rooms completed:', len(view['rooms']))
        if not ok:
            print('Failed:', view['health']['error'].split(' in room ')[0])
            if view['health']['state'] == 'stopped':
                print('Access denied. Resolve authorization before restarting.')
            else:
                print('Minimum retry delay in seconds:', view['health']['next_in'])
            raise SystemExit(1)
        print('Records per room in configuration order:', [len(r['messages']) for r in view['rooms']])
        print('Complete sweep. Check independent source IDs before accepting coverage.')
        return
    # Bind first. A second launch on the same port cannot spend API quota.
    with ThreadingHTTPServer(('127.0.0.1', args.port), LocalReview) as server:
        server.worker = worker
        if worker is not None:
            Thread(target=worker.run, daemon=True, name='room-sweeps').start()
        url = f'http://127.0.0.1:{server.server_port}/'
        print('Response Review at', url, flush=True)
        print('Mode:', 'fictional sample' if worker is None else 'configured rooms')
        print('Choose Import files, then Connect to local feed. Press Ctrl+C to stop.')
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if worker is not None:
                worker.stop.set()


if __name__ == '__main__':
    main()
