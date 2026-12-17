// Find: the filter chips, the results list, the search box, and opening a network.
import { $, el } from './dom.js';
import { countryLabel, statusLabel } from './labels.js';
import {
  state, IS_EMBED, markerOf, unique, isNetwork, isFindActive, networkName, networkByUri,
  networkAreaLine, filteredSpaces, filteredSpacesExcluding, clearFilters,
} from './state.js';
import { map, refreshSpacesLayer, debouncedFit, fitToMatches, cancelFit, flyToOverview } from './map.js';
import { setDrawer } from './drawers.js';
import { showDetail, selectSpace } from './detail.js';
import { renderPresetPreview } from './embed.js';

export function updateCounts(visible = filteredSpaces()) {
  if (IS_EMBED) return; // all targets are hidden chrome in embed mode
  const total = state.spaces.length;
  $('#results-count').textContent = String(visible.length);
  $('#drawer-count').textContent = `${visible.length} / ${total}`;
  renderResultsList(visible);
  renderPresetPreview();
}

// ───────────────────────────── filter chips
// Each group's counts come from the spaces that pass every other group (filteredSpacesExcluding).
export function buildFilterChips() {
  const networks = unique(state.spaces.flatMap((s) => s.network_memberships || []))
    .map((n) => [n, networkName(n)]);
  const countries = unique(state.spaces.map((s) => s.country_code)).filter(Boolean);
  // Matches computeMarker's collapsed label. Real fix (orthogonal health/freshness
  // vs open/shut axes) is deferred → Epic 5. See deferred-work.md.
  const statuses = ['seeded', 'confirmed', 'open', 'shut', 'broken', 'aging', 'zombie', 'dead'];
  const specialties = unique(state.spaces.flatMap((s) => s.specialties)).sort();
  const active = isFindActive();

  renderChips('#chips-network', networks, state.filters.networks, {}, filteredSpacesExcluding('networks'), active);
  renderChips('#chips-country', countries.map((c) => [c, countryLabel(c)]), state.filters.countries, {}, filteredSpacesExcluding('countries'), active);
  renderChips('#chips-status', statuses.map((s) => [s, statusLabel(s)]), state.filters.statuses, { swatch: true }, filteredSpacesExcluding('statuses'), active);
  renderChips('#chips-spec', specialties, state.filters.specialties, {}, filteredSpacesExcluding('specialties'), active);
}

export function renderChips(selector, values, set, opts = {}, base = null, hideZero = false) {
  const host = $(selector);
  host.innerHTML = '';
  const countBase = base || state.spaces;
  // Pre-compute match counts
  const counts = new Map();
  for (const v of values) {
    const [val] = Array.isArray(v) ? v : [v, v];
    let count = 0;
    for (const s of countBase) {
      if (chipMatches(selector, s, val)) count++;
    }
    counts.set(val, count);
  }
  for (const v of values) {
    const [val, label] = Array.isArray(v) ? v : [v, v];
    const count = counts.get(val) || 0;
    if (hideZero && count === 0 && !set.has(val)) continue;
    const btn = el('button', { class: 'chip', 'aria-pressed': set.has(val) ? 'true' : 'false', type: 'button' }, [
      opts.swatch ? el('span', { class: `pin-swatch ${val}` }) : null,
      selector === '#chips-network' ? label : label.replace(/-/g, ' '),
      el('span', { class: 'count' }, [String(count)])
    ]);
    btn.addEventListener('click', () => {
      // A network chip turned on opens its network (M1): members in view, its card. Off: the filter only.
      if (selector === '#chips-network' && !set.has(val)) { openNetwork(val, { additive: true }); return; }
      if (set.has(val)) set.delete(val); else set.add(val);
      btn.setAttribute('aria-pressed', set.has(val) ? 'true' : 'false');
      buildFilterChips();
      refreshSpacesLayer();
      debouncedFit(filteredSpaces());
    });
    host.appendChild(btn);
  }
}

export function chipMatches(selector, s, val) {
  if (selector === '#chips-network') return (s.network_memberships || []).includes(val);
  if (selector === '#chips-country') return s.country_code === val;
  if (selector === '#chips-status') return markerOf(s) === val;
  if (selector === '#chips-spec') return (s.specialties || []).includes(val);
  return false;
}

// A network chip, badge or row: (a) its members as the filter, (b) them in view, (c) its card.
// `additive`: a chip in Find adds to the networks already chosen; a badge or a row shows that one network.
export function openNetwork(iri, opts = {}) {
  if (!opts.additive) {
    state.filters.networks.clear();
    state.search = '';
    const si = $('#search-input');
    if (si) si.value = '';
  }
  state.filters.networks.add(iri);
  buildFilterChips();
  refreshSpacesLayer();
  cancelFit();
  const n = networkByUri(iri);
  const inView = filteredSpaces().filter((x) => !isNetwork(x));
  if (inView.length) fitToMatches(inView);
  else if (n && n.coordinates && map) map.flyTo({ center: [n.coordinates.lon, n.coordinates.lat], zoom: 6, speed: 1.2 });
  if (n) showDetail(n.id);
  else setDrawer('find'); // a network only its members name: the filtered list is what there is to see
}

// ───────────────────────────── results list
export function renderResultsList(visible) {
  const host = $('#results-list');
  host.innerHTML = '';
  if (!visible.length) {
    const resetBtn = el('button', { class: 'btn', style: { marginTop: '8px' }, type: 'button' }, ['Reset']);
    resetBtn.addEventListener('click', () => $('#btn-reset-filters').click());
    host.appendChild(el('div', { style: { padding: '24px 14px', color: 'var(--muted)', fontSize: '13px' } }, [
      'No spaces match — try widening your Find',
      el('br'),
      resetBtn,
    ]));
    return;
  }
  for (const s of visible.slice(0, 200)) {
    const kind = markerOf(s);
    const locationParts = [s.city, countryLabel(s.country_code)].filter(Boolean);
    const net = isNetwork(s);
    const locationStr = net ? networkAreaLine(s) : locationParts.join(', ');
    const networkStr = (s.network_memberships || []).length ? ' · ' + s.network_memberships.map((n) => networkName(n)).join(' · ') : '';
    const item = el('button', { class: 'result', 'data-sid': s.id, 'aria-current': state.selectedId === s.id ? 'true' : 'false', type: 'button' }, [
      // A network has no pin, so no pin's dot: its own mark (M1).
      net ? el('span', { class: 'network-mark', style: { marginTop: '2px' }, 'aria-hidden': 'true' })
        : el('span', { class: `pin-swatch ${kind}`, style: { marginTop: '2px' } }),
      el('div', { style: { flex: 1, minWidth: 0 } }, [
        el('div', { class: 'name' }, [s.name]),
        el('div', { class: 'meta' }, [locationStr + networkStr]),
        el('div', { class: 'tags' }, (s.specialties || []).slice(0, 4).map((sp) => el('span', { class: 'tag' }, [sp]))),
      ]),
      el('span', { class: `status-label ${net ? '' : kind}`, style: { alignSelf: 'flex-start' } }, [net ? 'network' : statusLabel(kind)])
    ]);
    host.appendChild(item);
  }
}

// The results list's clicks, the search box and Reset.
export function wireFind() {
  // Delegated result selection — uses pointerdown (not click) because the scroll container
  // causes slight movement on touchpad taps which suppresses the browser's click event.
  // preventDefault only fires on pointerup after no meaningful move, so touch-scroll still works.
  let _pdTarget = null, _pdX = 0, _pdY = 0;
  $('#results-list').addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType !== 'touch') return;
    const btn = e.target.closest('.result[data-sid]');
    if (!btn) return;
    _pdTarget = btn; _pdX = e.clientX; _pdY = e.clientY;
  });
  $('#results-list').addEventListener('pointerup', (e) => {
    if (!_pdTarget) return;
    const dx = Math.abs(e.clientX - _pdX), dy = Math.abs(e.clientY - _pdY);
    const btn = _pdTarget;
    _pdTarget = null;
    if (dx > 8 || dy > 8) return; // scroll gesture — ignore
    e.preventDefault();
    selectSpace(btn.dataset.sid, { fly: true, fromFind: true });
  });
  $('#results-list').addEventListener('pointercancel', () => { _pdTarget = null; });
  // Keyboard (Enter/Space on a focused row): a click with no pointer behind it (detail 0), so a
  // pointer's tap is never handled twice.
  $('#results-list').addEventListener('click', (e) => {
    if (e.detail !== 0) return;
    const btn = e.target.closest('.result[data-sid]');
    if (btn) selectSpace(btn.dataset.sid, { fly: true, fromFind: true });
  });

  // Search
  const si = $('#search-input');
  // Debounced: a burst of keystrokes filters the 3,000+ spaces once, not once per key.
  let _searchTimer = null;
  const runSearch = () => {
    clearTimeout(_searchTimer);
    state.search = si.value;
    buildFilterChips();
    const visible = refreshSpacesLayer() || filteredSpaces();
    debouncedFit(visible);
  };
  si.addEventListener('input', () => {
    clearTimeout(_searchTimer);
    _searchTimer = setTimeout(runSearch, 120);
  });

  $('#btn-reset-filters').addEventListener('click', () => {
    clearFilters();
    state.search = '';
    $('#search-input').value = '';
    runSearch(); // at once, not debounced: Reset is one deliberate action
    flyToOverview();
  });
}
