// Maps of Making — the web map.
// Fullscreen MapLibre + slide-in drawers. Minimal cognitive load.
// Data: /data/spaces.geojson (GeoJSON FeatureCollection materialized from Oxigraph).
//
// An ES module with no build step: the browser loads web/js/* itself. The pure logic
// (freshness, filter, labels, dom) is tested with node --test (web/test/); the views are
// map.js (layers, beacon, camera), detail.js (a space's card), find.js, embed.js (preset and
// embed), add-space.js and drawers.js. This file wires the top bar and boots.
import { $, $$, el } from './js/dom.js';
import { statusLabel } from './js/labels.js';
import { state, IS_EMBED, isFindActive } from './js/state.js';
import { loadData, fetchData, ingestGeoJSON, setIndexReloader } from './js/data.js';
import { map, initMap, refreshSpacesLayer, highlightSelected, flyToOverview } from './js/map.js';
import { setDrawer, closeDrawer, toggleDrawer } from './js/drawers.js';
import { buildFilterChips, updateCounts, wireFind } from './js/find.js';
import { renderDetail } from './js/detail.js';
import { applyUrlParams, renderPresetPreview } from './js/embed.js';
import { initAddUrl } from './js/add-space.js';

// ───────────────────────────── UI wiring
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

  // Find: the results list, the search box, Reset
  wireFind();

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

// ───────────────────────────── data refresh, offline
// A new spaces.geojson, soft-reloaded: the map keeps its pan and zoom.
async function reloadData() {
  const geoJson = await fetchData();
  if (!geoJson) return;
  ingestGeoJSON(geoJson);
  if (IS_EMBED) { refreshSpacesLayer(); return; }
  buildFilterChips();
  refreshSpacesLayer();
  renderDetail();
  updateCounts();
}
// A card that finds its detail file newer than the index asks for the index again (data.js).
setIndexReloader(reloadData);
// Back online while the offline notice shows: fetch the live data again.
window.addEventListener('online', () => {
  const note = document.getElementById('offline-note');
  if (note && !note.hidden) reloadData().catch(() => {});
});
// The service worker keeps the app shell for a visit without network (sw.js). Not in an embed:
// the host page's visitors did not come for the map.
function registerServiceWorker() {
  if (IS_EMBED || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('[sw] not registered:', e.message));
}

// ───────────────────────────── boot
(async function boot() {
  try {
    // MapLibre's script is a classic one before this module, so it has run by now.
    await loadData();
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
    registerServiceWorker();

    // Auto-refresh: poll heartbeat last-run timestamp every 60s.
    // When a new cycle completes, soft-reload GeoJSON without touching map pan/zoom.
    // Not while the tab is hidden (nobody is looking, and a phone keeps its battery): a tick
    // skipped then runs as soon as the tab is shown again.
    let _lastKnownRun = null, _missedPoll = false;
    const pollData = async () => {
      try {
        const r = await fetch('/api/heartbeat/last-run');
        if (!r.ok) return;
        const { last_run } = await r.json();
        if (!last_run) return;
        if (_lastKnownRun === null) { _lastKnownRun = last_run; return; }
        if (last_run === _lastKnownRun) return;
        _lastKnownRun = last_run;
        await reloadData();
      } catch (_) {}
    };
    setInterval(() => {
      if (document.hidden) { _missedPoll = true; return; }
      pollData();
    }, 60_000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && _missedPoll) { _missedPoll = false; pollData(); }
    });
  } catch (e) {
    console.error(e);
    // The message goes in as text: an error can carry a server's words.
    const loader = $('#loader');
    if (loader) {
      loader.replaceChildren(
        el('div', { class: 'hand', style: { color: 'var(--accent)' } }, ["Couldn't load seed data."]),
        el('div', { class: 'mono' }, [String(e && e.message || e)]),
      );
    }
  }
})();
