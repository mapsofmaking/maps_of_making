// The app's state and the questions every view asks of it: which spaces pass Find's filters,
// what marker a space shows, what a network is called and who its members are.
import { FALLBACK_THRESHOLDS, computeMarker } from './freshness.js';
import { areaLabel } from './labels.js';
import { filterSpaces, spaceSearchText, searchScorer, FILTER_GROUPS, isFindActive as findIsActive } from './filter.js';
import { networkDisplayName } from './provenance.js';

// ───────────────────────────── state
export const state = {
  spaces: [],
  thresholds: FALLBACK_THRESHOLDS,
  filters: {
    networks: new Set(),     // empty = all
    countries: new Set(),
    statuses: new Set(),
    specialties: new Set(),
    cities: new Set(),       // Find (Phase 1): '<country code>|<folded city>' (places.js cityKey)
    capabilities: new Set(), // Find (Phase 1): concept ids, all of them (capabilities.js)
  },
  search: '',
  selectedId: null,
  openDrawer: null,          // 'find' | 'preset' | 'addurl' | 'detail' | 'bot' | null
  embed: { centerId: null, bbox: null },
  _fsSelected: null,         // id currently flagged selected via GL feature-state
  _initialViewport: false,   // true when initMap centered on ?lat/?lon (viewport-first)
  _detailFromFind: false,    // the open card was picked from Find's results
  geojsonGeneratedAt: null,  // generated_at of the loaded spaces.geojson
  networksByUri: new Map(),
  capabilityConcepts: null,  // the data file's capability_concepts, when it has them (Phase 2)
  networks: {},              // the file's network registry: {slug: {iri, name, ...}} (empty in an older file)
  lean: false,               // the slim index is loaded: address, website... come with the detail file (data.js)
};

// Cross-origin-safe: window.frameElement throws SecurityError across origins (the real
// embed case), so detect via window.self !== window.top. `?embed=1` forces it for previews.
export const IS_EMBED = (() => {
  try {
    const forced = new URLSearchParams(window.location.search).get('embed');
    if (forced === '1' || forced === 'true') return true;
  } catch {}
  try { return window.self !== window.top; } catch { return true; }
})();


// A space's freshness marker now, against the loaded file's thresholds.
export function markerOf(s) { return computeMarker(s, state.thresholds); }

export function unique(arr) { return Array.from(new Set(arr)); }

// ───────────────────────────── networks (M1, 2026-11-19)
export function isNetwork(s) { return !!s && s.kind === 'network'; }
// "Network · Flanders": the line a network has where a space has its address, on its card and in Find.
export function networkAreaLine(s) {
  const areas = (s.area_served || []).map((a) => areaLabel(a)).filter(Boolean);
  return areas.length ? 'Network · ' + areas.join(', ') : 'Network';
}

// A network is its own entity, `urn:mak:network/<slug>`: the IRI its members name with mom:memberOf.
export function networkByUri(iri) { return (state.networksByUri && state.networksByUri.get(iri)) || null; }
// Its display name: the file's registry first, then the network on the map, else the slug its members
// give (a seeded label: VOW).
export function networkName(iri) {
  return networkDisplayName(iri, state.networks, networkByUri);
}
// The member spaces: the ids the map materialized (`members`), else those that name its IRI.
export function membersOf(n) {
  if (Array.isArray(n.members)) {
    const byId = new Map(state.spaces.map((x) => [x.id, x]));
    return n.members.map((id) => byId.get(id)).filter((x) => x && !isNetwork(x));
  }
  return state.spaces.filter((x) => !isNetwork(x) && (x.network_memberships || []).includes(n.uri));
}
// The box an embed of the network opens on: its members, with a margin; no member, its area's centre.
export function networkBbox(n) {
  const ok = (c) => c && typeof c.lat === 'number' && typeof c.lon === 'number';
  const pts = membersOf(n).map((x) => x.coordinates).filter(ok);
  const area = !pts.length; // no member yet: a box around its area's centre
  if (area && ok(n.coordinates)) pts.push(n.coordinates);
  if (!pts.length) return null;
  const lons = pts.map((c) => c.lon), lats = pts.map((c) => c.lat);
  const [w, e, so, no] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  const padLon = area ? 1.5 : Math.max((e - w) * 0.1, 0.05);
  const padLat = area ? 1 : Math.max((no - so) * 0.1, 0.05);
  return [w - padLon, so - padLat, e + padLon, no + padLat].map((v) => v.toFixed(2)).join(',');
}

// ───────────────────────────── filtering
// A space's search text, normalised once per loaded file (a WeakMap: a fresh ingest makes fresh
// objects, so nothing goes stale).
const _searchText = new WeakMap();
export function searchText(s) {
  let hay = _searchText.get(s);
  if (hay === undefined) {
    hay = spaceSearchText(s, networkName);
    _searchText.set(s, hay);
  }
  return hay;
}

export function findQuery() {
  return { filters: state.filters, search: state.search, markerOf, searchText, searchScore: searchScorer(state.spaces, state.search, networkName) };
}
// The spaces Find lets through: what the map draws and the results list shows.
export function filteredSpaces() { return filterSpaces(state.spaces, findQuery()); }
// The same with one chip group left out, for that group's counts.
export function filteredSpacesExcluding(excludeGroup) { return filterSpaces(state.spaces, findQuery(), excludeGroup); }
export function isFindActive() { return findIsActive(state.filters, state.search); }
// Every chip off (the search words stay).
export function clearFilters() {
  for (const g of FILTER_GROUPS) if (state.filters[g]) state.filters[g].clear();
}
