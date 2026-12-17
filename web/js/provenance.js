// Who put a space on the map, and what the networks are called. Pure: no DOM, no state.
// web/test/provenance.test.js.
//
// The pipeline gives each space `provenance: {registered, via, listed_by: [network slug]}` and the file
// `networks: {slug: {iri, name, ...}}`. Older files have neither: every function here copes without them.

export const NETWORK_PREFIX = 'urn:mak:network/';

// urn:mak:network/vow -> vow; anything else is its last path segment.
export function networkSlug(iri) {
  const s = String(iri || '');
  return s.startsWith(NETWORK_PREFIX) ? s.slice(NETWORK_PREFIX.length) : s.split('/').pop();
}

// A slug nobody has named: "fab-tafel" -> "FAB TAFEL" (what the map always showed).
function slugWords(slug) { return String(slug).replace(/-/g, ' ').toUpperCase(); }

// A network's name: the registry's (networks[slug].name), else the network's own entry on the map, else its slug.
// `registry` may be missing; `byUri(iri)` returns the network feature or null.
export function networkDisplayName(iri, registry, byUri) {
  const slug = networkSlug(iri);
  const entry = registry && registry[slug];
  if (entry && entry.name) return entry.name;
  const feature = byUri && byUri(iri);
  if (feature && feature.name) return feature.name;
  return slugWords(slug);
}

// The names of the networks that listed a space; none when provenance says nothing about it.
export function listedByNames(provenance, registry, byUri) {
  const slugs = (provenance && Array.isArray(provenance.listed_by)) ? provenance.listed_by : [];
  const seen = new Set();
  const names = [];
  for (const slug of slugs) {
    const name = networkDisplayName(NETWORK_PREFIX + slug, registry, byUri);
    if (!seen.has(name)) { seen.add(name); names.push(name); }
  }
  return names;
}

// Listed by someone else and not registered by the space: the card invites it to register.
// Only when the file says so (an older file has no provenance, and says nothing). A test entry or the
// canary is not a space to invite.
export function isListedOnly(s) {
  const p = s && s.provenance;
  return !!p && p.registered === false && p.via !== 'canary' && !s.test && s.kind !== 'network';
}
