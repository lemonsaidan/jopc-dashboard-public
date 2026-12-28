/**
 * Pure test functions shared by the dashboard and Node. No network, DOM or
 * storage access. This file models demand and compares normalized records.
 * Inputs must come from an independent log to demonstrate completeness.
 */
const Verification = (() => {
  /** A reader is a separate polling process, not a browser tab. Extra pages
   * increase demand even if the total number of messages stays constant.
   * Reserve is planning headroom, never a setting written to the provider.
   */
  function capacity({ rooms, pages, readers, period, quota, reserve }) {
    if (
      ![rooms, pages, readers, period, quota].every((n) => Number.isSafeInteger(n) && n > 0) ||
      !Number.isInteger(reserve) ||
      reserve < 0 ||
      reserve >= 100
    )
      throw Error('Enter positive whole numbers and a reserve between 0 and 99%.');
    const calls = rooms * pages * readers;
    if (!Number.isSafeInteger(calls * 60)) throw Error('Use smaller planning values.');
    const demand = (calls * 60) / period,
      usable = (quota * (100 - reserve)) / 100;
    return {
      demand,
      usable,
      minimum: Math.ceil((calls * 60) / usable),
      fits: demand <= usable,
      within: demand <= quota,
    };
  }

  /** Deduplicate the raw snapshots as they arrive in a browser. A room can
   * legitimately return zero records. Keep the previous rows because a
   * source might supply overlapping windows. A later input wins time ties.
   */
  function merge(previous, fresh, engine) {
    const results = new Map();
    for (const list of [previous, fresh])
      for (const raw of list) {
        const m = engine.messages([raw])[0];
        const old = results.get(m.key);
        if (!old || m.ms >= old.ms) results.set(m.key, { ms: m.ms, raw });
      }
    return Array.from(results.values(), (m) => m.raw);
  }

  /** Compare the entire workspace, including closed and exercise messages.
   * Matching totals alone cannot detect a missing ID replaced by a wrong ID.
   * Use the same source/room/message key as the queue and compare field
   * values separately. Report only references and field names to the UI.
   */
  function compare(expected, received, seen = new Map()) {
    const want = new Map(expected.map((m) => [m.key, m]));
    const got = new Map(received.map((m) => [m.key, m]));
    const missing = [],
      extra = [],
      changed = [],
      times = [];
    const ref = (m) => [m.source, m.roomId, m.id].join(' / ');
    let skew = 0;
    for (const m of want.values()) {
      const actual = got.get(m.key);
      if (!actual) {
        missing.push(ref(m));
        continue;
      }
      const fields = ['ms', 'text', 'sender', 'exercise', 'event', 'place', 'point']
        .filter((field) => JSON.stringify(m[field]) !== JSON.stringify(actual[field]))
        .map((field) => (field === 'ms' ? 'timestamp' : field));
      if (fields.length) {
        changed.push(ref(m) + ' (' + fields.join(', ') + ')');
        continue;
      }
      // First render time is available for a connected test only. Negative
      // ages indicate clock skew and cannot be interpreted as zero delay.
      const arrival = seen.get(m.key);
      if (arrival && arrival.ms === m.ms) {
        const lag = (arrival.at - m.ms) / 1000;
        if (lag < 0) skew++;
        else times.push(lag);
      }
    }
    for (const m of got.values()) if (!want.has(m.key)) extra.push(ref(m));
    times.sort((a, b) => a - b);
    const duplicates = received.length - got.size;
    // Nearest-rank p95. Report sample size so partial timing never suggests
    // a complete run. An empty comparison must never be a passing result.
    return {
      missing,
      extra,
      changed,
      duplicates,
      expected: want.size,
      received: got.size,
      skew,
      timed: times.length,
      p95: times[Math.ceil(times.length * 0.95) - 1] ?? null,
      worst: times.at(-1) ?? null,
      equal: want.size > 0 && !missing.length && !extra.length && !changed.length && !duplicates,
    };
  }
  return { capacity, compare, merge };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Verification;
