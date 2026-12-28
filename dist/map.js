// Offline state outlines. No tiles or message coordinates leave the browser.

/**
 * Build an offline SVG map. activate opens the original message, nearby updates
 * the visible list and tone provides a priority color. This module owns viewport
 * state only.
 */
function makeMap(activate, nearby, tone) {
  const svg = document.getElementById('land');
  const frame = document.getElementById('map');

  /**
   * Match the SVG viewBox in index.html. x and y are center longitude and latitude.
   * scale is SVG units per degree. The regional projection is approximate and
   * intended for orientation.
   */
  const W = 560,
    H = 265;
  let rows = [],
    x = -105.2,
    y = 39.05,
    scale = 45,
    held = null,
    moved = false;

  /**
   * Convert each bundled Polygon or MultiPolygon to a path once. Apply transforms to
   * the whole layer on pan and zoom. This avoids sending coordinates to a tile
   * service.
   */
  const regions = window.stateBoundaries.features
    .map((f) => {
      const arr =
        f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates];
      const path = arr
        .map((rings) =>
          rings
            .map((ring) => 'M' + ring.map((pair) => pair[0] + ',' + pair[1]).join('L') + 'Z')
            .join('')
        )
        .join('');
      return '<path d="' + path + '"/>';
    })
    .join('');

  /**
   * These regional labels are separate from the boundaries. When switching regions
   * update labels, default center and geometry together.
   */
  const states = [
    [-105.4, 38.95, 'Colorado'],
    [-107.5, 42.5, 'Wyoming'],
    [-111.75, 39.4, 'Utah'],
    [-104.75, 35.7, 'New Mexico'],
    [-100.6, 38.8, 'Kansas'],
    [-100.58, 41.65, 'Nebraska'],
    [-111.96, 34.68, 'Arizona'],
    [-100.7, 35.3, 'Texas'],
  ];

  /**
   * North must move upward while SVG y increases downward. Match the 1.27 scale in
   * path transforms, fit and drag calculations to prevent pin drift.
   */
  const project = (point) => [
    W / 2 + (point[0] - x) * scale,
    H / 2 - (point[1] - y) * scale * 1.27,
  ];
  const inside = ([u, v]) => u >= 0 && u <= W && v >= 0 && v <= H;

  /**
   * Clip only the area list. Group coincident coordinates and use the highest
   * scoring record for the visible pin. The main queue remains independent of zoom.
   */
  function render() {
    const labels = states.map(([lon, lat, name]) => {
      const [u, v] = project([lon, lat]);
      return u > 67 && u < W - 48 && v > 16 && v < H - 12 && scale > 20
        ? `<text x="${u}" y="${v}" fill="var(--label)" text-anchor="middle" font-size="13" font-weight="600" letter-spacing="1.6">${name.toUpperCase()}</text>`
        : '';
    });
    const valid = rows.filter((m) => inside(project(m.point)));
    const grouped = new Map();
    for (const message of valid) {
      const key = message.point.join(',');
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(message);
    }

    /**
     * The pin uses a temporary mapped-list index. A number indicates coincident
     * records. The area list gives access to every message at the point.
     */
    const pins = [...grouped.values()].map((group) => {
      const m = group.reduce((best, m) => (best.score >= m.score ? best : m));
      const [u, v] = project(m.point),
        color = tone(m.level);
      const count = group.length;
      const pos = rows.indexOf(m);
      const label = m.place.replace(
        /[&<>"']/g,
        (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s]
      );
      return `<g class="pin" data-point="${pos}" transform="translate(${u} ${v})" opacity="${m.faded ? 0.72 : 1}">
       <title>${label || m.point.slice().reverse().join(', ')} · ${count} ${count === 1 ? 'message' : 'messages'}</title>
       <circle r="14" fill="${color}" opacity=".15"/><circle r="${count > 1 ? 10 : 7.5}" fill="${color}" stroke="var(--paper)" stroke-width="2.25"/>
       ${count > 1 ? `<text font-weight="700" text-anchor="middle" y="4.5" font-size="13" fill="var(--paper)">${count}</text>` : ''}</g>`;
    });
    svg.innerHTML = `<g transform="translate(${W / 2 - x * scale} ${H / 2 + y * 1.27 * scale}) scale(${scale} ${-scale * 1.27})" stroke="var(--border)" fill="var(--earth)" stroke-width="${1.12 / scale}">${regions}</g>${labels.join('')}${pins.join('')}`;
    nearby(valid, rows.length);
  }

  /**
   * Use the smaller of the two scales that fit the coordinate spans plus padding. A
   * minimum span prevents infinite zoom for a single point or row of points.
   */
  function fit() {
    if (rows.length) {
      const a = rows.map((m) => m.point[0]),
        b = rows.map((m) => m.point[1]);
      const lo = Math.min(...a),
        hi = Math.max(...a),
        min = Math.min(...b),
        max = Math.max(...b);
      x = (lo + hi) / 2;
      y = (min + max) / 2;
      scale = Math.min(
        68,
        (W - 115) / Math.max(hi - lo, 0.1),
        (H - 68) / (Math.max(max - min, 0.1) * 1.27)
      );
    } else {
      x = -105.2;
      y = 39.05;
      scale = 45;
    }
    render();
  }

  /**
   * Limit scale for repeated zoom actions. Both keyboard shortcuts and visible
   * controls use the same limits.
   */
  function zoom(k) {
    scale = Math.min(7000, Math.max(0.8, scale * k));
    render();
  }
  document.getElementById('plus').onclick = () => zoom(1.6);
  document.getElementById('minus').onclick = () => zoom(1 / 1.6);
  document.getElementById('fit').onclick = fit;

  /**
   * Convert keyboard movements from screen units to degrees. Prevent arrow keys from
   * also scrolling the document while the map is focused.
   */
  frame.onkeydown = (e) => {
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, -1], ArrowUp: [0, 1] }[
      e.key
    ];
    if (dir) {
      e.preventDefault();
      x += (dir[0] * 70) / scale;
      y += (dir[1] * 50) / scale;
      render();
    }
    if (e.key === '+' || e.key === '=') zoom(1.6);
    if (e.key === '-') zoom(1 / 1.6);
  };

  /**
   * Capture the pointer so a drag continues outside the initial pin. Store the
   * original center for the whole gesture and retain the index for a short click.
   */
  svg.onpointerdown = (e) => {
    if (e.button !== 0) return;
    held = {
      a: e.clientX,
      b: e.clientY,
      x,
      y,
      idx: e.target.closest('[data-point]')?.dataset.point,
    };
    moved = false;
    svg.setPointerCapture(e.pointerId);
  };

  /**
   * Ignore small hand movements until the drag threshold. Convert CSS pixels to SVG
   * units before converting the delta to longitude and latitude.
   */
  svg.onpointermove = (e) => {
    if (!held) return;
    const [du, dv] = [e.clientX - held.a, e.clientY - held.b];
    if (Math.abs(du) + Math.abs(dv) < 4) return;
    moved = true;
    const k = Math.min(svg.clientWidth / W, svg.clientHeight / H);
    x = held.x - du / k / scale;
    y = held.y + dv / k / scale / 1.27;
    render();
  };
  svg.onpointerup = () => {
    const id = held?.idx;
    held = null;
    if (!moved && id !== undefined && rows[id]) activate(rows[id]);
  };
  svg.onpointercancel = () => {
    held = null;
  };

  /**
   * Exclude unmapped records from drawing only. Preserve the extent across routine
   * refreshes unless the controller requests a new fit.
   */
  return {
    set(data, recenter = false) {
      rows = data.filter((m) => m.point);
      recenter ? fit() : render();
    },
    fit,
  };
}
