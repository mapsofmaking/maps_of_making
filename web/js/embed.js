// Embeds: the popup an embedded map shows, the URL parameters a preset or an embed opens with,
// and the preset drawer's snippet (the iframe code and the share URL).
import { $, el } from './dom.js';
import { statusLabel, badgeClass } from './labels.js';
import { state, IS_EMBED, isNetwork, markerOf, filteredSpaces, networkAreaLine, networkBbox } from './state.js';
import { map, fitToMatches } from './map.js';
import { setDrawer } from './drawers.js';
import { selectSpace, networkBadge, spaceLogo } from './detail.js';
import { detailState, ensureDetail } from './data.js';
import { openNetwork } from './find.js';
import { embedBboxUseful } from './globe.js';

// Lightweight popup for embedded maps — no full detail drawer, just identity + a way out.
let _embedPopup = null;
export function showEmbedPopup(s, kind, lngLat) {
  if (_embedPopup) _embedPopup.remove();
  const deepLink = `https://mapsofmaking.org/?space=${encodeURIComponent(s.id)}`;

  // The popup's address and logo come with the detail file when the map loaded the slim index: the popup
  // opens at once with the name and the badges, and takes its address and logo when they arrive.
  const content = (sp) => [
    el('div', { class: 'sp-hero' }, [
      el('div', { class: 'sp-name-row' }, [
        el('div', { class: 'sp-name' }, [sp.name || sp.id]),
        spaceLogo(sp),
      ]),
      isNetwork(sp) ? el('div', { class: 'sp-address' }, [networkAreaLine(sp)])
        : sp.address ? el('div', { class: 'sp-address' }, [sp.address]) : null,
      el('div', { class: 'sp-badges-row' }, [
        el('span', { class: `sp-badge ${badgeClass(kind)}` }, [statusLabel(kind, s)]),
        ...(sp.network_memberships || []).map((n) => networkBadge(n)),
      ]),
    ]),
    el('div', { class: 'ep-footer' }, [
      el('a', { class: 'ep-link', href: deepLink, target: '_blank', rel: 'noopener' }, ['Open on mapsofmaking.org ↗']),
    ]),
  ];
  const node = el('div', { class: 'embed-popup' }, content(s));
  if (detailState(s) === 'pending') {
    ensureDetail(s.id).then((cur) => { if (cur && node.isConnected) node.replaceChildren(...content(cur)); }).catch(() => {});
  }
  // locationOccludedOpacity 0: the popup hides when its point turns behind the planet.
  _embedPopup = new maplibregl.Popup({ offset: 16, closeButton: true, closeOnClick: true, maxWidth: '280px', locationOccludedOpacity: 0 })
    .setLngLat(lngLat)
    .setDOMContent(node)
    .addTo(map);
}

// ───────────────────────────── preset & embed
export function applyUrlParams() {
  const p = new URLSearchParams(window.location.search);
  if (p.has('networks')) p.get('networks').split(',').filter(Boolean).forEach((n) => state.filters.networks.add(n));
  if (p.has('country'))  p.get('country').split(',').filter(Boolean).forEach((c) => state.filters.countries.add(c));
  if (p.has('status'))   p.get('status').split(',').filter(Boolean).forEach((s) => state.filters.statuses.add(s));
  if (p.has('specialty')) p.get('specialty').split(',').filter(Boolean).forEach((s) => state.filters.specialties.add(s));
  if (p.has('cap')) p.get('cap').split(',').filter(Boolean).forEach((c) => state.filters.capabilities.add(c));
  if (p.has('city')) p.get('city').split(',').filter(Boolean).forEach((c) => state.filters.cities.add(c));
  if (p.has('q')) state.search = p.get('q');
  // viewport + space selection applied after map loads
  const bbox = p.get('bbox');
  const center = p.get('center');
  const spaceId = p.get('space');
  // Story 5.0 AC5 — when ?lat/?lon were present, initMap already centered the map there
  // (viewport-first). state._initialViewport tells us to select WITHOUT a flyTo on cold load.
  const viewportFirst = state._initialViewport;
  // An address that names a slice of the map (?country=DE, ?networks=…) without saying where to look
  // opens on that slice, not on the whole planet the bare address opens on.
  const slice = !bbox && !center && !spaceId && !viewportFirst
    && ['networks', 'country', 'status', 'specialty', 'cap', 'city', 'q'].some((k) => p.has(k));
  if (bbox || center || spaceId || slice) {
    map.once('load', () => {
      if (slice) fitToMatches(filteredSpaces(), { animate: false });
      if (bbox) {
        const [west, south, east, north] = bbox.split(',').map(Number);
        if ([west, south, east, north].every((n) => !isNaN(n))) {
          map.fitBounds([[west, south], [east, north]], { animate: false });
        }
      } else if (center) {
        const [lat, lon] = center.split(',').map(Number);
        if (!isNaN(lat) && !isNaN(lon)) map.jumpTo({ center: [lon, lat], zoom: 13 });
      }
      // (?lat/?lon needs no jump here — initMap consumed it as the initial center.)
      const target = spaceId && state.spaces.find((x) => x.id === spaceId);
      if (target && !(IS_EMBED && isNetwork(target))) {
        if (IS_EMBED) {
          // no detail drawer in embed — lightweight popup. Only fly if we're not
          // already centered on the deep-linked viewport (AC5) — AC6 legacy still flies.
          if (!viewportFirst) {
            map.flyTo({ center: [target.coordinates.lon, target.coordinates.lat], zoom: Math.max(map.getZoom(), 8), speed: 1.2 });
          }
          showEmbedPopup(target, markerOf(target), [target.coordinates.lon, target.coordinates.lat]);
        } else {
          // viewport-first → no flyTo on cold load; legacy (?space only) → graceful fly (AC6).
          selectSpace(spaceId, { fly: !viewportFirst });
        }
      }
    });
  }
}

export function renderPresetPreview() {
  const visible = filteredSpaces();
  $('#pp-count').textContent = String(visible.length);
  const parts = [];
  if (state.filters.networks.size) parts.push(`networks=${[...state.filters.networks].join(',')}`);
  if (state.filters.countries.size) parts.push(`country=${[...state.filters.countries].join(',')}`);
  if (state.filters.statuses.size) parts.push(`status=${[...state.filters.statuses].join(',')}`);
  if (state.filters.specialties.size) parts.push(`specialty=${[...state.filters.specialties].join(',')}`);
  if (state.filters.capabilities.size) parts.push(`cap=${[...state.filters.capabilities].join(',')}`);
  if (state.filters.cities.size) parts.push(`city=${[...state.filters.cities].map(encodeURIComponent).join(',')}`);
  if (state.search) parts.push(`q=${encodeURIComponent(state.search)}`);
  const q = parts.join('&') || 'all';
  $('#pp-filters').textContent = q;

  // A network's embed opens on its members (embedNetwork), wherever the map is looking now.
  // With the whole planet in view a bbox says nothing, so it is left out (the embed opens on the overview).
  const bbox = state.embed.bbox || (map && embedBboxUseful(map.getZoom()) ? (() => {
    const b = map.getBounds();
    return `${b.getWest().toFixed(2)},${b.getSouth().toFixed(2)},${b.getEast().toFixed(2)},${b.getNorth().toFixed(2)}`;
  })() : null);

  const name = $('#preset-name').value.trim() || 'untitled-preset';
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const base = window.location.origin + window.location.pathname;
  const paramParts = [`preset=${slug}`, q !== 'all' ? q : null, bbox ? `bbox=${bbox}` : null];
  if (state.embed.centerId) {
    // single-space embed: ?space= selects/pops the space (overrides bbox on load).
    // Story 5.0 AC5 — append the space's coords so the embed loads local-first.
    paramParts.push(`space=${encodeURIComponent(state.embed.centerId)}`);
    const cs = state.spaces.find((x) => x.id === state.embed.centerId);
    if (cs && cs.coordinates) {
      paramParts.push(`lat=${cs.coordinates.lat.toFixed(5)}`, `lon=${cs.coordinates.lon.toFixed(5)}`);
    }
  }
  const shareUrl = `${base}?${paramParts.filter(Boolean).join('&')}`;

  const iframe = `<figure style="margin:0">\n  <iframe src="${shareUrl}"\n          width="100%" height="520"\n          style="border:1.5px solid #1a1a1a;display:block"\n          title="${name}"\n          loading="lazy"></iframe>\n  <figcaption>Source: <a href="https://mapsofmaking.org">Maps of Making</a> · Apache 2.0</figcaption>\n</figure>`;

  $('#code-iframe-text').textContent = iframe;
  $('#code-url-text').textContent = shareUrl;
}

export function embedSpace(id) {
  const s = state.spaces.find((x) => x.id === id);
  if (!s) return;
  $('#preset-name').value = s.name;
  state.embed.centerId = id;
  state.embed.bbox = null;
  if (map && s.coordinates) map.flyTo({ center: [s.coordinates.lon, s.coordinates.lat], zoom: Math.max(map.getZoom(), 10), speed: 1.2 });
  setDrawer('preset');
}

// A network embeds its own map (M1, must-have): its members as the filter (networks=<its IRI>), the
// box around them as bbox, no ?space= (it has no pin to pop). The same preset drawer and snippet.
export function embedNetwork(id) {
  const n = state.spaces.find((x) => x.id === id);
  if (!n) return;
  state.filters.countries.clear();
  state.filters.statuses.clear();
  state.filters.specialties.clear();
  openNetwork(n.uri);
  $('#preset-name').value = n.name;
  state.embed.centerId = null;
  state.embed.bbox = networkBbox(n);
  setDrawer('preset');
}
