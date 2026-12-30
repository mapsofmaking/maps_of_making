// Add your space: the drawer's two ways in (the wizard on home, or an existing endpoint URL),
// the URL check and the registration.
import { $, el, escHtml } from './dom.js';
import { state, clearFilters } from './state.js';
import { fetchData, ingestGeoJSON } from './data.js';
import { refreshSpacesLayer } from './map.js';
import { closeDrawer } from './drawers.js';
import { buildFilterChips } from './find.js';
import { selectSpace } from './detail.js';
import { registerRefusal } from './register-answer.js';

let _addUrlOriginalHTML = null;

// Back to the form when the drawer opens again (clears the post-confirmation screen).
export function resetAddUrlForm() {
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
      if (!resp.ok) {
        const refusal = registerRefusal(reg.detail, resp.status);
        throw Object.assign(new Error(refusal.text), { refusal });
      }
    } catch (e) {
      if (e.refusal && e.refusal.waiting) {
        btn.remove(); // the request is in the list: pressing again would change nothing
        out.appendChild(el('div', { style: { marginTop: '6px' } }, [e.message]));
        return;
      }
      btn.disabled = false;
      btn.textContent = 'Confirm & register your space →';
      out.appendChild(el('div', { style: { color: 'var(--accent)', marginTop: '6px' } }, [`✗ ${e.refusal ? e.message : `Registration failed: ${e.message}`}`]));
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
    clearFilters();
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
        // The index when the server has one, else spaces.geojson; a proxied error body (valid JSON, no
        // features) never comes back from it, so it cannot empty the map.
        const geoJson = await fetchData();
        if (!geoJson) continue;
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

export function initAddUrl() {
  _addUrlOriginalHTML = $('.addurl-body').innerHTML;
  _wireAddUrlHandlers();
}
