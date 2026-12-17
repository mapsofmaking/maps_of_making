// Loading spaces.geojson into the state.
import { el } from './dom.js';
import { FALLBACK_THRESHOLDS } from './freshness.js';
import { state, isNetwork, searchText } from './state.js';

// Always revalidated (cache: 'no-cache'), never cache-busted with ?t=: a repeat visit gets a
// 304 from the server's ETag instead of downloading the whole file again.
export const DATA_URL = '/data/spaces.geojson';
export async function loadData() {
  const res = await fetch(DATA_URL, { cache: 'no-cache' });
  if (!res.ok) {
    console.error(`[loadData] Network error: HTTP ${res.status} ${res.statusText}`);
    document.body.classList.add('data-load-error');
    const loader = document.getElementById('loader');
    if (loader) {
      loader.innerHTML = '';
      loader.appendChild(el('div', { class: 'hand', style: { color: 'var(--accent)' } }, ['Map data temporarily unavailable']));
      loader.appendChild(el('div', { class: 'mono' }, ['Try refreshing the page']));
    }
    state.spaces = [];
    return;
  }
  let json;
  try {
    json = await res.json();
  } catch (e) {
    console.error('[loadData] JSON parse error:', e.message);
    document.body.classList.add('data-load-error');
    state.spaces = [];
    return;
  }
  ingestGeoJSON(json);
  noteDataSource(res, json);
}

// The data again, for a refresh: the parsed file, or null when the network gave nothing usable.
export async function fetchData() {
  const res = await fetch(DATA_URL, { cache: 'no-cache' });
  if (!res.ok) return null;
  const json = await res.json();
  noteDataSource(res, json);
  return json;
}

// "Offline: data from 17 Dec 2026, 14:05". Shown when the service worker (sw.js) answered with
// the copy it saved, marked X-MoM-Offline: 1; hidden again by the next answer from the network.
// Saying so matters: without it, cached data would make spaces look staler than they are.
export function noteDataSource(res, json) {
  const note = document.getElementById('offline-note');
  if (!note) return;
  const offline = res.headers.get('X-MoM-Offline') === '1';
  note.hidden = !offline;
  if (!offline) return;
  const when = new Date((json && json.generated_at) || res.headers.get('Last-Modified') || NaN);
  note.textContent = isNaN(when)
    ? 'Offline: showing the data saved on your last visit'
    : 'Offline: data from ' + when.toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// Centralized GeoJSON → state ingestion. Sets state.spaces AND state.thresholds.
// Story 3.10: thresholds are required for live axis computation; missing block is
// logged loud and falls back to FALLBACK_THRESHOLDS so we never silently render
// everything as `confirmed`.
export function ingestGeoJSON(json) {
  const features = json.features || [];
  // Materialization stamp — lets the post-register refetch tell a rebuilt corpus
  // from the cached one. Presence of a slug cannot: a re-registration claims a
  // space that is already in the file, so "is it there?" is true before the
  // background rematerialize has run at all.
  state.geojsonGeneratedAt = json.generated_at || null;
  state.capabilityConcepts = json.capability_concepts || null; // Find's Capabilities (absent in older files)
  state.spaces = features.map((f) => ({
    ...f.properties,
    // A network may have no position (2026-11-23: an area named without an ISO code): null.
    coordinates: f.geometry && Array.isArray(f.geometry.coordinates) ? {
      lat: f.geometry.coordinates[1],
      lon: f.geometry.coordinates[0],
    } : null,
  }));
  // A network is its own entity (M1, 2026-11-19): found by the IRI its members name it with.
  state.networksByUri = new Map(state.spaces.filter(isNetwork).map((n) => [n.uri, n]));
  for (const s of state.spaces) searchText(s); // normalise search text once, not per keystroke
  const th = json.thresholds;
  if (!th || !th.endpoint_health || !th.operational_state
      || Object.keys(th.endpoint_health).length === 0
      || Object.keys(th.operational_state).length === 0) {
    console.error('[ingestGeoJSON] thresholds block missing/empty — using FALLBACK_THRESHOLDS. Pipeline contract violated.');
    state.thresholds = FALLBACK_THRESHOLDS;
  } else {
    state.thresholds = th;
  }
}
