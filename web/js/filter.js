// Find's filter: which spaces match the chosen places, networks, states and capabilities and the
// search words. Pure: the caller passes how to read a space's marker and how to score it against
// the words, so the same function serves the map, the results list and each group's counts.
import { countryLabel } from './labels.js';
import { fold, createIndex } from './fuzzy.js';
import { capabilitiesOf, conceptLabel } from './capabilities.js';
import { countryNames, cityKey } from './places.js';

// Lower case, accents dropped: "Gent", "gent" and "GÉNT" are the same word.
export function normalize(str) {
  return (str || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

// The words a space is found by, normalised. Missing fields are left out, so a space without a
// city does not match the word "undefined". networkName turns a network IRI into its name.
export function spaceSearchText(s, networkName = (n) => n) {
  const nets = s.network_memberships || [];
  return normalize([
    s.name, s.city, countryLabel(s.country_code), s.country_code,
    ...(s.specialties || []), ...nets, ...nets.map((n) => networkName(n)),
  ].filter(Boolean).join(' '));
}

// The filter groups of state.filters, each a Set; an empty Set means "all".
//   countries, cities   where: a space in any chosen country or city (one "where", so Gent and
//                       the Netherlands together mean either)
//   networks, statuses  any of the chosen
//   capabilities        all of the chosen: "laser cutting and wood" is a place that has both
//   specialties         a space's own words, for presets made before capabilities (any)
export const FILTER_GROUPS = ['networks', 'countries', 'cities', 'statuses', 'specialties', 'capabilities'];

// The words that filter the map. "#laser" asks for a capability, it filters nothing by itself.
export function textQuery(search) {
  const q = String(search || '').trim();
  return q.startsWith('#') ? '' : q;
}
const has = (f, g) => !!(f[g] && f[g].size);

// Is Find narrowing the map? Two letters of search, or any filter on.
export function isFindActive(filters, search) {
  return fold(textQuery(search)).length >= 2 || FILTER_GROUPS.some((g) => has(filters, g));
}

// The spaces that pass every filter except the group named in `exclude` (null: every filter).
// Leaving one group out gives that group's counts: "how many would match if I add this one".
//   markerOf(s)    → the space's marker ('open', 'seeded', …), asked only when a state is chosen
//   searchScore(s) → its score against the search words (0: no match), from searchScorer();
//                    without it, the words are looked for in searchText(s)
//   capsOf(s)      → its capabilities (capabilities.js)
export function filterSpaces(spaces, { filters, search = '', markerOf, searchText, searchScore, capsOf = capabilitiesOf }, exclude = null) {
  const f = filters;
  const q = textQuery(search);
  const words = fold(q).length >= 2;
  const nq = normalize(q);
  const byCountry = exclude !== 'countries' && has(f, 'countries');
  const byCity = exclude !== 'cities' && has(f, 'cities');
  return spaces.filter((s) => {
    if (exclude !== 'networks' && has(f, 'networks') && !(s.network_memberships || []).some((n) => f.networks.has(n))) return false;
    if ((byCountry || byCity) && !((byCountry && f.countries.has(s.country_code)) || (byCity && f.cities.has(cityKey(s))))) return false;
    if (exclude !== 'statuses' && has(f, 'statuses') && !f.statuses.has(markerOf(s))) return false;
    if (exclude !== 'specialties' && has(f, 'specialties') && !(s.specialties || []).some((sp) => f.specialties.has(sp))) return false;
    if (exclude !== 'capabilities' && has(f, 'capabilities')) {
      const caps = capsOf(s);
      for (const c of f.capabilities) if (!caps.includes(c)) return false;
    }
    if (words) {
      if (searchScore) { if (!(searchScore(s) > 0)) return false; }
      else if (!searchText(s).includes(nq)) return false;
    }
    return true;
  });
}

// What a space is found by, each with its weight: its name first, then its city, its networks,
// what it can make and its country in many languages (DE, Germany, Allemagne, Deutschland).
export function spaceFields(s, networkName = (n) => n) {
  const f = [[s.name || '', 1], [s.city || '', 0.85]];
  for (const n of s.network_memberships || []) f.push([networkName(n), 0.75]);
  for (const c of capabilitiesOf(s)) f.push([conceptLabel(c), 0.7]);
  for (const sp of s.specialties || []) f.push([sp, 0.7]);
  if (s.country_code) {
    f.push([s.country_code, 0.6]);
    for (const n of countryNames(s.country_code)) f.push([n, 0.6]);
  }
  return f;
}

// One fuzzy index per list of spaces (a fresh file is a fresh list, so nothing goes stale).
const _indexes = new WeakMap();
export function spaceIndex(spaces, networkName) {
  let e = _indexes.get(spaces);
  if (!e) {
    e = { index: createIndex(spaces, (s) => spaceFields(s, networkName), { partMinWeight: 0.85 }), pos: new Map(spaces.map((s, i) => [s, i])) };
    _indexes.set(spaces, e);
  }
  return e;
}

// The search words as a score per space (searchScore for filterSpaces), or null when there are
// fewer than two letters to search with.
export function searchScorer(spaces, search, networkName) {
  const q = textQuery(search);
  if (fold(q).length < 2) return null;
  const { index, pos } = spaceIndex(spaces, networkName);
  const scores = index.search(q);
  return (s) => {
    const i = pos.get(s);
    return i === undefined || !scores ? 0 : scores[i];
  };
}

// The order of the results list. With search words: best match first, the nearest first among
// equals. Without: the nearest to the map's centre first.
//   distance(s) → how far the space is from the map's centre (any unit; Infinity when unknown)
export function orderResults(spaces, { searchScore = null, distance }) {
  const d = new Map(spaces.map((s) => [s, distance(s)]));
  if (!searchScore) return [...spaces].sort((a, b) => d.get(a) - d.get(b));
  const sc = new Map(spaces.map((s) => [s, searchScore(s)]));
  return [...spaces].sort((a, b) => (sc.get(b) - sc.get(a)) || (d.get(a) - d.get(b)));
}

// Distance in kilometres, on a sphere: enough to sort by.
export function km(a, b) {
  if (!a || !b) return Infinity;
  const R = 6371, toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad, dLon = (b.lon - a.lon) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
