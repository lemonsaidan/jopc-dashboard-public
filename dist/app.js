/**
 * Message workspace controller. Start at init() at the bottom. loadData()
 * normalizes each source, rank() calculates reasons and render() applies filters,
 * draws the current batch and updates support panels. Matching belongs in
 * engine.js and provider pacing in collector.py.
 */
'use strict';
const $ = (id) => document.getElementById(id);

/**
 * Treat imports and upstream records as untrusted text. Escape all five HTML-
 * sensitive characters when interpolating values into body markup or quoted
 * attributes. Use textContent for plain labels. Never insert user values into
 * styles or URLs.
 */
const safe = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );

/**
 * Static icon fragments share a 24-unit viewBox. Buttons supply accessible names,
 * leaving the artwork decorative. Add new controls through the icon helper and the
 * delegated click handler in init().
 */
const icons = {
  search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 5.5 5.5"/>',
  read: '<path d="M3 5h18v14H3z M3 6l9 7 9-7"/>',
  unread: '<path d="M3 9l9-6 9 6v11H3z M3 9l9 5 9-5"/>',
  star: '<path d="m12 2 3 6.3L22 9.4l-5 4.9 1.2 7-6.2-3.2-6.2 3.2 1.2-7-5-4.9 7-1.1z"/>',
  sort: '<path d="M4 6h16M4 12h11M4 18h6"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  place:
    '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.5"/>',
  expand: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  dark: '<path d="M20 15A9 9 0 0 1 9 3a9.3 9.3 0 1 0 11 12Z"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  dismiss: '<path d="M3 4h18v4H3zM5 8v12h14V8M10 12h4"/>',
  guide: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3q-1 .4-1 2m0 3h.01"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M15 12h6"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M4 14v6h16v-6"/>',
};
const icon = (name) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;

/**
 * Only fictional review marks and display preferences are saved. Some browsers
 * disable storage for local files. Fall back to an in-memory session. Change the
 * key prefix if a future stored layout has an incompatible schema.
 */
const storage = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem('review4-' + key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, val) {
    try {
      localStorage.setItem('review4-' + key, JSON.stringify(val));
    } catch {}
  },
};

/**
 * Review marks are keyed by source, room and message ID. A manual import or local
 * connection starts with an empty map, separate from fictional marks. Keep real
 * messages, timing data and draft rules out of browser storage.
 */
const sampleState = () => new Map(storage.get('marks', []));
const initialLayout = ['geography', 'topics', 'favorites'];
let order = storage.get('layout', initialLayout.slice()),
  left = storage.get('left', false);

/**
 * Selection state. Priority level, keyword and relative age are independent
 * constraints. The first 60 rows are rendered. Change clearFilters(), resetView()
 * and the More action together when changing batch size.
 */
let tab = 'active',
  mode = 'rules',
  level = '',
  term = '',
  age = 0,
  noLocation = false,
  limit = 60;
let imported = false,
  rulesSource = 'Sample framework',
  live = false,
  liveTime = 0,
  latest = 0;

/**
 * raw holds original objects. sourceRows holds unique normalized records. rows
 * adds scores and temporary DOM indices. shown is the sorted filtered result and
 * page is the rendered subset. checks stores stable IDs, never indices.
 */
let raw = Demo.messages.slice(),
  rules = Review.framework(Demo.rules),
  step = 0;
let rows = [],
  sourceRows = [],
  shown = [],
  page = [],
  summary = [],
  terms = [],
  marks = sampleState(),
  checks = new Set();
let timer,
  geo,
  lastSync = '',
  syncing = false;

/**
 * health is a reader observation. plan contains hypothetical inputs only. revision
 * protects against late network responses. seen records the first insertion time
 * for each observed message version in this tab.
 */
let health = null,
  seen = new Map(),
  revision = 0,
  skipped = 0,
  feedIssue = false,
  lastCheck = 0;
let plan = { rooms: 10, pages: 1, readers: 1, period: 30, quota: 30, reserve: 20 };

/**
 * Serialize the tuple to prevent punctuation collisions. A room rename should
 * change only its display label. Keep this identity separate from the message-
 * level key in engine.js.
 */
const roomValue = (m) => JSON.stringify([m.source, m.roomId]);
const info = (m) => marks.get(m.key) || { read: false, saved: false, closed: '' };

/**
 * One controlled palette drives rows, pins and the map legend. Adding a priority
 * also requires changes to framework validation, filters and the legend. Keep
 * untrusted text out of style declarations.
 */
const tone = (level) =>
  ({ P1: 'var(--red)', P2: 'var(--rust)', P3: 'var(--blue)', Recurring: 'var(--brand)' })[level] ||
  'var(--gray)';
const pill = (level) => `<span class="priority" style="--tone:${tone(level)}">${level}</span>`;
const roomLabel = (m) => m.room + (m.source !== 'local' ? ' / ' + m.source : '');
const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

/**
 * Format common UTC labels for all rooms. Show dates outside the reference day.
 * Details retain the full ISO timestamp, including the year and seconds.
 */
function clock(ms, long = false) {
  const value = new Date(ms).toISOString();
  return (
    (long || value.slice(0, 10) !== new Date(latest).toISOString().slice(0, 10)
      ? value.slice(5, 10) + ' '
      : '') +
    value.slice(11, 16) +
    ' UTC'
  );
}

/**
 * Cancel the previous timer so an older notice cannot hide a later status update.
 * The HTML status region announces changes to assistive technology.
 */
function say(message) {
  $('notice').textContent = message;
  $('notice').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($('notice').hidden = true), 3400);
}

/**
 * Reuse one native dialog. A changed body replaces its old elements and listeners.
 * The caller escapes source values and attaches new event handlers after
 * rendering.
 */
function openDialog(heading, body) {
  $('heading').textContent = heading;
  $('contents').innerHTML = body;
  if (!$('dialog').open) $('dialog').showModal();
  $('dialog').scrollTop = 0;
}

/**
 * Native close restores focus and triggers the cache update registered in init().
 * Do not discard pending actions by rebuilding dialog indices mid-review.
 */
function closeDialog() {
  $('dialog').close();
}

/**
 * Patch only supplied flags. Marking a message read or closing it must preserve
 * any favorite. Render once after the whole batch. Only sample marks are written
 * to local storage.
 */
function mark(list, patch) {
  for (const m of list) marks.set(m.key, { ...info(m), ...patch });
  if (!imported) storage.set('marks', [...marks]);
}

/**
 * Normalize each successful source change. If text or exercise status changes for
 * a previously reviewed key, reopen it and keep any star. Retain the selected room
 * only if it still exists. Recenter on explicit source changes.
 */
function loadData(recenter = true) {
  const earlier = new Map(sourceRows.map((m) => [m.key, m]));
  sourceRows = raw.length ? Review.messages(raw) : [];
  // Review status applies to the version the user actually saw.
  for (const m of sourceRows) {
    const prev = earlier.get(m.key);
    if (
      imported &&
      prev &&
      marks.has(m.key) &&
      (m.text !== prev.text || m.exercise !== prev.exercise)
    ) {
      mark([m], { read: false, closed: '' });
    }
  }

  /**
   * Relative age uses the newest source timestamp or the fictional clock. This keeps
   * historical imports reproducible. Reader health separately measures the age of
   * the last complete pull.
   */
  latest = imported ? (sourceRows[0]?.ms ?? Date.now()) : Date.parse(Demo.snapshot) + step * 60000;
  const rooms = new Map(sourceRows.map((m) => [roomValue(m), roomLabel(m)]));
  const current = $('room').value;
  $('room').innerHTML =
    '<option value="">All rooms (' +
    rooms.size +
    ')</option>' +
    [...rooms]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([id, r]) => `<option value="${safe(id)}">${safe(r)}</option>`)
      .join('');
  if (rooms.has(current)) $('room').value = current;
  rank();
  render(recenter);
}

/**
 * Ordinary and exercise messages get separate discovery vocabularies. History and
 * Favorites can contain both, so combine vocabularies for display without
 * recomputing across the exercise boundary. Row indices are temporary.
 */
function rank() {
  // Explicit exercise messages are scored separately so they cannot drive ordinary trends.
  const a = Review.rank(
    sourceRows.filter((m) => !m.exercise),
    mode,
    rules
  );
  const b = Review.rank(
    sourceRows.filter((m) => m.exercise),
    mode,
    rules
  );
  rows = [...a.rows, ...b.rows];
  rows.forEach((m, i) => {
    m.i = i;
    m.faded = latest - m.ms > 3600000;
  });
  terms = tab === 'exercise' ? b.terms : a.terms;
  if (mode === 'auto' && (tab === 'history' || tab === 'saved')) {
    terms = [...new Map([...a.terms, ...b.terms].map((t) => [t.keyword, t])).values()];
  }
}

/**
 * Favorites and History may overlap. A closed item leaves the active queue. Unread
 * contains open ordinary messages only. Open tagged exercises have their own work
 * queue.
 */
function inTab(m, view) {
  const s = info(m);
  if (view === 'saved') return s.saved;
  if (view === 'history') return !!s.closed;
  if (s.closed) return false;
  if (view === 'exercise') return m.exercise;
  return !m.exercise && (view !== 'unread' || !s.read);
}

/**
 * Keys are internal navigation states shared with the click handler. The display
 * labels can change independently. Add a corresponding predicate in inTab() for
 * any new tab.
 */
const tabs = {
  active: 'Queue',
  unread: 'Unread',
  saved: 'Favorites',
  history: 'History',
  exercise: 'Exercises',
};

/**
 * Apply room, free text and relative age before priority and map filters. Search
 * covers the underlying message and metadata even if a field is shortened in the
 * row.
 */
function matches(m) {
  const q = $('query').value.trim().toLowerCase();
  return (
    (!$('room').value || roomValue(m) === $('room').value) &&
    (!q ||
      [m.sender, m.event, m.place, m.text, m.id, m.room].join(' ').toLowerCase().includes(q)) &&
    (!age || latest - m.ms <= age * 60000)
  );
}

/**
 * Sort by descending priority or alphabetical event. Then use descending time and
 * the stable key to prevent tied records from shuffling during refresh.
 */
function orderRows(a, b) {
  const sort = $('sort').value;
  return (
    (sort === 'rank' ? b.score - a.score : sort === 'event' ? a.event.localeCompare(b.event) : 0) ||
    b.ms - a.ms ||
    a.key.localeCompare(b.key)
  );
}

/**
 * Keep source time separate from the reader's last success. A successful local
 * request is not evidence that the upstream service answered. Refresh this strip
 * independently of list scrolling.
 */
function renderStatus() {
  $('source').textContent = live ? 'Local feed' : imported ? 'Local import' : 'Sample workspace';
  $('scope').classList.toggle('error', live && feedIssue);
  $('scope').textContent =
    `${imported ? '' : 'Fictional data · '}${count(rows.length, 'message')} · ${count(new Set(rows.map(roomValue)).size, 'room')} · ${rows.length ? (imported ? 'Latest ' : 'Snapshot ') + clock(latest, true) : 'No messages yet'}${live ? ' · ' + lastSync : ''}`;
}

/**
 * Filter stages determine the counts. Tabs refer to all records. scope includes
 * search, age and room. available adds keyword matching. shown adds priority and
 * location. The map follows shown and never mutates the queue.
 */
function render(recenter = false) {
  $('update').hidden = imported;
  renderStatus();
  $('update').textContent = step < Demo.updates.length ? 'Next update' : 'Restart replay';
  document
    .querySelectorAll('[data-mode]')
    .forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode));
  $('sort').options[0].textContent = mode === 'auto' ? 'Top terms first' : 'Priority first';
  $('tabs').innerHTML = Object.entries(tabs)
    .map(
      ([id, title]) =>
        `<button aria-pressed="${tab === id}" data-tab="${id}">${title}<span>${rows.filter((m) => inTab(m, id)).length}</span></button>`
    )
    .join('');
  const scope = rows.filter((m) => inTab(m, tab) && matches(m));
  const available = scope.filter((m) => !term || Review.includes(m, term));
  const levels = mode === 'auto' ? ['Recurring', 'Other'] : ['P1', 'P2', 'P3', 'Unmatched'];
  $('filters').innerHTML =
    levels
      .map(
        (l) =>
          `<button data-level="${l}" aria-pressed="${l === level}"><i class="dot" style="--tone:${tone(l)}"></i>${l} (${available.filter((m) => m.level === l).length})</button>`
      )
      .join('') +
    `<button id="unlocated" aria-pressed="${noLocation}">No location (${available.filter((m) => !m.point).length})</button>
    <select id="age" aria-label="Message age, relative to snapshot">${[
      [0, 'Any age'],
      [30, 'Last 30 min'],
      [120, 'Last 2 hours'],
      [360, 'Last 6 hours'],
      [1440, 'Last 24 hours'],
    ]
      .map(([v, q]) => `<option value="${v}" ${v === age ? 'selected' : ''}>${q}</option>`)
      .join('')}</select>` +
    (term ? `<button class="selected" data-term="${safe(term)}">${safe(term)} ×</button>` : '') +
    (level || term || noLocation || age || $('query').value || $('room').value
      ? '<button class="textbtn" id="clear">Clear filters</button>'
      : '');
  shown = available
    .filter((m) => (!level || m.level === level) && (!noLocation || !m.point))
    .sort(orderRows);
  page = shown.slice(0, limit);

  /**
   * Discard selections that are no longer visible before offering bulk review.
   * Hidden rows must never be acted on accidentally after changing filters.
   */
  checks = new Set(page.filter((m) => checks.has(m.key)).map((m) => m.key));
  renderQueue();
  renderSupport(scope);
  geo.set(shown, recenter);
}

/**
 * Build controls for a queue row or the detail dialog. Resolve each data-for index
 * in the current rows array before modifying a stable mark. Remove redundant
 * detail actions inside a dialog.
 */
function rowButtons(m, details = false) {
  const s = info(m);
  const action = (name, title, ic, label = '', classes = 'ico') =>
    `<button class="${classes}" data-for="${m.i}" data-action="${name}" aria-label="${title}" title="${title}">${icon(ic)}${label}</button>`;
  return `<div class="rowtools">
    ${action('save', s.saved ? 'Remove favorite' : 'Add favorite', 'star', '', s.saved ? 'ico on' : 'ico')}
    ${!s.closed ? action('read', s.read ? 'Mark unread' : 'Mark read', s.read ? 'unread' : 'read') : ''}
    ${
      s.closed
        ? action('reopen', 'Reopen message', 'unread', 'Reopen', 'primaryquiet')
        : action('done', 'Mark actioned', 'check', 'Actioned', 'primaryquiet') +
          action('dismiss', 'Dismiss to history', 'dismiss')
    }
    ${details ? '' : action('info', 'View source and related messages', 'more')}
  </div>`;
}

/**
 * The strongest rule sets the visible reason. All matches remain available in the
 * original-message dialog. Unread weight and status convey review progress
 * independently from priority.
 */
function item(m) {
  const s = info(m),
    match = m.matches[0],
    checked = checks.has(m.key);
  const label = s.closed || (s.read ? 'Read' : 'Unread');
  return `<article class="item ${s.read ? '' : 'unread'} ${checked ? 'checked' : ''}">
   <input type="checkbox" data-check="${m.i}" ${checked ? 'checked' : ''} aria-label="Select message ${safe(m.id)} in ${safe(m.room)}">
   <div class="itembody">
    <div class="itemmeta">${pill(m.level)}<span class="room">${safe(roomLabel(m))}</span>
     <span class="event">${safe(m.event)}</span>${m.exercise ? '<span class="capsule">Exercise</span>' : ''}
     <time datetime="${new Date(m.ms).toISOString()}">${clock(m.ms)}</time>
    </div>
    <p class="message" data-detail="${m.i}">${safe(m.text)}</p>
    <div class="itemfoot">
     <span class="reason" style="--tone:${tone(m.level)}">${match ? safe(match.keyword) + (m.matches.length > 1 ? ' +' + (m.matches.length - 1) : '') : mode === 'rules' ? 'No rule match' : 'No recurring term'}</span>
     <span class="loc">${icon('place')}${m.point ? safe(m.place || m.point.slice().reverse().join(', ')) : 'No location'}</span>
     <span class="loc">${label}</span>${rowButtons(m)}
    </div>
   </div></article>`;
}

/**
 * Select-all affects only the currently displayed batch. Marking every filtered
 * message read is a distinct action with a confirmation, even when several pages
 * match.
 */
function queueHeader() {
  $('queuehead').innerHTML =
    `<label><input type="checkbox" id="all" aria-label="Select displayed rows" ${page.length ? '' : 'disabled'} ${page.length && checks.size === page.length ? 'checked' : ''}>
    ${checks.size ? checks.size + ' selected' : page.length === shown.length ? count(shown.length, 'message') : page.length + ' of ' + shown.length + ' shown'}</label>` +
    (checks.size
      ? `<button data-mass="read">Mark read</button><button data-mass="done">Actioned</button><button data-mass="dismiss">Dismiss</button>${checks.size === page.length && page.length < shown.length ? '<button id="selectAllMatches">Read all ' + shown.length + ' matches</button>' : ''}`
      : `<button id="brief" class="textbtn">Summary</button><button data-expand="queue" class="textbtn">${icon($('queue').classList.contains('expanded') ? 'close' : 'expand')} ${$('queue').classList.contains('expanded') ? 'Close' : 'Expand'}</button>`);
  $('all').indeterminate = checks.size > 0 && checks.size < page.length;
}

/**
 * Replace only the visible batch and preserve scroll offset when possible. Show
 * more increases a local limit without requesting an upstream page.
 */
function renderQueue() {
  queueHeader();
  const el = $('rows'),
    pos = el.scrollTop;
  el.innerHTML =
    page.map(item).join('') ||
    `<div class="empty">${tab === 'history' ? 'No completed or dismissed messages in this view.' : tab === 'saved' ? 'Select the star on a message to save it here.' : tab === 'unread' ? 'No unread messages in this view.' : 'No messages in this view.'} <button class="textbtn" id="allQueue">Show queue</button></div>`;
  el.scrollTop = pos;
  $('more').innerHTML =
    shown.length > page.length
      ? `<button id="moreRows">Show more messages</button> ${count(shown.length - page.length, 'item')} left`
      : '';
}

/**
 * Compact summaries, area results and favorites point to the same source record as
 * the main queue. Full content is still available from the original-message view.
 */
function tinyRow(m) {
  return `<button class="smallrow" data-detail="${m.i}"><span class="line"><span>${pill(m.level)} &nbsp;${safe(m.place || m.room)}</span>${clock(m.ms)}</span><span class="snippet">${safe(m.text)}</span></button>`;
}

/**
 * Count keyword hits within the selected scope. The side list intentionally shows
 * the ten most recent favorites across filters. View all opens the full Favorites
 * tab.
 */
function renderSupport(scope) {
  const auto = mode === 'auto';
  $('topicsTitle').textContent = auto ? 'Recurring terms' : rulesSource;
  $('rulesEdit').hidden = auto;
  const countByTerm = new Map();
  for (const m of scope)
    for (const hit of m.matches) {
      countByTerm.set(hit.keyword, 1 + (countByTerm.get(hit.keyword) || 0));
    }
  const display = terms.map((t) => ({ ...t, n: countByTerm.get(t.keyword) || 0 }));
  $('terms').innerHTML =
    display
      .filter((t) => t.n > 0 || term === t.keyword)
      .sort((a, b) => b.score - a.score || b.n - a.n)
      .map(
        (t) =>
          `<button data-term="${safe(t.keyword)}" class="smallrow term" aria-pressed="${term === t.keyword}">${auto ? '' : pill(t.priority)}${safe(t.keyword)}<span>${count(t.n, 'message')}</span></button>`
      )
      .join('') || '<p class="empty">No matching terms in this view.</p>';
  $('method').textContent = auto
    ? 'Automatic terms repeat in at least two messages. Phrases and terms across rooms rank higher. Frequency alone does not establish urgency.'
    : (rulesSource === 'Sample framework' ? 'Fictional rules. ' : 'Custom rules. ') +
      'The highest matching priority wins. Select any term to see the original messages.';
  $('stars').innerHTML =
    rows
      .filter((m) => info(m).saved)
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 10)
      .map(tinyRow)
      .join('') || '<p class="empty">Star a message to keep it here.</p>';
  $('legend').innerHTML = (auto ? ['Recurring', 'Other'] : ['P1', 'P2', 'P3', 'Unmatched'])
    .map((l) => `<span><i class="dot" style="--tone:${tone(l)}"></i>${l}</span>`)
    .join('');
}

/**
 * Map callback for pan, zoom and dataset changes. Only this secondary list is
 * clipped to the viewport. Records without coordinates always remain available in
 * the main list.
 */
function nearby(group, total) {
  $('mapCount').textContent = count(shown.length - total, 'unmapped message');
  $('mapCaption').innerHTML =
    `<span>In this area · ${group.length} of ${total} mapped</span><span>Drag to pan</span>`;
  $('nearby').innerHTML =
    group
      .slice(0, $('geography').classList.contains('expanded') ? group.length : 20)
      .map(tinyRow)
      .join('') ||
    `<p class="empty">${total ? 'No points in view. Select Fit to recenter.' : 'No coordinates in this selection.'}</p>`;
  if (group.length > 20 && !$('geography').classList.contains('expanded'))
    $('nearby').innerHTML +=
      '<button class="textbtn" data-expand="geography">Show all in area</button>';
}

/**
 * Open the original text and mark it read. Relate posts only by an exact event
 * label and the same exercise status. Missing labels do not connect records.
 * Explain every keyword match.
 */
function source(m) {
  if (!m) return;
  if (!info(m).closed && !info(m).read) {
    mark([m], { read: true });
    render();
  }
  const related = rows
    .filter(
      (v) =>
        v.key !== m.key &&
        v.exercise === m.exercise &&
        v.event === m.event &&
        m.event !== 'No event'
    )
    .sort((a, b) => b.ms - a.ms);
  const why = m.matches
    .map((r) =>
      mode === 'auto'
        ? safe(r.keyword) + ' (' + r.count + ' messages in ' + count(r.rooms.size, 'room') + ')'
        : r.priority + ' · ' + safe(r.keyword)
    )
    .join(', ');
  openDialog(
    'Original message',
    `<div class="flex">${pill(m.level)}<strong>${safe(m.event)}</strong>${m.exercise ? '<span class="capsule">Exercise</span>' : ''}</div>
   <p class="record">${safe(m.text)}</p>
   <p class="hint">${safe(m.sender)} in ${safe(roomLabel(m))}<br>${new Date(m.ms).toISOString()}<br>Room ID ${safe(m.roomId)} &nbsp; / &nbsp; Message ID ${safe(m.id)}<br>${m.point ? safe((m.place || 'Reported coordinates') + ' (' + m.point.slice().reverse().join(', ') + ')') : 'No coordinates supplied'}</p>
   <h3>Why it appears here</h3><p>${why || (mode === 'auto' ? 'No recurring term matched.' : 'No phrase in the selected framework matched.')}</p>
   <p class="hint">${mode === 'auto' ? 'Terms reflect repetition in this snapshot.' : 'A keyword match may also be a cancellation, quote or update. Check the original text.'}</p>
   <div class="control">${rowButtons(m, true)}</div>
   <h3>Same event across rooms (${related.length})</h3>${related.map(tinyRow).join('') || '<p class="hint">No other messages with this event label.</p>'}`
  );
}

/**
 * Clear selection, text, room, relative time, priority, location and pagination
 * together. Never clear message data or review marks when changing views.
 */
function clearFilters() {
  term = level = '';
  age = 0;
  noLocation = false;
  $('query').value = '';
  $('room').value = '';
  limit = 60;
  checks.clear();
  $('rows').scrollTop = 0;
}

/**
 * A tab switch can change exercise vocabularies. Re-rank and fit the viewport to
 * the new selection so a previous map position cannot hide all relevant pins.
 */
function chooseTab(name) {
  tab = name;
  clearFilters();
  rank();
  render(true);
}

/**
 * Moving between ranked rules and recurring terms invalidates priority filters and
 * ordering. Preserve message identities, review states and source records across
 * the switch.
 */
function changeMode(name) {
  mode = name;
  term = level = '';
  $('sort').value = 'rank';
  checks.clear();
  $('rows').scrollTop = 0;
  rank();
  render();
}

/**
 * Single-item state transitions. Read, favorite and completion are independent.
 * Reopen returns a task to its proper queue as unread. Closing the detail dialog
 * prevents stale actions.
 */
function act(m, action) {
  if (action === 'info') return source(m);
  const before = info(m);
  if (action === 'save') mark([m], { saved: !before.saved });
  if (action === 'read') mark([m], { read: !before.read });
  if (action === 'done' || action === 'dismiss') {
    mark([m], { closed: action === 'done' ? 'Actioned' : 'Dismissed', read: true });
    say('Moved to History. Reopen it there at any time.');
  }
  if (action === 'reopen') {
    mark([m], { closed: '', read: false });
    say(m.exercise ? 'Returned to Exercises.' : 'Returned to the queue.');
  }
  if ($('dialog').open) closeDialog();
  checks.delete(m.key);
  render();
}

/**
 * Move existing pane nodes to keep listeners attached. The grid class selects the
 * side for the queue. Persist only pane IDs and display preferences.
 */
function setLayout() {
  for (const id of order) $('support').append($(id));
  $('panels').classList.toggle('reverse', left);
  storage.set('layout', order);
  storage.set('left', left);
}

/**
 * Build movement controls from the saved order. Boundary buttons prevent moving
 * the first or last panel beyond the valid range.
 */
function layout() {
  const names = { geography: 'Map area', topics: 'Keywords', favorites: 'Favorites' };
  openDialog(
    'Arrange workspace',
    `<p class="hint">Choose a side for the message queue. On narrow screens, the first column appears on top.</p>
    <div class="flex"><button data-side="false" class="${!left ? 'selected' : ''}">Queue on left</button><button data-side="true" class="${left ? 'selected' : ''}">Queue on right</button></div>
    <h3>Panel order</h3>${order.map((id, i) => `<div class="flex entry"><span class="grow">${names[id]}</span><button data-move="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>Move up</button><button data-move="${i}" data-dir="1" ${i === order.length - 1 ? 'disabled' : ''}>Move down</button></div>`).join('')}
    <div class="control"><button id="defaultLayout" class="textbtn">Reset layout</button><span class="grow"></span><button class="primary" data-close>Done</button></div>`
  );
}

/**
 * Expand only one pane. CSS handles positioning and scroll constraints.
 * Synchronize button labels, body scroll locking and the Escape shortcut with that
 * state.
 */
function expand(id) {
  const isOpen = $(id).classList.contains('expanded');
  document.querySelectorAll('.expanded').forEach((el) => el.classList.remove('expanded'));
  if (!isOpen) $(id).classList.add('expanded');
  document.body.classList.toggle('large-pane', !isOpen);
  if (!isOpen) $(id).scrollTop = 0;
  render();
  for (const el of document.querySelectorAll('button.ico[data-expand]')) {
    const open = $(el.dataset.expand).classList.contains('expanded');
    el.innerHTML = icon(open ? 'close' : 'expand');
    el.title = open ? 'Close panel' : 'Expand panel';
    el.setAttribute('aria-label', el.title);
  }
}

/**
 * Maintain the user-facing guide alongside changes to ranking, timestamp handling,
 * session persistence or review semantics.
 */
function showGuide() {
  openDialog(
    'How to review messages',
    `
    <h3>One queue across rooms</h3>
    <p class="hint">Read messages inline. Select the text for the original record and other posts with the same event label. The envelope toggles read status. Read items lose their bold type and leave Unread.</p>
    <p class="hint">Actioned and dismissed items move to History. Reopen a message to return it to work. The star keeps a separate favorite even after you act. The header checkbox selects the displayed batch only. For larger sets, select the batch to reveal a separate option to mark every filtered result read.</p>
    <h3>How the order works</h3>
    <p class="hint">Framework checks whole words and phrases against a ranked list. P1 is highest in the example. If several rules match, the highest priority wins. Unmatched messages stay in view.</p>
    <p class="hint">Automatic finds repeated terms in the snapshot. Each message counts once per term. Extra rooms add weight and two-word phrases get a bonus. This is topic discovery, not a judgment of urgency.</p>
    <h3>Time, exercises and location</h3>
    <p class="hint">Only records explicitly tagged as exercises go to Exercises. Untagged records remain in the queue. Each group has separate automatic terms. The age filter uses the sample clock or the latest imported timestamp. Map points dim after one hour. Nothing expires automatically.</p>
    <p class="hint">The map uses supplied coordinates. Pan or zoom to update the area list. The main queue still includes messages without coordinates. Select Fit to show all mapped messages. State outlines provide US context only.</p>
    <h3>Data and storage</h3>
    <p class="hint">The summary shows counts by room and the latest original message for each event.</p>
    <p class="hint">The sample is fictional. Imported messages, imported rules and their review marks stay in this tab until replacement or reload. The browser saves sample review marks and display settings. No shared history or AI summary is enabled.</p>
    <div class="control"><button id="resetDemo">Reset sample and rules</button><button class="primary" data-close>Done</button></div>`
  );
}

/**
 * File selection edits a draft only. Cancel or validation failure must leave the
 * previous rules active. Column detection runs again whenever the user edits the
 * draft.
 */
function editRules() {
  openDialog(
    'Priority framework',
    `<p class="hint">Edit the example or load a CSV or JSON file, then choose the two columns to use. This demo recognizes P1, P2 and P3. P1 is highest. Custom rules stay in this tab.</p>
   <textarea id="rulesBox" spellcheck="false" aria-label="Keyword and priority CSV"></textarea>
   <input id="rulesFile" type="file" accept=".csv,.json" aria-label="Choose a rules file">
   <div id="mapping" class="flex"></div>
   <p class="error" id="problem" role="alert"></p>
   <div class="control"><button id="originalRules">Restore sample</button><span class="grow"></span><button class="primary" id="applyRules">Apply framework</button></div>`
  );
  $('rulesBox').value = [
    'keyword,priority',
    ...rules.map((r) => r.keyword + ',' + r.priority),
  ].join('\n');
  ruleColumns();
  $('rulesBox').oninput = ruleColumns;
  $('rulesFile').onchange = async (e) => {
    const file = e.currentTarget.files[0];
    if (file)
      try {
        $('rulesBox').value = await file.text();
        ruleColumns();
      } catch (err) {
        $('problem').textContent = err.message;
      }
  };
}

/**
 * Validate the complete mapped rule set before assignment. Conflicting priorities
 * leave the current configuration unchanged and the editor open for correction.
 */
function applyRules(useSample) {
  try {
    rules = Review.framework(useSample ? Demo.rules : mappedRules());
    rulesSource = useSample ? 'Sample framework' : 'Custom framework';
    closeDialog();
    changeMode('rules');
    say('Applied ' + count(rules.length, 'rule') + '.');
  } catch (err) {
    $('problem').textContent = err.message;
  }
}

/**
 * Enable the Python connector on loopback origins only. Hosted and file-based
 * pages remain usable with samples and imports. Never add an upstream credential
 * field here.
 */
const localServer =
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
  ['http:', 'https:'].includes(location.protocol);

/**
 * Append is available only for a manual import. Combining an unrelated file with a
 * connected feed would invalidate the timing and coverage check.
 */
function files() {
  openDialog(
    'Message sources',
    `<h3>Import a snapshot</h3>
    <p class="hint">Choose one or more JSON or CSV files. Include room_id, message_id, timestamp and text. Optional fields include room_name, sender, event, location, lat, lon and exercise. Use approved unclassified samples.</p>
    <input type="file" id="files" multiple accept=".csv,.json" aria-label="Choose message files">
    <div class="flex"><button id="replace" class="primary">Load messages</button>${imported && !live ? '<button id="append">Add to import</button>' : ''}<button class="textbtn" id="download">Example JSON</button></div>
    <p class="hint">Loading a new snapshot replaces the current view. Files stay in this tab. Reloading restores the fictional sample.</p>
    <p id="problem" class="error" role="alert"></p>
    <div class="control"><button id="rulesImport">Edit or import priority rules</button>${imported ? '<button id="demo">Use sample messages</button>' : ''}</div>
    ${localServer ? '<h3>Local connector</h3><p class="hint">Requires the optional local server included with the source files. Read the local cache. Configured polling runs separately until you stop the Python server.</p><button id="connect">Connect to local feed</button>' : ''}`
  );
}

/**
 * Use sample restores the fictional queue. A full reset additionally clears sample
 * marks and restores example rules. Both disconnect the current local feed.
 */
function demo(reset = false) {
  resetFeed();
  imported = live = false;
  step = 0;
  raw = Demo.messages.slice();
  marks = reset ? new Map() : sampleState();
  if (reset) {
    storage.set('marks', []);
    rules = Review.framework(Demo.rules);
    rulesSource = 'Sample framework';
    mode = 'rules';
  }
  closeDialog();
  tab = 'active';
  clearFilters();
  loadData();
}

/**
 * Export only fictional examples. Release the temporary browser object URL after
 * the download begins so repeated downloads do not retain memory.
 */
function download() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(Demo.messages, null, 2)], { type: 'application/json' })
  );
  a.download = 'sample-messages.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * Parse every file into a temporary array first. Commit only after complete
 * validation. Append keeps matching review marks. Replacement starts a clean
 * review context.
 */
async function importData(append) {
  try {
    const list = Array.from($('files').files);
    if (!list.length) throw Error('Choose at least one JSON or CSV file.');
    const data = append ? raw.slice() : [];
    for (const file of list) data.push(...Review.records(Review.parse(await file.text())));
    const accepted = Review.messages(data);
    resetFeed();
    raw = data;
    live = false;
    imported = true;
    if (!append) marks = new Map();
    closeDialog();
    tab = 'active';
    clearFilters();
    loadData();
    say(
      accepted.length +
        ' unique messages loaded. ' +
        (data.length - accepted.length) +
        ' repeat records merged.'
    );
  } catch (err) {
    if ($('problem')) $('problem').textContent = err.message;
  }
}
/** Disconnect without saving imported records or timings in browser storage.
 * A late fetch from an old source cannot replace a newer manual import. */
function resetFeed() {
  revision++;
  health = null;
  seen.clear();
  skipped = 0;
  feedIssue = false;
  lastCheck = 0;
}

/** Fetch the local cache only. It can return HTTP 200 even when an
 * upstream room has failed, so always inspect the reader's health state.
 * Freeze rendered indices during dialogs to protect pending operator actions.
 */
async function refreshLocal(connect = false) {
  if (!localServer || syncing || (!connect && !live)) return;
  const prior = revision,
    button = connect ? $('connect') : null;
  if (connect) $('problem').textContent = 'Reading the local feed…';
  syncing = true;
  try {
    const res = await fetch('/review-feed', {
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw Error('Check that room_reader.py is running.');
    const data = await res.json();
    if (prior !== revision || (connect ? !button?.isConnected : $('dialog').open)) return;
    if (!Array.isArray(data.rooms) || (!data.sample && !data.health))
      throw Error('Unexpected reader format.');
    const h = data.health ?? null;
    if (!connect && health?.session !== h?.session)
      throw Error('Reader restarted. Reconnect to begin a new session.');
    const changed = connect || h?.generation !== health?.generation;
    const next = changed
      ? Verification.merge(connect ? [] : raw, Review.records(data), Review)
      : raw;
    if (connect) {
      resetFeed();
      tab = 'active';
      marks = new Map();
      clearFilters();
      closeDialog();
    } else if (h && health) {
      // The reader retains only its latest generation. Flag gaps so users
      // can check the independent log before assuming coverage.
      skipped += Math.max(0, h.generation - health.generation - 1);
    }
    live = true;
    imported = true;
    health = h;
    lastCheck = Date.now();
    liveTime = h?.last_success ? Date.parse(h.last_success) : 0;
    feedIssue = !!h && h.state !== 'ready';
    const at = liveTime
      ? new Date(liveTime).toISOString().slice(11, 19) + ' UTC'
      : 'no complete sweep';
    lastSync = data.sample
      ? 'Simulated feed'
      : (h.state === 'ready' ? 'Last pull' : h.state.toUpperCase()) +
        ' · ' +
        at +
        (h.error ? ' · ' + h.error : '') +
        (skipped ? ' · Check skipped sweeps' : '');
    if (!changed) {
      renderStatus();
      return;
    }
    raw = next;
    loadData(connect);
    // Queue insertion time includes source, network, sweep and browser
    // delay. It is not the time at which a human actually reads the row.
    if (!data.sample) {
      const at = Date.now();
      for (const m of sourceRows) {
        const old = seen.get(m.key);
        if (!old || old.ms !== m.ms || old.text !== m.text || old.exercise !== m.exercise)
          seen.set(m.key, { at, ms: m.ms, text: m.text, exercise: m.exercise });
      }
    }
  } catch (e) {
    if (revision !== prior) return;
    if (connect && button?.isConnected && $('problem')) $('problem').textContent = e.message;
    else if (live) {
      feedIssue = true;
      lastSync = 'Stale · ' + e.message;
      renderStatus();
    }
  } finally {
    syncing = false;
  }
}

/** Keep assumptions apart from observations. Recalculate instantly as the
 * team replaces the hypothetical numbers with its actual approved budget. */
function estimate() {
  const box = $('estimateResult');
  try {
    const inputs = Object.fromEntries(
      Object.keys(plan).map((k) => [k, $('plan-' + k).valueAsNumber])
    );
    const result = Verification.capacity(inputs);
    plan = inputs;
    const title = result.fits
      ? 'Within the planned budget'
      : result.within
        ? 'Too little reserve'
        : 'Over the entered limit';
    box.classList.toggle('warning', !result.fits);
    box.innerHTML =
      '<strong>' +
      title +
      '</strong><br>' +
      Number(result.demand.toFixed(2)) +
      ' requests/min required · ' +
      Number(result.usable.toFixed(2)) +
      ' available after reserve<br>Allow at least ' +
      result.minimum +
      ' s between sweep starts.' +
      (plan.pages > 1 ? '<br>Multiple pages require a provider-specific adapter.' : '');
  } catch (e) {
    box.classList.add('warning');
    box.textContent = e.message;
  }
}

/** Show reader-wide observations and distinguish per-tab skipped generations.
 * All remote text is escaped and errors from Python omit endpoint details. */
function observations() {
  if (!health)
    return (
      '<p class="hint">' +
      (live ? 'Simulated local feed.' : imported ? 'Imported snapshot.' : 'Fictional sample.') +
      ' No live API measurements are available.</p>'
    );
  const h = health,
    sec = (n) => (n == null ? '—' : n.toFixed(1) + ' s');
  const stats = [
    ['Status', h.state + (h.error ? ' · ' + h.error : '')],
    ['Last complete pull', h.last_success || 'None'],
    ['Rooms / target interval', h.room_count + ' / ' + h.period + ' s'],
    ['Requests in 60 s / cap', h.recent + ' / ' + h.limit],
    ['Peak in 60 s / total', h.peak + ' / ' + h.attempts],
    ['Completed / failed sweeps', h.generation + ' / ' + h.failures],
    ['HTTP 429s / slow sweeps', h.throttles + ' / ' + h.slow],
    ['Last duration / longest start gap', sec(h.duration) + ' / ' + sec(h.worst_gap)],
    ['Sweeps skipped by this tab', skipped],
    [
      'Next sweep at last check',
      h.active ? 'Running' : h.next_in == null ? 'Restart required' : h.next_in + ' s',
    ],
  ];
  return (
    '<p class="hint">As of ' +
    new Date(lastCheck).toISOString().slice(11, 19) +
    ' UTC. Close to refresh. The reader keeps running.</p>' +
    (feedIssue || skipped ? '<p class="error">' + safe(lastSync) + '</p>' : '') +
    stats
      .map(
        ([k, v]) =>
          '<div class="line entry"><span>' + k + '</span><strong>' + safe(v) + '</strong></div>'
      )
      .join('')
  );
}

/** Read the independent expected file in memory. Compare the complete
 * loaded set, including other tabs, rather than the visible or ranked page. */
async function compareLog() {
  const target = $('compareResult'),
    file = $('expectedLog').files[0];
  if (!file) {
    target.textContent = 'Choose a JSON or CSV test log.';
    return;
  }
  try {
    const records = Review.records(Review.parse(await file.text()));
    const expected = Review.messages(records);
    const r = Verification.compare(expected, sourceRows, seen);
    const timing = r.timed
      ? 'Time to queue · p95 ' +
        r.p95.toFixed(1) +
        ' s · worst ' +
        r.worst.toFixed(1) +
        ' s · ' +
        r.timed +
        ' of ' +
        r.expected +
        ' timed.'
      : 'No live arrival timing for these records.';
    target.classList.toggle('warning', !r.equal);
    target.innerHTML =
      '<strong>' +
      (r.equal ? 'Record sets match' : 'Record sets differ') +
      '</strong><br>' +
      r.expected +
      ' expected · ' +
      r.received +
      ' in workspace<br>' +
      r.missing.length +
      ' missing · ' +
      r.changed.length +
      ' changed · ' +
      r.extra.length +
      ' extra · ' +
      r.duplicates +
      ' duplicate IDs in workspace<br>' +
      timing +
      (r.skew ? '<br>Check clock synchronization for ' + r.skew + ' records.' : '') +
      (records.length > expected.length
        ? '<br>Repeated source IDs merged · ' + (records.length - expected.length)
        : '') +
      [
        ['Missing', r.missing],
        ['Changed', r.changed],
        ['Extra', r.extra],
      ]
        .map(([k, v]) =>
          v.length
            ? '<details><summary>' +
              k +
              ' · first 20</summary>' +
              v.slice(0, 20).map(safe).join('<br>') +
              '</details>'
            : ''
        )
        .join('');
  } catch (e) {
    target.classList.add('warning');
    target.textContent = e.message;
  }
}

/** This panel is also available on the hosted and offline demonstration.
 * Neither the calculator nor the log comparator initiates upstream calls. */
function openChecks() {
  const labels = {
    rooms: 'Rooms',
    pages: 'Pages per room',
    readers: 'Reader processes',
    period: 'Sweep interval (s)',
    quota: 'Requests per min',
    reserve: 'Reserve (%)',
  };
  openDialog(
    'Feed checks',
    `<h3>Reader observations</h3>${observations()}
  <h3>Plan request volume</h3>
  <p class="hint">Example values only. Enter the approved group limit. Estimates exclude retries and sign-in requests. Changing a value here does not configure the reader or verify a ChatSurfer quota.</p>
  <div class="planning">${Object.entries(labels)
    .map(
      ([k, v]) =>
        `<label>${v}<input type="number" min="${k === 'reserve' ? 0 : 1}" id="plan-${k}" value="${plan[k]}"></label>`
    )
    .join('')}</div>
  <div id="estimateResult" class="report" role="status"></div>
  <h3>Compare a test log</h3>
  <p class="hint">Select an independent JSON or CSV list for the same rooms and time window. Use the import fields. The comparison covers all loaded messages, including Exercises and History.</p>
  <input id="expectedLog" type="file" accept=".json,.csv" aria-label="Expected messages">
  <button class="primary" id="compareButton">Compare records</button>
  <div id="compareResult" class="report" role="status"></div>
  <p class="hint">Practice with the initial sample and examples/rooms.json. A match verifies only these records. Use new test messages and synchronized clocks to measure live delay.</p>
  <div class="control"><button data-close>Done</button></div>`
  );
  for (const k of Object.keys(plan)) $('plan-' + k).oninput = estimate;
  $('compareButton').onclick = compareLog;
  estimate();
}

/**
 * A changed search resets pagination and selected rows. Keep the current viewport
 * when the user is typing or sorting to avoid unnecessary jumps.
 */
function resetView(recenter = true) {
  limit = 60;
  checks.clear();
  $('rows').scrollTop = 0;
  render(recenter);
}

/**
 * Theme tokens live in style.css. The class switch also recolors the SVG map
 * without rebuilding its geometry.
 */
function toggleTheme() {
  const dark = document.body.classList.toggle('dark');
  storage.set('dark', dark);
}

/**
 * Replay exactly one scripted post and advance the fictional clock. Imported and
 * connected workspaces cannot accidentally receive these examples.
 */
function nextUpdate() {
  if (imported) return;
  if (step === Demo.updates.length) {
    demo();
    return;
  }
  raw.push(Demo.updates[step++]);
  loadData(false);
  say('One new message in ' + raw.at(-1).room_name + '.');
}

/**
 * Wire static controls once, then delegate events for generated rows to the
 * document. Attaching listeners to each row here would stop working on the first
 * redraw.
 */
function init() {
  if (storage.get('dark', false)) document.body.classList.add('dark');
  $('loupe').innerHTML = icon('search');
  for (const id of ['guide', 'layout', 'theme', 'load']) {
    const name = { guide: 'guide', layout: 'layout', theme: 'dark', load: 'upload' }[id];
    $(id).innerHTML = icon(name) + $(id).textContent;
  }
  for (const b of document.querySelectorAll('[data-expand]')) {
    b.innerHTML = icon('expand');
    b.title = 'Expand panel';
    b.setAttribute('aria-label', 'Expand panel');
  }
  geo = makeMap(source, nearby, tone);
  setLayout();
  loadData();
  $('query').oninput = () => resetView(false);
  $('room').onchange = () => resetView();
  $('sort').onchange = () => resetView(false);
  $('dialog').onclick = (e) => {
    if (e.target === $('dialog') && e.clientX < $('dialog').getBoundingClientRect().left)
      closeDialog();
  };

  /**
   * Resolve the temporary position to a stable key. Update the header alone when
   * possible to preserve the focused checkbox during individual selection.
   */
  document.addEventListener('change', (e) => {
    const target = e.target;
    if (target.id === 'age') {
      age = Number(target.value);
      resetView();
    }
    if (target.id === 'all') {
      checks = new Set(target.checked ? page.map((m) => m.key) : []);
      renderQueue();
    }
    if (target.dataset.check !== undefined) {
      const key = rows[+target.dataset.check].key;
      target.checked ? checks.add(key) : checks.delete(key);
      target.closest('.item').classList.toggle('checked', target.checked);
      queueHeader();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('dialog').open && document.querySelector('.expanded'))
      expand(document.querySelector('.expanded').id);
  });

  /**
   * Route repeated controls through their data attributes first, then use the switch
   * for unique IDs. Return after a match so one click cannot trigger a second
   * action.
   */
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button,[data-detail]');
    if (!b) return;
    const d = b.dataset;
    if (d.action) return act(rows[+d.for], d.action);
    if (d.detail !== undefined) return source(rows[+d.detail]);
    if (d.close !== undefined) return closeDialog();
    if (d.mode) return changeMode(d.mode);
    if (d.tab) {
      if (document.querySelector('.expanded')) expand(document.querySelector('.expanded').id);
      chooseTab(d.tab);
      if (b.closest('#favorites')) $('queue').scrollIntoView({ block: 'start' });
      return;
    }
    if (d.expand) return expand(d.expand);
    if (d.level) {
      level = level === d.level ? '' : d.level;
      return resetView();
    }
    if (d.term) {
      term = term === d.term ? '' : d.term;
      level = '';
      return resetView();
    }
    if (d.side) {
      left = d.side === 'true';
      setLayout();
      return layout();
    }
    if (d.move !== undefined) {
      const i = +d.move,
        j = i + Number(d.dir);
      [order[i], order[j]] = [order[j], order[i]];
      setLayout();
      return layout();
    }

    /**
     * Batch actions use the intersection of checked records and displayed rows. The
     * all-matching action below freezes the broader list and asks for explicit
     * confirmation.
     */
    if (d.mass) {
      const group = page.filter((m) => checks.has(m.key));
      const patch =
        d.mass === 'read'
          ? { read: true }
          : { closed: d.mass === 'done' ? 'Actioned' : 'Dismissed', read: true };
      mark(group, patch);
      checks.clear();
      say(
        count(group.length, 'message') +
          (d.mass === 'read' ? ' marked read.' : ' moved to History.')
      );
      return render();
    }
    switch (b.id) {
      case 'brief':
        return openBrief();
      case 'verify':
        return openChecks();
      case 'theme':
        return toggleTheme();
      case 'allQueue':
        return chooseTab('active');
      case 'unlocated':
        noLocation = !noLocation;
        return resetView();
      case 'clear':
        clearFilters();
        return render(true);
      case 'selectAllMatches': {
        const list = shown.slice();
        openDialog(
          'Mark all filtered messages read?',
          '<p>This marks ' +
            list.length +
            ' messages as read, including those outside the displayed batch. The messages stay in the queue.</p><div class="control"><button data-close>Cancel</button><button id="confirmRead" class="primary">Mark all ' +
            list.length +
            ' read</button></div>'
        );
        $('confirmRead').onclick = () => {
          mark(list, { read: true });
          checks.clear();
          closeDialog();
          render();
          say('Updated ' + list.length + ' messages.');
        };
        return;
      }
      case 'moreRows':
        limit += 60;
        return render();
      case 'layout':
        return layout();
      case 'defaultLayout':
        order = initialLayout.slice();
        left = false;
        setLayout();
        return layout();
      case 'guide':
        return showGuide();
      case 'close':
        return closeDialog();
      case 'rulesEdit':
      case 'rulesImport':
        return editRules();
      case 'applyRules':
        return applyRules(false);
      case 'originalRules':
        return applyRules(true);
      case 'load':
        return files();
      case 'replace':
      case 'append':
        return importData(b.id === 'append');
      case 'download':
        return download();
      case 'demo':
        return demo();
      case 'resetDemo':
        return demo(true);
      case 'update':
        return nextUpdate();
      case 'connect':
        return refreshLocal(true);
    }
  });
  if (localServer) {
    // These are inexpensive cache reads. The Python process controls
    // upstream traffic independently. Resume immediately after a dialog.
    setInterval(() => {
      if (live && !$('dialog').open) refreshLocal();
    }, 5000);
    $('dialog').addEventListener('close', () => {
      if (live) refreshLocal();
    });
    document.addEventListener('visibilitychange', () => {
      if (live && !document.hidden && !$('dialog').open) refreshLocal();
    });
  }
}

// A descriptive snapshot built from the exact records currently in the queue.

/**
 * Summarize the full filtered result, including later pages. Show counts and
 * direct excerpts. Use the newest message from each event and link it to the
 * original record.
 */
function openBrief() {
  const counts = new Map(),
    events = new Map();
  for (const m of shown) {
    const key = roomValue(m);
    if (!counts.has(key)) counts.set(key, { name: roomLabel(m), n: 0, read: 0 });
    const r = counts.get(key);
    r.n++;
    if (info(m).read) r.read++;
    const eventKey = JSON.stringify([m.exercise, m.event]);
    if (!events.has(eventKey)) events.set(eventKey, []);
    events.get(eventKey).push(m);
  }
  const groups = [...events.values()]
    .map((list) => list.sort((a, b) => b.ms - a.ms))
    .sort((a, b) => b[0].ms - a[0].ms);
  openDialog(
    'Summary of this view',
    `<p class="hint">${count(shown.length, 'message')} · ${count(counts.size, 'room')} · ${shown.filter((m) => !m.point).length} without coordinates</p>
    <h3>By room</h3>${[...counts.values()].map((r) => `<div class="line entry"><strong class="grow">${safe(r.name)}</strong> ${r.n - r.read} unread of ${r.n}</div>`).join('') || '<p>No messages match the current filters.</p>'}
    <h3>Latest message by event</h3><p class="hint">Each excerpt comes from the newest source message with that event label in this view. Open it to see related posts.</p>
    ${groups.map((group) => `<h3>${safe(group[0].event)}${group[0].exercise ? ' (exercise)' : ''}</h3><p class="hint">${count(group.length, 'message')} in ${count(new Set(group.map(roomValue)).size, 'room')}</p>${tinyRow(group[0])}`).join('')}`
  );
}

// Column choices let the same reader accept different export header names.

/**
 * Accept a CSV, an array of JSON records or a JSON document with a rules array.
 * Reject a blank draft before attempting column detection.
 */
function ruleData() {
  const obj = Review.parse($('rulesBox').value);
  const records = Array.isArray(obj) ? obj : obj?.rules;
  if (!Array.isArray(records) || !records.length || !records[0] || typeof records[0] !== 'object')
    throw Error('Choose a nonempty CSV or JSON array of rules.');
  return records;
}

/**
 * Preserve manual choices that still exist. Otherwise suggest common field aliases
 * and allow correction. A guessed header is never applied without the operator
 * choosing Apply.
 */
function ruleColumns() {
  const el = $('mapping');
  const prev = [$('wordColumn')?.value, $('rankColumn')?.value];
  try {
    const rows = ruleData(),
      fields = Object.keys(rows[0]);
    if (fields.length < 2) throw Error('The header needs at least two columns.');
    const select = (id, caption, pattern, i) => {
      const pick = fields.includes(prev[i])
        ? prev[i]
        : fields.find((k) => pattern.test(k)) || fields[i];
      return `<label>${caption}<select id="${id}">${fields.map((field) => `<option value="${safe(field)}" ${field === pick ? 'selected' : ''}>${safe(field)}</option>`).join('')}</select></label>`;
    };
    el.innerHTML =
      select('wordColumn', 'Keyword column', /^(keyword|word|term|phrase|keywords)$/i, 0) +
      select('rankColumn', 'Priority column', /^(priority|rank|tier|level)$/i, 1);
    $('problem').textContent = '';
  } catch (e) {
    el.innerHTML = '';
    $('problem').textContent = 'Check the file or column headers before applying.';
  }
}

/**
 * Translate chosen columns into the keyword and priority schema. If the official
 * file uses numbers, add a confirmed numeric-to-rank translation here and
 * regression tests for precedence.
 */
function mappedRules() {
  const list = ruleData();
  const k = $('wordColumn')?.value,
    p = $('rankColumn')?.value;
  if (!k || !p || k === p) throw Error('Choose a different column for the keyword and priority.');
  return list.map((r) => ({ keyword: r[k], priority: r[p] }));
}

// All controllers and initial state are now ready.
init();
