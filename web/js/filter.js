// Find's filter: which spaces match the chosen networks, countries, states, specialties and the
// search words. Pure: the caller passes how to read a space's marker and its search text, so the
// same function serves the map, the results list and each chip group's counts.
import { countryLabel } from './labels.js';

// Lower case, accents dropped: "Gent", "gent" and "GÉNT" are the same word.
export function normalize(str) {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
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
export const FILTER_GROUPS = ['networks', 'countries', 'statuses', 'specialties'];

// Is Find narrowing the map? Two letters of search, or any chip on.
export function isFindActive(filters, search) {
  return (search || '').trim().length >= 2 || FILTER_GROUPS.some((g) => filters[g].size > 0);
}

// The spaces that pass every filter except the group named in `exclude` (null: every filter).
// Leaving one group out gives that group's chip counts: "how many would match if I add this
// chip", not the already-filtered set (which would collapse the unselected chips to 0).
//   markerOf(s)   → the space's marker ('open', 'seeded', …), asked only when a state is chosen
//   searchText(s) → its normalised search text (cached by the caller)
export function filterSpaces(spaces, { filters, search = '', markerOf, searchText }, exclude = null) {
  const f = filters;
  const q = normalize(search.trim());
  return spaces.filter((s) => {
    if (exclude !== 'networks' && f.networks.size && !(s.network_memberships || []).some((n) => f.networks.has(n))) return false;
    if (exclude !== 'countries' && f.countries.size && !f.countries.has(s.country_code)) return false;
    if (exclude !== 'statuses' && f.statuses.size && !f.statuses.has(markerOf(s))) return false;
    if (exclude !== 'specialties' && f.specialties.size && !(s.specialties || []).some((sp) => f.specialties.has(sp))) return false;
    if (q.length >= 2 && !searchText(s).includes(q)) return false;
    return true;
  });
}
