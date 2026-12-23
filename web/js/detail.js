// A space's card (the detail drawer): its hero, status, facts, members, embed button and its
// source data; plus opening a space or a network's card.
import { $, el } from './dom.js';
import { lastActivity, silentFor, timeAgo } from './freshness.js';
import { statusLabel, statusPhrase, badgeClass, countryLabel, listedByPhrase, registerInvite, registerHref, joinHref, JOIN_LABEL, JOIN_NOTE, leftDirectoryPhrase, ownSpaceLabel } from './labels.js';
import { listedByNames, isListedOnly } from './provenance.js';
import { state, IS_EMBED, isNetwork, markerOf, membersOf, networkAreaLine, networkName } from './state.js';
import { fetchData, ingestGeoJSON, detailState, ensureDetail } from './data.js';
import { map, highlightSelected, refreshSpacesLayer } from './map.js';
import { setDrawer, isDesktop } from './drawers.js';
import { openNetwork } from './find.js';
import { embedSpace, embedNetwork } from './embed.js';

export function showDetail(id) {
  state.selectedId = id;
  highlightSelected();
  renderDetail();
  // If add-url is open, don't hijack; else open detail drawer
  if (state.openDrawer !== 'addurl') setDrawer('detail');
}

export function selectSpace(id, opts = {}) {
  // Opened from a Find result: on a phone the card replaces Find, so it offers the way back.
  state._detailFromFind = !!opts.fromFind;
  const target = state.spaces.find((x) => x.id === id);
  // A network opens as a network (M1): its members filtered and in view, its card.
  if (target && isNetwork(target)) { openNetwork(target.uri); return; }
  showDetail(id);
  if (opts.fly) {
    const s = state.spaces.find((x) => x.id === id);
    if (s && s.coordinates) {
      // On a phone the card is a sheet over the lower half: the space lands in the part of the map left clear.
      const offset = isDesktop() ? [0, 0] : [0, -Math.round(window.innerHeight * 0.25)];
      map.flyTo({ center: [s.coordinates.lon, s.coordinates.lat], zoom: Math.max(map.getZoom(), 8), speed: 1.2, offset });
    }
  }
}

// A network a space belongs to, as a button that opens it (on the card; a plain tag in an embed).
export function networkBadge(iri) {
  const name = networkName(iri);
  if (IS_EMBED) return el('span', { class: 'sp-badge sp-badge-tag' }, [name]);
  return el('button', {
    class: 'sp-badge sp-badge-tag sp-badge-link', type: 'button',
    title: `Show the ${name} network`, onclick: () => openNetwork(iri),
  }, [name]);
}

// ───────────────────────────── detail drawer helpers
function _logoPlaceholder() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '22'); svg.setAttribute('height', '22'); svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('fill', 'none');
  svg.innerHTML = '<rect x="3" y="3" width="14" height="14" stroke="#8a8070" stroke-width="1.4"/><circle cx="7" cy="7.5" r="1.4" fill="#8a8070"/><polyline points="3,14 7,10 10,13 13,10 17,14" stroke="#8a8070" stroke-width="1.4" fill="none"/>';
  return svg;
}
// A space's logo box: its logo, or the placeholder when it has none or the image fails.
export function spaceLogo(s) {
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
  return logoBox;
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
export const CONTACT_ICONS = {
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
export const CONTACT_TAGS = { irc: '[#]', website: '↗', ml: '↗', foursquare: '[fs]' };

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

// The source file the map last read for a space, asked for once per card: the card draws twice when its
// detail file arrives, and the second draw must not ask the server again. `fresh` skips the memory.
const _raw = new Map();
function rawSource(id, fresh = false) {
  const hit = _raw.get(id);
  if (!fresh && hit && Date.now() - hit.at < 20000) return hit.promise;
  const promise = fetch(`/api/space/${encodeURIComponent(id)}/raw`).then((r) => r.json());
  _raw.set(id, { at: Date.now(), promise });
  promise.catch(() => { if (_raw.get(id) && _raw.get(id).promise === promise) _raw.delete(id); });
  return promise;
}

// The cards waiting for the detail file (the slim index has no address, website, hours or contact):
// asked for once per space, the card draws again when it arrives.
const _detailAsked = new WeakSet();
// The marker for a field the detail file has not delivered yet.
const _loadingDot = () => el('em', { class: 'sp-fact-empty' }, ['…']);

// ───────────────────────────── detail drawer
export function renderDetail() {
  const body = $('#detail-body');
  body.innerHTML = '';
  const s = state.spaces.find((x) => x.id === state.selectedId);
  if (!s) {
    body.appendChild(el('div', { style: { padding: '24px', color: 'var(--muted)' } }, ['Click a pin to see details.']));
    return;
  }
  // The slim index leaves out the address, website, hours, contact and logo: they come with the detail file,
  // fetched once. The card draws now with what it has and again when they arrive.
  const detail = detailState(s);
  const loading = detail === 'pending';
  if (loading && !_detailAsked.has(s)) {
    _detailAsked.add(s);
    ensureDetail(s.id).then((cur) => { if (cur && state.selectedId === cur.id) renderDetail(); }).catch(() => {});
  }
  // On a phone the card replaces Find; this brings the same results back (desktop keeps both open).
  if (state._detailFromFind && !isDesktop()) {
    body.appendChild(el('button', {
      class: 'btn sp-back', type: 'button', style: { margin: '10px 14px 0' },
      onclick: () => setDrawer('find'),
    }, ['← Back to results']));
  }
  const kind = markerOf(s);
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
  const logoBox = spaceLogo(s);
  body.appendChild(el('div', { class: 'sp-hero' }, [
    el('div', { class: 'sp-name-row' }, [
      el('div', { class: 'sp-name' }, [s.name]),
      logoBox,
    ]),
    // A network has no address: it serves an area (2026-11-19).
    net
      ? el('div', { class: 'sp-address' }, [networkAreaLine(s)])
      : el('div', { class: 'sp-address' }, [s.address || (loading ? _loadingDot() : el('em', { class: 'sp-fact-empty' }, ['address not provided']))]),
    el('div', { class: 'sp-badges-row' }, [
      el('span', { class: `sp-badge ${badgeClass(kind)}` }, [statusLabel(kind)]),
      ...(s.network_memberships || []).map((n) => networkBadge(n)),
      s.open_for_hosting ? el('span', { class: 'sp-badge sp-badge-tag' }, ['open for hosting']) : null,
    ]),
  ]));

  // ── Our own spaces say so: the canary and the demo ──
  const own = ownSpaceLabel(s.id);
  if (own) {
    const observedAt = s.observed_at || null;
    const ageStr = observedAt ? `Snapshot age: ${timeAgo(observedAt)} ago (observed_at: ${observedAt})` : 'No clean snapshot yet';
    body.appendChild(el('div', { class: 'sp-canary-label', style: { padding: '8px 16px', background: 'var(--rule)', borderRadius: '2px', margin: '8px 0', fontSize: '0.82em', color: 'var(--paper)', lineHeight: '1.4' } }, [
      el('strong', {}, [own.title]),
      ' · ' + own.text,
      s.id === 'mother-sands' ? el('div', { style: { marginTop: '4px', fontFamily: 'monospace' } }, [ageStr]) : null,
    ]));
  }

  // ── Status bar (non-seeded) ──
  if (kind !== 'seeded') {
    const dotClass = ['aging', 'zombie'].includes(kind) ? 'sp-dot sp-dot-stale'
      : kind === 'broken' ? 'sp-dot sp-dot-error' : 'sp-dot';
    const phrase = statusPhrase(kind, s, state.thresholds);
    const lastMs = lastActivity(s);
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

  // ── Request to join (a network that is also a collective) ──
  // Above the facts, so a phone's half-height sheet shows it too. A plain link in the same tab, like
  // "Register this space →". An embed never shows this card: its popup opens the map in a new tab.
  const join = net ? joinHref(s.collective) : null;
  if (join) {
    body.appendChild(el('div', { class: 'sp-section' }, [
      el('a', { class: 'btn btn-primary', href: join, style: { display: 'inline-block', textDecoration: 'none' } }, [JOIN_LABEL]),
      el('div', { style: { fontSize: '13px', color: 'var(--muted)', marginTop: '8px' } }, [JOIN_NOTE]),
    ]));
  }

  // ── Quick Facts (non-seeded; a network's always) ──
  if (kind !== 'seeded' || net) {
    const factsKids = [
      el('span', { class: 'sp-fact-key' }, ['Description']),
      el('span', { class: 'sp-fact-val' }, [s.description || (loading ? _loadingDot() : el('em', { class: 'sp-fact-empty' }, ['—']))]),
      el('span', { class: 'sp-fact-key' }, ['Website']),
      el('span', { class: 'sp-fact-val' }, [s.website
        ? el('a', { href: s.website, target: '_blank', rel: 'noopener' }, [s.website.replace(/^https?:\/\//, '')])
        : (loading ? _loadingDot() : el('em', { class: 'sp-fact-empty' }, ['—']))]),
    ];
    if (!net) {
      factsKids.push(el('span', { class: 'sp-fact-key' }, ['Hours']));
      factsKids.push(el('span', { class: 'sp-fact-val' }, [s.opening_hours || (loading ? _loadingDot() : el('em', { class: 'sp-fact-empty' }, ['—']))]));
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
      const contactVal = el('span', { class: 'sp-fact-val' }, [loading ? _loadingDot() : el('em', { class: 'sp-fact-empty' }, ['—'])]);
      factsKids.push(contactVal);
      // A Turtle space (Story 14.7) keeps its contact handles in its own file, not in the index:
      // the card reads them from the source as the map last read it.
      if ((kind !== 'seeded' || net) && s.id && !loading) {
        rawSource(s.id)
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
        el('span', { class: `pin-swatch ${markerOf(m)}`, style: { marginTop: '2px' } }),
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
      members.length ? el('div', { style: { fontSize: '13px', color: 'var(--muted)', margin: '4px 0 8px' } }, ["These spaces say they're part of this network. The network may not have confirmed them."]) : null,
      members.length ? list
        : el('div', { class: 'sp-fact-empty' }, ['No space on the map says it is part of this network yet. A space shows here once its account asks to join.']),
    ]));
  }

  // ── Listed, not registered: someone else's list put this space on the map; the invitation is to claim it ──
  const listed = !net && isListedOnly(s);
  if (listed) {
    const names = listedByNames(s.provenance, state.networks, (iri) => state.networksByUri.get(iri));
    const note = (text) => el('div', { style: { fontSize: '13px', color: 'var(--muted)', marginTop: '4px' } }, [text]);
    body.appendChild(el('div', { class: 'sp-section sp-listed' }, [
      el('div', { class: 'sp-section-label' }, [listedByPhrase(names, s.provenance.listed_by)]),
      note(registerInvite(s.provenance.listed_by)),
      s.directory_left_at ? note(leftDirectoryPhrase(s.directory_left_at, document.documentElement.lang)) : null,
      // A plain link to home's onboarding (same tab), not the Add your space drawer.
      el('a', { class: 'btn', href: registerHref(s.id), style: { marginTop: '10px', display: 'inline-block', textDecoration: 'none' } }, ['Register this space →']),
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
    if (kind === 'seeded' && !net && !listed) {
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
        el('div', { style: { fontSize: '13px', color: 'var(--muted)', marginTop: '4px' } }, [`This listing has had no updates in ${silentFor(s, state.thresholds)}. The space may have moved or closed: check its website before you visit.`]),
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

    const _loadZone3 = (fresh = false) => {
      if (!rawEl) return;
      rawEl.innerHTML = '';
      rawSource(s.id, fresh)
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
              fetchData()
                .then(geoJson => {
                  if (!geoJson) return;
                  ingestGeoJSON(geoJson);
                  refreshSpacesLayer();
                  renderDetail();
                })
                .catch(() => {})
                .finally(() => _loadZone3(true));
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


export function jsonHighlight(obj) {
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
export const TURTLE_TOKENS = /("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(<[^<>\s]*>)|(#[^\n]*)|(@prefix\b|@base\b|\bPREFIX\b|\bBASE\b|@[a-zA-Z]+(?:-[a-zA-Z0-9]+)*|_:[\w.-]+)|((?:[A-Za-z][\w.-]*)?:[\w.%-]*|(?<![\w:])a(?![\w:]))|([-+]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
export function turtleClass(m) {
  return m[1] ? 's' : m[2] ? 'n' : m[3] ? 'c' : m[4] ? 'c' : m[5] ? 'k' : 'n';
}
export function turtleHighlight(txt) {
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
