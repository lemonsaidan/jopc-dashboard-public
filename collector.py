"""One read-only collection loop per process, shared by all browser tabs.

A sweep is an attempt to pull every room. A generation is a complete sweep.
Only the worker calls cycle(). Local HTTP threads call view(), which never
starts a provider request. Monotonic time controls pacing, while UTC is used
for display and Retry-After dates. The tests inject time and transport.
"""

from collections import deque
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from math import ceil
from threading import Event, Lock
from time import monotonic
from urllib.error import HTTPError


def utc():
    """Keep a zone on every time that leaves this process."""
    return datetime.now(timezone.utc)


def retry_seconds(value, now):
    """Accept server delays expressed in seconds or as an HTTP date.

    A malformed or past value leaves the local backoff in effect. Do not
    reduce a longer valid server delay to the local backoff ceiling.
    """
    try:
        if value and value.strip().isdigit():
            return int(value.strip())
        return max(0, ceil((parsedate_to_datetime(value or '') - now).total_seconds()))
    except (ValueError, TypeError, OverflowError, IndexError):
        return 0


def validate_budget(cfg):
    """Require a deliberate local allocation before contacting any room.

    Default snapshots use one GET per room. The optional paged profile
    budgets its maximum depth and reserves each continuation separately.
    Each machine needs its own share of any common account allowance.
    """
    for name in ('poll_seconds', 'max_requests_per_minute', 'timeout_seconds', 'record_limit'):
        value = cfg.get(name, 8 if name == 'timeout_seconds' else 1 if name == 'record_limit' else None)
        if type(value) is not int or value < 1:
            raise ValueError(f'Set {name} to a positive integer.')
    # Reserve enough room for the worst permitted page depth.
    pages = cfg.get('profile', {}).get('max_pages', 1)
    if len(cfg['rooms']) * pages * 60 > cfg['poll_seconds'] * cfg['max_requests_per_minute']:
        raise ValueError('The requested sweep rate exceeds the configured request budget.')


class Collector:
    """Own one process-local cache. The lock protects shared state only.

    Never hold the lock while waiting for network I/O. A stalled request
    must leave the previous data and its increasing age visible to clients.
    A generation is published by reference replacement, never mutated.
    """

    def __init__(self, config, fetch, *, clock=monotonic, wait=None, wall=utc):
        validate_budget(config)
        self.config = config
        self.fetch = fetch
        self.clock, self.wall = clock, wall
        self.stop = Event()
        self.wait = wait or self.stop.wait
        self.lock = Lock()
        self.period = config['poll_seconds']
        self.limit = config['max_requests_per_minute']
        self.starts = deque()
        self.next_call = self.next_cycle = 0.0
        self.success = self.active = self.last_start = None
        self.rooms = []
        self.errors = 0
        self.halted = False
        # Session lets an open browser detect a reader restart. The public
        # status has no credential, URL, response body or exception detail.
        self.stats = dict(session=wall().isoformat(), generation=0, attempts=0, peak=0,
                          failures=0, throttles=0, slow=0, duration=None, worst_gap=None,
                          error='', last_success=None, period=self.period, limit=self.limit,
                          room_count=len(config['rooms']))

    def until(self, deadline):
        """Wait without blocking shutdown, including a long Retry-After."""
        while not self.stop.is_set():
            left = deadline - self.clock()
            if left <= 0:
                return True
            if self.wait(min(60, left)):
                return False
        return False

    def trim(self, now):
        """Expire old starts under the lock. The window is (now-60, now]."""
        while self.starts and self.starts[0] + 60 <= now:
            self.starts.popleft()

    def reserve(self):
        """Pace starts evenly AND enforce a rolling-minute ceiling.

        Reserve before I/O. Errors and retries spend quota too. Guarding the
        boundary separately prevents a burst at the start of a new minute.
        Only the worker can reserve a slot. Browser reads never reach here.
        """
        while not self.stop.is_set():
            with self.lock:
                now = self.clock()
                self.trim(now)
                deadline = self.next_call
                if len(self.starts) >= self.limit:
                    deadline = max(deadline, self.starts[0] + 60)
                if now >= deadline:
                    self.starts.append(now)
                    self.next_call = now + 60 / self.limit
                    self.stats['attempts'] += 1
                    self.stats['peak'] = max(self.stats['peak'], len(self.starts))
                    return True
            if not self.until(deadline):
                return False
        return False

    def fail(self, exc, room_id):
        """Pause the entire reader after a failure, never just one tab.

        Stop on denied access. Transient failures cost a full sweep period
        at first, then progressively longer waits. Honor server instructions
        even when they exceed the five-minute local backoff ceiling.
        """
        delay = 0
        if isinstance(exc, HTTPError):
            label = f'HTTP {exc.code}'
            self.halted = exc.code in (401, 403)
            self.stats['throttles'] += int(exc.code == 429)
            delay = retry_seconds((exc.headers or {}).get('Retry-After'), self.wall())
            exc.close()
        elif isinstance(exc, TimeoutError):
            label = 'Timeout'
        elif isinstance(exc, ValueError):
            label = 'Invalid or incomplete data'
        else:
            label = 'Reader failure'
        self.stats['error'] = f'{label} in room {room_id}'
        self.stats['failures'] += 1
        local = min(300, self.period * 2 ** min(self.errors, 9))
        self.errors += 1
        self.next_cycle = self.clock() + max(self.period, local, delay)

    def cycle(self):
        """Perform one serial sweep. Discard the staged set if any room fails.

        A slow sweep never overlaps another one. The next start is delayed
        until both the target interval and the next request slot permit it.
        """
        if self.halted or not self.until(max(self.next_call, self.next_cycle)):
            return False
        with self.lock:
            start = self.active = self.clock()
            if self.last_start is not None:
                gap = start - self.last_start
                self.stats['worst_gap'] = max(self.stats['worst_gap'] or 0, gap)
            self.last_start = start
        staged = []
        try:
            for room in self.config['rooms']:
                if not self.reserve():
                    return False
                staged.append(self.fetch(room))
        except Exception as exc:
            with self.lock:
                self.fail(exc, room['room_id'])
            return False
        else:
            with self.lock:
                self.rooms = staged
                self.success = self.clock()
                self.errors = 0
                self.stats['generation'] += 1
                self.stats.update(error='', last_success=self.wall().isoformat())
                self.next_cycle = max(start + self.period, self.success)
            return True
        finally:
            with self.lock:
                self.stats['duration'] = self.clock() - start
                self.stats['slow'] += int(self.stats['duration'] > self.period)
                self.active = None

    def run(self):
        """Run in a single background thread until shutdown or denied access."""
        while not self.halted and not self.stop.is_set():
            self.cycle()

    def view(self):
        """Separate source freshness from a successful localhost response.

        Stale after any failure or two missed target intervals. A quiet room
        with no messages is valid. It is the last complete pull that ages.
        """
        with self.lock:
            now = self.clock()
            self.trim(now)
            overdue = any(t is not None and now - t > 2 * self.period
                          for t in (self.success, self.active))
            if self.halted:
                state = 'stopped'
            elif self.stats['error'] or overdue:
                state = 'stale'
            else:
                state = 'ready' if self.success is not None else 'starting'
            due = max(0, ceil(max(self.next_cycle, self.next_call) - now))
            health = dict(self.stats, state=state, recent=len(self.starts),
                          active=self.active is not None, next_in=None if self.halted else due)
            return {'sample': False, 'rooms': self.rooms, 'health': health}
