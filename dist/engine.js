// Shared input validation and ranking. No network dependencies.

/**
 * Pure functions shared by the browser and Node tests. Keep DOM and network
 * behavior in separate files. Preserve the original message text even when the
 * ranking copy is normalized.
 */
const Review = (() => {
  const clean = (value) => String(value ?? '').trim();

  /**
   * Normalize case, compatible Unicode forms and punctuation consistently on both
   * messages and rules. Preserve letters and numbers across writing systems.
   */
  const normalize = (value) =>
    clean(value)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();

  /**
   * A source, room and message ID form one key. Names, time and text alone are not
   * unique. This same identity drives replay, review state and comparison.
   */
  const idOf = (row) => JSON.stringify([row.source, row.roomId, row.id]);

  /**
   * Parse one character at a time. Quoted commas and embedded line breaks belong to
   * a field. A doubled quote produces a literal quote. Splitting directly on line
   * breaks would corrupt chat transcripts.
   */
  function csv(text) {
    const rows = [];
    let field = '',
      row = [],
      quotes = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quotes) {
        if (c !== '"') field += c;
        else if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quotes = false;
      } else if (c === '"' && field === '') quotes = true;
      else if (c === ',') {
        row.push(field);
        field = '';
      } else if (c === '\r' || c === '\n') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field);
        if (row.some((s) => s.trim())) rows.push(row);
        row = [];
        field = '';
      } else field += c;
    }
    if (quotes) throw Error('Check for an unclosed quote in the CSV.');
    row.push(field);
    if (row.some((s) => s.trim())) rows.push(row);

    /**
     * Normalize CSV headers once. Reject duplicates and inconsistent row widths so a
     * missing cell cannot silently move priority or message data into a different
     * field.
     */
    const header = (rows.shift() || []).map((s) => s.trim().toLowerCase());
    if (new Set(header).size !== header.length) throw Error('Duplicate CSV column name.');
    return rows.map((r, i) => {
      if (r.length !== header.length) throw Error('Wrong column count in CSV row ' + (i + 2) + '.');
      return Object.fromEntries(header.map((key, j) => [key, r[j]]));
    });
  }

  /**
   * Ignore an optional byte-order mark from spreadsheet exports. Infer JSON by its
   * first character and otherwise apply the CSV parser.
   */
  function parse(text) {
    const raw = text.replace(/^\uFEFF/, '').trim();
    if (!raw) throw Error('The selected file is empty.');
    return raw[0] === '[' || raw[0] === '{' ? JSON.parse(raw) : csv(raw);
  }

  /**
   * Expand room envelopes to flat rows. Children inherit source and room metadata.
   * The HTTPS adapter also checks that each incoming row matches the configured
   * room.
   */
  function records(input) {
    const rows = Array.isArray(input) ? input : (input?.rooms ?? [input]);
    if (!Array.isArray(rows)) throw Error('Use an array of messages or rooms.');
    const out = [];
    for (const parent of rows) {
      if (Array.isArray(parent?.messages)) {
        for (const m of parent.messages)
          out.push({
            ...m,
            source: m.source ?? parent.source,
            room_id: m.room_id ?? parent.room_id ?? parent.id,
            room_name: m.room_name ?? parent.room_name ?? parent.name,
          });
      } else out.push(parent);
    }
    return out;
  }

  /**
   * Validate the complete batch and keep one latest version per stable key. Add
   * verified field aliases here rather than in the queue renderer. A malformed
   * import must not destroy the previous view.
   */
  function messages(rows) {
    const store = new Map();
    if (!rows.length) throw Error('No messages found.');
    rows.forEach((m, i) => {
      const bad = (reason) => {
        throw Error('Message ' + (i + 1) + ': ' + reason);
      };
      if (!m || typeof m !== 'object') bad('expected a record.');
      const roomId = clean(m.room_id ?? m.room ?? m.room_name);
      const id = clean(m.message_id ?? m.id);
      const text =
        typeof m.text === 'string' ? m.text : typeof m.message === 'string' ? m.message : '';
      const timestamp = clean(m.timestamp ?? m.sent);

      /**
       * Require an explicit timezone even when the local browser can guess one. Cross-
       * room sorting and delivery-time measurement require a single instant.
       */
      const ms = Date.parse(timestamp);
      if (!roomId || !id || !text.trim()) bad('room_id, message_id and text are required.');
      if (!Number.isFinite(ms) || !/(Z|[+-]\d{2}:?\d{2})$/i.test(timestamp))
        bad('use a timestamp with a time zone, e.g. 2026-12-10T15:00:00Z.');

      /**
       * Zero is a valid coordinate. Reject incomplete coordinate pairs. GeoJSON and the
       * map projection both expect longitude first.
       */
      const a = clean(m.lat ?? m.latitude),
        b = clean(m.lon ?? m.longitude ?? m.lng);
      if (
        (a || b) &&
        (!a ||
          !b ||
          !Number.isFinite(+a) ||
          !Number.isFinite(+b) ||
          Math.abs(+a) > 90 ||
          Math.abs(+b) > 180)
      )
        bad('provide both valid latitude and longitude or leave both blank.');

      /**
       * Exercise handling is based on explicit source metadata. Unknown encodings
       * require a mapping decision. Text containing the word exercise does not decide
       * the flag.
       */
      const tag = clean(m.exercise).toLowerCase();
      if (!['', '0', '1', 'true', 'false', 'yes', 'no'].includes(tag))
        bad('exercise must be true or false.');
      const obj = {
        source: clean(m.source) || 'local',
        roomId,
        room: clean(m.room_name) || roomId,
        id,
        text,
        ms,
        normalized: normalize(text),
        sender: clean(m.sender?.name ?? m.sender ?? m.username) || 'Unspecified',
        event: clean(m.event ?? m.thread) || 'No event',
        place: clean(m.location),
        point: a && b ? [+b, +a] : null,
        exercise: ['true', '1', 'yes'].includes(tag),
      };
      obj.key = idOf(obj);

      /**
       * Latest source timestamp wins, then input order breaks ties. If the provider
       * supplies revision IDs or deletion markers, update this and Verification.merge
       * together before enabling that contract.
       */
      const prior = store.get(obj.key);
      if (!prior || obj.ms >= prior.ms) store.set(obj.key, obj);
    });
    return [...store.values()].sort((a, b) => b.ms - a.ms);
  }

  /**
   * Convert example P1 through P3 to descending scores. Reject contradictory
   * duplicates. A longer phrase breaks ties for display. All matching reasons remain
   * available in detail.
   */
  function framework(data) {
    const values = Array.isArray(data) ? data : data?.rules;
    if (!Array.isArray(values) || !values.length)
      throw Error('Include at least one keyword and priority.');
    const rules = new Map();
    for (const row of values) {
      const keyword = normalize(row?.keyword),
        p = clean(row?.priority).toUpperCase();
      if (!keyword || !['P1', 'P2', 'P3'].includes(p))
        throw Error('Each rule needs a keyword and a P1, P2 or P3 priority.');
      const existing = rules.get(keyword);
      if (existing && existing.priority !== p)
        throw Error('Conflicting priorities for “' + keyword + '”.');
      rules.set(keyword, { keyword, priority: p, score: 4 - Number(p[1]) });
    }
    return [...rules.values()].sort(
      (a, b) => b.score - a.score || b.keyword.length - a.keyword.length
    );
  }

  /**
   * Only automatic discovery uses this exclusion list. Review short operational
   * acronyms with users before changing exclusions or the minimum token length.
   */
  const stop = new Set(
    'a about after all also an and are as at awaiting be been before both but by can confirmed for from had has have he her here hours if in into is it its last more near new no of on or our out over pending please report requested sent she should so still than that the their then there these they this those through time to under update up us was we were when where will with would you your only enough received team site next confirm'.split(
      ' '
    )
  );

  /**
   * Count a word or adjacent pair once per message. Breaking pairs at stop words
   * prevents fabricated phrases. Distinct room IDs add evidence of recurrence across
   * rooms.
   */
  function discover(rows) {
    const stats = new Map();
    for (const row of rows) {
      const seen = new Set(),
        words = row.normalized.split(' ');
      let last = '';
      for (const token of words) {
        if (stop.has(token) || token.length < 3 || !/\p{L}/u.test(token)) {
          last = '';
          continue;
        }
        seen.add(token);
        if (last) seen.add(last + ' ' + token);
        last = token;
      }
      for (const keyword of seen) {
        if (!stats.has(keyword)) stats.set(keyword, { keyword, count: 0, rooms: new Set() });
        const stat = stats.get(keyword);
        stat.count++;
        stat.rooms.add(JSON.stringify([row.source, row.roomId]));
      }
    }

    /**
     * Require at least two messages. Score equals distinct messages plus distinct
     * rooms plus two for a phrase. Keep at most twelve terms and suppress weaker
     * constituent words. Frequency alone cannot establish urgency.
     */
    const candidates = [...stats.values()]
      .filter((x) => x.count >= 2)
      .map((x) => ({ ...x, score: x.count + x.rooms.size + (x.keyword.includes(' ') ? 2 : 0) }))
      .sort((a, b) => b.score - a.score || b.count - a.count || a.keyword.localeCompare(b.keyword));
    const top = [];
    for (const term of candidates) {
      if (
        !term.keyword.includes(' ') &&
        top.some((x) => x.keyword.split(' ').includes(term.keyword))
      )
        continue;
      top.push(term);
      if (top.length === 12) break;
    }
    return top;
  }

  /**
   * Pad both normalized strings to enforce whole-word boundaries so bridge cannot
   * match footbridge during assignment of a priority.
   */
  function includes(row, keyword) {
    return (' ' + row.normalized + ' ').includes(' ' + keyword + ' ');
  }

  /**
   * Attach every reason to a new row. Highest match supplies the badge. Preserve
   * unmatched rows for review. The controller calls this once for each exercise
   * group.
   */
  function rank(rows, mode, rules) {
    const terms = mode === 'auto' ? discover(rows) : rules;
    const counts = new Map();
    const scored = rows.map((row) => {
      const matches = terms.filter((r) => includes(row, r.keyword));
      for (const t of matches) counts.set(t, (counts.get(t) || 0) + 1);
      const first = matches[0];
      return {
        ...row,
        matches,
        score: first?.score ?? 0,
        level: mode === 'auto' ? (first ? 'Recurring' : 'Other') : first?.priority || 'Unmatched',
      };
    });
    return { rows: scored, terms: terms.map((t) => ({ ...t, count: counts.get(t) || 0 })) };
  }
  return { messages, records, parse, framework, rank, normalize, includes };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Review;
