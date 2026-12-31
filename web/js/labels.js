// The words and names the map shows: status words, country and area names.
// Pure: no state, no DOM. Each state has one name everywhere (chips, list, badges, legend, cards).
import { silentFor } from './freshness.js';

// The marker states, in the order the colour tables list them.
export const KINDS = ['seeded', 'confirmed', 'open', 'shut', 'aging', 'zombie', 'dead', 'broken'];

// The one table of status words. `label` is the short form (chips, list, badges, legend),
// `phrase` the sentence on a card's status bar. Each state has one name everywhere.
// `aging`, `zombie` and `dead` only mean that the details have not changed for a long time (6 months, 1 year and 2 years,
// config.yaml's operational_state): the data cannot say a space closed or went quiet, so the words do not either
// (Jason, 2026-12-23). The labels name the default delays: change them with the thresholds (labels.test.js checks).
export const STATUS_WORDS = {
  seeded:    { label: 'unclaimed',   phrase: 'Unclaimed' },
  confirmed: { label: 'claimed',     phrase: 'Claimed' },
  open:      { label: 'open now',    phrase: 'Reports open now' },
  shut:      { label: 'closed now',  phrase: 'Reports closed now' },
  aging:     { label: 'unchanged 6+ months', phrase: 'Details unchanged for over 6 months' },
  zombie:    { label: 'unchanged 1+ year', phrase: 'Details unchanged for over a year' },
  dead:      { label: 'unchanged 2+ years', phrase: 'Details unchanged for over 2 years' },
  broken:    { label: 'unreachable', phrase: 'Endpoint issue' },
};
// The age comes before "unreachable" in the marker (freshness.js computeMarker). But when the map cannot read the file
// now, it cannot know that nothing changed: the words say so instead (Nicolas's review, 2026-12-30).
const AGED = new Set(['aging', 'zombie', 'dead']);
export function agedUnread(kind, s) { return AGED.has(kind) && !!s && s.last_fetch_status === 'unreachable'; }
// Without `s`, the name of the state itself (filters, legend); with it, what is true of this space.
export function statusLabel(kind, s) {
  if (agedUnread(kind, s)) return STATUS_WORDS.broken.label;
  return (STATUS_WORDS[kind] && STATUS_WORDS[kind].label) || kind;
}
// The card's sentence. `dead` says how long, from the threshold that applies to this space.
export function statusPhrase(kind, s, thresholds) {
  if (agedUnread(kind, s)) return 'Details could not be read';
  if (kind === 'dead') return `Details unchanged for ${silentFor(s, thresholds)}`;
  return (STATUS_WORDS[kind] && STATUS_WORDS[kind].phrase) || kind;
}
// The notice under an old card, a space's or a network's; null for the other states.
export function agedNotice(kind, s, thresholds) {
  if (agedUnread(kind, s)) return "These details could not be read: the map can't reach the file they come from. They may be out of date.";
  if (kind === 'aging') return 'These details have not changed for over 6 months. Some may be out of date.';
  if (kind === 'zombie') return 'These details have not changed for over a year. They may be out of date.';
  if (kind === 'dead') {
    const gone = s && s.kind === 'network' ? 'The network may have stopped: check its website.' : 'The space may have moved or closed: check its website before you visit.';
    return `These details have not changed for ${silentFor(s, thresholds)}. ${gone}`;
  }
  return null;
}

// The badge class of each state on a card or an embed popup; the others use the plain tag look.
export const BADGE_CLASS = { open: 'sp-badge-open', shut: 'sp-badge-shut', confirmed: 'sp-badge-confirmed', broken: 'sp-badge-broken', seeded: 'sp-badge-seeded' };
export function badgeClass(kind) { return BADGE_CLASS[kind] || 'sp-badge-tag'; }

// NFR-A4: colour must not be the sole differentiator. Short glyphs render in Noto Sans.
export const KIND_GLYPH = { broken: '×', aging: '!', zombie: '…', dead: '+' };

// "Listed from VOW, not yet registered": who put a space on the map when the space did not register itself.
// `names` are display names ("FabNet", "VOW"); with none the sentence still says what is true.
// `slugs` are the same lists as provenance gives them (listed_by). A space the SpaceAPI directory lists
// already keeps its details live through its own SpaceAPI file, so "not yet registered" would be wrong:
// for it the card says who listed it and offers a Solid pod instead.
export const SPACEAPI_SLUG = 'spaceapi';
export function listedViaSpaceApi(slugs) { return (slugs || []).includes(SPACEAPI_SLUG); }
export function listedByPhrase(names, slugs) {
  const list = (names || []).filter(Boolean);
  const suffix = listedViaSpaceApi(slugs) ? '' : ', not yet registered';
  if (!list.length) return suffix ? 'Listed' + suffix : 'Listed';
  const who = list.length === 1 ? list[0] : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
  return `Listed from ${who}${suffix}`;
}
// The invitation under it.
export const REGISTER_INVITE = 'Is this your space? Register it to keep its details live on the map.';
export const REGISTER_INVITE_SPACEAPI = 'Register this space with a Solid pod.';
export function registerInvite(slugs) { return listedViaSpaceApi(slugs) ? REGISTER_INVITE_SPACEAPI : REGISTER_INVITE; }
// Where "Register this space →" goes: home's onboarding, in the same tab, with the space's id so home
// can prefill its form.
export const HOME_URL = 'https://home.mapsofmaking.org/';
export function registerHref(id) { return id ? HOME_URL + '?space=' + encodeURIComponent(id) : HOME_URL; }
// Where "Request to join →" goes: the backoffice, with the address of the network's public collective
// description. ":" and "/" stay readable, as in the backoffice's own invitation links; the rest is encoded.
// null (no button) unless the address is a full https one: it comes from the data file.
export const BACKOFFICE_URL = 'https://backoffice.mapsofmaking.org/';
export const JOIN_LABEL = 'Request to join →';
export const JOIN_NOTE = 'You can create an account on the way. The network answers your request.';
export function joinHref(address) {
  if (typeof address !== 'string' || !/^https:\/\//i.test(address)) return null;
  try { new URL(address); } catch (e) { return null; }
  return BACKOFFICE_URL + '?collective=' + encodeURIComponent(address).replace(/%3A/g, ':').replace(/%2F/g, '/');
}
// A seeded space the SpaceAPI directory no longer lists (directory_left_at, an ISO date).
export function leftDirectoryPhrase(iso, locale) {
  const d = new Date(iso);
  if (isNaN(d)) return 'No longer in the SpaceAPI directory.';
  return 'No longer in the SpaceAPI directory since ' + d.toLocaleDateString(locale || undefined, { dateStyle: 'medium' }) + '; it may have closed.';
}

// The two dates a card shows, and the only ones:
//   "File modified on …"  when the space's own file last changed, as its server says (source_modified_at);
//   "Checked on …"        when the map last managed to read it (observed_at).
// Many servers give no modification date: the first line is then left out. updated_at is no stand-in: it is
// when the map first read the file or noticed a change, so it would date a years-old file to last month.
export function cardDates(s, locale) {
  const lines = [];
  const add = (label, iso, style) => {
    const d = new Date(iso || NaN);
    if (!isNaN(d)) lines.push(`${label} ${d.toLocaleString(locale || undefined, style)}`);
  };
  add('File modified on', s && s.source_modified_at, { dateStyle: 'medium' });
  add('Checked on', s && s.observed_at, { dateStyle: 'medium', timeStyle: 'short' });
  return lines;
}

export const COUNTRY_LABELS = {
  FR: '🇫🇷 France', DE: '🇩🇪 Germany', BE: '🇧🇪 Belgium', NL: '🇳🇱 Netherlands',
  CH: '🇨🇭 Switzerland', AT: '🇦🇹 Austria', LU: '🇱🇺 Luxembourg',
  GB: '🇬🇧 United Kingdom', IT: '🇮🇹 Italy', ES: '🇪🇸 Spain',
  CZ: '🇨🇿 Czechia', PL: '🇵🇱 Poland', SI: '🇸🇮 Slovenia', RS: '🇷🇸 Serbia',
  DK: '🇩🇰 Denmark', SE: '🇸🇪 Sweden', NO: '🇳🇴 Norway', FI: '🇫🇮 Finland',
  // A place at sea, outside any country (2026-11-20): UN/LOCODE's code, in ISO 3166's user-assigned range.
  XZ: '🌊 International waters',
  'sol-3': '🌍 Sol-3', // the canary's code before XZ: kept for a snapshot that still says it
};
export function countryLabel(c) { return COUNTRY_LABELS[c] || c; }

// A network (2026-11-19) serves areas, each {code, name} (an ISO 3166 code and the name its file
// gives), rather than sitting at an address. No name (a file of the first shape, a bare code):
// a country by the browser's own English name for it, Belgium's regions from the list below,
// any other code as itself.
export const AREA_NAMES = { 'BE-VLG': 'Flanders', 'BE-WAL': 'Wallonia', 'BE-BRU': 'Brussels' };
let regionNames = null;
try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { regionNames = null; }
export function areaLabel(area) {
  const code = typeof area === 'string' ? area : (area && area.code) || '';
  const name = typeof area === 'string' ? '' : (area && area.name) || '';
  if (name) return name;
  if (code.length === 2 && regionNames) {
    try {
      const label = regionNames.of(code);
      return label && label !== 'Unknown Region' ? label : code;
    } catch (e) { return code; }
  }
  return AREA_NAMES[code] || code;
}

// The two spaces Maps of Making runs itself, on the public map: their card says so first, so nobody
// takes them for a workshop to visit. Any other space: null.
const OWN_SPACES = {
  'mother-sands': { title: 'Test space', text: "Mother Sands is the map's canary: we break it on purpose to check that the map notices. Not a real workshop." },
  'mother-sand': { title: 'Demo space', text: 'Mother Sand is run by Maps of Making, to show and try the tools. Not a workshop you can visit.' },
};
export function ownSpaceLabel(id) { return Object.hasOwn(OWN_SPACES, id) ? OWN_SPACES[id] : null; }
