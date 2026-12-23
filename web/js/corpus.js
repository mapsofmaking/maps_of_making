// The loaded data, as far as it is pure logic: which entries the public sees, how the slim index and
// the detail file are told to belong together, and the detail cache. No DOM, no state: web/test/corpus.test.js.
//
// The pipeline writes spaces.index.json (what the map and the list need for every space) and
// spaces.detail.json (the rest, by id, read when a card opens) with one generated_at. Today's live
// data is still the one spaces.geojson that holds both: the page works with either.

// A FeatureCollection, and not a proxy's error page that happens to parse as JSON.
export function isCollection(json) {
  return !!json && json.type === 'FeatureCollection' && Array.isArray(json.features);
}

// Test data (test-mom-orga, donerkebab-test; not the canaries, which show) carries `test: true` and stays off the public map.
export function isTestEntry(props) { return !!(props && props.test); }

// A developer flag shows the test entries again: ?dev=1 in the address, or localStorage mom.dev = "1"
// (set it once in the console: localStorage.setItem('mom.dev', '1')). A browser that denies storage reads as off.
export function devModeFrom(search, storage) {
  try {
    const v = new URLSearchParams(search || '').get('dev');
    if (v === '1' || v === 'true') return true;
    if (v === '0' || v === 'false') return false;
  } catch (e) { /* a malformed query is no flag */ }
  try {
    return !!storage && storage.getItem('mom.dev') === '1';
  } catch (e) { return false; }
}

// The features the public sees: every one, minus the test entries unless the developer flag is on.
export function visibleFeatures(features, dev) {
  return dev ? features : features.filter((f) => !isTestEntry(f && f.properties));
}

// How two generated_at stamps order: 1 when a is later, -1 when earlier, 0 when they are the same
// instant (or neither can be told apart). ISO strings; a stamp that does not parse falls back to text.
export function compareStamps(a, b) {
  if (a === b) return 0;
  if (!a || !b) return 0; // one side unknown (an older file with no stamp): nothing to reconcile
  const ta = Date.parse(a), tb = Date.parse(b);
  if (!isNaN(ta) && !isNaN(tb)) return ta === tb ? 0 : ta > tb ? 1 : -1;
  return a > b ? 1 : -1;
}

// A space's detail fields onto the space itself (in place: the card and the popup read s.address).
export function mergeDetail(space, detail) {
  if (!space || !detail || typeof detail !== 'object') return space;
  for (const k of Object.keys(detail)) space[k] = detail[k];
  return space;
}

// The detail file, fetched once and kept in memory. `fetchDoc` resolves the parsed file
// ({generated_at, details: {id: {...}}}) or null.
//   load(stamp)   the cached file when it carries `stamp` (any stamp when none is asked for), else one
//                 fetch; calls made while it is on the way share it. null when it could not be had.
//   peek(id, stamp)  a space's detail from the cache, or undefined: no fetch.
//   clear()       forget the file (the next load fetches again).
export function createDetailStore(fetchDoc) {
  let doc = null;
  let inflight = null;
  const usable = (d) => d && typeof d === 'object' && d.details && typeof d.details === 'object';
  return {
    async load(stamp) {
      if (doc && (!stamp || doc.generated_at === stamp)) return doc;
      if (!inflight) {
        inflight = Promise.resolve()
          .then(fetchDoc)
          .then((d) => { if (usable(d)) doc = d; return usable(d) ? d : null; })
          .catch(() => null)
          .finally(() => { inflight = null; });
      }
      return inflight;
    },
    peek(id, stamp) {
      if (!doc || (stamp && doc.generated_at !== stamp)) return undefined;
      return doc.details[id];
    },
    // The file held, whatever its stamp.
    current() { return doc; },
    // Pairs of stamps (detail|index) already reconciled once (see loadDetails).
    settled: new Set(),
    // The cache holds the file that belongs to `stamp`.
    has(stamp) { return !!doc && (!stamp || doc.generated_at === stamp); },
    clear() { doc = null; },
  };
}

// The detail file that belongs with the index the page holds. `getStamp()` is the index's generated_at now,
// `reloadIndex()` fetches the index again (and changes that stamp).
//   same stamp                      done.
//   the detail is newer (a rebuild  the index is behind: reload it, then ask for the detail again.
//     since the index was loaded)
//   the detail is older             a stale copy: forget it and fetch once more.
// One round for each pair of stamps. If the two still differ after it (the server's files really disagree),
// the file is used all the same: ids do not change between builds, and an address a minute old beats an empty
// card. Without that memory a reloaded index would send the next card straight back to reload it again.
// Returns the file, or null.
export async function loadDetails({ store, getStamp, reloadIndex }) {
  const pair = (d) => d.generated_at + '|' + getStamp();
  const held = store.current();
  if (held && (compareStamps(held.generated_at, getStamp()) === 0 || store.settled.has(pair(held)))) return held;
  let doc = await store.load(getStamp());
  if (!doc) return null;
  const rel = compareStamps(doc.generated_at, getStamp());
  if (rel === 0 || store.settled.has(pair(doc))) return doc;
  store.settled.add(pair(doc));
  if (rel > 0) { try { await reloadIndex(); } catch (e) { /* keep what we have */ } }
  else store.clear();
  doc = (await store.load(getStamp())) || doc;
  store.settled.add(pair(doc));
  return doc;
}
