// Favourites: the spaces, places, networks and capabilities a person keeps at the top of Find.
//
// Where they are kept is a store with two methods, so the place can change without Find knowing:
//
//   { name, load(): Promise<Favourite[]>, save(list: Favourite[]): Promise<void> }
//   Favourite = { type: 'space' | 'network' | 'country' | 'city' | 'capability', key, label, at }
//
// Today the store is this browser (localStore, localStorage). After a Solid login, a store that
// reads and writes one file in the person's own pod can take over with useStore(podStore): what
// the browser kept is merged into the pod, so the favourites follow the person and the map
// never stores them. No pod store yet: that is the seam.
const KEY = 'mom.favourites.v1';
const TYPES = new Set(['space', 'network', 'country', 'city', 'capability']);

export const localStore = {
  name: 'browser',
  async load() {
    try { return JSON.parse(globalThis.localStorage.getItem(KEY) || '[]'); } catch { return []; }
  },
  async save(list) {
    try { globalThis.localStorage.setItem(KEY, JSON.stringify(list)); } catch {} // private mode, quota: kept for this visit only
  },
};

// Anything a store hands back is checked: a pod file can be edited by hand.
export function clean(list) {
  const seen = new Set(), out = [];
  for (const f of Array.isArray(list) ? list : []) {
    if (!f || !TYPES.has(f.type) || typeof f.key !== 'string' || !f.key) continue;
    const k = favKey(f);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ type: f.type, key: f.key, label: String(f.label || f.key).slice(0, 120), at: typeof f.at === 'string' ? f.at : '' });
  }
  return out;
}

export function favKey(f) { return f.type + ':' + f.key; }

let _store = localStore;
let _list = [];
const _listeners = new Set();
function emit() { for (const fn of _listeners) { try { fn(_list.slice()); } catch (e) { console.warn('[favourites]', e); } } }

export async function loadFavourites() {
  _list = clean(await _store.load());
  emit();
  return _list.slice();
}

// Switch to another store (a Solid pod after login). merge: what this browser kept is added after
// the new store's own favourites, and the union saved there.
export async function useStore(store, { merge = true } = {}) {
  const theirs = clean(await store.load());
  const next = merge ? clean([...theirs, ..._list]) : theirs;
  _store = store;
  _list = next;
  if (merge) await _store.save(_list);
  emit();
  return _list.slice();
}
export function currentStore() { return _store; }

export function favourites() { return _list.slice(); }
export function isFavourite(type, key) { return _list.some((f) => f.type === type && f.key === key); }

// Add or remove one; returns whether it is a favourite now. The save runs behind: a slow pod
// must not make the star feel slow.
export function toggleFavourite({ type, key, label }) {
  const k = favKey({ type, key });
  const i = _list.findIndex((f) => favKey(f) === k);
  if (i >= 0) _list.splice(i, 1);
  else _list = clean([..._list, { type, key, label, at: new Date().toISOString() }]);
  Promise.resolve(_store.save(_list)).catch((e) => console.warn('[favourites] not saved:', e && e.message));
  emit();
  return i < 0;
}

export function onFavouritesChange(fn) { _listeners.add(fn); return () => _listeners.delete(fn); }

// Another tab changed them: follow (the browser store only).
try {
  globalThis.addEventListener && globalThis.addEventListener('storage', (e) => {
    if (e.key === KEY && _store === localStore) loadFavourites();
  });
} catch {}
