"""Optional mapping for a documented, cursor-paged JSON GET interface.

No API paths or field names here are attributed to ChatSurfer. This opt-in
profile supports a fixed per-room URL and a string cursor in a query parameter.
Keep real mappings in local configuration, separate from the public demo.
"""
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

REQUIRED = {'message_id', 'text', 'timestamp', 'exercise'}
OPTIONAL = {'sender', 'event', 'location', 'lat', 'lon'}


def validate(profile, rooms):
    """Refuse ambiguous profiles before I/O. Never replace an existing query key."""
    fields = profile.get('fields', {})
    if not isinstance(fields, dict) or not REQUIRED <= fields.keys() <= REQUIRED | OPTIONAL:
        raise ValueError('Configure message_id, text, timestamp and exercise field paths.')
    if ('lat' in fields) != ('lon' in fields):
        raise ValueError('Map both coordinates or neither.')
    for path in [profile.get('items'), profile.get('room'), profile.get('next'), *fields.values()]:
        if not isinstance(path, str) or not all(path.split('.')):
            raise ValueError('Each mapped field needs a dot-separated JSON path.')
    key = profile.get('parameter')
    if not isinstance(key, str) or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_-]*', key):
        raise ValueError('Set a cursor query parameter.')
    if any(key in dict(parse_qsl(urlsplit(r['url']).query, keep_blank_values=True)) for r in rooms):
        raise ValueError('Remove the cursor parameter from the initial room URL.')
    cap = profile.get('max_pages')
    if type(cap) is not int or cap < 1:
        raise ValueError('Set max_pages to a positive integer.')


def field(obj, path):
    """Walk object keys only. A missing final cursor is ambiguous, unlike explicit null."""
    for key in path.split('.'):
        if not isinstance(obj, dict) or key not in obj:
            raise ValueError('Missing mapped JSON field.')
        obj = obj[key]
    return obj


def translate(profile, room, document):
    """Convert one envelope. Preserve raw timestamps and text for downstream validation."""
    if str(field(document, profile['room'])) != room['room_id']:
        raise ValueError('Unexpected room in response.')
    items = field(document, profile['items'])
    if not isinstance(items, list):
        raise ValueError('Expected an array of messages.')
    cursor = field(document, profile['next'])
    if cursor is not None and (not isinstance(cursor, str) or not cursor.strip()):
        raise ValueError('Expected a nonempty string cursor or null.')
    rows = []
    for item in items:
        if not isinstance(item, dict) or str(item.get('room_id', room['room_id'])) != room['room_id']:
            raise ValueError('Invalid message or mismatched room.')
        row = {name: field(item, path) for name, path in profile['fields'].items()}
        # Unknown exercise metadata must not silently move traffic to the ordinary queue.
        if type(row['exercise']) is not bool:
            raise ValueError('This adapter requires an explicit boolean exercise flag.')
        rows.append(row)
    return rows, cursor


def collect(profile, room, get, reserve, normalize, record_limit):
    """Stage every page before returning. Never follow a provider-supplied URL.

    Collector.cycle has already reserved the first GET. Every continuation
    spends a new slot from the same rolling budget, including a failed call.
    The record limit applies to the entire staged room, not individual pages.
    """
    base = urlsplit(room['url'])
    url = room['url']
    seen, staged = set(), []
    for page in range(profile['max_pages']):
        if page and not reserve():
            raise InterruptedError('Collection stopped.')
        rows, cursor = translate(profile, room, get(url))
        staged.extend(rows)
        if record_limit is not None and len(staged) >= record_limit:
            raise ValueError('Configured record limit reached.')
        if cursor is None:
            return normalize(room, staged, record_limit)
        if cursor in seen:
            raise ValueError('Repeated continuation cursor.')
        seen.add(cursor)
        # Encode the opaque value as data. Keep scheme, authority, path and
        # existing filter query unchanged across all pages of this room.
        suffix = urlencode({profile['parameter']: cursor})
        query = base.query + ('&' if base.query else '') + suffix
        url = urlunsplit(base._replace(query=query))
    raise ValueError('Page ceiling reached without an explicit final page.')
