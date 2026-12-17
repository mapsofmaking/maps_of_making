// Maps of Making — hi-fi prototype
// Fullscreen MapLibre + slide-in drawers. Minimal cognitive load.
// Data: /data/spaces.geojson (GeoJSON FeatureCollection materialized from Oxigraph).

(function () {
  'use strict';

  // ───────────────────────────── thresholds (Story 3.10)
  // Single named fallback for the missing-thresholds error path (AC 6).
  // Numbers mirror infra/link_handler/config.yaml so a missing header degrades visibly
  // but does not silently render everything `confirmed`. Real values come from the
  // file-level `thresholds` block in spaces.geojson.
  const FALLBACK_THRESHOLDS = {
    endpoint_health: {
      unresponsive_minutes_threshold: 10,
      warning_minutes_threshold: 30,
      broken_minutes_threshold: 60,
    },
    operational_state: {
      aging_days_threshold: 180,
      zombie_days_threshold: 365,
      dead_days_threshold: 730,
    },
  };

  // ───────────────────────────── state
  const state = {
    spaces: [],
    thresholds: FALLBACK_THRESHOLDS,
    filters: {
      networks: new Set(),     // empty = all
      countries: new Set(),
      statuses: new Set(),
      specialties: new Set(),
    },
    search: '',
    selectedId: null,
    openDrawer: null,          // 'find' | 'preset' | 'addurl' | 'detail' | 'bot' | null
    embed: { centerId: null, bbox: null },
    _lastMapStyle: 'dim',      // track last applied style to avoid redundant setStyle() calls
    _fsSelected: null,         // id currently flagged selected via GL feature-state
    _initialViewport: false,   // true when initMap centered on ?lat/?lon (viewport-first)
    _detailFromFind: false,    // the open card was picked from Find's results
  };

  // ───────────────────────────── embed mode
  // Cross-origin-safe: window.frameElement throws SecurityError across origins (the real
  // embed case), so detect via window.self !== window.top. `?embed=1` forces it for previews.
  const IS_EMBED = (() => {
    try {
      const forced = new URLSearchParams(window.location.search).get('embed');
      if (forced === '1' || forced === 'true') return true;
    } catch {}
    try { return window.self !== window.top; } catch { return true; }
  })();

  // ───────────────────────────── dom helpers
  const $ = (sel, root = document) => root.querySelector(sel);
  const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  function el(tag, attrs = {}, children = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (v === true) n.setAttribute(k, '');
      else if (v === false || v == null) {}
      else n.setAttribute(k, v);
    }
    for (const c of [].concat(children)) {
      if (c == null) continue;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return n;
  }

  // ───────────────────────────── data
  // Always revalidated (cache: 'no-cache'), never cache-busted with ?t=: a repeat visit gets a
  // 304 from the server's ETag instead of downloading the whole file again.
  const DATA_URL = '/data/spaces.geojson';
  async function loadData() {
    const res = await fetch(DATA_URL, { cache: 'no-cache' });
    if (!res.ok) {
      console.error(`[loadData] Network error: HTTP ${res.status} ${res.statusText}`);
      document.body.classList.add('data-load-error');
      const loader = document.getElementById('loader');
      if (loader) {
        loader.innerHTML = '';
        loader.appendChild(el('div', { class: 'hand', style: { color: 'var(--accent)' } }, ['Map data temporarily unavailable']));
        loader.appendChild(el('div', { class: 'mono' }, ['Try refreshing the page']));
      }
      state.spaces = [];
      return;
    }
    let json;
    try {
      json = await res.json();
    } catch (e) {
      console.error('[loadData] JSON parse error:', e.message);
      document.body.classList.add('data-load-error');
      state.spaces = [];
      return;
    }
    ingestGeoJSON(json);
  }

  // Centralized GeoJSON → state ingestion. Sets state.spaces AND state.thresholds.
  // Story 3.10: thresholds are required for live axis computation; missing block is
  // logged loud and falls back to FALLBACK_THRESHOLDS so we never silently render
  // everything as `confirmed`.
  function ingestGeoJSON(json) {
    const features = json.features || [];
    // Materialization stamp — lets the post-register refetch tell a rebuilt corpus
    // from the cached one. Presence of a slug cannot: a re-registration claims a
    // space that is already in the file, so "is it there?" is true before the
    // background rematerialize has run at all.
    state.geojsonGeneratedAt = json.generated_at || null;
    state.spaces = features.map((f) => ({
      ...f.properties,
      // A network may have no position (2026-11-23: an area named without an ISO code): null.
      coordinates: f.geometry && Array.isArray(f.geometry.coordinates) ? {
        lat: f.geometry.coordinates[1],
        lon: f.geometry.coordinates[0],
      } : null,
    }));
    // A network is its own entity (M1, 2026-11-19): found by the IRI its members name it with.
    state.networksByUri = new Map(state.spaces.filter(isNetwork).map((n) => [n.uri, n]));
    for (const s of state.spaces) searchText(s); // normalise search text once, not per keystroke
    const th = json.thresholds;
    if (!th || !th.endpoint_health || !th.operational_state
        || Object.keys(th.endpoint_health).length === 0
        || Object.keys(th.operational_state).length === 0) {
      console.error('[ingestGeoJSON] thresholds block missing/empty — using FALLBACK_THRESHOLDS. Pipeline contract violated.');
      state.thresholds = FALLBACK_THRESHOLDS;
    } else {
      state.thresholds = th;
    }
  }

  // ───────────────────────────── map
  // Dev: OpenFreeMap (CORS-enabled, no key). Production: swap TILES_URL to self-hosted PMTiles on VPS.
  // pmtiles.js is not loaded while the basemap is OpenFreeMap. When TILES_URL becomes pmtiles://, add
  // the pmtiles script to maps-of-making.html (an exact version, with an SRI hash) and register it here:
  // maplibregl.addProtocol('pmtiles', new pmtiles.Protocol({ metadata: true }).tile).
  const TILES_URL = 'https://tiles.openfreemap.org/planet';

  // Basemap transitions dark→light between z6 (space/organism view) and z9 (street/find view).
  // No manual theme toggle — the zoom level IS the theme.
  function buildStyle() {
    const z0 = 6, z1 = 9; // transition zone
    const lerp = (dark, light) => ['interpolate', ['linear'], ['zoom'], z0, dark, z1, light];
    const bg    = lerp('#1a1a2e', '#e8e8e8');
    const water = lerp('#16213e', '#c0d0d8');
    const road  = lerp('#333355', '#bbbbbb');
    const bldg  = lerp('#0f3460', '#d0d0d0');
    const label = lerp('#cccccc', '#555555');
    return {
      version: 8,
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

  let map;
  // True once the style is parsed and layers can be added. Not map.isStyleLoaded(): that stays
  // false while any tile is loading, so a filter changed mid-pan would be dropped.
  let _styleReady = false;
  function initMap() {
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
      initCamera = { center: [qlon, qlat], zoom: 13 };
    } else if (state.spaces.length > 1) {
      const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor((s.length - 1) * p)]; };
      const places = state.spaces.filter((s) => !isNetwork(s));
      const lons = places.map(s => s.coordinates?.lon).filter(v => typeof v === 'number' && v >= -180 && v <= 180);
      const lats = places.map(s => s.coordinates?.lat).filter(v => typeof v === 'number' && v >= -90 && v <= 90);
      initCamera = { bounds: [[pct(lons, 0.05), pct(lats, 0.05)], [pct(lons, 0.95), pct(lats, 0.95)]], fitBoundsOptions: { padding: 80, maxZoom: 7 } };
    } else {
      initCamera = { center: [10, 48], zoom: 4 };
    }
    map = new maplibregl.Map({
      container: 'map',
      style: buildStyle(),
      hash: false,
      minZoom: 1.5,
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
      const hits = map.queryRenderedFeatures(e.point, { layers: ['spaces-point'] });
      if (hits && hits.length) return;
      if (state.selectedId) {
        state.selectedId = null;
        highlightSelected();
      }
      if (state.openDrawer === 'detail') setDrawer(null);
    });
  }

  // ───────────────────────────── GL point-field substrate (Story 5.0)
  // One GeoJSON source + circle/glyph layers replace the per-space DOM markers.
  // Colours are authored in state-colour-ladder.html (two surfaces: Daylight = parchment,
  // Depth = dark) and auto-selected by zoom. `shut` is a
  // dimmed green, never black (retires the old .map-marker.shut black-dot bug).
  const LADDER = {
    daylight: { seeded: '#A89F94', confirmed: '#378ADD', open: '#5DCAA5', shut: '#1D9E75', aging: '#C9963F', zombie: '#6A6A72', dead: '#5A5A60', broken: '#E24B4A' },
    depth:    { seeded: '#555560', confirmed: '#378ADD', open: '#5DCAA5', shut: '#1D9E75', aging: '#C9963F', zombie: '#6A6A72', dead: '#5A5A60', broken: '#E24B4A' },
  };
  // Continental read: identity axis only. Staleness (axis B) is not decision-relevant
  // at 2000km and renders as noise — it returns at z9 with the glyphs.
  // Derived from LADDER so a palette edit cannot desync the two tables: only the
  // states that collapse are named here. `aging` folds into claimed-blue (a stale
  // listing is still a claimed space); `broken`, `zombie` and `dead` keep their
  // greys — a space we cannot reach is not a working claimed space, and painting
  // it blue at 2000km is an honesty cost the map does not need to pay.
  function ladderFar(surface) {
    return { ...LADDER[surface], aging: LADDER[surface].confirmed, broken: LADDER[surface].zombie };
  }
  // Dedicated neon for the open-pulse halo — must pop on both surfaces.
  // Stroke gives non-colour separation; seeded/dead/zombie read as hollow/faint rings.
  const LADDER_STROKE = {
    daylight: { seeded: '#A09C90', dead: '#7A786E', zombie: '#8A8C80', default: '#1E1D1A' },
    depth:    { seeded: '#3A3A42', dead: '#3A3A42', zombie: '#3A3A42', default: '#0D0D0F' },
  };
  const KINDS = ['seeded', 'confirmed', 'open', 'shut', 'aging', 'zombie', 'dead', 'broken'];
  // The one table of status words. `label` is the short form (chips, list, badges, legend),
  // `phrase` the sentence on a card's status bar. Each state has one name everywhere.
  // `dead` only means nothing changed for a long time (dead_days_threshold, 2 years by default):
  // the data cannot say a space closed, so the words do not either.
  const STATUS_WORDS = {
    seeded:    { label: 'unclaimed',   phrase: 'Unclaimed' },
    confirmed: { label: 'claimed',     phrase: 'Claimed' },
    open:      { label: 'open now',    phrase: 'Reports open now' },
    shut:      { label: 'closed now',  phrase: 'Reports closed now' },
    aging:     { label: 'going quiet', phrase: 'Going quiet' },
    zombie:    { label: 'quiet',       phrase: 'No updates in months' },
    dead:      { label: 'silent',      phrase: 'No updates in years' },
    broken:    { label: 'unreachable', phrase: 'Endpoint issue' },
  };
  function statusLabel(kind) { return (STATUS_WORDS[kind] && STATUS_WORDS[kind].label) || kind; }
  // "over 2 years", from the threshold that made this space `dead` (a canary may override it).
  function silentFor(s) {
    const o = s && s.thresholds_override && s.thresholds_override.operational_state;
    const t = o || (state.thresholds && state.thresholds.operational_state) || FALLBACK_THRESHOLDS.operational_state;
    const days = Number(t.dead_days_threshold);
    if (days >= 730) return `over ${Math.floor(days / 365)} years`;
    if (days >= 365) return 'over a year';
    return 'a long time';
  }
  function statusPhrase(kind, s) {
    if (kind === 'dead') return `No updates in ${silentFor(s)}`;
    return (STATUS_WORDS[kind] && STATUS_WORDS[kind].phrase) || kind;
  }
  // NFR-A4: colour must not be the sole differentiator. Short glyphs render in Noto Sans.
  const KIND_GLYPH = { broken: '×', aging: '!', zombie: '…', dead: '+' };

  function currentSurface() {
    return 'depth'; // basemap transitions by zoom; dots use the depth palette on both surfaces
  }

  // Build a FeatureCollection from spaces, skipping invalid coords (guard preserved
  // from the retired renderMarkers()). Each feature carries `id` + computed `kind`.
  function buildFeatureCollection(spaces) {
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
        properties: { id: s.id, kind: computeMarker(s), name: s.name, city: s.city, country: s.country },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  function colorMatchExpr(table) {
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
  function ladderColorExpr(surface) {
    return ['step', ['zoom'],
      colorMatchExpr(ladderFar(surface)),
      9, colorMatchExpr(LADDER[surface])];
  }
  function strokeMatchExpr(surface) {
    const t = LADDER_STROKE[surface];
    return ['match', ['get', 'kind'], 'seeded', t.seeded, 'dead', t.dead, 'zombie', t.zombie, t.default];
  }
  // Single continuous radius ramp: a field of light at world zoom (z2) growing to
  // street-scale pins by z12+. Radius is the one property that ramps continuously;
  // colour and glyphs step at z9 (see ladderColorExpr).
  const RADIUS_STOPS = [[1.5, 1], [2, 2.2], [6, 3.5], [9, 9], [12, 12], [16, 16], [18, 22]];
  const DOT_SCALE = 0.5;
function radiusExpr(densityMul) {
    const e = ['interpolate', ['linear'], ['zoom']];
    for (const [z, r] of RADIUS_STOPS) e.push(z, r * densityMul);
    return e;
  }
function glyphColorExpr(surface) {
    return ['case', ['==', ['get', 'kind'], 'broken'], '#ffffff', surface === 'depth' ? '#F0EDE0' : '#1E1D1A'];
  }

  // Idempotent — safe to call after every setStyle (which wipes custom sources/layers).
  function ensureSpacesLayers() {
    if (!map || !_styleReady) return false;
    const surface = currentSurface();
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
          'circle-color': ladderColorExpr(surface),
          'circle-radius': radiusExpr(DOT_SCALE),
          'circle-opacity': 1.0,
          'circle-stroke-width': ['case',
            ['boolean', ['feature-state', 'selected'], false], 2.5,
            ['==', ['get', 'kind'], 'seeded'], 0.5,
            1.2],
          'circle-stroke-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#FFFFFF', strokeMatchExpr(surface)],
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
          'text-color': glyphColorExpr(surface),
        } });
    }
    wireSpacesClick();
    startBeacon();
    return true;
  }

  // Re-apply surface-dependent paint + radius. findActive = flat pin size for visibility.
  function applyLadderPaint(findActive = false) {
    const surface = currentSurface();
    if (map.getLayer('spaces-point')) {
      map.setPaintProperty('spaces-point', 'circle-color', ladderColorExpr(surface));
      map.setPaintProperty('spaces-point', 'circle-radius',
        findActive ? 6 : radiusExpr(DOT_SCALE));
      map.setPaintProperty('spaces-point', 'circle-stroke-color',
        ['case', ['boolean', ['feature-state', 'selected'], false], '#FFFFFF', strokeMatchExpr(surface)]);
    }
    if (map.getLayer('spaces-glyph')) map.setPaintProperty('spaces-glyph', 'text-color', glyphColorExpr(surface));
  }

  function isFindActive() {
    return state.search.trim().length >= 2 ||
      state.filters.networks.size > 0 || state.filters.countries.size > 0 ||
      state.filters.statuses.size > 0 || state.filters.specialties.size > 0;
  }

  // The one entry point replacing renderMarkers(): ensure layers exist, push fresh data,
  // re-apply paint + selection. Safe to call before the style is loaded (no-op until ready).
  function refreshSpacesLayer() {
    if (!map || !_styleReady) return;
    if (!ensureSpacesLayers()) return;
    const visible = filteredSpaces();
    const fc = buildFeatureCollection(visible);
    const src = map.getSource('spaces');
    if (src) src.setData(fc);
    _openCoords = fc.features.filter((f) => f.properties.kind === 'open').map((f) => f.geometry.coordinates);
    updateBeacon();
    applyLadderPaint(isFindActive());
    if (state.selectedId) highlightSelected();
    updateCounts(visible);
    return visible;
  }

  function wireSpacesClick() {
    if (map._spacesClickWired) return;
    map._spacesClickWired = true;
    map.on('click', 'spaces-point', (e) => {
      const f = e.features && e.features[0];
      if (!f) return;
      const s = state.spaces.find((x) => x.id === f.properties.id);
      if (!s) return;
      if (IS_EMBED) showEmbedPopup(s, f.properties.kind, f.geometry.coordinates);
      else selectSpace(s.id, { fly: false });
    });
    map.on('mouseenter', 'spaces-point', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'spaces-point', () => { map.getCanvas().style.cursor = ''; });
  }

  // Beacon: A→B ripple on open spaces. Transitions on the layer are zeroed so
  // setPaintProperty takes effect in the same frame — no 300ms GL easing fighting the loop.
  // Calm by design: two pulses, then a rest with no frames at all, so the map can go idle
  // between beats and a phone's battery is spared. About 30 fps while it pulses. It does
  // not run when no open space is in view or the tab is hidden, and never loops under
  // prefers-reduced-motion (the open spaces keep a still halo instead).
  const BEACON = { PULSE_MS: 2400, PULSES: 2, REST_MS: 3000, FRAME_MS: 1000 / 30 };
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
    for (const c of _openCoords) if (b.contains(c)) return true;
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
  function updateBeacon() {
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
  function startBeacon() {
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

  // Lightweight popup for embedded maps — no full detail drawer, just identity + a way out.
  let _embedPopup = null;
  function showEmbedPopup(s, kind, lngLat) {
    if (_embedPopup) _embedPopup.remove();
    const badgeKindClass = { open: 'sp-badge-open', shut: 'sp-badge-shut', confirmed: 'sp-badge-confirmed', broken: 'sp-badge-broken', seeded: 'sp-badge-seeded' };
    const deepLink = `https://mapsofmaking.org/?space=${encodeURIComponent(s.id)}`;

    const logoBox = el('div', { class: 'sp-logo' });
    if (s.logo) {
      const img = document.createElement('img');
      img.src = s.logo; img.alt = '';
      img.onerror = () => { img.remove(); logoBox.classList.add('is-placeholder'); logoBox.appendChild(_logoPlaceholder()); };
      logoBox.appendChild(img);
    } else {
      logoBox.classList.add('is-placeholder');
      logoBox.appendChild(_logoPlaceholder());
    }

    const node = el('div', { class: 'embed-popup' }, [
      el('div', { class: 'sp-hero' }, [
        el('div', { class: 'sp-name-row' }, [
          el('div', { class: 'sp-name' }, [s.name || s.id]),
          logoBox,
        ]),
        isNetwork(s) ? el('div', { class: 'sp-address' }, [networkAreaLine(s)])
          : s.address ? el('div', { class: 'sp-address' }, [s.address]) : null,
        el('div', { class: 'sp-badges-row' }, [
          el('span', { class: `sp-badge ${badgeKindClass[kind] || 'sp-badge-tag'}` }, [statusLabel(kind)]),
          ...(s.network_memberships || []).map((n) => networkBadge(n)),
        ]),
      ]),
      el('div', { class: 'ep-footer' }, [
        el('a', { class: 'ep-link', href: deepLink, target: '_blank', rel: 'noopener' }, ['Open on mapsofmaking.org ↗']),
      ]),
    ]);
    _embedPopup = new maplibregl.Popup({ offset: 16, closeButton: true, closeOnClick: true, maxWidth: '280px' })
      .setLngLat(lngLat)
      .setDOMContent(node)
      .addTo(map);
  }

  // ───────────────────────────── live freshness axes (Story 3.10)
  // f(token, now, thresholds) evaluated at view time. Storage holds raw tokens only.
  function _ageMinutes(iso) {
    if (!iso) return null;
    const t = new Date(iso.endsWith('Z') ? iso : iso + 'Z').getTime();
    if (isNaN(t)) return null;
    return (Date.now() - t) / 60000;
  }
  function _ageDays(iso) {
    const m = _ageMinutes(iso);
    return m == null ? null : m / 1440;
  }

  // Axis A — endpoint health. Returns 'broken'|'warning'|'unresponsive'|'fresh'.
  function computeAxisA(s, thresholds) {
    if (!s) return 'broken';
    if (s.last_fetch_status === 'unreachable') return 'broken';
    if (!s.observed_at) return 'broken'; // never-observed → cannot claim healthy
    const t = (thresholds && thresholds.endpoint_health) || FALLBACK_THRESHOLDS.endpoint_health;
    const age = _ageMinutes(s.observed_at);
    if (age == null) return 'broken';
    if (age >= t.broken_minutes_threshold) return 'broken';
    if (age >= t.warning_minutes_threshold) return 'warning';
    if (age >= t.unresponsive_minutes_threshold) return 'unresponsive';
    return 'fresh';
  }

  // Returns updated_at as epoch ms, or null. Single anchor for Axis B and the
  // status-bar "updated X ago" line. updated_at is set by the pipeline at first
  // fetch (backfill) or on content change — both paths produce reliable ISO timestamps.
  // last_open_change (state.lastchange) is intentionally excluded: spaces self-report
  // it unreliably (stale 2013–2019 timestamps) and the pipeline backfill makes it
  // unnecessary as a fallback.
  function _lastActivity(s) {
    if (!s || s.updated_at == null) return null;
    const v = s.updated_at;
    const n = Number(v);
    if (!isNaN(n) && n > 1e8) return n * 1000;
    const iso = String(v);
    const t = new Date(iso.endsWith('Z') ? iso : iso + 'Z').getTime();
    return isNaN(t) ? null : t;
  }

  // Axis B — content lifecycle. Returns 'dead'|'zombie'|'aging'|'confirmed'.
  // Null _lastActivity → oldest supported state (never observed to change). Per AC 2
  // Dev Notes: do NOT crash, do NOT silently render `confirmed`.
  function computeAxisB(s, thresholds) {
    // Story 3.10 B1: per-feature override beats the global thresholds.
    // Used by canary demo mode to compress aging/zombie/dead to seconds-scale
    // so the bucket walk is observable in a live demo.
    const override = s && s.thresholds_override && s.thresholds_override.operational_state;
    const t = override || (thresholds && thresholds.operational_state) || FALLBACK_THRESHOLDS.operational_state;
    if (!s) return 'dead';
    const lastMs = _lastActivity(s);
    if (lastMs == null) return 'dead';
    const age = (Date.now() - lastMs) / 86400000;
    if (age >= t.dead_days_threshold) return 'dead';
    if (age >= t.zombie_days_threshold) return 'zombie';
    if (age >= t.aging_days_threshold) return 'aging';
    return 'confirmed';
  }

  // Axis C — operational liveness. Current source claim, does not age.
  // 'open'  = state.open=true   → green dot
  // 'shut'  = state.open=false  → dimmed green dot (operator-declared closed-right-now)
  // 'opt-out' = state field absent/unknown → C contributes nothing, fall through.
  function computeAxisC(s) {
    if (!s || s.open_now === undefined || s.open_now === null) return 'opt-out';
    return s.open_now === true ? 'open' : 'shut';
  }

  // Combined marker — precedence (per user, Axis C iteration):
  //   dead/zombie/aging (B) → broken (A) → open/shut (C) → confirmed → seeded.
  // Rationale: long-term silence (B) is louder than a transient endpoint blip (A);
  // a broken endpoint is louder than the current open/shut claim (we can't trust it).
  function computeMarker(s) {
    if (!s) return 'seeded';
    const b = computeAxisB(s, state.thresholds);
    if (_lastActivity(s) != null && (b === 'dead' || b === 'zombie' || b === 'aging')) return b;
    const a = computeAxisA(s, state.thresholds);
    if (a === 'broken' && s.observed_at) return 'broken';
    const c = computeAxisC(s);
    if (c === 'open') return 'open';
    if (c === 'shut') return 'shut';
    if (_lastActivity(s) != null || s.observed_at) return 'confirmed';
    return 'seeded';
  }

  // GL feature-state selection (replaces DOM classList). Clears the prior selection,
  // flags the current one. Guarded — the source may not be loaded yet on cold deep-links.
  function highlightSelected() {
    if (!map || !map.getSource('spaces')) return;
    if (state._fsSelected && state._fsSelected !== state.selectedId) {
      try { map.setFeatureState({ source: 'spaces', id: state._fsSelected }, { selected: false }); } catch {}
    }
    if (state.selectedId) {
      try { map.setFeatureState({ source: 'spaces', id: state.selectedId }, { selected: true }); } catch {}
    }
    state._fsSelected = state.selectedId;
  }

  function showDetail(id) {
    state.selectedId = id;
    highlightSelected();
    renderDetail();
    // If add-url is open, don't hijack; else open detail drawer
    if (state.openDrawer !== 'addurl') setDrawer('detail');
  }

  function selectSpace(id, opts = {}) {
    // Opened from a Find result: on a phone the card replaces Find, so it offers the way back.
    state._detailFromFind = !!opts.fromFind;
    const target = state.spaces.find((x) => x.id === id);
    // A network opens as a network (M1): its members filtered and in view, its card.
    if (target && isNetwork(target)) { openNetwork(target.uri); return; }
    showDetail(id);
    if (opts.fly) {
      const s = state.spaces.find((x) => x.id === id);
      if (s && s.coordinates) map.flyTo({ center: [s.coordinates.lon, s.coordinates.lat], zoom: Math.max(map.getZoom(), 8), speed: 1.2 });
    }
  }

  // ───────────────────────────── camera fit
  function flyToOverview() {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor((s.length - 1) * p)]; };
    const places = state.spaces.filter((s) => !isNetwork(s));
    const lons = places.map(s => s.coordinates?.lon).filter(v => typeof v === 'number' && v >= -180 && v <= 180);
    const lats = places.map(s => s.coordinates?.lat).filter(v => typeof v === 'number' && v >= -90 && v <= 90);
    if (lons.length < 2 || lats.length < 2) return;
    map.fitBounds([[pct(lons, 0.05), pct(lats, 0.05)], [pct(lons, 0.95), pct(lats, 0.95)]],
      { padding: 80, maxZoom: 7, animate: !reduce });
  }

  let _fitTimer = null;
  function fitToMatches(matches) {
    matches = matches.filter((s) => !isNetwork(s)); // a network's point is its area's centre, not a place
    if (!matches.length || matches.length > 400) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (matches.length === 1) {
      map.flyTo({ center: [matches[0].coordinates.lon, matches[0].coordinates.lat], zoom: 13, animate: !reduce });
      return;
    }
    const lons = matches.map((s) => s.coordinates?.lon).filter((v) => typeof v === 'number');
    const lats = matches.map((s) => s.coordinates?.lat).filter((v) => typeof v === 'number');
    if (lons.length < 2) return;
    map.fitBounds(
      [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
      { padding: 80, maxZoom: 11, animate: !reduce }
    );
  }
  function debouncedFit(matches) {
    clearTimeout(_fitTimer);
    _fitTimer = setTimeout(() => fitToMatches(matches), 350);
  }

  // ───────────────────────────── filtering
  function normalize(str) {
    return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  // A space's search text, normalised once per loaded file (a WeakMap: a fresh ingest makes fresh
  // objects, so nothing goes stale). Missing fields are left out, so a space without a city no
  // longer matches the word "undefined".
  const _searchText = new WeakMap();
  function searchText(s) {
    let hay = _searchText.get(s);
    if (hay === undefined) {
      const nets = s.network_memberships || [];
      hay = normalize([
        s.name, s.city, countryLabel(s.country_code), s.country_code,
        ...(s.specialties || []), ...nets, ...nets.map((n) => networkName(n)),
      ].filter(Boolean).join(' '));
      _searchText.set(s, hay);
    }
    return hay;
  }

  function filteredSpaces() {
    const f = state.filters;
    const q = normalize(state.search.trim());
    return state.spaces.filter((s) => {
      if (f.networks.size && !(s.network_memberships || []).some((n) => f.networks.has(n))) return false;
      if (f.countries.size && !f.countries.has(s.country_code)) return false;
      if (f.statuses.size) {
        const tag = computeMarker(s);
        if (!f.statuses.has(tag)) return false;
      }
      if (f.specialties.size && !(s.specialties || []).some((sp) => f.specialties.has(sp))) return false;
      if (q.length >= 2 && !searchText(s).includes(q)) return false;
      return true;
    });
  }

  function updateCounts(visible = filteredSpaces()) {
    if (IS_EMBED) return; // all targets are hidden chrome in embed mode
    const total = state.spaces.length;
    $('#results-count').textContent = String(visible.length);
    $('#drawer-count').textContent = `${visible.length} / ${total}`;
    renderResultsList(visible);
    renderPresetPreview();
  }

  // ───────────────────────────── filter chips
  // Returns spaces matching all active filters EXCEPT the named group — so chip counts
  // for that group reflect "how many would match if I add this chip" rather than the
  // already-filtered set (which would collapse unselected chips to 0).
  function filteredSpacesExcluding(excludeGroup) {
    const f = state.filters;
    const q = normalize(state.search.trim());
    return state.spaces.filter((s) => {
      if (excludeGroup !== 'networks' && f.networks.size && !(s.network_memberships || []).some((n) => f.networks.has(n))) return false;
      if (excludeGroup !== 'countries' && f.countries.size && !f.countries.has(s.country_code)) return false;
      if (excludeGroup !== 'statuses' && f.statuses.size) {
        if (!f.statuses.has(computeMarker(s))) return false;
      }
      if (excludeGroup !== 'specialties' && f.specialties.size && !(s.specialties || []).some((sp) => f.specialties.has(sp))) return false;
      if (q.length >= 2 && !searchText(s).includes(q)) return false;
      return true;
    });
  }

  function buildFilterChips() {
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

  function renderChips(selector, values, set, opts = {}, base = null, hideZero = false) {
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

  function chipMatches(selector, s, val) {
    if (selector === '#chips-network') return (s.network_memberships || []).includes(val);
    if (selector === '#chips-country') return s.country_code === val;
    if (selector === '#chips-status') return computeMarker(s) === val;
    if (selector === '#chips-spec') return (s.specialties || []).includes(val);
    return false;
  }

  const COUNTRY_LABELS = {
    FR: '🇫🇷 France', DE: '🇩🇪 Germany', BE: '🇧🇪 Belgium', NL: '🇳🇱 Netherlands',
    CH: '🇨🇭 Switzerland', AT: '🇦🇹 Austria', LU: '🇱🇺 Luxembourg',
    GB: '🇬🇧 United Kingdom', IT: '🇮🇹 Italy', ES: '🇪🇸 Spain',
    CZ: '🇨🇿 Czechia', PL: '🇵🇱 Poland', SI: '🇸🇮 Slovenia', RS: '🇷🇸 Serbia',
    DK: '🇩🇰 Denmark', SE: '🇸🇪 Sweden', NO: '🇳🇴 Norway', FI: '🇫🇮 Finland',
    // A place at sea, outside any country (2026-11-20): UN/LOCODE's code, in ISO 3166's user-assigned range.
    XZ: '🌊 International waters',
    'sol-3': '🌍 Sol-3', // the canary's code before XZ: kept for a snapshot that still says it
  };
  function countryLabel(c) { return COUNTRY_LABELS[c] || c; }

  // A network (2026-11-19) serves areas, each {code, name} (an ISO 3166 code and the name its file
  // gives), rather than sitting at an address. No name (a file of the first shape, a bare code):
  // a country by the browser's own English name for it, Belgium's regions from the list below,
  // any other code as itself.
  const AREA_NAMES = { 'BE-VLG': 'Flanders', 'BE-WAL': 'Wallonia', 'BE-BRU': 'Brussels' };
  let regionNames = null;
  try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { regionNames = null; }
  function areaLabel(area) {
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
  function isNetwork(s) { return !!s && s.kind === 'network'; }
  // "Network · Flanders": the line a network has where a space has its address, on its card and in Find.
  function networkAreaLine(s) {
    const areas = (s.area_served || []).map((a) => areaLabel(a)).filter(Boolean);
    return areas.length ? 'Network · ' + areas.join(', ') : 'Network';
  }

  // ───────────────────────────── networks (M1, 2026-11-19)
  // A network is its own entity, `urn:mak:network/<slug>`: the IRI its members name with mom:memberOf.
  function networkByUri(iri) { return (state.networksByUri && state.networksByUri.get(iri)) || null; }
  // Its name when the network is on the map, else the slug its members give (a seeded label: VOW).
  function networkName(iri) {
    const n = networkByUri(iri);
    return n && n.name ? n.name : String(iri).split('/').pop().replace(/-/g, ' ').toUpperCase();
  }
  // The member spaces: the ids the map materialized (`members`), else those that name its IRI.
  function membersOf(n) {
    if (Array.isArray(n.members)) {
      const byId = new Map(state.spaces.map((x) => [x.id, x]));
      return n.members.map((id) => byId.get(id)).filter((x) => x && !isNetwork(x));
    }
    return state.spaces.filter((x) => !isNetwork(x) && (x.network_memberships || []).includes(n.uri));
  }
  // The box an embed of the network opens on: its members, with a margin; no member, its area's centre.
  function networkBbox(n) {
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
  // A network chip, badge or row: (a) its members as the filter, (b) them in view, (c) its card.
  // `additive`: a chip in Find adds to the networks already chosen; a badge or a row shows that one network.
  function openNetwork(iri, opts = {}) {
    if (!opts.additive) {
      state.filters.networks.clear();
      state.search = '';
      const si = $('#search-input');
      if (si) si.value = '';
    }
    state.filters.networks.add(iri);
    buildFilterChips();
    refreshSpacesLayer();
    clearTimeout(_fitTimer);
    const n = networkByUri(iri);
    const inView = filteredSpaces().filter((x) => !isNetwork(x));
    if (inView.length) fitToMatches(inView);
    else if (n && n.coordinates && map) map.flyTo({ center: [n.coordinates.lon, n.coordinates.lat], zoom: 6, speed: 1.2 });
    if (n) showDetail(n.id);
    else setDrawer('find'); // a network only its members name: the filtered list is what there is to see
  }
  // A network a space belongs to, as a button that opens it (on the card; a plain tag in an embed).
  function networkBadge(iri) {
    const name = networkName(iri);
    if (IS_EMBED) return el('span', { class: 'sp-badge sp-badge-tag' }, [name]);
    return el('button', {
      class: 'sp-badge sp-badge-tag sp-badge-link', type: 'button',
      title: `Show the ${name} network`, onclick: () => openNetwork(iri),
    }, [name]);
  }

  function unique(arr) { return Array.from(new Set(arr)); }

  // ───────────────────────────── results list
  function renderResultsList(visible) {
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
      const kind = computeMarker(s);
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

  // ───────────────────────────── detail drawer helpers
  function _logoPlaceholder() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '22'); svg.setAttribute('height', '22'); svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('fill', 'none');
    svg.innerHTML = '<rect x="3" y="3" width="14" height="14" stroke="#8a8070" stroke-width="1.4"/><circle cx="7" cy="7.5" r="1.4" fill="#8a8070"/><polyline points="3,14 7,10 10,13 13,10 17,14" stroke="#8a8070" stroke-width="1.4" fill="none"/>';
    return svg;
  }

  // Detect double-encoded UTF-8 (mojibake) in a space's text fields — e.g. an
  // endpoint that serves "Universität" as "UniversitÃ¤t". We never repair the
  // data (the raw snapshot stays byte-for-byte as served); we only surface the
  // anomaly to coordinators in the Source Data zone. The signature is a stray
  // Ã/Â immediately followed by another high code point.
  const _MOJIBAKE_RE = /[\u00C2\u00C3][\u0080-\u00FF]/;
  function _detectEncodingIssue(s) {
    const sample = s.address || '';
    if (_MOJIBAKE_RE.test(sample)) return sample;
    for (const f of [s.name, s.description, s.opening_hours, s.next_event]) {
      if (typeof f === 'string' && _MOJIBAKE_RE.test(f)) return f;
    }
    return null;
  }

  // Contact pictos: the design system's ContactPicto (tokens/icons/contact.svg) for the handle types home
  // writes, keyed like home's tree; the older SpaceAPI keys keep theirs. A key with no picto shows a tag.
  const CONTACT_ICONS = {
    email: '<path d="M1.5 3h11l-5.5 5L1.5 3zm-1 1v7.5c0 .3.2.5.5.5h12c.3 0 .5-.2.5-.5V4l-6.5 5.5L.5 4z"/>',
    phone: '<path d="M3.3 1.5 5 1.3l1.1 2.9-1.3.9a7 7 0 0 0 4.1 4.1l.9-1.3 2.9 1.1-.2 1.7c-.1.6-.6 1-1.2 1A10.4 10.4 0 0 1 2.3 2.7c0-.6.4-1.1 1-1.2z"/>',
    matrix: '<path d="M1 1.5h2.5v1.3H2.3v8.4h1.2v1.3H1zM13 1.5h-2.5v1.3h1.2v8.4h-1.2v1.3H13zM4.3 4.8h1.1v.6c.3-.4.8-.7 1.4-.7.6 0 1 .3 1.2.7.3-.4.8-.7 1.4-.7 1 0 1.5.6 1.5 1.7v3H9.8V6.6c0-.6-.2-.8-.6-.8s-.7.3-.7.8v2.8H7.4V6.6c0-.6-.2-.8-.6-.8s-.7.3-.7.8v2.8H4.3z"/>',
    signal: '<path d="M7 1.5a5.5 5.5 0 0 0-4.8 8.2L1.5 12.5l2.9-.7A5.5 5.5 0 1 0 7 1.5zm0 1.4a4.1 4.1 0 1 1-2.2 7.6l-.3-.2-1 .3.3-1-.2-.3A4.1 4.1 0 0 1 7 2.9z"/>',
    telegram: '<path d="M12.8 2.2 1.3 6.6c-.6.2-.6 1 0 1.2l2.8.9 1.1 3.4c.1.4.6.5.9.2l1.6-1.5 2.9 2.1c.4.3.9.1 1-.4l2-9.5c.1-.6-.4-1-.8-.8zM5.2 8.5l5.4-3.6-4.2 4.3-.3 1.9z"/>',
    discord: '<path d="M11.6 3.2a10 10 0 0 0-2.5-.8l-.3.6a9 9 0 0 0-3.6 0l-.3-.6a10 10 0 0 0-2.5.8C.8 5.6.4 7.9.6 10.2a10 10 0 0 0 3 1.5l.6-1-1-.5.3-.2a7 7 0 0 0 7 0l.3.2-1 .5.6 1a10 10 0 0 0 3-1.5c.3-2.7-.4-5-1.8-7zM5.2 8.8c-.6 0-1-.5-1-1.2s.4-1.2 1-1.2 1 .6 1 1.2-.4 1.2-1 1.2zm3.6 0c-.6 0-1-.5-1-1.2s.4-1.2 1-1.2 1 .6 1 1.2-.4 1.2-1 1.2z"/>',
    mattermost: '<path d="M8.7 1.5 6.2 5.6a1.6 1.6 0 1 0 2.8 1.6l.3-4.7zM5.6 2a5.4 5.4 0 1 0 5.6.5l-.1 1.6a4 4 0 1 1-5.8-.7z"/>',
    link: '<path d="M6 8a2.5 2.5 0 0 0 3.5 0l2-2A2.5 2.5 0 0 0 8 2.5l-.8.8.9.9.8-.8a1.2 1.2 0 0 1 1.7 1.7l-2 2a1.2 1.2 0 0 1-1.7 0zM8 6a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 6 11.5l.8-.8-.9-.9-.8.8a1.2 1.2 0 0 1-1.7-1.7l2-2a1.2 1.2 0 0 1 1.7 0z"/>',
    twitter: '<path d="M13 1.5L8.5 6.7l5 5.8H11L7.5 8.4 3.5 12.5H1l4.7-5.4L1.2 1.5H4L7.2 5l3.7-3.5H13z"/>',
    mastodon: '<path d="M7 1C4.2 1 2 3 2 5.5v3C2 10.5 3.8 12 6 12c.4.6.9 1 1 1s.6-.4 1-1c2.2 0 4-1.5 4-3.5v-3C12 3 9.8 1 7 1zm0 1.5c2 0 3.5 1.3 3.5 3V9c0 1.1-1.1 2-2.5 2l-.4.6-.6-.6C5.6 11 4.5 10.1 4.5 9V5.5C4.5 4.3 5.8 2.5 7 2.5zM5.5 5v3.5h1V5h-1zm2 0v3.5h1V5h-1z"/>',
    facebook: '<path d="M8.5 2H7C5.9 2 5 2.9 5 4v1H3.5v2H5v5h2V7h1.5l.5-2H7V4.2c0-.4.2-.7.7-.7H8.5V2z"/>',
  };
  const CONTACT_TAGS = { irc: '[#]', website: '↗', ml: '↗', foursquare: '[fs]' };

  function _contactChannel(key) {
    let node;
    if (CONTACT_ICONS[key]) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 14 14'); svg.setAttribute('fill', 'currentColor');
      svg.setAttribute('width', '15'); svg.setAttribute('height', '15');
      svg.innerHTML = CONTACT_ICONS[key];
      node = svg;
    } else {
      node = document.createTextNode(CONTACT_TAGS[key] || '[' + String(key).slice(0, 2) + ']');
    }
    return node;
  }

  // A space's contact as a list of handles: a Turtle file's list as the map read it (mom-home #39), or a
  // SpaceAPI contact object (one value per key), which is still how JSON sources and older snapshots hold it.
  function _contactHandles(contact) {
    if (Array.isArray(contact)) {
      return contact.filter((h) => h && typeof h.type === 'string' && typeof h.value === 'string');
    }
    if (contact && typeof contact === 'object') {
      return Object.entries(contact).filter(([, v]) => typeof v === 'string').map(([type, value]) => ({ type, value }));
    }
    return [];
  }

  // mailto: for an email handle (SpaceAPI's email, ml, issue_mail), tel: for a phone one; else null.
  const _EMAIL_RE = /^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/;
  function _contactHref(type, value) {
    const v = String(value || '').trim();
    if (/^(mailto|tel):/i.test(v)) return v;
    const t = String(type || '').toLowerCase();
    if (['email', 'ml', 'issue_mail'].includes(t) && _EMAIL_RE.test(v)) return 'mailto:' + v;
    if ((t === 'phone' || t.startsWith('phone_')) && /^\+?[\d\s\-.()/]{5,}$/.test(v)) {
      // "+32 (0)2 …": the (0) is dialled only from inside the country, never after the +32.
      const num = v.startsWith('+') ? v.replace(/\(0\)/g, '') : v;
      return 'tel:' + num.replace(/[\s()/]/g, '');
    }
    return null;
  }

  // ───────────────────────────── detail drawer
  function renderDetail() {
    const body = $('#detail-body');
    body.innerHTML = '';
    const s = state.spaces.find((x) => x.id === state.selectedId);
    if (!s) {
      body.appendChild(el('div', { style: { padding: '24px', color: 'var(--muted)' } }, ['Click a pin to see details.']));
      return;
    }
    // On a phone the card replaces Find; this brings the same results back (desktop keeps both open).
    if (state._detailFromFind && !isDesktop()) {
      body.appendChild(el('button', {
        class: 'btn sp-back', type: 'button', style: { margin: '10px 14px 0' },
        onclick: () => setDrawer('find'),
      }, ['← Back to results']));
    }
    const kind = computeMarker(s);
    // A network's card (M1, 2026-11-19): a variant of the space's, under its own title.
    const net = isNetwork(s);
    const drawerHead = document.querySelector('#drawer-detail .drawer-head');
    const heading = drawerHead && drawerHead.querySelector('h2');
    if (heading) heading.textContent = net ? 'Network' : 'Space Profile';
    $('#drawer-detail').setAttribute('aria-label', net ? 'Network' : 'Space profile');
    // Share CTA in drawer header (hidden on mobile via CSS)
    let shareBtn = drawerHead && drawerHead.querySelector('.share-cta');
    const SHARE_SVG = '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px"><circle cx="11" cy="3" r="1.6"/><circle cx="11" cy="11" r="1.6"/><circle cx="3" cy="7" r="1.6"/><line x1="9.7" y1="3.7" x2="4.3" y2="6.3"/><line x1="4.3" y1="7.7" x2="9.7" y2="10.3"/></svg>';
    if (drawerHead && !shareBtn) {
      shareBtn = el('button', { class: 'share-cta', title: 'Copy profile link', style: { marginLeft: 'auto', width: '28px', height: '28px', border: '1.5px solid var(--rule)', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', cursor: 'pointer', borderRadius: '2px', marginRight: '0' } }, []);
      shareBtn.innerHTML = SHARE_SVG;
      const closeBtn = drawerHead.querySelector('.close');
      drawerHead.insertBefore(shareBtn, closeBtn);
    }
    if (shareBtn) {
      shareBtn.onclick = () => {
        // Story 5.0 AC5 — append coords so the shared link opens local-first (viewport-first).
        // A network's link opens it (its members, its card): no point of its own to centre on.
        const url = window.location.origin + '/?space=' + s.id
          + (net ? '' : `&lat=${s.coordinates.lat.toFixed(5)}&lon=${s.coordinates.lon.toFixed(5)}`);
        navigator.clipboard.writeText(url).then(() => {
          shareBtn.textContent = '✓';
          setTimeout(() => { shareBtn.innerHTML = SHARE_SVG; }, 1500);
        }).catch(() => {});
      };
    }

    // ── Hero ──
    const logoBox = el('div', { class: 'sp-logo' });
    if (s.logo) {
      const img = document.createElement('img');
      img.src = s.logo;
      img.alt = '';
      img.onerror = () => { img.remove(); logoBox.classList.add('is-placeholder'); logoBox.appendChild(_logoPlaceholder()); };
      logoBox.appendChild(img);
    } else {
      logoBox.classList.add('is-placeholder');
      logoBox.appendChild(_logoPlaceholder());
    }
    const badgeKindClass = { open: 'sp-badge-open', shut: 'sp-badge-shut', confirmed: 'sp-badge-confirmed', broken: 'sp-badge-broken', seeded: 'sp-badge-seeded' };
    body.appendChild(el('div', { class: 'sp-hero' }, [
      el('div', { class: 'sp-name-row' }, [
        el('div', { class: 'sp-name' }, [s.name]),
        logoBox,
      ]),
      // A network has no address: it serves an area (2026-11-19).
      net
        ? el('div', { class: 'sp-address' }, [networkAreaLine(s)])
        : el('div', { class: 'sp-address' }, [s.address || el('em', { class: 'sp-fact-empty' }, ['address not provided'])]),
      el('div', { class: 'sp-badges-row' }, [
        el('span', { class: `sp-badge ${badgeKindClass[kind] || 'sp-badge-tag'}` }, [statusLabel(kind)]),
        ...(s.network_memberships || []).map((n) => networkBadge(n)),
        s.open_for_hosting ? el('span', { class: 'sp-badge sp-badge-tag' }, ['open for hosting']) : null,
      ]),
    ]));

    // ── Synthetic canary label (Mother Sand only) ──
    if (s.id === 'mother-sands') {
      const observedAt = s.observed_at || null;
      const ageStr = observedAt ? `Snapshot age: ${timeAgo(observedAt)} ago (observed_at: ${observedAt})` : 'No clean snapshot yet';
      body.appendChild(el('div', { class: 'sp-canary-label', style: { padding: '8px 16px', background: 'var(--rule)', borderRadius: '2px', margin: '8px 0', fontSize: '0.82em', color: 'var(--paper)', lineHeight: '1.4' } }, [
        el('strong', {}, ['Synthetic reference space']),
        ' — Mother Sand is MOM\'s diagnostic canary — a reference space we control to test our own data pipeline.',
        el('div', { style: { marginTop: '4px', fontFamily: 'monospace' } }, [ageStr]),
      ]));
    }

    // ── Status bar (non-seeded) ──
    if (kind !== 'seeded') {
      const dotClass = ['aging', 'zombie'].includes(kind) ? 'sp-dot sp-dot-stale'
        : kind === 'broken' ? 'sp-dot sp-dot-error' : 'sp-dot';
      const phrase = statusPhrase(kind, s);
      const lastMs = _lastActivity(s);
      body.appendChild(el('div', { class: 'sp-status-bar' }, [
        el('div', { class: 'sp-status-left' }, [
          el('div', { class: dotClass }),
          el('span', {}, [phrase]),
        ]),
        el('div', { class: 'sp-status-right' }, [
          'updated ' + (lastMs != null ? timeAgo(new Date(lastMs).toISOString()) + ' ago' : 'unknown')
        ]),
      ]));
    }

    // ── Quick Facts (non-seeded; a network's always) ──
    if (kind !== 'seeded' || net) {
      const factsKids = [
        el('span', { class: 'sp-fact-key' }, ['Description']),
        el('span', { class: 'sp-fact-val' }, [s.description || el('em', { class: 'sp-fact-empty' }, ['—'])]),
        el('span', { class: 'sp-fact-key' }, ['Website']),
        el('span', { class: 'sp-fact-val' }, [s.website
          ? el('a', { href: s.website, target: '_blank', rel: 'noopener' }, [s.website.replace(/^https?:\/\//, '')])
          : el('em', { class: 'sp-fact-empty' }, ['—'])]),
      ];
      if (!net) {
        factsKids.push(el('span', { class: 'sp-fact-key' }, ['Hours']));
        factsKids.push(el('span', { class: 'sp-fact-val' }, [s.opening_hours || el('em', { class: 'sp-fact-empty' }, ['—'])]));
        // Next event — always rendered (— when missing) so visitors see the gap
        factsKids.push(el('span', { class: 'sp-fact-key' }, ['Next event']));
        factsKids.push(el('span', { class: 'sp-fact-val' }, [s.next_event || el('em', { class: 'sp-fact-empty' }, ['—'])]));
      } else if (s.opening_hours) {
        // A network has no door: its schema:openingHours are when it answers (M1). Shown only when given.
        factsKids.push(el('span', { class: 'sp-fact-key' }, ['Contact hours']));
        factsKids.push(el('span', { class: 'sp-fact-val' }, [s.opening_hours]));
      }

      // Contact — always rendered
      factsKids.push(el('span', { class: 'sp-fact-key' }, ['Contact']));
      const hasContact = _contactHandles(s.contact).length > 0;
      // Each handle: its picto; a link opens (http(s) in a new tab, an email address in the mail app,
      // a phone number in the dialler), anything else (IRC, Matrix, a handle) is copied.
      const channelsFor = (contact) => {
        const channelsDiv = el('div', { class: 'sp-channels' });
        for (const { type, value } of _contactHandles(contact)) {
          const opens = /^https?:\/\//i.test(value);
          const dial = _contactHref(type, value);
          const btn = el('button', { class: 'sp-channel', title: `${type}: ${value}`, 'aria-label': `${type}: ${value}`, type: 'button' }, []);
          btn.appendChild(_contactChannel(type));
          btn.addEventListener('click', () => {
            if (opens) {
              window.open(value, '_blank', 'noopener');
            } else if (dial) {
              window.location.href = dial;
            } else {
              navigator.clipboard.writeText(value).then(() => {
                btn.textContent = '✓';
                setTimeout(() => { btn.innerHTML = ''; btn.appendChild(_contactChannel(type)); }, 1500);
              }).catch(() => {});
            }
          });
          channelsDiv.appendChild(btn);
        }
        return channelsDiv;
      };
      if (hasContact) {
        factsKids.push(el('span', { class: 'sp-fact-val' }, [channelsFor(s.contact)]));
      } else {
        const contactVal = el('span', { class: 'sp-fact-val' }, [el('em', { class: 'sp-fact-empty' }, ['—'])]);
        factsKids.push(contactVal);
        // A Turtle space (Story 14.7) keeps its contact handles in its own file, not in the index:
        // the card reads them from the source as the map last read it.
        if ((kind !== 'seeded' || net) && s.id) {
          fetch(`/api/space/${encodeURIComponent(s.id)}/raw`)
            .then(r => r.json())
            .then(result => {
              const c = result && result.contact;
              if (_contactHandles(c).length && contactVal.isConnected) {
                contactVal.innerHTML = '';
                contactVal.appendChild(channelsFor(c));
              }
            })
            .catch(() => {});
        }
      }
      body.appendChild(el('div', { class: 'sp-section' }, [
        el('div', { class: 'sp-section-label' }, ['Quick Facts']),
        el('div', { class: 'sp-facts' }, factsKids),
      ]));
    }

    // ── Specialties ──
    if (s.specialties && s.specialties.length > 0) {
      body.appendChild(el('div', { class: 'sp-section' }, [
        el('div', { class: 'sp-section-label' }, ['Specialties']),
        el('div', { class: 'sp-pills' }, s.specialties.map((sp) => el('span', { class: 'sp-pill' }, [sp]))),
      ]));
    }

    // ── Members (a network): the spaces that say they belong to it, each opening its own card ──
    // A claim, not a confirmation: whether the network accepted them is in its roster, which is private (#127).
    if (net) {
      const members = membersOf(s).sort((a, b) => String(a.name).localeCompare(String(b.name)));
      const SHOWN = 50;
      const list = el('div', { class: 'sp-members' }, members.slice(0, SHOWN).map((m) => {
        const where = [m.city, countryLabel(m.country_code)].filter(Boolean).join(', ');
        return el('button', { class: 'result sp-member', type: 'button', onclick: () => selectSpace(m.id, { fly: true }) }, [
          el('span', { class: `pin-swatch ${computeMarker(m)}`, style: { marginTop: '2px' } }),
          el('div', { style: { flex: 1, minWidth: 0 } }, [
            el('div', { class: 'name' }, [m.name]),
            where ? el('div', { class: 'meta' }, [where]) : null,
          ]),
        ]);
      }));
      if (members.length > SHOWN) {
        list.appendChild(el('button', { class: 'btn', type: 'button', style: { marginTop: '8px' }, onclick: () => setDrawer('find') },
          [`All ${members.length} in Find →`]));
      }
      body.appendChild(el('div', { class: 'sp-section' }, [
        el('div', { class: 'sp-section-label' }, [`Members · ${members.length}`]),
        members.length ? el('div', { style: { fontSize: '13px', color: 'var(--muted)', margin: '4px 0 8px' } }, ["These spaces say they're part of this network."]) : null,
        members.length ? list
          : el('div', { class: 'sp-fact-empty' }, ['No space on the map says it is part of this network yet. A space shows here once its account asks to join.']),
      ]));
    }

    // ── Embed CTA (desktop-only via CSS) ──
    if (kind !== 'seeded' || net) {
      const embedBtn = el('button', { class: 'sp-embed-btn' }, []);
      embedBtn.innerHTML = '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px"><polyline points="4.5,3 1.5,7 4.5,11"/><polyline points="9.5,3 12.5,7 9.5,11"/><line x1="8.2" y1="2.5" x2="5.8" y2="11.5"/></svg> '
        + (net ? 'Embed this network →' : 'Embed this space →');
      embedBtn.addEventListener('click', () => (net ? embedNetwork(s.id) : embedSpace(s.id)));
      body.appendChild(el('div', { class: 'sp-section sp-embed-wrap' }, [embedBtn]));
    }

    // ── What your data unlocks / state banners ──
    // A network has none of the space's ladder (pin → card → SpaceAPI): no unclaimed banner, no Level up.
    // Its endpoint's health (broken, going quiet) is said as a space's is.
    {
      if (kind === 'seeded' && !net) {
        const bannerDiv = el('div', { class: 'sp-section', style: { cursor: 'pointer' } }, [
          el('div', { class: 'sp-section-label' }, ['Unclaimed space']),
          el('div', { style: { fontSize: '13px', color: 'var(--muted)', marginTop: '4px' } }, ['This space appears in a public directory. Register your endpoint to claim it and keep your information live on the map.']),
        ]);
        bannerDiv.addEventListener('click', () => setDrawer('addurl'));
        body.appendChild(bannerDiv);
      } else if (kind === 'broken') {
        const lastOkAgo = s.observed_at ? ` Last successful fetch ${timeAgo(s.observed_at)} ago.` : '';
        const headline = s.last_fetch_error || 'Endpoint unreachable';
        body.appendChild(el('div', { class: 'sp-section' }, [
          el('div', { class: 'sp-section-label' }, ['Endpoint issue']),
          el('div', { style: { fontSize: '13px', color: 'var(--error, #c0392b)', marginTop: '4px' } }, [`${headline}.${lastOkAgo}`]),
        ]));
      } else if (kind === 'aging') {
        const agingAgo = s.observed_at ? ` Last checked ${timeAgo(s.observed_at)} ago.` : '';
        body.appendChild(el('div', { class: 'sp-section' }, [
          el('div', { class: 'sp-section-label' }, ['Heads up']),
          el('div', { style: { fontSize: '13px', color: 'var(--muted)', marginTop: '4px' } }, [`Going quiet — no changes in a while. Data may be slightly stale.${agingAgo}`]),
        ]));
      } else if (kind === 'zombie') {
        const zombieAgo = s.observed_at ? ` Last checked ${timeAgo(s.observed_at)} ago.` : '';
        body.appendChild(el('div', { class: 'sp-section' }, [
          el('div', { class: 'sp-section-label' }, ['Heads up']),
          el('div', { style: { fontSize: '13px', color: 'var(--error, #c0392b)', marginTop: '4px' } }, [`No changes to this listing in months — information may be outdated.${zombieAgo}`]),
        ]));
      } else if (kind === 'dead') {
        body.appendChild(el('div', { class: 'sp-section' }, [
          el('div', { class: 'sp-section-label' }, ['Space status']),
          el('div', { style: { fontSize: '13px', color: 'var(--muted)', marginTop: '4px' } }, [`This listing has had no updates in ${silentFor(s)}. The space may have moved or closed: check its website before you visit.`]),
        ]));
      }

      // Stepped unlock section — confirmed or broken-with-guidance
      const showUnlock = !net && ((kind === 'confirmed') || (kind === 'broken' && s.next_unlock));
      if (showUnlock) {
        const unlockSection = el('div', { class: 'sp-section' }, [
          el('div', { class: 'sp-section-label' }, ['What your data unlocks']),
        ]);
        if (s.subset === 'spaceapi:compatible') {
          const step = el('div', { class: 'sp-unlock-step' }, [
            el('div', { class: 'sp-unlock-marker done' }, ['✓']),
            el('div', { class: 'sp-unlock-body' }, []),
          ]);
          step.querySelector('.sp-unlock-body').innerHTML = '<strong>Full SpaceAPI compatibility</strong> — interoperable with mapall.space.';
          unlockSection.appendChild(step);
        } else {
          const stepDone = el('div', { class: 'sp-unlock-step' }, [
            el('div', { class: 'sp-unlock-marker done' }, ['✓']),
            el('div', { class: 'sp-unlock-body' }, []),
          ]);
          stepDone.querySelector('.sp-unlock-body').innerHTML = "<strong>You're here.</strong> Space is registered on the map.";
          unlockSection.appendChild(stepDone);
          if (s.next_unlock) {
            const stepNext = el('div', { class: 'sp-unlock-step' }, [
              el('div', { class: 'sp-unlock-marker next' }, ['→']),
              el('div', { class: 'sp-unlock-body' }, []),
            ]);
            stepNext.querySelector('.sp-unlock-body').innerHTML = '<strong>Level up.</strong> ' + s.next_unlock.replace(/<|>/g, (c) => c === '<' ? '&lt;' : '&gt;');
            unlockSection.appendChild(stepNext);
          }
        }
        body.appendChild(unlockSection);
      }
    }

    // ── Source Data — desktop only, non-seeded ──
    if (window.innerWidth >= 768 && kind !== 'seeded') {
      const zone3 = el('div', { class: 'detail-section zone-source', style: { padding: '12px 14px' } }, [
        el('div', { class: 'sp-section-header' }, [
          el('div', { class: 'sp-section-label' }, ['Source Data']),
          s.endpoint_url ? el('a', { href: s.endpoint_url, target: '_blank', rel: 'noopener', class: 'sp-section-label', style: { textDecoration: 'none', marginBottom: '0' } }, ['↗ Open source']) : null,
        ]),
        el('div', { class: 'raw-content', style: { color: 'var(--muted)', fontSize: '11px' } }, ['Loading source data…']),
      ]);
      // Coordinator-facing data-quality flag — surfaced, never repaired (the raw
      // snapshot below stays exactly as the endpoint served it).
      const encIssue = _detectEncodingIssue(s);
      if (encIssue) {
        zone3.insertBefore(
          el('div', { class: 'sp-data-warning', style: { display: 'flex', gap: '6px', alignItems: 'flex-start', margin: '6px 0 2px', padding: '7px 9px', border: '1px solid var(--error, #c0392b)', borderRadius: '2px', fontSize: '11px', lineHeight: '1.4', color: 'var(--error, #c0392b)' } }, [
            el('span', { style: { flex: '0 0 auto' } }, ['⚠']),
            el('span', {}, ['Encoding issue in source — non-UTF-8 characters arrive corrupted (e.g. ', el('code', {}, [encIssue.match(_MOJIBAKE_RE)[0]]), '). The space owner should serve UTF-8; the raw response below is shown unaltered.']),
          ]),
          zone3.querySelector('.raw-content')
        );
      }
      body.appendChild(zone3);
      const rawEl = zone3.querySelector('.raw-content');

      const _loadZone3 = () => {
        if (!rawEl) return;
        rawEl.innerHTML = '';
        fetch(`/api/space/${s.id}/raw`)
          .then(r => r.json())
          .then(result => {
            if (!rawEl) return;
            rawEl.innerHTML = '';
            if (result.error || result.truncated) {
              rawEl.textContent = result.truncated ? 'Source data exceeds display limit.' : 'Source unavailable.';
              if (rawEl.parentElement) {
                rawEl.parentElement.querySelector('.sp-refresh-btn')?.remove();
                rawEl.parentElement.appendChild(_makeRefreshBtn(null));
              }
              return;
            }
            const isTurtle = result.mediaType === 'text/turtle';
            const termWrap = el('div', { class: 'sp-terminal-wrap' }, [
              el('div', { class: 'sp-terminal-head' }, [
                el('span', { class: 'sp-terminal-head-label' }, [isTurtle ? 'Turtle · Endpoint Response' : 'JSON · Endpoint Response']),
                el('span', { class: 'sp-terminal-head-meta' }, [s.observed_at ? new Date(s.observed_at).toLocaleString() : '—']),
              ]),
            ]);
            const pre = document.createElement('pre');
            if (isTurtle) {
              // The file as written, coloured token by token (textContent only).
              pre.className = 'turtle sp-terminal-body';
              pre.appendChild(turtleHighlight(String(result.raw || '')));
            } else {
              pre.className = 'json sp-terminal-body';
              pre.appendChild(jsonHighlight(result.raw));
            }
            termWrap.appendChild(pre);
            rawEl.appendChild(termWrap);
            const trustLine = el('div', { class: 'sp-trust-line' }, ['The map only reads & enhances your data — it never edits the source.']);
            rawEl.appendChild(trustLine);
            if (rawEl.parentElement) {
              rawEl.parentElement.querySelector('.sp-refresh-btn')?.remove();
              rawEl.parentElement.appendChild(_makeRefreshBtn(s.observed_at));
            }
          })
          .catch(() => {
            if (rawEl) {
              rawEl.textContent = 'Source unavailable.';
              if (rawEl.parentElement) {
                rawEl.parentElement.querySelector('.sp-refresh-btn')?.remove();
                rawEl.parentElement.appendChild(_makeRefreshBtn(null));
              }
            }
          });
      };

      const _makeRefreshBtn = (lastFetched) => {
        const btn = document.createElement('button');
        btn.className = 'sp-refresh-btn';
        btn.title = 'Refresh data from endpoint';
        btn.innerHTML = '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px"><path d="M12.5 2v3.5h-3.5"/><path d="M12.3 5.3A5.5 5.5 0 1 1 10.1 2.5"/></svg> Refresh from endpoint'
          + (lastFetched ? `<span class="sp-refresh-meta">fetched ${timeAgo(lastFetched)} ago</span>` : '');
        btn.addEventListener('click', () => {
          btn.disabled = true;
          btn.innerHTML = '… Refreshing';
          const msgEl = btn.nextSibling && btn.nextSibling.className === 'sp-refresh-msg' ? btn.nextSibling : null;
          if (msgEl) msgEl.remove();
          fetch(`/api/heartbeat-space/${s.id}`, { method: 'POST' })
            .then(r => r.json().then(body => ({ ok: r.ok, status: r.status, body })))
            .then(({ ok, status, body }) => {
              btn.innerHTML = '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px"><path d="M12.5 2v3.5h-3.5"/><path d="M12.3 5.3A5.5 5.5 0 1 1 10.1 2.5"/></svg> Refresh from endpoint';
              btn.disabled = false;
              if (status === 429) {
                const msg = document.createElement('span');
                msg.className = 'sp-refresh-msg';
                const retryAfter = body?.detail?.retry_after_seconds;
                msg.textContent = retryAfter ? `Refreshed recently — try again in ${retryAfter}s` : 'Refreshed recently — try again shortly';
                btn.after(msg);
                setTimeout(() => msg.remove(), 3000);
              } else if (ok) {
                fetch(DATA_URL, { cache: 'no-cache' })
                  .then(r => r.json())
                  .then(geoJson => {
                    ingestGeoJSON(geoJson);
                    refreshSpacesLayer();
                    renderDetail();
                  })
                  .catch(() => {})
                  .finally(() => _loadZone3());
              } else {
                const msg = document.createElement('span');
                msg.className = 'sp-refresh-msg sp-refresh-msg--error';
                msg.textContent = 'Refresh failed — try again later';
                btn.after(msg);
                setTimeout(() => msg.remove(), 3000);
              }
            })
            .catch(() => {
              btn.innerHTML = '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width:14px;height:14px"><path d="M12.5 2v3.5h-3.5"/><path d="M12.3 5.3A5.5 5.5 0 1 1 10.1 2.5"/></svg> Refresh from endpoint';
              btn.disabled = false;
              const msg = document.createElement('span');
              msg.className = 'sp-refresh-msg sp-refresh-msg--error';
              msg.textContent = 'Refresh failed — try again later';
              btn.after(msg);
              setTimeout(() => msg.remove(), 3000);
            });
        });
        return btn;
      };

      _loadZone3();
    }
  }

  function timeAgo(iso) {
    if (!iso) return 'never';
    const t = new Date(iso.endsWith('Z') ? iso : iso + 'Z').getTime();
    if (isNaN(t)) return 'unknown';
    const sec = (Date.now() - t) / 1000;
    if (sec < 60) return `${Math.round(sec)}s`;
    if (sec < 3600) return `${Math.round(sec / 60)}m`;
    if (sec < 86400) return `${Math.round(sec / 3600)}h`;
    return `${Math.round(sec / 86400)}d`;
  }


  function jsonHighlight(obj) {
    const txt = JSON.stringify(obj, null, 2);
    // minimal syntax highlight
    const frag = document.createDocumentFragment();
    const re = /("(?:\\(?:u[0-9a-fA-F]{4}|.)|[^"\\])*")(\s*:)?|(\btrue\b|\bfalse\b|\bnull\b)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
    let last = 0, m;
    while ((m = re.exec(txt))) {
      if (m.index > last) frag.appendChild(document.createTextNode(txt.slice(last, m.index)));
      if (m[1]) {
        const span = document.createElement('span');
        span.className = m[2] ? 'k' : 's';
        span.textContent = m[1] + (m[2] || '');
        frag.appendChild(span);
      } else if (m[3]) {
        const span = document.createElement('span');
        span.className = 'c'; span.textContent = m[3]; frag.appendChild(span);
      } else if (m[4]) {
        const span = document.createElement('span');
        span.className = 'n'; span.textContent = m[4]; frag.appendChild(span);
      }
      last = re.lastIndex;
    }
    if (last < txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
    return frag;
  }

  // Turtle source (Story 14.7), coloured like the JSON one with the same classes. Every
  // token goes in as textContent: the file is never parsed into the page as HTML.
  //   k: the name in a prefixed name, and `a` · s: strings · n: IRIs and numbers · c: prefixes (`schema:`), comments, @prefix, language tags
  const TURTLE_TOKENS = /("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(<[^<>\s]*>)|(#[^\n]*)|(@prefix\b|@base\b|\bPREFIX\b|\bBASE\b|@[a-zA-Z]+(?:-[a-zA-Z0-9]+)*|_:[\w.-]+)|((?:[A-Za-z][\w.-]*)?:[\w.%-]*|(?<![\w:])a(?![\w:]))|([-+]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  function turtleClass(m) {
    return m[1] ? 's' : m[2] ? 'n' : m[3] ? 'c' : m[4] ? 'c' : m[5] ? 'k' : 'n';
  }
  function turtleHighlight(txt) {
    const frag = document.createDocumentFragment();
    const re = new RegExp(TURTLE_TOKENS.source, 'g');
    let last = 0, m;
    while ((m = re.exec(txt))) {
      if (m[0] === '') { re.lastIndex++; continue; }
      if (m.index > last) frag.appendChild(document.createTextNode(txt.slice(last, m.index)));
      const add = (cls, text) => {
        if (!text) return;
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = text;
        frag.appendChild(span);
      };
      const colon = m[5] ? m[0].indexOf(':') : -1;
      if (colon >= 0) {
        // `schema:name`: the prefix recedes, the name carries the colour (like a JSON key).
        add('c', m[0].slice(0, colon + 1));
        add('k', m[0].slice(colon + 1));
      } else {
        add(turtleClass(m), m[0]);
      }
      last = re.lastIndex;
    }
    if (last < txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
    return frag;
  }

  // ───────────────────────────── preset & embed
  function applyUrlParams() {
    const p = new URLSearchParams(window.location.search);
    if (p.has('networks')) p.get('networks').split(',').filter(Boolean).forEach((n) => state.filters.networks.add(n));
    if (p.has('country'))  p.get('country').split(',').filter(Boolean).forEach((c) => state.filters.countries.add(c));
    if (p.has('status'))   p.get('status').split(',').filter(Boolean).forEach((s) => state.filters.statuses.add(s));
    if (p.has('specialty')) p.get('specialty').split(',').filter(Boolean).forEach((s) => state.filters.specialties.add(s));
    if (p.has('q')) state.search = p.get('q');
    // viewport + space selection applied after map loads
    const bbox = p.get('bbox');
    const center = p.get('center');
    const spaceId = p.get('space');
    // Story 5.0 AC5 — when ?lat/?lon were present, initMap already centered the map there
    // (viewport-first). state._initialViewport tells us to select WITHOUT a flyTo on cold load.
    const viewportFirst = state._initialViewport;
    if (bbox || center || spaceId) {
      map.once('load', () => {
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
            showEmbedPopup(target, computeMarker(target), [target.coordinates.lon, target.coordinates.lat]);
          } else {
            // viewport-first → no flyTo on cold load; legacy (?space only) → graceful fly (AC6).
            selectSpace(spaceId, { fly: !viewportFirst });
          }
        }
      });
    }
  }

  function renderPresetPreview() {
    const visible = filteredSpaces();
    $('#pp-count').textContent = String(visible.length);
    const parts = [];
    if (state.filters.networks.size) parts.push(`networks=${[...state.filters.networks].join(',')}`);
    if (state.filters.countries.size) parts.push(`country=${[...state.filters.countries].join(',')}`);
    if (state.filters.statuses.size) parts.push(`status=${[...state.filters.statuses].join(',')}`);
    if (state.filters.specialties.size) parts.push(`specialty=${[...state.filters.specialties].join(',')}`);
    if (state.search) parts.push(`q=${encodeURIComponent(state.search)}`);
    const q = parts.join('&') || 'all';
    $('#pp-filters').textContent = q;

    // A network's embed opens on its members (embedNetwork), wherever the map is looking now.
    const bbox = state.embed.bbox || (map ? (() => {
      const b = map.getBounds();
      return `${b.getWest().toFixed(2)},${b.getSouth().toFixed(2)},${b.getEast().toFixed(2)},${b.getNorth().toFixed(2)}`;
    })() : '—');

    const name = $('#preset-name').value.trim() || 'untitled-preset';
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const base = window.location.origin + window.location.pathname;
    const paramParts = [`preset=${slug}`, q !== 'all' ? q : null, `bbox=${bbox}`];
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

  function embedSpace(id) {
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
  function embedNetwork(id) {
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

  // ───────────────────────────── add URL
  let _addUrlOriginalHTML = null;

  function _resetAddUrlForm() {
    if (_addUrlOriginalHTML === null) return;
    // Skip if form is already in initial state (avoid double-init on first open)
    const result = $('#url-result');
    const input = $('#existing-url-input');
    if (result && !result.innerHTML && input && !input.value) return;
    $('.addurl-body').innerHTML = _addUrlOriginalHTML;
    _wireAddUrlHandlers();
  }

  function _wireAddUrlHandlers() {
    $('#btn-fetch-url').addEventListener('click', _onFetchUrl);
    const revealBtn = $('#btn-reveal-url');
    if (revealBtn) {
      revealBtn.addEventListener('click', () => {
        const fork = $('#url-fork');
        if (!fork) return;
        const opening = !fork.classList.contains('open');
        fork.classList.toggle('open', opening);
        revealBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
        if (opening) {
          // Focus after the reveal animation so the field is in place
          setTimeout(() => { const inp = $('#existing-url-input'); if (inp) inp.focus(); }, 300);
        }
      });
    }
    const ctaBtn = $('#btn-wizard-cta');
    if (ctaBtn) {
      ctaBtn.addEventListener('click', () => {
        // Home resumes its own draft; the map's origin never held one.
        window.open('https://home.mapsofmaking.org/', '_blank', 'noopener');
      });
    }
  }

  async function _onFetchUrl() {
    const out = $('#url-result');
    const url = $('#existing-url-input').value.trim();
    if (!url) { out.innerHTML = ''; out.appendChild(el('span', { style: { color: 'var(--accent)' } }, ['✗ enter a URL first.'])); return; }
    // Basic URL validation
    if (!url.startsWith('http://') && !url.startsWith('https://')) { out.innerHTML = ''; out.appendChild(el('span', { style: { color: 'var(--accent)' } }, ['✗ URL must start with http:// or https://'])); return; }
    out.innerHTML = ''; out.appendChild(el('span', { style: { color: 'var(--muted)' } }, ['→ resolving DNS…']));
    let data;
    try {
      const resp = await fetch('/api/validate-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (!resp.ok && resp.headers.get('content-type')?.includes('text/html')) {
        out.innerHTML = '';
        out.appendChild(el('span', { style: { color: 'var(--accent)' } }, [`✗ API error: HTTP ${resp.status} — backend may be down`]));
        return;
      }
      data = await resp.json();
    } catch (e) {
      out.innerHTML = '';
      out.appendChild(el('span', { style: { color: 'var(--accent)' } }, [`✗ Network error: ${e.message}`]));
      return;
    }

    const lines = [];
    let blocking = false;

    if (!data.reachable) {
      lines.push({ ok: false, text: `not reachable — ${escHtml(data.error || 'unreachable')}` });
      blocking = true;
    } else {
      lines.push({ ok: true, text: `reachable (${escHtml(data.status_code)} OK)` });
      if (!data.schema_valid) {
        lines.push({ ok: false, text: `schema not recognised — ${escHtml(data.error || 'missing name or space field')}` });
        blocking = true;
      } else {
        const schemaLabel = {
          'spaceapi:compatible': 'SpaceAPI v14 compatible',
          'mom:card': 'SpaceAPI — full detail card',
          'mom:required': 'SpaceAPI — pin only (missing website / opening hours)',
        }[data.subset] || 'schema recognised';
        lines.push({ ok: true, text: schemaLabel });
        lines.push({ ok: true, text: `name: ${escHtml(data.name_found)}` });
        if (!data.coords_found && data.placeable) {
          // A network serving an area named without an ISO code (2026-11-23): no position, none needed.
          lines.push({ ok: true, text: 'network: areas served, no position needed' });
        } else if (!data.coords_found) {
          lines.push({ ok: false, text: 'coordinates missing — add lat/lon under location or schema:geo' });
          blocking = true;
        } else {
          lines.push({ ok: true, text: `coordinates found (${escHtml(data.lat)}, ${escHtml(data.lon)})` });
        }
      }
    }

    out.innerHTML = lines.map((l, i) => {
      const icon = l.warn ? '⚠' : l.ok ? '✓' : '✗';
      const color = l.warn ? 'var(--yellow, #b8860b)' : l.ok ? 'var(--green)' : 'var(--accent)';
      return `<div class="check-line" style="--i:${i};animation-delay:calc(0.1s * var(--i));color:${color};">${icon} ${l.text}</div>`;
    }).join('');

    if (blocking) {
      out.innerHTML += '<div style="color:var(--muted);margin-top:6px;font-size:11px;">↩ Fix the issues above and try again.</div>';
      return;
    }

    const btn = el('button', { id: 'btn-confirm-register', class: 'btn btn-primary', style: 'margin-top:10px;' }, ['Confirm & register your space →']);
    out.appendChild(btn);

    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Registering…';
      let reg;
      // Stamp of the corpus we are looking at now, so the refetch below can tell
      // "the server rebuilt it" from "the server has not got to it yet".
      const baselineStamp = state.geojsonGeneratedAt;
      try {
        const resp = await fetch('/api/register-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        // Read as text first: nginx returns an HTML error page on 502/504, and
        // `resp.json()` would surface that as a JSON.parse complaint — the parser's
        // problem reported as the server's verdict.
        const raw = await resp.text();
        try {
          reg = JSON.parse(raw);
        } catch (_) {
          reg = null;
        }
        // An unreadable body means we do not know what happened server-side, and the
        // write may well have landed. Say exactly that rather than naming a status as
        // if it were a verdict — including on a 2xx, where "failed: HTTP 200" would be
        // the same lie in a new costume.
        if (!reg || typeof reg !== 'object') {
          if (resp.ok || resp.status >= 500) {
            throw new Error(`the server did not return a readable answer (HTTP ${resp.status}). Your space may still have been registered — reload the map before retrying.`);
          }
          throw new Error(`HTTP ${resp.status}`);
        }
        if (!resp.ok) throw new Error(reg.detail?.error || `HTTP ${resp.status}`);
      } catch (e) {
        btn.disabled = false;
        btn.textContent = 'Confirm & register your space →';
        out.appendChild(el('div', { style: { color: 'var(--accent)', marginTop: '6px' } }, [`✗ Registration failed: ${e.message}`]));
        return;
      }

      const spaceName = reg.space_name || 'Your space';
      // space_uri is "urn:mak:space/{slug}" — extract the slug as the local ID.
      // The server may return a URI whose slug differs from the one derived from the
      // submitted name (endpoint-dedup and claim-merge reuse the existing graph), so
      // trust the response over any local guess, and check the shape before using it
      // to navigate.
      // The map's id comes with the answer (`id`: a network's is network_<slug>, M1); parsing the IRI
      // is the fallback for an older link handler.
      const rawSpaceId = typeof reg.id === 'string' ? reg.id
        : ((reg.space_uri || '').startsWith('urn:mak:network/') ? 'network_' : '') + ((reg.space_uri || '').split('/').pop() || '');
      const spaceId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawSpaceId) ? rawSpaceId : null;
      const hasSpace = Boolean(spaceId);

      // Refresh map state — clear filters first so the new space is always visible
      state.filters.networks.clear();
      state.filters.countries.clear();
      state.filters.statuses.clear();
      state.filters.specialties.clear();
      // The server rematerializes spaces.geojson in a background task, so the first
      // refetch usually still holds the pre-registration corpus. Wait for a NEW
      // materialization stamp, not for the slug: a re-registration claims a space
      // that is already in the file, so a slug check would pass instantly against
      // stale data and report a flip that has not happened.
      // Backoff 1/2/4/8/16s ≈ 31s — the rematerialize is a whole-corpus rebuild.
      let corpusRebuilt = false;
      for (let attempt = 0; attempt < 6; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
        try {
          const geoResp = await fetch(DATA_URL, { cache: 'no-cache' });
          if (!geoResp.ok) continue;
          const geoJson = await geoResp.json();
          // A proxied error body parses as valid JSON and would empty the map.
          if (geoJson?.type !== 'FeatureCollection' || !Array.isArray(geoJson.features)) continue;
          const fresh = !baselineStamp || geoJson.generated_at !== baselineStamp;
          // Only pay for the re-ingest + chip rebuild when the payload actually
          // changed, so the user does not watch the filter bar flicker five times.
          if (!fresh && attempt > 0) continue;
          ingestGeoJSON(geoJson);
          if (state.selectedId && !state.spaces.find((s) => s.id === state.selectedId)) {
            state.selectedId = null;
          }
          buildFilterChips();
          refreshSpacesLayer();
          if (fresh) { corpusRebuilt = true; break; }
        } catch (_) { /* non-fatal — try again */ }
      }
      // Honest about what we actually observed: the registration is committed either
      // way (the server answered 200 before deferring the slow tail), but whether the
      // dot on the map reflects it yet is something we either saw or did not.
      const landed = corpusRebuilt && (!spaceId || state.spaces.some((s) => s.id === spaceId));

      // Build subset progress message
      const subset = reg.subset || 'none';
      const unlockMsg = reg.unlock_message;
      const nextUnlock = reg.next_unlock;
      const subsetBadge = subset !== 'none' ? `<span class="status-label" style="display:inline-block;margin-left:8px;">${escHtml(subset)}</span>` : '';

      let subsetSection = '';
      if (unlockMsg) {
        subsetSection = `
          <div style="margin-top:16px;padding:12px;background:var(--note-bg);border-radius:4px;">
            <div style="margin-bottom:8px;">Your data unlocks: <strong>${escHtml(unlockMsg)}</strong></div>
            ${nextUnlock ? `<div style="color:var(--muted);font-size:13px;">To unlock ${escHtml(reg.next_subset || 'full compatibility')}: ${escHtml(nextUnlock)}</div>` : ''}
            <div style="color:var(--muted);font-size:12px;margin-top:8px;">
              <a href="https://github.com/SpaceApi/schema" target="_blank" rel="noopener">See schema guide →</a>
            </div>
          </div>
        `;
      }

      // Two truths, told apart. `landed` = we saw the rebuilt corpus carry the space;
      // otherwise the write is committed but the map has not caught up, and claiming
      // a flip we did not observe is the same false verdict as the old parse error,
      // pointing the other way.
      const headline = landed
        ? `✓ ${escHtml(spaceName)} is live on the map!${subsetBadge}`
        : `✓ ${escHtml(spaceName)} is registered.${subsetBadge}`;
      const subline = landed
        ? 'Your pin has flipped from ⚪ to 🔵.'
        : 'The map is still rebuilding — your pin will appear within a minute. Reload if you want to watch for it.';
      $('.addurl-body').innerHTML = `
        <div style="text-align:center;padding:20px 0;">
          <div style="font-size:22px;margin-bottom:8px;">${headline}</div>
          <div style="color:var(--muted);margin-bottom:18px;">${subline}</div>
          ${subsetSection}
          ${landed ? '<div style="color:var(--muted);font-size:12px;margin-top:16px;">Opening your space profile…</div>' : ''}
        </div>`;
      // Only fly to the profile when the space is actually in state.spaces — otherwise
      // selectSpace would open on nothing.
      if (hasSpace && landed) {
        setTimeout(() => {
          closeDrawer('addurl');
          selectSpace(spaceId, { fly: true });
        }, unlockMsg ? 4000 : 2000);
      }
    });
  }

  function initAddUrl() {
    _addUrlOriginalHTML = $('.addurl-body').innerHTML;
    _wireAddUrlHandlers();
  }

  // ───────────────────────────── drawers / UI wiring
  const DRAWER_IDS = {
    find: 'drawer-find', preset: 'drawer-preset',
    addurl: 'drawer-addurl', detail: 'drawer-detail', bot: 'bot-drawer',
  };
  // Desktop has room for Find (left) and a space's card (right) side by side; a phone has one sheet.
  const _desktopMQ = window.matchMedia ? window.matchMedia('(min-width: 768px)') : null;
  function isDesktop() { return _desktopMQ ? _desktopMQ.matches : window.innerWidth >= 768; }
  function isDrawerOpen(name) {
    const node = document.getElementById(DRAWER_IDS[name]);
    return !!node && node.classList.contains('open');
  }
  // state.openDrawer is the drawer in front (the one Esc closes). On desktop, Find may stay open
  // behind a card opened from its results, so browsing results does not mean reopening Find.
  function setDrawer(name) {
    if (!name) { if (state.openDrawer) closeDrawer(state.openDrawer); return; }
    const keepFind = name === 'detail' && isDesktop();
    for (const other of Object.keys(DRAWER_IDS)) {
      if (other !== name && isDrawerOpen(other) && !(keepFind && other === 'find')) closeDrawer(other);
    }
    state.openDrawer = name;
    const node = document.getElementById(DRAWER_IDS[name]);
    if (!node) return;
    node.classList.add('open');
    node.setAttribute('aria-hidden', 'false');
    // Sync top-bar pressed state
    syncTopbar();
    // Focus handling. Find focuses its search box, never Reset (Enter there wiped the filters);
    // on a phone it focuses nothing, so the on-screen keyboard does not cover the results.
    if (name === 'find') {
      if (isDesktop()) $('#search-input').focus({ preventScroll: true });
    } else if (name !== 'detail') {
      const focusable = node.querySelector('input, button, [tabindex]');
      if (focusable) focusable.focus({ preventScroll: true });
    }
    // Update preset code if opening preset
    if (name === 'preset') renderPresetPreview();
    // Reset addurl form when re-opening (clears post-confirmation screen)
    if (name === 'addurl') { _resetAddUrlForm(); }
  }
  function closeDrawer(name) {
    const node = document.getElementById(DRAWER_IDS[name]);
    if (!node) return;
    node.classList.remove('open');
    node.setAttribute('aria-hidden', 'true');
    // Closing a card that sat beside Find leaves Find in front.
    if (state.openDrawer === name) state.openDrawer = name !== 'find' && isDrawerOpen('find') ? 'find' : null;
    syncTopbar();
  }
  function toggleDrawer(name) {
    if (isDrawerOpen(name)) closeDrawer(name);
    else setDrawer(name);
  }
  function syncTopbar() {
    $('#btn-find').setAttribute('aria-pressed', isDrawerOpen('find') ? 'true' : 'false');
    $('#btn-preset').setAttribute('aria-pressed', isDrawerOpen('preset') ? 'true' : 'false');
    $('#btn-addurl').setAttribute('aria-pressed', isDrawerOpen('addurl') ? 'true' : 'false');
    $('#btn-bot').setAttribute('aria-expanded', isDrawerOpen('bot') ? 'true' : 'false');
    // When bot drawer is open, hide the FAB
    $('#btn-bot').style.display = isDrawerOpen('bot') ? 'none' : 'flex';
    // The legend moves out from under Find (see .find-open in the stylesheet).
    document.body.classList.toggle('find-open', isDrawerOpen('find'));
  }

  function wireUI() {
    // Legend words come from the same table as the chips, the list and the cards.
    for (const node of $$('.legend [data-status]')) {
      const w = statusLabel(node.dataset.status);
      node.textContent = w.charAt(0).toUpperCase() + w.slice(1);
    }
    const logoEl = $('#logo-shortcut');
    if (logoEl) {
      // The logo is the way home: the whole map, no card open. (It used to open Mother Sand,
      // the pipeline's test space, which newcomers took for a real place.)
      const goHome = () => {
        if (state.openDrawer === 'detail') setDrawer(null);
        if (state.selectedId) { state.selectedId = null; highlightSelected(); }
        flyToOverview();
      };
      logoEl.addEventListener('click', goHome);
      logoEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHome(); }
      });
    }
    $('#btn-find').addEventListener('click', () => toggleDrawer('find'));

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
$('#btn-preset').addEventListener('click', () => {
      // Toolbar entry = filter-preset builder; start clean (embedSpace path sets these).
      if (state.openDrawer !== 'preset') { state.embed.centerId = null; state.embed.bbox = null; $('#preset-name').value = ''; }
      toggleDrawer('preset');
    });
    $('#btn-addurl').addEventListener('click', () => toggleDrawer('addurl'));
    $('#btn-bot').addEventListener('click', () => toggleDrawer('bot'));
    // Near me (AC5b)
    $('#btn-nearme').addEventListener('click', function nearMeClick() {
      if (!navigator.geolocation) {
        console.warn('[near-me] geolocation API unavailable');
        return;
      }
      const btn = $('#btn-nearme');
      const original = btn.innerHTML;
      btn.innerHTML = '<span aria-hidden="true">⏳</span> <span class="label">Locating…</span>';
      btn.disabled = true;

      function onSuccess(pos) {
        btn.innerHTML = original;
        btn.disabled = false;
        map.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 12 });
      }
      function onError(err) {
        btn.innerHTML = original;
        btn.disabled = false;
        if (err.code === 1) {
          console.warn('[near-me] geolocation permission denied');
        } else if (err.code === 3) {
          console.warn('[near-me] geolocation timeout (15s exceeded)');
        } else {
          console.warn('[near-me] geolocation error', err.code, err.message);
        }
      }

      // Use Permissions API first on browsers that support it (Android Chrome 88+)
      // This ensures the permission prompt fires in the same user-gesture tick.
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'geolocation' }).then(function(result) {
          console.log('[near-me] permission state:', result.state);
          // 'granted', 'prompt', or 'denied'
          if (result.state === 'denied') {
            onError({ code: 1, message: 'Permission denied' });
          } else if (result.state === 'prompt') {
            // State is 'prompt' — show dialog with getCurrentPosition
            navigator.geolocation.getCurrentPosition(onSuccess, onError,
              { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
          } else {
            // State is 'granted' — proceed directly
            navigator.geolocation.getCurrentPosition(onSuccess, onError,
              { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
          }
        }).catch(function() {
          // Permissions API failed — fall back to direct call
          navigator.geolocation.getCurrentPosition(onSuccess, onError,
            { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
        });
      } else {
        navigator.geolocation.getCurrentPosition(onSuccess, onError,
          { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
      }
    });
    $$('[data-close]').forEach((b) => b.addEventListener('click', () => closeDrawer(b.dataset.close)));

    // ESC: if Find is open and active → reset first; second press closes
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (state.openDrawer === 'find' && isFindActive()) {
          $('#btn-reset-filters').click();
          return;
        }
        if (state.openDrawer) { closeDrawer(state.openDrawer); return; }
      }
      if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        e.preventDefault();
        setDrawer('find');
      }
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
      state.filters.networks.clear();
      state.filters.countries.clear();
      state.filters.statuses.clear();
      state.filters.specialties.clear();
      state.search = '';
      $('#search-input').value = '';
      runSearch(); // at once, not debounced: Reset is one deliberate action
      flyToOverview();
    });

    // Preset name → re-render code
    $('#preset-name').addEventListener('input', renderPresetPreview);
    // Copy buttons
    $$('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.copy;
      const elem = $('#' + id + '-text');
      if (!elem) {
        console.warn(`[copy] element not found: ${id}-text`);
        return;
      }
      const txt = elem.textContent;
      const original = b.textContent;
      try {
        await navigator.clipboard.writeText(txt);
        b.textContent = 'copied!';
        setTimeout(() => b.textContent = original, 1200);
      } catch (e) {
        b.textContent = 'copy failed';
        setTimeout(() => b.textContent = original, 1200);
      }
    }));

    // Keep preset preview bbox fresh as map moves
    if (map && !map._presetPreviewListenerAdded) {
      map._presetPreviewListenerAdded = true;
      map.on('moveend', () => { if (state.openDrawer === 'preset') renderPresetPreview(); });
    }
  }


  // ───────────────────────────── DevTools probe (Story 5.0: GL renders the field of
  // light, so marker-vs-projection drift no longer exists). Dumps currently-rendered
  // spaces-point features for spot-checking ladder colours / counts.
  window.__driftProbe = () => {
    if (!map.getLayer('spaces-point')) { console.warn('spaces-point layer not ready'); return []; }
    const rows = map.queryRenderedFeatures({ layers: ['spaces-point'] })
      .map((f) => ({ id: f.properties.id, kind: f.properties.kind, name: f.properties.name }));
    console.table(rows);
    return rows;
  };
  window.__map = () => map;

  // ───────────────────────────── embed detection
  if (IS_EMBED) document.body.classList.add('embed-mode');

  // ───────────────────────────── boot
  (async function boot() {
    try {
      await loadData();
      // wait for maplibre
      if (typeof maplibregl === 'undefined') {
        await new Promise((r) => {
          const iv = setInterval(() => { if (typeof maplibregl !== 'undefined') { clearInterval(iv); r(); } }, 40);
        });
      }
      // Embed mode: slim render path. No chrome wiring, no preferences, no poller —
      // just map + markers + the deep-linked view. Keeps the host page lightweight.
      if (IS_EMBED) {
        initMap();
        applyUrlParams();
        // refreshSpacesLayer fires from initMap's ready(); applyUrlParams handles bbox/center/space.
        return;
      }

      initMap();
      applyUrlParams();
      buildFilterChips();
      initAddUrl();
      wireUI();
      // Sync search input value from URL-restored state
      if (state.search) $('#search-input').value = state.search;
      updateCounts();

      // Auto-refresh: poll heartbeat last-run timestamp every 60s.
      // When a new cycle completes, soft-reload GeoJSON without touching map pan/zoom.
      let _lastKnownRun = null;
      setInterval(async () => {
        try {
          const r = await fetch('/api/heartbeat/last-run');
          if (!r.ok) return;
          const { last_run } = await r.json();
          if (!last_run) return;
          if (_lastKnownRun === null) { _lastKnownRun = last_run; return; }
          if (last_run === _lastKnownRun) return;
          _lastKnownRun = last_run;
          const geo = await fetch(DATA_URL, { cache: 'no-cache' });
          if (!geo.ok) return;
          const geoJson = await geo.json();
          ingestGeoJSON(geoJson);
          buildFilterChips();
          refreshSpacesLayer();
          renderDetail();
          updateCounts();
        } catch (_) {}
      }, 60_000);
    } catch (e) {
      console.error(e);
      $('#loader').innerHTML = `<div class="hand" style="color: var(--accent)">Couldn't load seed data.</div><div class="mono">${e.message}</div>`;
    }
  })();
})();
