// The places Find can search besides the spaces: countries (by their name in many languages or
// their code: DE, Germany, Allemagne, Deutschland), cities, networks and the marker states.
// Pure: built from the spaces, searched with fuzzy.js.
import { fold, createIndex } from './fuzzy.js';
import { countryLabel, STATUS_WORDS, KINDS } from './labels.js';

// The languages a country is also found by (what the browser itself can name it in), plus the
// visitor's own. Names in other scripts are harmless: nobody types them by accident.
const NAME_LANGS = ['en', 'fr', 'de', 'nl', 'es', 'it', 'pt', 'pl', 'cs', 'sk', 'sl', 'hr', 'hu', 'ro',
  'sv', 'da', 'nb', 'fi', 'et', 'lv', 'lt', 'ca', 'eu', 'ga', 'cy', 'lb'];
// Words people use that no language's official name is.
const ALIASES = {
  GB: ['UK', 'Great Britain', 'Britain', 'England', 'Scotland', 'Wales', 'Northern Ireland'],
  NL: ['Holland'], US: ['USA', 'America'], CZ: ['Czech Republic'], CH: ['Swiss'],
  XZ: ['International waters', 'sea'],
};
let _namers = null;
function namers() {
  if (_namers) return _namers;
  const langs = [...NAME_LANGS];
  try { for (const l of (globalThis.navigator && navigator.languages) || []) if (!langs.includes(l)) langs.push(l); } catch {}
  _namers = [];
  for (const l of langs) {
    try { _namers.push(new Intl.DisplayNames([l], { type: 'region', fallback: 'none' })); } catch {}
  }
  return _namers;
}
function nameIn(namer, cc) {
  try { return namer.of(cc) || null; } catch { return null; }
}

// A country's name for display: the browser's name in the page's language, else the map's own
// label without its flag, else the code. Never a bare code when a name exists.
const _names = new Map();
export function countryName(cc) {
  if (!cc) return '';
  if (_names.has(cc)) return _names.get(cc);
  let name = null;
  if (/^[A-Z]{2}$/.test(cc) && namers().length) name = nameIn(namers()[0], cc);
  if (!name || name === cc) {
    const own = String(countryLabel(cc)).replace(/^[^\p{L}\p{N}]+/u, '').trim();
    name = own || cc;
  }
  _names.set(cc, name);
  return name;
}

// Every name a country is found by: in each language, the aliases and its code.
export function countryNames(cc) {
  if (!cc) return [];
  const out = new Set([countryName(cc)]);
  if (/^[A-Z]{2}$/.test(cc)) for (const n of namers()) { const v = nameIn(n, cc); if (v) out.add(v); }
  for (const a of ALIASES[cc] || []) out.add(a);
  return [...out];
}

// A city is a name within a country: Valencia (ES) is not Valencia (VE).
export function cityKey(s) {
  return s && s.city ? (s.country_code || '') + '|' + fold(s.city) : null;
}

// The places in the data, each { type, key, label, sub, count }:
//   country  key = its code             label = its name
//   city     key = cityKey              label = the spelling most spaces use, sub = its country
//   network  key = its IRI              label = its name
//   status   key = the marker           label = the status word
// ctx: { networkName(iri), isNetwork(s) }
export function buildPlaces(spaces, ctx) {
  const countries = new Map(), cities = new Map(), networks = new Map();
  for (const s of spaces) {
    if (ctx.isNetwork(s)) {
      if (s.uri && !networks.has(s.uri)) networks.set(s.uri, 0);
      continue;
    }
    if (s.country_code) countries.set(s.country_code, (countries.get(s.country_code) || 0) + 1);
    const ck = cityKey(s);
    if (ck) {
      let c = cities.get(ck);
      if (!c) { c = { cc: s.country_code || '', spellings: new Map(), count: 0 }; cities.set(ck, c); }
      c.count++;
      c.spellings.set(s.city, (c.spellings.get(s.city) || 0) + 1);
    }
    for (const n of s.network_memberships || []) networks.set(n, (networks.get(n) || 0) + 1);
  }
  const out = [];
  for (const [cc, count] of countries) out.push({ type: 'country', key: cc, label: countryName(cc), sub: cc, count, names: countryNames(cc) });
  for (const [key, c] of cities) {
    const label = [...c.spellings].sort((a, b) => b[1] - a[1])[0][0];
    out.push({ type: 'city', key, label, sub: countryName(c.cc), cc: c.cc, count: c.count });
  }
  for (const [iri, count] of networks) out.push({ type: 'network', key: iri, label: ctx.networkName(iri), sub: 'Network', count });
  for (const kind of KINDS) {
    const w = STATUS_WORDS[kind];
    if (w) out.push({ type: 'status', key: kind, label: w.label.charAt(0).toUpperCase() + w.label.slice(1), sub: 'Status', count: null, phrase: w.phrase });
  }
  return out;
}

export function placeFields(p) {
  if (p.type === 'country') return [[p.label, 1], ...p.names.map((n) => [n, 0.95]), [p.key, 1]];
  if (p.type === 'city') return [[p.label, 1], [p.sub, 0.35]];
  if (p.type === 'network') return [[p.label, 1], [String(p.key).split('/').pop(), 0.8]];
  return [[p.label, 0.9], [p.phrase || '', 0.7]];
}
export function placeIndex(places) { return createIndex(places, placeFields, { partMinWeight: 0.9 }); }

// The best places for a query: a big place a little before a small one with the same match,
// a country or a city before a status word.
const TYPE_BONUS = { country: 0.06, city: 0.02, network: 0.04, status: -0.08 };
export function searchPlaces(places, index, query, limit = 6) {
  const scores = index.search(query);
  if (!scores) return [];
  const out = [];
  for (let i = 0; i < places.length; i++) {
    if (!(scores[i] > 0)) continue;
    const p = places[i];
    const size = p.count ? Math.min(0.08, 0.025 * Math.log10(p.count + 1)) : 0;
    out.push({ place: p, score: scores[i] + (TYPE_BONUS[p.type] || 0) + size });
  }
  out.sort((a, b) => b.score - a.score);
  // Only the places near the best: "gent" is Gent and Genthod, not Argentina.
  const floor = out.length ? Math.max(0.45, out[0].score - 0.35) : 0;
  return out.filter((r) => r.score >= floor).slice(0, limit);
}
