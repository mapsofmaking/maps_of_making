// Loading spaces.geojson into the state.
import { el } from './dom.js';
import { FALLBACK_THRESHOLDS } from './freshness.js';
import { state, isNetwork, searchText } from './state.js';
import { isCollection, devModeFrom, visibleFeatures, createDetailStore, loadDetails, mergeDetail } from './corpus.js';

// Always revalidated (cache: 'no-cache'), never cache-busted with ?t=: a repeat visit gets a
// 304 from the server's ETag instead of downloading the whole file again.
//
// The map and the list read the slim index when the server has one; a card or an embed popup reads the
// rest (address, website, hours, contact, logo...) from the detail file, once, when it first opens.
// A server that only has spaces.geojson (today's) still works: that one file holds everything.
export const INDEX_URL = '/data/spaces.index.json';
export const DETAIL_URL = '/data/spaces.detail.json';
export const DATA_URL = '/data/spaces.geojson';

// The first of the files that answers with a feature collection: {res, json}, or null. A missing index
// (404, or the page's HTML served in its place, or the network down for it) falls through to the next.
async function fetchCorpus() {
  for (const url of [INDEX_URL, DATA_URL]) {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) continue;
      const json = await res.json();
      if (!isCollection(json)) continue;
      Object.defineProperty(json, '_url', { value: url, enumerable: false });
      return { res, json };
    } catch (e) { /* try the next file */ }
  }
  return null;
}

export async function loadData() {
  const got = await fetchCorpus();
  if (!got) {
    console.error('[loadData] no usable data: neither ' + INDEX_URL + ' nor ' + DATA_URL + ' answered');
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
  const { res, json } = got;
  ingestGeoJSON(json);
  noteDataSource(res, json);
}

// The data again, for a refresh: the parsed file, or null when the network gave nothing usable.
export async function fetchData() {
  const got = await fetchCorpus();
  if (!got) return null;
  noteDataSource(got.res, got.json);
  return got.json;
}

// ───────────────────────────── the detail file
// Registered by app.js: how the page reloads the index (the one the 60-second poll uses).
let reloadIndex = async () => {};
export function setIndexReloader(fn) { reloadIndex = fn; }

const detailStore = createDetailStore(async () => {
  const res = await fetch(DETAIL_URL, { cache: 'no-cache' });
  if (!res.ok) return null;
  return res.json();
});
// Per space object (a reload makes new objects, which ask again): 'ready' once its detail is merged in,
// 'failed' when the file could not be had (the card then shows what it has, and does not ask again).
const detailStatus = new WeakMap();

// What a card should show for this space right now: 'ready' (the detail is on the object), 'pending'
// (the detail file is on its way: call ensureDetail and draw again), 'failed'. Without the slim index
// every space already carries everything.
export function detailState(s) {
  if (!state.lean || !s) return 'ready';
  const known = detailStatus.get(s);
  if (known) return known;
  const cached = detailStore.peek(s.id, state.geojsonGeneratedAt);
  if (cached) { mergeDetail(s, cached); detailStatus.set(s, 'ready'); return 'ready'; }
  if (detailStore.has(state.geojsonGeneratedAt)) { detailStatus.set(s, 'ready'); return 'ready'; } // the file has nothing for this space
  return 'pending';
}

// Fetches the detail file when the card needs it (one request, kept in memory, fetched again when its
// generated_at is not the index's: then the index is reloaded as well) and merges this space's part into
// it. Resolves the space as it is now in state.spaces, or null when it is gone.
export async function ensureDetail(id) {
  const find = () => state.spaces.find((x) => x.id === id) || null;
  if (!state.lean) return find();
  const doc = await loadDetails({ store: detailStore, getStamp: () => state.geojsonGeneratedAt, reloadIndex: () => reloadIndex() });
  const s = find();
  if (!s) return null;
  if (!doc) { detailStatus.set(s, 'failed'); return s; }
  mergeDetail(s, doc.details[id]);
  detailStatus.set(s, 'ready');
  return s;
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
  // Test entries (test-mom-orga...; not the canaries) are not for the public: ?dev=1 or localStorage mom.dev=1 shows them.
  let storage = null;
  try { storage = window.localStorage; } catch (e) { /* storage denied */ }
  const features = visibleFeatures(json.features || [], devModeFrom(window.location.search, storage));
  state.lean = json._url === INDEX_URL;
  state.networks = json.networks && typeof json.networks === 'object' ? json.networks : {};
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
