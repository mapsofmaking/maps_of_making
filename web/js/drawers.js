// The drawers (Find, the preset builder, Add your space, a space's card, Ask the map) and the
// top bar's pressed states.
import { $ } from './dom.js';
import { state } from './state.js';
import { renderPresetPreview } from './embed.js';
import { resetAddUrlForm } from './add-space.js';

export const DRAWER_IDS = {
  find: 'drawer-find', preset: 'drawer-preset',
  addurl: 'drawer-addurl', detail: 'drawer-detail', bot: 'bot-drawer',
};
// Desktop has room for Find (left) and a space's card (right) side by side; a phone has one sheet.
const _desktopMQ = window.matchMedia ? window.matchMedia('(min-width: 768px)') : null;
export function isDesktop() { return _desktopMQ ? _desktopMQ.matches : window.innerWidth >= 768; }
export function isDrawerOpen(name) {
  const node = document.getElementById(DRAWER_IDS[name]);
  return !!node && node.classList.contains('open');
}
// state.openDrawer is the drawer in front (the one Esc closes). On desktop, Find may stay open
// behind a card opened from its results, so browsing results does not mean reopening Find.
export function setDrawer(name) {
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
  if (name === 'addurl') { resetAddUrlForm(); }
}
export function closeDrawer(name) {
  const node = document.getElementById(DRAWER_IDS[name]);
  if (!node) return;
  // Closing Find from inside it gives the focus back to its button.
  const hadFocus = name === 'find' && node.contains(document.activeElement);
  node.classList.remove('open');
  node.setAttribute('aria-hidden', 'true');
  if (hadFocus) $('#btn-find').focus({ preventScroll: true });
  // Closing a card that sat beside Find leaves Find in front.
  if (state.openDrawer === name) state.openDrawer = name !== 'find' && isDrawerOpen('find') ? 'find' : null;
  syncTopbar();
}
export function toggleDrawer(name) {
  if (isDrawerOpen(name)) closeDrawer(name);
  else setDrawer(name);
}
export function syncTopbar() {
  $('#btn-find').setAttribute('aria-pressed', isDrawerOpen('find') ? 'true' : 'false');
  $('#btn-preset').setAttribute('aria-pressed', isDrawerOpen('preset') ? 'true' : 'false');
  $('#btn-addurl').setAttribute('aria-pressed', isDrawerOpen('addurl') ? 'true' : 'false');
  $('#btn-bot').setAttribute('aria-expanded', isDrawerOpen('bot') ? 'true' : 'false');
  // When bot drawer is open, hide the FAB
  $('#btn-bot').style.display = isDrawerOpen('bot') ? 'none' : 'flex';
  // The legend moves out from under Find (see .find-open in the stylesheet).
  document.body.classList.toggle('find-open', isDrawerOpen('find'));
}
