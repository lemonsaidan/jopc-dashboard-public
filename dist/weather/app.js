/**
 * Separate National Weather Service pilot. Its two-minute timer, severity colors
 * and storage keys are independent of the room collector. Escape all provider text
 * interpolated into markup.
 */
const $ = (id) => document.getElementById(id),
  esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );

/**
 * Keep the latest valid set and select by ID. busy prevents concurrent fetches.
 * firstFit prevents later background updates moving the user's map.
 */
let alerts = [],
  selected = null,
  minutes = 0,
  eventFilter = '',
  lastUpdated = null,
  busy = false,
  map = null,
  layer = null,
  firstFit = true;

/**
 * Persist only reviewed IDs and theme. If browser storage is blocked, continue
 * with an in-memory set for the current session.
 */
let reviewed = new Set();
try {
  reviewed = new Set(JSON.parse(localStorage.getItem('nws-reviewed') || '[]'));
  if (localStorage.getItem('nws-dark') === 'true') document.body.classList.add('dark');
} catch {}

/**
 * This weather pilot displays local dates. Use only supplied polygons on the map.
 * An absent geometry never removes an alert from the textual list.
 */
const date = (v) => (v ? new Date(v).toLocaleString() : 'Not specified');
const hasGeometry = (a) => a.geometry && ['Polygon', 'MultiPolygon'].includes(a.geometry.type);

/**
 * Provider severity drives the polygon color. Use a neutral fallback if the label
 * is absent or unfamiliar. This scale is separate from JOPC priority rules.
 */
const color = (a) =>
  ({ Extreme: '#bb293a', Severe: '#d74635', Moderate: '#d78b22', Minor: '#377fb0' })[
    a.properties.severity
  ] || '#61758b';

/**
 * Filter first by issuance age and severity. Alert type counts use this broader
 * set while individual event and text filters narrow the table.
 */
function base() {
  return alerts.filter((a) => {
    const p = a.properties;
    return (
      (!minutes || Date.now() - Date.parse(p.sent) <= minutes * 60000) &&
      (!$('channel').value || p.severity === $('channel').value)
    );
  });
}

/**
 * Apply event type, free-text and personal review filters without mutating the
 * last valid response.
 */
function filtered() {
  const q = $('search').value.toLowerCase(),
    r = $('reviewFilter').value;
  return base().filter(
    (a) =>
      (!eventFilter || a.properties.event === eventFilter) &&
      (!q ||
        [a.properties.headline, a.properties.areaDesc, a.properties.description, a.properties.event]
          .join(' ')
          .toLowerCase()
          .includes(q)) &&
      (r === 'all' || (r === 'reviewed' ? reviewed.has(a.id) : !reviewed.has(a.id)))
  );
}

/**
 * Render a consistent label and pressed state for both table and detail. A single
 * delegated event handler updates the shared ID.
 */
function reviewButton(a) {
  return `<button data-review="${esc(a.id)}" class="review-btn" aria-pressed="${reviewed.has(a.id)}">${reviewed.has(a.id) ? '✓ Reviewed' : 'Mark reviewed'}</button>`;
}

/**
 * Keep selection within the filtered set. Draw counters, types, details, rows and
 * polygons from consistent inputs. Missing map assets must leave the table usable.
 */
function render() {
  const rows = filtered();
  if (!rows.some((a) => a.id === selected)) selected = rows[0]?.id || null;
  $('messageCount').textContent = rows.length;
  const mapped = rows.filter(hasGeometry).length;
  $('placeCount').textContent = `${mapped} / ${rows.length - mapped}`;
  $('reviewCount').textContent = rows.filter((a) => !reviewed.has(a.id)).length;

  /**
   * Count source records by event, not distinct incidents. Several warnings can
   * describe one weather event.
   */
  const counts = new Map();
  base().forEach((a) => counts.set(a.properties.event, (counts.get(a.properties.event) || 0) + 1));
  $('trends').innerHTML =
    [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(
        ([e, n]) =>
          `<button class="term ${eventFilter === e ? 'selected' : ''}" data-event="${esc(e)}"><strong>${esc(e)}</strong><small>${n} active alerts</small></button>`
      )
      .join('') || '<p class="empty">No alert types in this selection.</p>';
  $('feed').innerHTML =
    rows
      .map(
        (a) =>
          `<tr data-id="${esc(a.id)}" class="${selected === a.id ? 'selected-row' : ''}"><td>${esc(date(a.properties.sent))}</td><td><button data-id="${esc(a.id)}">${esc(a.properties.event)}</button><br><span class="tag">${esc(a.properties.severity)}</span></td><td>${esc(a.properties.areaDesc)}</td><td>${reviewButton(a)}</td></tr>`
      )
      .join('') || '<tr><td colspan="4">No alerts match these filters.</td></tr>';

  /**
   * Replace the previous overlay so expired and filtered polygons disappear. The
   * lower pane keeps state boundaries visible.
   */
  renderDetail();
  if (map) {
    if (layer) map.removeLayer(layer);
    layer = L.geoJSON(rows.filter(hasGeometry), {
      style: (f) => ({
        color: color(f),
        weight: f.id === selected ? 4 : 1.5,
        fillOpacity: f.id === selected ? 0.3 : 0.12,
      }),
      onEachFeature: (f, l) => {
        l.bindTooltip(esc(f.properties.event));
        l.on('click', () => {
          selected = f.id;
          render();
        });
      },
    }).addTo(map);
    if (firstFit && mapped) {
      fit();
      firstFit = false;
    }
  }
  $('mapnote').textContent = map
    ? `${mapped} alerts with supplied polygons · ${rows.length - mapped} without polygons. State boundaries provide geographic context; no street-level basemap.`
    : 'Map library unavailable. All alerts remain available in the explorer.';
}

/**
 * Show the original description and instructions. Link only to the expected NWS
 * host. Clear stale text when no record matches.
 */
function renderDetail() {
  const a = alerts.find((a) => a.id === selected);
  $('selectedTitle').textContent = a?.properties.event || 'No alert selected';
  if (!a) {
    $('tldr').textContent = 'Choose another filter or wait for alerts.';
    $('detail').innerHTML = '';
    $('sources').textContent = '';
    return;
  }
  const p = a.properties;
  $('tldr').textContent = p.headline || p.event;
  const source =
    typeof p['@id'] === 'string' && p['@id'].startsWith('https://api.weather.gov/')
      ? p['@id']
      : null;
  $('detail').innerHTML =
    `<p><strong>${esc(p.severity)}</strong> · ${esc(p.certainty)} · ${esc(p.urgency)}</p><p>${esc(p.areaDesc)}</p><p class="tiny">Issued: ${esc(date(p.sent))}<br>Onset: ${esc(date(p.onset))}<br>Expires: ${esc(date(p.expires))}<br>Sender: ${esc(p.senderName)}</p>${reviewButton(a)} ${source ? `<a href="${esc(source)}" target="_blank" rel="noopener">Source record ↗</a>` : ''}<h3 style="margin-top:16px">NWS instructions</h3><p class="description">${esc(p.instruction || 'No additional instructions supplied.')}</p>`;
  $('sources').textContent = p.description || 'No description supplied.';
}

/**
 * A selection without valid polygons should not shift the viewport or raise an
 * exception.
 */
function fit() {
  if (layer && layer.getBounds().isValid())
    map.fitBounds(layer.getBounds(), { padding: [20, 20], maxZoom: 9 });
}

/**
 * Fetch one snapshot with a 25-second timeout. Keep the last valid set on error
 * and display its timestamp. Always release the busy lock after a failed request.
 */
async function refresh() {
  if (busy) return;
  busy = true;
  $('refresh').disabled = true;
  $('status').textContent = lastUpdated ? 'Refreshing NWS alerts…' : 'Connecting to NWS…';
  try {
    const response = await fetch('https://api.weather.gov/alerts/active', {
      headers: { Accept: 'application/geo+json' },
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) throw new Error(`NWS returned HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.features)) throw new Error('Unexpected feed format');
    /**
     * Keep Actual features with no expiry or a future expiry. Collapse duplicate
     * source IDs and order by issue time. These rules apply only to the weather pilot.
     */
    alerts = [
      ...new Map(
        data.features
          .filter(
            (a) =>
              a.id &&
              a.properties &&
              a.properties.status === 'Actual' &&
              (!a.properties.expires || Date.parse(a.properties.expires) > Date.now())
          )
          .map((a) => [a.id, a])
      ).values(),
    ].sort((a, b) => Date.parse(b.properties.sent) - Date.parse(a.properties.sent));
    lastUpdated = new Date();
    $('updated').textContent = lastUpdated.toLocaleTimeString();
    $('status').textContent =
      `Connected · ${alerts.length} active alerts · Last fetched ${lastUpdated.toLocaleString()} · Next refresh in 2 minutes`;
    render();
  } catch (e) {
    $('status').textContent =
      `Refresh failed: ${e.message}. ${lastUpdated ? 'Showing last successful snapshot from ' + lastUpdated.toLocaleString() + '.' : 'No live data loaded.'} Use Refresh alerts to retry.`;
  } finally {
    busy = false;
    $('refresh').disabled = false;
  }
}

/**
 * Leaflet is optional for textual review. Load the local state outlines underneath
 * the active alert layer. If the map dependency is missing, continue with the
 * list.
 */
if (window.L) {
  map = L.map('map').setView([39, -98], 4);
  map.createPane('boundaries');
  map.getPane('boundaries').style.zIndex = 200;
  fetch('us-states.json')
    .then((r) => r.json())
    .then((data) =>
      L.geoJSON(data, {
        pane: 'boundaries',
        style: { color: '#82958c', weight: 1, fillColor: '#dbe4dc', fillOpacity: 0.5 },
        onEachFeature: (f, l) => l.bindTooltip(esc(f.properties.name)),
      }).addTo(map)
    )
    .catch(() => {});
}

/**
 * Check the nested review button before handling the surrounding row. A review
 * action must not also trigger map zoom or a new selection.
 */
document.addEventListener('click', (e) => {
  let b = e.target.closest('[data-review]');
  if (b) {
    const id = b.dataset.review;
    reviewed.has(id) ? reviewed.delete(id) : reviewed.add(id);
    try {
      localStorage.setItem('nws-reviewed', JSON.stringify([...reviewed]));
    } catch {}
    render();
    return;
  }
  b = e.target.closest('[data-id]');
  if (b) {
    selected = b.dataset.id;
    render();
    const a = alerts.find((a) => a.id === selected);
    if (map && hasGeometry(a))
      map.fitBounds(L.geoJSON(a).getBounds(), { maxZoom: 9, padding: [20, 20] });
    return;
  }
  b = e.target.closest('[data-event]');
  if (b) {
    eventFilter = b.dataset.event;
    render();
  }
});

/**
 * Time windows are minutes since issuance. Zero means the full active response.
 * Keep the reset handler aligned with the HTML default.
 */
$('windows').onclick = (e) => {
  const b = e.target.closest('[data-min]');
  if (!b) return;
  minutes = +b.dataset.min;
  document
    .querySelectorAll('[data-min]')
    .forEach((x) => x.classList.toggle('active', +x.dataset.min === minutes));
  render();
};

/**
 * Filter changes reuse the response. Only the Refresh button and timer trigger
 * fetches. Reset restores all controls and fits the map.
 */
$('search').oninput = render;
$('channel').onchange = render;
$('reviewFilter').onchange = render;
$('clearType').onclick = () => {
  eventFilter = '';
  render();
};
$('reset').onclick = () => {
  minutes = 0;
  eventFilter = '';
  $('search').value = '';
  $('channel').value = '';
  $('reviewFilter').value = 'all';
  document
    .querySelectorAll('[data-min]')
    .forEach((x) => x.classList.toggle('active', x.dataset.min === '0'));
  render();
  fit();
};
$('fit').onclick = fit;
$('refresh').onclick = refresh;
$('theme').onclick = () => {
  const dark = document.body.classList.toggle('dark');
  try {
    localStorage.setItem('nws-dark', dark);
  } catch {}
};
/**
 * Draw the initial state, fetch once and repeat every two minutes. Keep operator-
 * facing status text synchronized with this interval.
 */
render();
refresh();
setInterval(refresh, 120000);
