// Run with Node 18+ using node --test test_review.js

/**
 * Built-in Node tests exercise the same code as the browser. Keep the example
 * files and scenario counts synchronized when modifying the demonstration.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const engine = require('./dist/engine.js');
const json = (name) =>
  JSON.parse(fs.readFileSync(__dirname + '/examples/' + name + '.json', 'utf8'));
const sample = engine.records(json('rooms'));
const example = sample[0];
const pair = [
  { keyword: 'bridge closed', priority: 'P2' },
  { keyword: 'next delivery', priority: 'P1' },
];

/**
 * Overlapping exports must replay safely while an identical ID in a different room
 * remains distinct.
 */
test('replay is idempotent and identical posts in other rooms remain distinct', () => {
  const rows = engine.messages([...sample, ...sample, { ...example, room_id: 'new' }]);
  assert.equal(rows.length, 21);
  assert.equal(rows.filter((row) => row.text === example.text).length, 2);
  assert.equal(new Set(rows.map((m) => m.roomId)).size, 4);
});

/**
 * A delayed copy should never roll back a newer edit.
 */
test('out-of-order updates retain the latest version of the same message', () => {
  const newer = { ...example, text: 'Updated text', timestamp: '2026-12-10T16:30:00Z' };
  const [result] = engine.messages([newer, example]);
  assert.equal(result.text, newer.text);
});

/**
 * Quoted commas, newlines, missing coordinates and UTC offsets must not shift
 * columns or alter the intended time.
 */
test('CSV supports quoted commas, escaped quotes, newlines, missing coordinates and timezone offsets', () => {
  const input =
    'room_id,message_id,timestamp,text,exercise\r\na,7,2026-12-10T13:30:00-01:00,"He said ""yes"",\nthen left.",true';
  const [r] = engine.messages(engine.parse(input));
  assert.equal(r.text, 'He said "yes",\nthen left.');
  assert.equal(r.point, null);
  assert.equal(r.exercise, true);
  assert.equal(r.ms, Date.parse('2026-12-10T14:30:00Z'));
  assert.throws(() => engine.messages([{ ...example, lat: 93 }]));
  assert.throws(() => engine.messages([{ ...example, timestamp: '2026-12-10T15:00:00' }]));
});

/**
 * Check word boundaries, priority precedence and conflicting duplicate rules. The
 * strongest matching term appears first.
 */
test('framework follows whole phrases, preserves all reasons and uses the highest matching rank', () => {
  const rows = engine.messages([
    example,
    { ...example, id: '10', message_id: '10', text: 'Footbridge closed; not an exact term.' },
  ]);
  const ranked = engine.rank(rows, 'rules', engine.framework(pair)).rows;
  assert.equal(ranked[0].level, 'P1');
  assert.equal(ranked[0].matches.length, 2);
  assert.equal(ranked[1].level, 'Unmatched');
  assert.throws(() => engine.framework([pair[0], { keyword: 'BRIDGE CLOSED', priority: 'P3' }]));
});

/**
 * A repeated phrase within a single message counts once. Cross-room recurrence
 * must never assign an official urgency.
 */
test('automatic terms count messages, not repeated words, and never assign P1', () => {
  const a = engine.messages([{ ...example, text: 'supply run supply run supply run' }]);
  assert.equal(engine.rank(a, 'auto').terms.length, 0);
  const across = engine.messages([
    { ...example, text: 'supply run supply run' },
    { ...example, room_id: 'desk', text: 'supply run' },
  ]);
  const result = engine.rank(across, 'auto');
  assert.equal(result.terms[0].keyword, 'supply run');
  assert.equal(result.terms[0].count, 2);
  assert.ok(result.rows.every((m) => m.level === 'Recurring'));
});

/**
 * Keep the customer demo, exercise isolation and two interchangeable rule formats
 * under regression coverage.
 */
test('three rooms and two tagged exercises, plus three incoming updates', () => {
  const rows = engine.messages(sample.concat(json('updates')));
  const ordinary = rows.filter((m) => !m.exercise);
  assert.equal(ordinary.length, 21);
  assert.equal(rows.filter((m) => m.exercise).length, 2);
  assert.equal(ordinary.filter((m) => m.event === 'River crossing').length, 3);
  assert.deepEqual(
    engine.framework(json('framework')),
    engine.framework(engine.parse(fs.readFileSync(__dirname + '/examples/framework.csv', 'utf8')))
  );
});

/**
 * Run both ranking policies across a repeated 5,000-record batch. This is an
 * integrity check and does not measure network latency.
 */
test('large replay keeps every room visible and retains unranked messages', () => {
  const events = Array.from({ length: 5000 }, (_, i) => ({
    ...sample[i % sample.length],
    message_id: String(i),
  }));
  const rows = engine.messages(events.concat(events));
  assert.equal(rows.length, 5000);
  for (const mode of ['rules', 'auto']) {
    const result = engine.rank(rows, mode, engine.framework(json('framework')));
    assert.equal(result.rows.length, 5000);
    assert.equal(new Set(result.rows.map((m) => m.roomId)).size, 3);
    assert.ok(result.rows.some((m) => m.score === 0));
  }
});

// Use the exact comparator and merge logic imported by the actual page.
const verify = require('./dist/verification.js');
// Two independent processes or two pages double API demand. Tabs do not.
test('budget handles pages, processes, reserve and invalid input', () => {
  const p = { rooms: 10, pages: 1, readers: 1, period: 30, quota: 30, reserve: 20 };
  assert.deepEqual(verify.capacity(p), {
    demand: 20,
    usable: 24,
    minimum: 25,
    fits: true,
    within: true,
  });
  assert.equal(verify.capacity({ ...p, pages: 2 }).demand, 40);
  assert.equal(verify.capacity({ ...p, readers: 2 }).within, false);
  assert.equal(verify.capacity({ ...p, quota: 20 }).fits, false);
  assert.throws(() => verify.capacity({ ...p, period: 0 }));
});
// One missing and one unexpected ID can leave aggregate counts unchanged.
test('same totals with a wrong room still fail', () => {
  const r = verify.compare(
    engine.messages(sample),
    engine.messages([{ ...example, room_id: 'other' }, ...sample.slice(1)])
  );
  assert.equal(r.equal, false);
  assert.equal(r.missing.length, 1);
  assert.equal(r.extra.length, 1);
  assert.equal(r.expected, r.received);
});
// An ID match does not validate sender or message contents.
test('compare fields and flag duplicates', () => {
  const rows = engine.messages([example]);
  const r = verify.compare(
    rows,
    engine.messages([{ ...example, text: 'new', sender: 'test', exercise: true, lat: 20 }])
  );
  assert.match(r.changed[0], /text, sender, exercise, point/);
  assert.equal(verify.compare(rows, rows.concat(rows)).duplicates, 1);
  assert.equal(verify.compare([], []).equal, false);
});
// Twenty observations distinguish the 95th percentile from the worst time.
test('clock skew, missing observations and nearest-rank p95', () => {
  const rows = engine.messages(sample);
  const observed = new Map(rows.map((m, i) => [m.key, { ms: m.ms, at: m.ms + (i + 1) * 1000 }]));
  const r = verify.compare(rows, rows, observed);
  assert.equal(r.p95, 19);
  assert.equal(r.worst, 20);
  assert.equal(verify.compare(rows, rows).p95, null);
  observed.get(rows[0].key).at = 0;
  assert.equal(verify.compare(rows, rows, observed).skew, 1);
});
// A quiet room is valid. A malformed reply must leave the old list intact.
test('merge tolerates empty snapshots, overlap and out-of-order edits', () => {
  const changed = { ...example, text: 'newer', timestamp: '2026-12-10T16:30:00Z' };
  const rows = verify.merge([changed], sample.concat(sample), engine);
  assert.deepEqual(verify.merge([], [], engine), []);
  assert.equal(rows.length, 20);
  assert.equal(rows[0].text, 'newer');
  assert.throws(() => verify.merge(rows, [{}], engine));
  assert.equal(rows.length, 20);
});
