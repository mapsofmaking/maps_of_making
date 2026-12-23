// The map view: the basemap style, the spaces' GL layers (dots, glyphs, the open-now beacon),
// selection and camera moves. `map` is the one MapLibre map, set by initMap().
import { $ } from './dom.js';
import { KINDS, KIND_GLYPH } from './labels.js';
import { state, IS_EMBED, isNetwork, markerOf, filteredSpaces, isFindActive } from './state.js';
import { setDrawer } from './drawers.js';
import { updateCounts } from './find.js';
import { selectSpace } from './detail.js';
import { showEmbedPopup } from './embed.js';
import { tapReach, nearestTo } from './tap.js';
import { overviewCamera, landingCamera, GLOBE_MIN_ZOOM, shouldDescend, descentStart, CAMERA_PITCH } from './globe.js';

// ───────────────────────────── map
// Dev: OpenFreeMap (CORS-enabled, no key). Production: swap TILES_URL to self-hosted PMTiles on VPS.
// pmtiles.js is not loaded while the basemap is OpenFreeMap. When TILES_URL becomes pmtiles://, add
// the pmtiles script to maps-of-making.html (an exact version, with an SRI hash) and register it here:
// maplibregl.addProtocol('pmtiles', new pmtiles.Protocol({ metadata: true }).tile).
export const TILES_URL = 'https://tiles.openfreemap.org/planet';

// Basemap transitions dark→light between z6 (space/organism view) and z9 (street/find view).
// No manual theme toggle — the zoom level IS the theme.
export function buildStyle() {
  const z0 = 6, z1 = 9; // transition zone
  const lerp = (dark, light) => ['interpolate', ['linear'], ['zoom'], z0, dark, z1, light];
  const bg    = lerp('#1a1a2e', '#e8e8e8');
  const water = lerp('#16213e', '#c0d0d8');
  const road  = lerp('#333355', '#bbbbbb');
  const bldg  = lerp('#0f3460', '#d0d0d0');
  const label = lerp('#cccccc', '#555555');
  return {
    version: 8,
    // A planet from space that flattens into today's map between zoom 10 and 12 (MapLibre's own
    // 'globe' shorthand, spelled out). The basemap's dark-to-light change (zoom 6 to 9) finishes first:
    // space, then landing, then street.
    projection: { type: ['interpolate', ['linear'], ['zoom'], 10, 'vertical-perspective', 12, 'mercator'] },
    // The atmosphere is a night-palette rim that is gone by zoom 7. The space around the planet is a
    // CSS gradient behind the canvas (#map), which costs nothing.
    sky: {
      'sky-color': '#070a1c',
      'horizon-color': '#2a3f7a',
      'fog-color': '#0c1230',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.5,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.9, 7, 0],
    },
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      ofm: {
        type: 'vector',
        url: TILES_URL,
        attribution: '© <a href="https://openstreetmap.org">OpenStreetMap</a> © <a href="https://openfreemap.org">OpenFreeMap</a>',
      },
      terrain: {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 15,
        attribution: 'Terrain: <a href="https://aws.amazon.com/public-datasets/terrain/">AWS Open Data</a>',
      },
    },
    layers: [
      { id: 'background',  type: 'background', paint: { 'background-color': bg } },
      { id: 'hillshade', type: 'hillshade', source: 'terrain',
        paint: {
          'hillshade-shadow-color': '#0d1020',
          'hillshade-highlight-color': '#2a2a4a',
          'hillshade-accent-color': '#1a1a2e',
          'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 2, 0.4, 6, 0.3, 9, 0.15],
          'hillshade-illumination-direction': 315,
        } },
      { id: 'landcover',   type: 'fill', source: 'ofm', 'source-layer': 'landcover',   paint: { 'fill-color': bg, 'fill-opacity': 0.6 } },
      { id: 'water',       type: 'fill', source: 'ofm', 'source-layer': 'water',       paint: { 'fill-color': water } },
      { id: 'waterways',   type: 'line', source: 'ofm', 'source-layer': 'waterway',
        filter: ['in', ['get', 'class'], ['literal', ['river', 'canal']]],
        minzoom: 9,
        paint: { 'line-color': water,
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 14, 2],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0, 11, 1] } },
      { id: 'landuse',     type: 'fill', source: 'ofm', 'source-layer': 'landuse',     paint: { 'fill-color': bg, 'fill-opacity': 0.4 } },
      { id: 'roads-minor', type: 'line', source: 'ofm', 'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'track', 'path']]],
        paint: { 'line-color': road, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.3, 14, 1.5] } },
      { id: 'roads-major', type: 'line', source: 'ofm', 'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'tertiary', 'trunk', 'motorway']]],
        paint: { 'line-color': road, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 12, 3],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0, 8, 1] } },
      { id: 'buildings',   type: 'fill', source: 'ofm', 'source-layer': 'building',   paint: { 'fill-color': bldg, 'fill-opacity': 0.8 } },
      { id: 'labels-cities', type: 'symbol', source: 'ofm', 'source-layer': 'place',
        filter: ['in', ['get', 'class'], ['literal', ['city']]],
        layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 11, 10, 14], 'text-max-width': 8 },
        paint: { 'text-color': label, 'text-halo-color': bg, 'text-halo-width': 1.5,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0, 7, 1] } },
      { id: 'labels-towns', type: 'symbol', source: 'ofm', 'source-layer': 'place',
        filter: ['in', ['get', 'class'], ['literal', ['town']]],
        layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 11, 14, 13], 'text-max-width': 8 },
        paint: { 'text-color': label, 'text-halo-color': bg, 'text-halo-width': 1.5,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0, 12, 1] } },
    ],
  };
}

export let map;
// True once the style is parsed and layers can be added. Not map.isStyleLoaded(): that stays
// false while any tile is loading, so a filter changed mid-pan would be dropped.
let _styleReady = false;
export function initMap() {
  // Story 5.0 AC5 — viewport-first: read ?lat/?lon BEFORE constructing the map so the
  // first tile fetch is the local area (no flyTo on cold load). Absent → world overview.
  const p = new URLSearchParams(window.location.search);
  const qlat = parseFloat(p.get('lat'));
  const qlon = parseFloat(p.get('lon'));
  const hasViewport = !isNaN(qlat) && !isNaN(qlon) && qlat >= -90 && qlat <= 90 && qlon >= -180 && qlon <= 180;
  state._initialViewport = hasViewport;
  // Compute initial camera before constructing the map — one position, no correction later.
  let initCamera;
  if (hasViewport) {
    initCamera = { center: [qlon, qlat], zoom: 13, pitch: CAMERA_PITCH };
  } else {
    // Low orbit over Europe, the planet's curve at the edge; zooming out shows the whole globe.
    initCamera = landingCamera(window.innerWidth, window.innerHeight);
  }
  // First open on the bare address: from space (the whole planet, turned away) down to the landing view.
  const descend = !hasViewport && shouldDescend({ isEmbed: IS_EMBED, reducedMotion: _prefersReducedMotion(), search: window.location.search });
  const overview = initCamera;
  if (descend) initCamera = { ...initCamera, ...descentStart(overviewCamera(window.innerWidth, window.innerHeight), GLOBE_MIN_ZOOM, overview.center) };
  map = new maplibregl.Map({
    container: 'map',
    style: buildStyle(),
    hash: false,
    minZoom: GLOBE_MIN_ZOOM,
    attributionControl: { compact: true },
    ...initCamera,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  const _zoomEl = document.getElementById('legend-zoom');
  const _updateZoom = () => { if (_zoomEl) _zoomEl.textContent = 'z' + map.getZoom().toFixed(1); };
  map.on('zoom', _updateZoom);
  map.on('load', _updateZoom);
  map.once('idle', () => {
    document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  });
  // A touch, a drag or a wheel turn during the descent stops it where the visitor took over.
  if (descend) map.once('style.load', () => map.easeTo({ ...overview, duration: 3600, easing: (t) => 1 - Math.pow(1 - t, 3) }));

  const dismissLoader = () => {
    const ld = $('#loader');
    if (!ld) return;
    ld.style.transition = 'opacity 300ms';
    ld.style.opacity = '0';
    setTimeout(() => ld.remove(), 320);
  };
  // First paint runs once. style.load fires when the style is parsed (before tiles), so the
  // loader goes and the spaces appear early; load and the 1.5 s fallback only cover a style
  // event that came first or tiles that are blocked or very slow.
  // No permanent styledata handler: every setPaintProperty (the beacon's included) fires
  // styledata, and a handler there rebuilt the whole layer and the Find list while idle.
  let readyFired = false, layersFired = false;
  const ready = () => {
    if (!readyFired) { readyFired = true; map.resize(); dismissLoader(); }
    if (!_styleReady && map.isStyleLoaded()) _styleReady = true;
    if (_styleReady && !layersFired) {
      layersFired = true;
      try { refreshSpacesLayer(); } catch (e) { console.error('[initMap] first paint failed:', e); }
    }
  };
  map.once('style.load', () => { _styleReady = true; ready(); });
  map.once('load', ready);
  // Fallback: tiles blocked or very slow.
  setTimeout(ready, 1500);

  // Close drawers + deselect when clicking the map background (not on a GL point).
  map.on('click', (e) => {
    if (spaceAt(e)) return;
    if (state.selectedId) {
      state.selectedId = null;
      highlightSelected();
    }
    if (state.openDrawer === 'detail') setDrawer(null);
  });
}

// ───────────────────────────── GL point-field substrate (Story 5.0)
// One GeoJSON source + circle/glyph layers replace the per-space DOM markers.
// Colours are authored in state-colour-ladder.html. The map draws its Depth (dark) surface at
// every zoom: the basemap goes from dark to light by zoom, the dots keep one palette. `shut` is a
// dimmed green, never black (retires the old .map-marker.shut black-dot bug).
export const LADDER = { seeded: '#555560', confirmed: '#378ADD', open: '#5DCAA5', shut: '#1D9E75', aging: '#C9963F', zombie: '#6A6A72', dead: '#5A5A60', broken: '#E24B4A' };
// Continental read: identity axis only. Staleness (axis B) is not decision-relevant
// at 2000km and renders as noise — it returns at z9 with the glyphs.
// Derived from LADDER so a palette edit cannot desync the two tables: only the
// states that collapse are named here. `aging` folds into claimed-blue (a stale
// listing is still a claimed space); `broken`, `zombie` and `dead` keep their
// greys — a space we cannot reach is not a working claimed space, and painting
// it blue at 2000km is an honesty cost the map does not need to pay.
export function ladderFar() {
  return { ...LADDER, aging: LADDER.confirmed, broken: LADDER.zombie };
}
// Stroke gives non-colour separation; seeded/dead/zombie read as hollow/faint rings.
export const LADDER_STROKE = { seeded: '#3A3A42', dead: '#3A3A42', zombie: '#3A3A42', default: '#0D0D0F' };

// Build a FeatureCollection from spaces, skipping invalid coords (guard preserved
// from the retired renderMarkers()). Each feature carries `id` + computed `kind`.
export function buildFeatureCollection(spaces) {
  const features = [];
  for (const s of spaces) {
    // A network is not a place (M1, 2026-11-19): no pin. Its card, its row in Find and its
    // members' filter are how it shows on the map.
    if (isNetwork(s)) continue;
    const lat = s.coordinates?.lat, lon = s.coordinates?.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number' || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      console.warn('[buildFeatureCollection] skipping space with invalid coords:', s.id, lat, lon);
      continue;
    }
    features.push({
      type: 'Feature',
      id: s.id,
      geometry: { type: 'Point', coordinates: [lon, lat] },
      // `kind` here is the freshness marker.
      properties: { id: s.id, kind: markerOf(s), name: s.name, city: s.city, country: s.country },
    });
  }
  return { type: 'FeatureCollection', features };
}

export function colorMatchExpr(table) {
  const expr = ['match', ['get', 'kind']];
  for (const k of KINDS) expr.push(k, table[k]);
  expr.push(table.seeded); // fallback
  return expr;
}
// Zoom-staged ladder: identity-only below z9, full ladder from z9 up.
// `step`, not `interpolate` — a blend between two palettes invents intermediate
// colours that match no legend chip (amber→blue passes through mud). Detail on a
// map appears by zoom level, like street labels; it does not cross-fade. The only
// thing that transitions here is the day/night basemap.
export function ladderColorExpr() {
  return ['step', ['zoom'],
    colorMatchExpr(ladderFar()),
    9, colorMatchExpr(LADDER)];
}
export function strokeMatchExpr() {
  const t = LADDER_STROKE;
  return ['match', ['get', 'kind'], 'seeded', t.seeded, 'dead', t.dead, 'zombie', t.zombie, t.default];
}
// Single continuous radius ramp: a field of light at world zoom (z2) growing to
// street-scale pins by z12+. Radius is the one property that ramps continuously;
// colour and glyphs step at z9 (see ladderColorExpr).
export const RADIUS_STOPS = [[1, 3], [2, 3.2], [6, 3.5], [9, 9], [12, 12], [16, 16], [18, 22]];
export const DOT_SCALE = 0.5;
export function radiusExpr(densityMul) {
  const e = ['interpolate', ['linear'], ['zoom']];
  for (const [z, r] of RADIUS_STOPS) e.push(z, r * densityMul);
  return e;
}
export function glyphColorExpr() {
  return ['case', ['==', ['get', 'kind'], 'broken'], '#ffffff', '#F0EDE0'];
}

// Idempotent — safe to call after every setStyle (which wipes custom sources/layers).
export function ensureSpacesLayers() {
  if (!map || !_styleReady) return false;
  if (!map.getSource('spaces')) {
    map.addSource('spaces', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: 'id' });
  }
  // Beacon halo: rAF-driven A→B ripple. Transitions zeroed so setPaintProperty
  // takes effect immediately — no 300ms GL interpolation fighting the 16ms loop.
  if (!map.getLayer('spaces-glow')) {
    map.addLayer({ id: 'spaces-glow', type: 'circle', source: 'spaces',
      filter: ['==', ['get', 'kind'], 'open'],
      paint: {
        // Glow transitions with the basemap: bright algae on dark, deeper on light.
        'circle-color': ['interpolate', ['linear'], ['zoom'], 6, '#9FE1CB', 9, '#0F6E56'],
        'circle-opacity': 0,
        'circle-radius': 0,
        'circle-blur': 0.8,
        'circle-opacity-transition': { duration: 0, delay: 0 },
        'circle-radius-transition': { duration: 0, delay: 0 },
      } });
  }
  if (!map.getLayer('spaces-point')) {
    map.addLayer({ id: 'spaces-point', type: 'circle', source: 'spaces',
      layout: {
        // seeded always renders below registered dots (lower sort key = drawn first)
        'circle-sort-key': ['match', ['get', 'kind'], 'seeded', 0, 1],
      },
      paint: {
        'circle-color': ladderColorExpr(),
        'circle-radius': radiusExpr(DOT_SCALE),
        'circle-opacity': 1.0,
        'circle-stroke-width': ['case',
          ['boolean', ['feature-state', 'selected'], false], 2.5,
          ['==', ['get', 'kind'], 'seeded'], 0.5,
          1.2],
        'circle-stroke-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#FFFFFF', strokeMatchExpr()],
        'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0, 9, 1],
      } });
  }
  if (!map.getLayer('spaces-glyph')) {
    // minzoom 9: below that the glyphs are 1–2px smudges and staleness is not
    // decision-relevant anyway. Same hard z9 cut as the colour ladder, so the
    // amber dot and its `!` arrive together — a full-strength staleness colour
    // with no glyph to disambiguate it would be the worst of both.
    map.addLayer({ id: 'spaces-glyph', type: 'symbol', source: 'spaces',
      minzoom: 9,
      filter: ['in', ['get', 'kind'], ['literal', Object.keys(KIND_GLYPH)]],
      layout: {
        'text-field': ['match', ['get', 'kind'], 'broken', '×', 'aging', '!', 'zombie', '…', 'dead', '+', ''],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 6, 8, 12, 13],
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: {
        'text-color': glyphColorExpr(),
      } });
  }
  wireSpacesClick();
  startBeacon();
  return true;
}

// The dots' size while Find narrows the map: still growing with the zoom (a flat 6 px turned
// 2,300 matches into one blot at world zoom), larger the fewer they are, so a handful stands out.
export function findDotScale(count) {
  return count <= 30 ? 1.3 : count <= 300 ? 0.95 : count <= 1000 ? 0.75 : 0.6;
}
// Re-apply the ladder paint + radius. findActive: the matches' size (findDotScale).
export function applyLadderPaint(findActive = false, count = Infinity) {
  if (map.getLayer('spaces-point')) {
    map.setPaintProperty('spaces-point', 'circle-color', ladderColorExpr());
    map.setPaintProperty('spaces-point', 'circle-radius',
      radiusExpr(findActive ? findDotScale(count) : DOT_SCALE));
    map.setPaintProperty('spaces-point', 'circle-stroke-color',
      ['case', ['boolean', ['feature-state', 'selected'], false], '#FFFFFF', strokeMatchExpr()]);
  }
  if (map.getLayer('spaces-glyph')) map.setPaintProperty('spaces-glyph', 'text-color', glyphColorExpr());
}

// The one entry point replacing renderMarkers(): ensure layers exist, push fresh data,
// re-apply paint + selection. Safe to call before the style is loaded (no-op until ready).
export function refreshSpacesLayer() {
  if (!map || !_styleReady) return;
  if (!ensureSpacesLayers()) return;
  const visible = filteredSpaces();
  const fc = buildFeatureCollection(visible);
  const src = map.getSource('spaces');
  if (src) src.setData(fc);
  _openCoords = fc.features.filter((f) => f.properties.kind === 'open').map((f) => f.geometry.coordinates);
  updateBeacon();
  applyLadderPaint(isFindActive(), fc.features.length);
  if (state.selectedId) highlightSelected();
  updateCounts(visible);
  return visible;
}

// The space a click or tap means, or null: the nearest dot within the pointer's reach (tap.js).
function spaceAt(e) {
  if (!map.getLayer('spaces-point')) return null;
  const layers = ['spaces-point'];
  const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const r = tapReach(e.originalEvent?.pointerType, coarse);
  const { x, y } = e.point;
  const near = map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers });
  return nearestTo(e.point, near, (f) => {
    const at = new maplibregl.LngLat(...f.geometry.coordinates);
    // On the globe a dot can be behind the planet.
    try { if (map.transform.isLocationOccluded(at)) return null; } catch {}
    return map.project(at);
  }, r) || map.queryRenderedFeatures(e.point, { layers })[0] || null; // on a large dot, past the reach from its centre
}

export function wireSpacesClick() {
  if (map._spacesClickWired) return;
  map._spacesClickWired = true;
  map.on('click', (e) => {
    const f = spaceAt(e);
    if (!f) return;
    const s = state.spaces.find((x) => x.id === f.properties.id);
    if (!s) return;
    if (IS_EMBED) showEmbedPopup(s, f.properties.kind, f.geometry.coordinates);
    else selectSpace(s.id, { fly: false });
  });
  // The hand shows exactly where a click would select. Not while a button is down: that is a drag.
  map.on('mousemove', (e) => {
    if (e.originalEvent.buttons) return;
    map.getCanvas().style.cursor = spaceAt(e) ? 'pointer' : '';
  });
  map.on('mouseout', () => { map.getCanvas().style.cursor = ''; });
}

// Beacon: A→B ripple on open spaces. Transitions on the layer are zeroed so
// setPaintProperty takes effect in the same frame — no 300ms GL easing fighting the loop.
// Calm by design: two pulses, then a rest with no frames at all, so the map can go idle
// between beats and a phone's battery is spared. About 30 fps while it pulses. It does
// not run when no open space is in view or the tab is hidden, and never loops under
// prefers-reduced-motion (the open spaces keep a still halo instead).
export const BEACON = { PULSE_MS: 2400, PULSES: 2, REST_MS: 3000, FRAME_MS: 1000 / 30 };
const _reduceMotionMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
let _beaconRAF = null, _beaconRest = null, _beaconStart = 0, _beaconLastFrame = 0;
let _beaconWired = false;
let _openCoords = []; // [lon, lat] of the open spaces currently drawn (set by refreshSpacesLayer)

function _glowRadius(expand) {
  const m = DOT_SCALE;
  return ['interpolate', ['linear'], ['zoom'], 2, m * (4 + expand * 10), 9, m * (8 + expand * 18), 16, m * (14 + expand * 30)];
}
function _setGlow(expand, opacity) {
  if (!map || !map.getLayer('spaces-glow')) return;
  map.setPaintProperty('spaces-glow', 'circle-radius', _glowRadius(expand));
  map.setPaintProperty('spaces-glow', 'circle-opacity', opacity);
}
function _openSpaceInView() {
  if (!map || !_openCoords.length) return false;
  const b = map.getBounds();
  // On the globe a point can sit inside the bounds and still be behind the planet.
  const occluded = (c) => { try { return !!map.transform.isLocationOccluded(new maplibregl.LngLat(c[0], c[1])); } catch { return false; } };
  for (const c of _openCoords) if (b.contains(c) && !occluded(c)) return true;
  return false;
}
function _stopBeaconLoop() {
  if (_beaconRAF) cancelAnimationFrame(_beaconRAF);
  if (_beaconRest) clearTimeout(_beaconRest);
  _beaconRAF = null; _beaconRest = null;
}
function _beaconTick(now) {
  _beaconRAF = null;
  const t = now - _beaconStart;
  if (t >= BEACON.PULSES * BEACON.PULSE_MS) {
    // Rest: glow off, no frames until the next pair of pulses.
    _setGlow(0, 0);
    _beaconRest = setTimeout(() => { _beaconRest = null; updateBeacon(); }, BEACON.REST_MS);
    return;
  }
  if (now - _beaconLastFrame >= BEACON.FRAME_MS - 2) {
    _beaconLastFrame = now;
    const phase = (t % BEACON.PULSE_MS) / BEACON.PULSE_MS; // 0→1, snap
    // ease-out expand: fast growth, slow tail; opacity zeroes well before the snap
    _setGlow(1 - Math.pow(1 - phase, 2), Math.pow(1 - phase, 1.8) * 0.85);
  }
  _beaconRAF = requestAnimationFrame(_beaconTick);
}
// Decide whether the beacon should pulse now; safe to call often (moveend, data refresh).
export function updateBeacon() {
  if (!map || !map.getLayer('spaces-glow')) return;
  if (_reduceMotionMQ && _reduceMotionMQ.matches) {
    _stopBeaconLoop();
    _setGlow(0.5, 0.35); // a still halo: open spaces stay findable, nothing moves
    return;
  }
  if (document.hidden || !_openSpaceInView()) {
    if (_beaconRAF || _beaconRest) { _stopBeaconLoop(); _setGlow(0, 0); }
    return;
  }
  if (_beaconRAF || _beaconRest) return; // pulsing or resting already
  _beaconStart = performance.now();
  _beaconLastFrame = 0;
  _beaconRAF = requestAnimationFrame(_beaconTick);
}
export function startBeacon() {
  if (!_beaconWired) {
    _beaconWired = true;
    map.on('moveend', updateBeacon);
    document.addEventListener('visibilitychange', updateBeacon);
    if (_reduceMotionMQ) {
      const onChange = () => { _stopBeaconLoop(); _setGlow(0, 0); updateBeacon(); };
      if (_reduceMotionMQ.addEventListener) _reduceMotionMQ.addEventListener('change', onChange);
      else if (_reduceMotionMQ.addListener) _reduceMotionMQ.addListener(onChange);
    }
  }
  updateBeacon();
}

// GL feature-state selection (replaces DOM classList). Clears the prior selection,
// flags the current one. Guarded — the source may not be loaded yet on cold deep-links.
export function highlightSelected() {
  if (!map || !map.getSource('spaces')) return;
  if (state._fsSelected && state._fsSelected !== state.selectedId) {
    try { map.setFeatureState({ source: 'spaces', id: state._fsSelected }, { selected: false }); } catch {}
  }
  if (state.selectedId) {
    try { map.setFeatureState({ source: 'spaces', id: state.selectedId }, { selected: true }); } catch {}
  }
  state._fsSelected = state.selectedId;
}

// ───────────────────────────── camera fit
// "Home": the logo and Reset go back to the landing view over Europe (zoom out for the whole globe).
export function flyToOverview() {
  const cam = landingCamera(window.innerWidth, window.innerHeight);
  if (_prefersReducedMotion()) map.jumpTo(cam);
  else map.flyTo({ ...cam, speed: 1.1, essential: false });
}
function _prefersReducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

let _fitTimer = null;
// Frames the matches. A large set frames too (it used to leave the map where it was above 400):
// from 50 matches, the outermost 2 % on each side are left out, so one space far away does not
// zoom the map out to the whole world.
const _pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor((s.length - 1) * p)]; };
export function fitToMatches(matches, opts = {}) {
  matches = matches.filter((s) => !isNetwork(s) && s.coordinates); // a network's point is its area's centre, not a place
  if (!matches.length) return;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animate = opts.animate !== undefined ? opts.animate : !reduce;
  if (matches.length === 1) {
    map.flyTo({ center: [matches[0].coordinates.lon, matches[0].coordinates.lat], zoom: 13, animate });
    return;
  }
  const lons = matches.map((s) => s.coordinates?.lon).filter((v) => typeof v === 'number');
  const lats = matches.map((s) => s.coordinates?.lat).filter((v) => typeof v === 'number');
  if (lons.length < 2) return;
  const trim = lons.length >= 50 ? 0.02 : 0;
  map.fitBounds(
    [[_pct(lons, trim), _pct(lats, trim)], [_pct(lons, 1 - trim), _pct(lats, 1 - trim)]],
    { padding: 80, maxZoom: 11, animate }
  );
}
// A pending debouncedFit is dropped (a network opening moves the camera itself).
export function cancelFit() { clearTimeout(_fitTimer); }
export function debouncedFit(matches) {
  clearTimeout(_fitTimer);
  _fitTimer = setTimeout(() => fitToMatches(matches), 350);
}
