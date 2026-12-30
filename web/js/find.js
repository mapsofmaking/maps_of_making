// Find: one search bar over the spaces, places (cities, countries), networks and capabilities;
// the person's favourites first; the results straight below, drawn as they scroll.
//
//   Places mode        the box finds spaces, cities, countries, networks and states. Picking a
//                      place, a network or a state makes it a filter token; picking a space opens
//                      its card. Typing also narrows the map to the spaces the words find.
//   Capabilities mode  a grid of what can be made (3D printing, laser cutting, wood…), combined
//                      with the places chosen or the map's view. "#laser" in Places mode jumps
//                      to a capability too.
//   Results            with no words: the spaces in the map's view, nearest to its centre first,
//                      so map and list agree. With words: every match, best first.
//   Keyboard           / or Ctrl+K opens, arrows move, Enter picks, Shift+Enter stars,
//                      Esc clears the words, then the filters, then closes.
//   Phone              a bottom sheet with three heights (peek, half, full) that stays above the
//                      on-screen keyboard.
import { $, el } from './dom.js';
import { statusLabel } from './labels.js';
import {
  state, IS_EMBED, markerOf, isNetwork, isFindActive, networkName, networkByUri, filteredSpaces, clearFilters,
} from './state.js';
import { map, refreshSpacesLayer, debouncedFit, fitToMatches, cancelFit, flyToOverview } from './map.js';
import { setDrawer, closeDrawer, isDrawerOpen, isDesktop } from './drawers.js';
import { showDetail, selectSpace } from './detail.js';
import { renderPresetPreview } from './embed.js';
import { textQuery, searchScorer, orderResults, km, FILTER_GROUPS } from './filter.js';
import { fold } from './fuzzy.js';
import { legendRowOn, toggleLegendRow } from './legend.js';
import { allConcepts, conceptLabel, capabilitiesOf, searchCapabilities, setConcepts } from './capabilities.js';
import { buildPlaces, placeIndex, searchPlaces, countryName } from './places.js';
import { capabilityIcon, uiIcon } from './icons.js';
import { favourites, isFavourite, toggleFavourite, onFavouritesChange, loadFavourites } from './favourites.js';

const ROW_H = 60;          // a result row's height: rows are drawn as they scroll, so all are one height
const OVERSCAN = 6;        // rows drawn above and below the visible ones
const PLACE_LIMIT = 5;     // places suggested above the spaces
const fmt = (n) => Number(n).toLocaleString('en');
const PLACEHOLDER = {
  places: 'Spaces, cities, countries, networks',
  caps: 'Laser, wood, 3D printing…',
};

const ui = {
  mode: 'places',          // 'places' | 'caps'
  query: '',               // what the box says
  visible: [],             // the spaces the map draws (refreshSpacesLayer)
  rows: [],                // the spaces in the list, in order
  favs: [],                // favourites shown (resolved to what they point at)
  sugg: [],                // places, capabilities or a combination suggested for the words
  active: -1,              // the item the arrows are on: favourites, then suggestions, then rows
  drawn: '',               // the rows' window last drawn ("first:last")
  holdList: false,         // a result was picked: the camera's move does not re-sort the list
  sheet: 'half',           // phone: 'peek' | 'half' | 'full'
  open: false,
};

// ───────────────────────────── data the view derives once per loaded file
let _dataFor = null, _places = [], _placeIdx = null, _placeByKey = new Map(), _capTotals = new Map();
function syncData() {
  if (_dataFor === state.spaces) return;
  _dataFor = state.spaces;
  setConcepts(state.capabilityConcepts);
  _places = buildPlaces(state.spaces, { networkName, isNetwork });
  _placeIdx = placeIndex(_places);
  _placeByKey = new Map(_places.map((p) => [p.type + ':' + p.key, p]));
  _capTotals = new Map();
  for (const s of state.spaces) {
    if (isNetwork(s)) continue;
    for (const c of capabilitiesOf(s)) _capTotals.set(c, (_capTotals.get(c) || 0) + 1);
  }
}

// ───────────────────────────── small DOM helpers
const icon = (html, cls = 'ico-box') => {
  const span = el('span', { class: cls, 'aria-hidden': 'true' });
  span.innerHTML = html; // our own glyphs (icons.js), never data
  return span;
};
function starButton(type, key, label) {
  const on = isFavourite(type, key);
  const b = el('button', {
    class: 'star', type: 'button', tabindex: '-1', 'data-fav-type': type, 'data-fav-key': key, 'data-fav-label': label,
    'aria-pressed': on ? 'true' : 'false',
    'aria-label': on ? 'Remove ' + label + ' from favourites' : 'Keep ' + label + ' in favourites',
    title: on ? 'Remove from favourites' : 'Keep in favourites',
  });
  b.innerHTML = uiIcon('star', { size: 16, filled: on });
  return b;
}
function placeIcon(type) { return uiIcon(type === 'country' ? 'country' : type === 'city' ? 'city' : type === 'network' ? 'network' : 'status', { size: 16 }); }
const TYPE_WORD = { country: 'Country', city: 'City', network: 'Network', status: 'Status', capability: 'Capability', space: 'Space' };

// ───────────────────────────── counts (kept: the map calls it after each refresh)
export function updateCounts(visible = filteredSpaces()) {
  if (IS_EMBED) return; // all targets are hidden chrome in embed mode
  ui.visible = visible;
  syncLegend();
  const places = visible.filter((s) => !isNetwork(s)).length;
  const total = state.spaces.filter((s) => !isNetwork(s)).length;
  $('#results-count').textContent = fmt(places);
  $('#drawer-count').textContent = isFindActive() ? fmt(places) + ' of ' + fmt(total) : fmt(total) + ' spaces';
  const clear = $('#btn-reset-filters');
  if (clear) clear.hidden = !isFindActive() && !ui.query;
  if (ui.open) {
    renderTokens();
    if (ui.mode === 'caps') renderSuggest();
    renderList();
  }
  renderPresetPreview();
}

// ───────────────────────────── the legend: a filter by activity (js/legend.js)
// Its rows write Find's statuses, so the count, the tokens, presets and embeds follow them; a status
// chosen in Find or by ?status= shows on the legend too (syncLegend runs with every count).
function syncLegend() {
  for (const b of document.querySelectorAll('.legend [data-legend-row]')) {
    const on = legendRowOn(state.filters.statuses, b.dataset.legendRow);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.title = on ? 'Hide these on the map' : 'Show these on the map';
  }
}
export function wireLegend() {
  for (const b of document.querySelectorAll('.legend [data-legend-row]')) {
    b.addEventListener('click', () => {
      const next = toggleLegendRow(state.filters.statuses, b.dataset.legendRow);
      state.filters.statuses.clear();
      for (const k of next) state.filters.statuses.add(k);
      afterFilterChange({ fit: false });
    });
  }
  syncLegend();
}

// The tokens, favourites and suggestions again (a filter changed outside Find: a preset, a
// network badge, Add your space). The name stays for its callers.
export function buildFilterChips() {
  if (IS_EMBED || !ui.open) return;
  syncData();
  renderTokens();
  renderFavs();
  renderSuggest();
}

// ───────────────────────────── tokens: the filters in force, each removable
function tokenLabel(group, value) {
  if (group === 'networks') return { label: networkName(value), ico: uiIcon('network', { size: 13 }) };
  if (group === 'countries') return { label: countryName(value), ico: uiIcon('country', { size: 13 }) };
  if (group === 'cities') {
    const p = _placeByKey.get('city:' + value);
    return { label: p ? p.label : String(value).split('|').pop(), ico: uiIcon('city', { size: 13 }) };
  }
  if (group === 'statuses') { const w = statusLabel(value); return { label: w.charAt(0).toUpperCase() + w.slice(1), ico: '' }; }
  if (group === 'capabilities') return { label: conceptLabel(value), ico: capabilityIcon(value, { size: 13 }) };
  return { label: String(value).replace(/-/g, ' '), ico: '' };
}
function renderTokens() {
  const host = $('#find-tokens');
  if (!host) return;
  const chips = [];
  for (const g of FILTER_GROUPS) {
    const set = state.filters[g];
    if (!set) continue;
    for (const v of set) {
      const { label, ico } = tokenLabel(g, v);
      const b = el('button', { class: 'token', type: 'button', 'data-group': g, 'data-value': v, 'aria-label': 'Remove filter ' + label, title: 'Remove' }, [
        ico ? icon(ico, 'token-ico') : (g === 'statuses' ? el('span', { class: 'pin-swatch ' + v + ' token-swatch' }) : null),
        el('span', { class: 'token-label' }, [label]),
        icon(uiIcon('close', { size: 12 }), 'token-x'),
      ]);
      chips.push(b);
    }
  }
  host.replaceChildren(...chips);
  host.hidden = !chips.length;
}
function removeToken(group, value) {
  const set = state.filters[group];
  if (!set) return;
  set.delete(value);
  afterFilterChange({ fit: false });
}

// ───────────────────────────── favourites
function resolveFav(f) {
  if (f.type === 'space' || f.type === 'network') {
    const s = f.type === 'space' ? state.spaces.find((x) => x.id === f.key) : (networkByUri(f.key) || null);
    if (f.type === 'space') return s ? { ...f, label: s.name || f.label, ref: s } : null;
    return _placeByKey.get('network:' + f.key) || s ? { ...f, label: networkName(f.key) } : null;
  }
  if (f.type === 'country' || f.type === 'city') {
    const p = _placeByKey.get(f.type + ':' + f.key);
    return p ? { ...f, label: p.label } : null;
  }
  if (f.type === 'capability') return allConcepts()[f.key] ? { ...f, label: conceptLabel(f.key) } : null;
  return null;
}
function renderFavs() {
  const host = $('#find-favs');
  if (!host) return;
  if (ui.query) { ui.favs = []; host.replaceChildren(); host.hidden = true; return; }
  ui.favs = favourites().map(resolveFav).filter(Boolean);
  host.hidden = false;
  if (!ui.favs.length) {
    if (ui.mode !== 'places') { host.replaceChildren(); host.hidden = true; return; }
    host.replaceChildren(el('div', { class: 'find-hint' }, [
      icon(uiIcon('star', { size: 13 }), 'hint-ico'),
      el('span', {}, ['Star a space, a place or a network to keep it here.']),
    ]));
    return;
  }
  const chips = ui.favs.map((f, i) => {
    const glyph = f.type === 'capability' ? capabilityIcon(f.key, { size: 14 }) : f.type === 'space' ? uiIcon('star', { size: 13, filled: true }) : placeIcon(f.type);
    return el('div', { class: 'fav', role: 'option', id: 'ff-' + i, 'data-item': String(i), 'aria-selected': 'false', title: TYPE_WORD[f.type] }, [
      icon(glyph, 'fav-ico'), el('span', { class: 'fav-label' }, [f.label]),
    ]);
  });
  host.replaceChildren(el('div', { class: 'find-label' }, ['Favourites']), el('div', { class: 'fav-row' }, chips));
}

// ───────────────────────────── suggestions: places, capabilities, a combination
const NEAR = /^(.+?)\s+(?:near|around|in|at|bei|nahe|nahe bei|in der nähe von|près de|pres de|autour de|à|bij|nabij|in de buurt van)\s+(.+)$/i;
function comboFor(q) {
  const m = q.match(NEAR);
  if (!m) return null;
  const cap = searchCapabilities(m[1], 1)[0];
  const place = searchPlaces(_places, _placeIdx, m[2], 1)[0];
  if (!cap || cap.score < 0.7 || !place || place.score < 0.7 || place.place.type === 'status') return null;
  return { kind: 'combo', cap: cap.id, place: place.place, words: m[1] + ' ' + m[2] };
}
// What can be made here: the spaces that pass the filters AND are on screen, like the results list,
// so zooming and panning change the counts. With words in the box the list is every match wherever
// it is, and so are the counts.
function capScope() {
  const places = ui.visible.filter((s) => !isNetwork(s));
  if (searchScorer(state.spaces, state.search, networkName)) return places;
  return places.filter(inViewTest());
}
function capCounts(scope) {
  const counts = new Map();
  for (const s of scope) for (const c of capabilitiesOf(s)) counts.set(c, (counts.get(c) || 0) + 1);
  return counts;
}
function renderSuggest() {
  const host = $('#find-suggest');
  if (!host) return;
  const q = ui.query.trim();
  ui.sugg = [];
  const nodes = [];
  const base = ui.favs.length;
  if (ui.mode === 'caps') {
    const scope = capScope();
    const counts = capCounts(scope);
    const chosen = state.filters.capabilities || new Set();
    // What can be made here first (the map's view and the filters), then the rest, dimmed.
    let ids = [..._capTotals.keys()].sort((a, b) => (!!counts.get(b) - !!counts.get(a)) || (_capTotals.get(b) - _capTotals.get(a)));
    for (const c of chosen) if (!ids.includes(c)) ids.unshift(c);
    if (q) {
      const order = searchCapabilities(q).map((r) => r.id);
      ids = order.filter((id) => ids.includes(id) || chosen.has(id));
    }
    ui.sugg = ids.map((id) => ({ kind: 'cap', id }));
    const tiles = ids.map((id, i) => {
      const n = chosen.has(id) ? scope.length : (counts.get(id) || 0);
      return el('div', {
        class: 'cap-tile' + (n ? '' : ' is-empty'), role: 'option', id: 'fs-' + i, 'data-item': String(base + i),
        'aria-selected': chosen.has(id) ? 'true' : 'false',
        title: conceptLabel(id) + ': ' + fmt(n) + (n === 1 ? ' space' : ' spaces'),
      }, [
        icon(capabilityIcon(id, { size: 24 }), 'cap-ico'),
        el('span', { class: 'cap-label' }, [conceptLabel(id)]),
        el('span', { class: 'cap-count' }, [fmt(n)]),
        starButton('capability', id, conceptLabel(id)),
      ]);
    });
    nodes.push(el('div', { class: 'find-label' }, [q ? 'Capabilities matching “' + q + '”' : 'What can be made here']));
    nodes.push(tiles.length ? el('div', { class: 'cap-grid' }, tiles)
      : el('div', { class: 'find-empty' }, ['No capability by that name. Try laser, wood, 3D printing, textiles…']));
  } else if (q.startsWith('#')) {
    const caps = searchCapabilities(q.slice(1), 6);
    const list = (caps.length ? caps : [..._capTotals.keys()].slice(0, 6).map((id) => ({ id })));
    ui.sugg = list.map((r) => ({ kind: 'cap', id: r.id }));
    nodes.push(el('div', { class: 'find-label' }, ['Capabilities']));
    ui.sugg.forEach((s, i) => nodes.push(suggRow(i, base, capabilityIcon(s.id, { size: 18 }), conceptLabel(s.id),
      fmt(_capTotals.get(s.id) || 0) + ' spaces', 'Capability', starButton('capability', s.id, conceptLabel(s.id)))));
  } else if (fold(q).length >= 1) {
    const combo = comboFor(q);
    if (combo) ui.sugg.push(combo);
    for (const r of searchPlaces(_places, _placeIdx, q, PLACE_LIMIT)) ui.sugg.push({ kind: 'place', place: r.place });
    if (ui.sugg.length) nodes.push(el('div', { class: 'find-label' }, ['Places']));
    ui.sugg.forEach((s, i) => {
      if (s.kind === 'combo') {
        nodes.push(suggRow(i, base, capabilityIcon(s.cap, { size: 18 }), conceptLabel(s.cap) + ' near ' + s.place.label,
          s.place.sub && s.place.type === 'city' ? s.place.sub : TYPE_WORD[s.place.type], 'Both', null));
        return;
      }
      const p = s.place;
      const sub = p.type === 'city' ? p.sub : p.type === 'country' ? p.key : p.type === 'network' ? '' : p.phrase;
      const count = p.count != null ? fmt(p.count) + (p.count === 1 ? ' space' : ' spaces') : '';
      nodes.push(suggRow(i, base, placeIcon(p.type), p.label, [sub, count].filter(Boolean).join(' · '), TYPE_WORD[p.type],
        p.type === 'status' ? null : starButton(p.type, p.key, p.label), p.type === 'status' ? p.key : null));
    });
  }
  host.replaceChildren(...nodes);
  host.hidden = !nodes.length;
}
function suggRow(i, base, glyph, label, sub, type, star, swatch = null) {
  return el('div', { class: 'sugg', role: 'option', id: 'fs-' + i, 'data-item': String(base + i), 'aria-selected': 'false' }, [
    swatch ? el('span', { class: 'ico-box' }, [el('span', { class: 'pin-swatch ' + swatch })]) : icon(glyph),
    el('div', { class: 'sugg-main' }, [el('div', { class: 'sugg-label' }, [label]), sub ? el('div', { class: 'sugg-sub' }, [sub]) : null]),
    el('span', { class: 'sugg-type' }, [type]),
    star,
  ]);
}

// ───────────────────────────── the results list, drawn as it scrolls
function mapCentre() {
  try { const c = map.getCenter(); return { lat: c.lat, lon: c.lng }; } catch { return null; }
}
// One test for a whole list: the bounds are read once. Zoomed out on the globe a point can sit inside
// the bounds and still be behind the planet, so it does not count as in view.
const GLOBE_OCCLUSION_ZOOM = 6;
function inViewTest() {
  try {
    const b = map.getBounds();
    const globe = map.getZoom() < GLOBE_OCCLUSION_ZOOM && map.transform && typeof map.transform.isLocationOccluded === 'function';
    return (s) => {
      if (!s.coordinates) return false;
      const { lon, lat } = s.coordinates;
      if (!b.contains([lon, lat])) return false;
      if (!globe) return true;
      try { return !map.transform.isLocationOccluded(new maplibregl.LngLat(lon, lat)); } catch { return true; }
    };
  } catch { return () => true; }
}
export function renderResultsList(visible = ui.visible) { ui.visible = visible; renderList(); }
const WIDE_ZOOM = 4.5;
const LIVELY = { open: 0, shut: 1, confirmed: 2, aging: 3, broken: 4, seeded: 5, zombie: 6, dead: 7 };
function orderLively(spaces, distance) {
  const rank = new Map(spaces.map((s) => [s, LIVELY[markerOf(s)] ?? 8]));
  return orderResults(spaces, { distance }).sort((a, b) => rank.get(a) - rank.get(b)); // stable: nearest within a rank
}
function renderList() {
  const host = $('#results-list'), head = $('#find-list-head');
  if (!host) return;
  const places = ui.visible.filter((s) => !isNetwork(s));
  const centre = mapCentre();
  const distance = (s) => (centre ? km(s.coordinates, centre) : 0);
  const searchScore = searchScorer(state.spaces, state.search, networkName);
  let headText, empty = null;
  if (searchScore) {
    ui.rows = orderResults(places, { searchScore, distance });
    headText = ui.rows.length ? fmt(ui.rows.length) + (ui.rows.length === 1 ? ' space matches' : ' spaces match') + ', best first' : '';
  } else {
    const here = places.filter(inViewTest());
    // Zoomed out to a continent or the world, "nearest the centre" means nothing (the middle of
    // Africa): the most active come first (open now, claimed, unchanged for months…), nearest among equals.
    const wide = !map || map.getZoom() < WIDE_ZOOM;
    ui.rows = wide ? orderLively(here, distance) : orderResults(here, { distance });
    const how = wide ? 'most active first' : 'nearest first';
    headText = here.length === places.length
      ? fmt(here.length) + (here.length === 1 ? ' space' : ' spaces') + ' in view, ' + how
      : 'Showing ' + fmt(here.length) + ' of ' + fmt(places.length) + ', in view, ' + how;
    if (!here.length && places.length) {
      const show = el('button', { class: 'btn', type: 'button' }, ['Show ' + (places.length === 1 ? 'it' : 'all ' + fmt(places.length))]);
      show.addEventListener('click', () => { cancelFit(); fitToMatches(places, { force: true }); });
      empty = el('div', { class: 'find-empty' }, [el('div', {}, ['None in this part of the map.']), show]);
    }
  }
  if (!places.length) {
    const clear = el('button', { class: 'btn', type: 'button' }, ['Clear the search']);
    clear.addEventListener('click', () => clearAll());
    empty = el('div', { class: 'find-empty' }, [el('div', {}, ['No space matches. Fewer words, or one filter less?']), clear]);
    headText = '';
  }
  head.textContent = headText;
  head.hidden = !headText;
  host.style.height = ui.rows.length * ROW_H + 'px';
  ui.drawn = '';
  if (empty) { host.style.height = ''; host.replaceChildren(empty); ui.drawn = 'empty'; }
  else drawWindow();
  if (ui.active >= itemCount()) setActive(itemCount() ? 0 : -1, { scroll: false });
}
function drawWindow() {
  const host = $('#results-list'), scroller = $('#find-body');
  if (!host || !scroller || ui.drawn === 'empty') return;
  const top = scroller.scrollTop - host.offsetTop;
  const first = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
  const last = Math.min(ui.rows.length, Math.ceil((top + scroller.clientHeight) / ROW_H) + OVERSCAN);
  const key = first + ':' + last + ':' + ui.rows.length;
  if (key === ui.drawn) return;
  ui.drawn = key;
  const base = ui.favs.length + ui.sugg.length;
  const nodes = [];
  for (let i = first; i < last; i++) nodes.push(rowEl(ui.rows[i], i, base));
  host.replaceChildren(...nodes);
  markActive();
}
function rowEl(s, i, base) {
  const kind = markerOf(s);
  const where = [s.city, countryName(s.country_code)].filter(Boolean).join(', ');
  const nets = (s.network_memberships || []).map((n) => networkName(n));
  const meta = [where, nets.slice(0, 2).join(' · ')].filter(Boolean).join(' · ');
  const caps = capabilitiesOf(s).slice(0, 3);
  const capsBox = el('span', { class: 'r-caps', title: capabilitiesOf(s).map(conceptLabel).join(', ') });
  capsBox.innerHTML = caps.map((c) => capabilityIcon(c, { size: 14 })).join('');
  return el('div', {
    class: 'result', role: 'option', id: 'fr-' + i, 'data-sid': s.id, 'data-item': String(base + i),
    'aria-selected': 'false', 'aria-current': state.selectedId === s.id ? 'true' : 'false',
    'aria-setsize': String(ui.rows.length), 'aria-posinset': String(i + 1),
    style: { top: i * ROW_H + 'px' },
  }, [
    el('span', { class: 'pin-swatch ' + kind }),
    el('div', { class: 'r-main' }, [el('div', { class: 'name' }, [s.name || s.id]), el('div', { class: 'meta' }, [meta])]),
    el('div', { class: 'r-side' }, [el('span', { class: 'status-label ' + kind }, [statusLabel(kind, s)]), capsBox]),
    starButton('space', s.id, s.name || s.id),
  ]);
}

// ───────────────────────────── the items the arrows move through
function itemCount() { return ui.favs.length + ui.sugg.length + ui.rows.length; }
function itemAt(i) {
  if (i < 0) return null;
  if (i < ui.favs.length) return { kind: 'fav', fav: ui.favs[i] };
  i -= ui.favs.length;
  if (i < ui.sugg.length) return ui.sugg[i];
  i -= ui.sugg.length;
  return i < ui.rows.length ? { kind: 'space', s: ui.rows[i], row: i } : null;
}
function itemId(i) {
  if (i < ui.favs.length) return 'ff-' + i;
  if (i < ui.favs.length + ui.sugg.length) return 'fs-' + (i - ui.favs.length);
  return 'fr-' + (i - ui.favs.length - ui.sugg.length);
}
function markActive() {
  for (const n of document.querySelectorAll('#drawer-find .is-active')) n.classList.remove('is-active');
  const si = $('#search-input');
  if (ui.active < 0) { si.removeAttribute('aria-activedescendant'); return; }
  const node = document.getElementById(itemId(ui.active));
  if (node) { node.classList.add('is-active'); si.setAttribute('aria-activedescendant', node.id); }
  else si.removeAttribute('aria-activedescendant');
}
function setActive(i, { scroll = true } = {}) {
  ui.active = Math.max(-1, Math.min(i, itemCount() - 1));
  if (scroll && ui.active >= 0) {
    const it = itemAt(ui.active);
    const scroller = $('#find-body');
    if (it && it.kind === 'space') {
      const host = $('#results-list');
      const y = host.offsetTop + it.row * ROW_H;
      if (y < scroller.scrollTop + 40) scroller.scrollTop = Math.max(0, y - 40);
      else if (y + ROW_H > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = y + ROW_H - scroller.clientHeight;
      drawWindow();
    } else {
      const node = document.getElementById(itemId(ui.active));
      if (node) node.scrollIntoView({ block: 'nearest' });
    }
  }
  markActive();
}

// ───────────────────────────── picking
function pick(it, { star = false } = {}) {
  if (!it) return;
  if (star) {
    const f = it.kind === 'space' ? { type: 'space', key: it.s.id, label: it.s.name }
      : it.kind === 'place' && it.place.type !== 'status' ? { type: it.place.type, key: it.place.key, label: it.place.label }
      : it.kind === 'cap' ? { type: 'capability', key: it.id, label: conceptLabel(it.id) }
      : it.kind === 'fav' ? it.fav : null;
    if (f) toggleFavourite(f);
    return;
  }
  if (it.kind === 'fav') {
    const f = it.fav;
    if (f.type === 'space') return pick({ kind: 'space', s: f.ref });
    if (f.type === 'capability') return pick({ kind: 'cap', id: f.key, fromFav: true });
    const p = _placeByKey.get(f.type + ':' + f.key) || { type: f.type, key: f.key, label: f.label };
    return pick({ kind: 'place', place: p });
  }
  if (it.kind === 'space') {
    ui.holdList = true; // the card's camera move must not re-sort the list under the pointer
    selectSpace(it.s.id, { fly: true, fromFind: true });
    markCurrent();
    return;
  }
  if (it.kind === 'cap') {
    const set = state.filters.capabilities;
    if (set.has(it.id) && ui.mode === 'caps' && !it.fromFav) set.delete(it.id); else set.add(it.id);
    if (ui.mode === 'places') setQuery('', { silent: true });
    afterFilterChange({ fit: false });
    return;
  }
  if (it.kind === 'combo') {
    state.filters.capabilities.add(it.cap);
    addPlace(it.place);
    setQuery('', { silent: true });
    afterFilterChange({ fit: true });
    return;
  }
  if (it.kind === 'place') {
    const p = it.place;
    setQuery('', { silent: true });
    if (p.type === 'network') { openNetwork(p.key, { additive: true }); renderAll(); return; }
    addPlace(p);
    afterFilterChange({ fit: p.type !== 'status' });
  }
}
function addPlace(p) {
  if (p.type === 'country') state.filters.countries.add(p.key);
  else if (p.type === 'city') state.filters.cities.add(p.key);
  else if (p.type === 'network') state.filters.networks.add(p.key);
  else if (p.type === 'status') state.filters.statuses.add(p.key);
}
function afterFilterChange({ fit }) {
  renderTokens();
  const visible = refresh();
  if (fit) { cancelFit(); fitToMatches(visible); }
  renderAll();
}
function markCurrent() {
  for (const n of document.querySelectorAll('#results-list .result')) n.setAttribute('aria-current', n.dataset.sid === state.selectedId ? 'true' : 'false');
}

// ───────────────────────────── the box
// The map and the counts again; before the map's style is ready, the counts alone.
function refresh() {
  const drawn = refreshSpacesLayer();
  if (drawn) return drawn;
  const visible = filteredSpaces();
  updateCounts(visible);
  return visible;
}
let _searchTimer = null, _searchPending = false;
function setQuery(value, { silent = false } = {}) {
  const si = $('#search-input');
  if (si.value !== value) si.value = value;
  ui.query = value;
  const combo = ui.mode === 'places' && value.trim() && !value.trim().startsWith('#') ? (syncData(), comboFor(value.trim())) : null;
  state.search = ui.mode === 'places' ? (combo ? combo.words : value) : '';
  if (silent) return;
  renderFavs();
  renderSuggest();
  ui.active = value.trim() ? 0 : -1;
  markActive();
  clearTimeout(_searchTimer);
  _searchPending = true;
  _searchTimer = setTimeout(runSearch, 120); // a burst of keys filters the 3,000+ spaces once
}
// The camera frames the good matches, not every weak one: "gent" frames Gent, not also a
// space in Agrigento.
function strongest(visible) {
  const score = searchScorer(state.spaces, state.search, networkName);
  if (!score || visible.length < 2) return visible;
  let best = 0;
  for (const s of visible) best = Math.max(best, score(s));
  return visible.filter((s) => score(s) >= best - 0.25);
}
function runSearch() {
  clearTimeout(_searchTimer);
  _searchPending = false;
  const visible = refresh();
  if (textQuery(state.search) && isFindActive()) debouncedFit(strongest(visible));
  if (ui.query.trim() && ui.active < 0) setActive(0, { scroll: false });
}
function renderAll() {
  renderTokens();
  renderFavs();
  renderSuggest();
  renderList();
  markActive();
}
function clearAll() {
  clearFilters();
  setQuery('', { silent: true });
  afterFilterChange({ fit: false });
}
function setMode(mode) {
  if (mode === ui.mode) return;
  ui.mode = mode;
  for (const b of document.querySelectorAll('#drawer-find [data-mode]')) b.setAttribute('aria-selected', b.dataset.mode === mode ? 'true' : 'false');
  const si = $('#search-input');
  si.placeholder = PLACEHOLDER[mode];
  const hadWords = !!textQuery(state.search);
  setQuery('', { silent: true });
  ui.active = -1;
  if (hadWords) refresh();
  renderAll();
  $('#find-body').scrollTop = 0;
  if (isDesktop()) si.focus({ preventScroll: true });
}

// ───────────────────────────── a network: its members as the filter, in view, its card
// `additive`: Find adds it to the networks already chosen; a badge or a card shows that one network.
export function openNetwork(iri, opts = {}) {
  if (!opts.additive) {
    state.filters.networks.clear();
    state.search = '';
    ui.query = '';
    const si = $('#search-input');
    if (si) si.value = '';
  }
  state.filters.networks.add(iri);
  refreshSpacesLayer();
  cancelFit();
  const n = networkByUri(iri);
  const inView = filteredSpaces().filter((x) => !isNetwork(x));
  if (inView.length) fitToMatches(inView);
  else if (n && n.coordinates && map) map.flyTo({ center: [n.coordinates.lon, n.coordinates.lat], zoom: 6, speed: 1.2 });
  if (n) showDetail(n.id);
  else setDrawer('find'); // a network only its members name: the filtered list is what there is to see
  buildFilterChips();
}

// ───────────────────────────── keyboard (app.js passes every keydown here first)
function typingSomewhere() {
  const a = document.activeElement;
  return !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable);
}
export function openFind() {
  const si = $('#search-input');
  if (!isDrawerOpen('find')) setDrawer('find');
  si.focus({ preventScroll: true });
  si.select();
}
export function handleFindKeys(e) {
  if (IS_EMBED) return false;
  const k = e.key;
  if ((k === 'k' || k === 'K') && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) { e.preventDefault(); openFind(); return true; }
  if (k === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typingSomewhere()) { e.preventDefault(); openFind(); return true; }
  if (k === 'Escape' && isDrawerOpen('find') && (state.openDrawer === 'find' || document.activeElement === $('#search-input'))) {
    e.preventDefault();
    if (ui.query) { setQuery(''); return true; }
    if (isFindActive()) { clearAll(); return true; }
    closeDrawer('find');
    return true;
  }
  return false;
}
function onInputKey(e) {
  const n = itemCount();
  if (e.key === 'ArrowDown') { e.preventDefault(); if (n) setActive(ui.active + 1 >= n ? n - 1 : ui.active + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(ui.active <= 0 ? -1 : ui.active - 1); }
  else if (e.key === 'PageDown') { e.preventDefault(); if (n) setActive(Math.min(n - 1, Math.max(0, ui.active) + 8)); }
  else if (e.key === 'PageUp') { e.preventDefault(); setActive(Math.max(0, ui.active - 8)); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    if (_searchPending) runSearch(); // Enter right after typing: the list first catches up
    const i = ui.active >= 0 ? ui.active : (ui.query.trim() ? 0 : -1);
    pick(itemAt(i), { star: e.shiftKey });
  } else if (e.key === 'Backspace' && !e.target.value) {
    // An empty box: Backspace takes back the last filter, as in a tag field.
    const last = [...document.querySelectorAll('#find-tokens .token')].pop();
    if (last) { e.preventDefault(); removeToken(last.dataset.group, last.dataset.value); }
  }
}

// ───────────────────────────── phone: a bottom sheet (peek, half, full) above the keyboard
const SHEETS = ['peek', 'half', 'full'];
function sheetHeights() {
  const vv = window.visualViewport;
  const vh = vv ? vv.height : window.innerHeight;
  const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  const top = $('#drawer-find .find-top');
  const headH = $('#drawer-find .drawer-head').offsetHeight;
  const peek = Math.min(vh * 0.45, headH + (top ? top.offsetHeight : 90) + 2);
  return { peek: Math.round(peek), half: Math.round(Math.max(peek + 80, vh * 0.52)), full: Math.round(vh - 10), kb };
}
function applySheet() {
  const d = $('#drawer-find');
  if (!d) return;
  if (isDesktop()) {
    d.style.removeProperty('--sheet-h'); d.style.removeProperty('--kb'); delete d.dataset.sheet;
    return;
  }
  const h = sheetHeights();
  d.dataset.sheet = ui.sheet;
  d.style.setProperty('--sheet-h', h[ui.sheet] + 'px');
  d.style.setProperty('--kb', h.kb + 'px');
  requestAnimationFrame(drawWindow);
}
function setSheet(s) { ui.sheet = s; applySheet(); }
function wireSheet() {
  const d = $('#drawer-find');
  const handle = d.querySelector('.drawer-head');
  let start = null;
  handle.addEventListener('pointerdown', (e) => {
    if (isDesktop() || e.target.closest('button')) return;
    start = { y: e.clientY, h: d.getBoundingClientRect().height, moved: false, id: e.pointerId };
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dy = e.clientY - start.y;
    if (!start.moved && Math.abs(dy) < 6) return;
    start.moved = true;
    d.classList.add('dragging');
    d.style.setProperty('--sheet-h', Math.max(80, start.h - dy) + 'px');
  });
  const end = (e) => {
    if (!start) return;
    const s = start; start = null;
    d.classList.remove('dragging');
    try { handle.releasePointerCapture(s.id); } catch {}
    const h = sheetHeights();
    if (!s.moved) { setSheet(ui.sheet === 'full' ? 'half' : ui.sheet === 'half' ? 'full' : 'half'); return; }
    const now = s.h - (e.clientY - s.y);
    if (now < h.peek - 50) { setSheet('half'); closeDrawer('find'); return; } // pulled down past peek: away
    const dir = Math.sign(s.h - now);
    let best = SHEETS.reduce((a, b) => (Math.abs(h[b] - now) < Math.abs(h[a] - now) ? b : a), 'half');
    // a flick goes one step in its direction even when short
    const idx = SHEETS.indexOf(ui.sheet);
    if (best === ui.sheet && Math.abs(now - s.h) > 40) best = SHEETS[Math.max(0, Math.min(2, idx + dir))];
    setSheet(best);
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { if (ui.open) applySheet(); });
  window.addEventListener('resize', () => { if (ui.open) applySheet(); });
}

// ───────────────────────────── wiring
function onOpen() {
  ui.open = true;
  syncData();
  ui.query = $('#search-input').value;
  if (!isDesktop()) ui.sheet = ui.sheet === 'peek' ? 'half' : ui.sheet;
  applySheet();
  renderAll();
  // the space index is built when first needed: start it now, the first keystroke then is quick
  setTimeout(() => { searchScorer(state.spaces, 'warm', networkName); }, 50);
}
export function wireFind() {
  if (IS_EMBED) return;
  const si = $('#search-input');
  const drawer = $('#drawer-find');
  si.placeholder = PLACEHOLDER.places;
  const kbd = $('#find-kbd');
  if (kbd && /Mac|iPhone|iPad/.test(navigator.platform || '')) kbd.textContent = '⌘K';

  new MutationObserver(() => {
    const open = drawer.classList.contains('open');
    if (open && !ui.open) onOpen();
    else if (!open && ui.open) ui.open = false;
  }).observe(drawer, { attributes: true, attributeFilter: ['class'] });

  // On a phone, the box going to work means the results matter: the sheet goes full height.
  const toFull = () => { if (!isDesktop() && ui.open && ui.sheet !== 'full') setSheet('full'); };
  si.addEventListener('input', () => { toFull(); setQuery(si.value); });
  si.addEventListener('pointerdown', toFull);
  si.addEventListener('keydown', onInputKey);
  si.addEventListener('focus', toFull);
  si.setAttribute('aria-expanded', 'true');

  for (const b of drawer.querySelectorAll('[data-mode]')) b.addEventListener('click', () => setMode(b.dataset.mode));

  $('#find-tokens').addEventListener('click', (e) => {
    const t = e.target.closest('.token');
    if (t) { removeToken(t.dataset.group, t.dataset.value); si.focus({ preventScroll: true }); }
  });

  // Options: a click picks, a star keeps. Rows answer on pointerup after little movement, so a
  // touch scroll that starts on a row does not open it (a touchpad's slight drag still does).
  const options = $('#find-options');
  let down = null;
  options.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType !== 'touch') return;
    const opt = e.target.closest('[data-item]');
    down = opt ? { opt, x: e.clientX, y: e.clientY, star: e.target.closest('.star') } : null;
    if (opt && e.pointerType === 'mouse') e.preventDefault(); // keep the focus in the box
  });
  options.addEventListener('pointerup', (e) => {
    if (!down) return;
    const d = down; down = null;
    if (Math.abs(e.clientX - d.x) > 8 || Math.abs(e.clientY - d.y) > 8) return;
    const i = Number(d.opt.dataset.item);
    if (d.star) {
      const b = d.star;
      toggleFavourite({ type: b.dataset.favType, key: b.dataset.favKey, label: b.dataset.favLabel });
      return;
    }
    setActive(i, { scroll: false });
    pick(itemAt(i));
  });
  options.addEventListener('pointercancel', () => { down = null; });
  options.addEventListener('mousemove', (e) => {
    const opt = e.target.closest('[data-item]');
    if (opt && Number(opt.dataset.item) !== ui.active) { ui.active = Number(opt.dataset.item); markActive(); }
  });
  $('#find-body').addEventListener('scroll', drawWindow, { passive: true });

  onFavouritesChange(() => {
    if (!ui.open) return;
    const keepScroll = $('#find-body').scrollTop;
    renderFavs();
    renderSuggest();
    ui.drawn = '';
    drawWindow();
    $('#find-body').scrollTop = keepScroll;
  });
  loadFavourites();

  $('#btn-reset-filters').addEventListener('click', () => { clearAll(); flyToOverview(); });

  // The list follows the map: spaces in view, nearest first. Not after a result was picked (the
  // card's camera move), and not with words (the list is then every match, wherever it is).
  if (map) map.on('moveend', () => {
    if (ui.holdList) { ui.holdList = false; return; }
    if (!ui.open) return;
    if (!searchScorer(state.spaces, state.search, networkName)) renderList();
    if (ui.mode === 'caps') renderSuggest(); // the grid's counts follow the view too
  });
  wireSheet();
}
