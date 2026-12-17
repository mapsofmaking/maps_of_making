// node --test: the data's pure logic: test entries, stamp reconciliation, the detail cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isCollection, isTestEntry, devModeFrom, visibleFeatures, compareStamps, mergeDetail,
  createDetailStore, loadDetails,
} from '../js/corpus.js';

const T1 = '2026-12-17T10:00:00Z';
const T2 = '2026-12-17T10:05:00Z';
const doc = (stamp, details = { a: { address: 'Rue 1' } }) => ({ generated_at: stamp, details });

test('isCollection: a feature collection, not an error page', () => {
  assert.ok(isCollection({ type: 'FeatureCollection', features: [] }));
  assert.ok(!isCollection({ type: 'FeatureCollection' }));
  assert.ok(!isCollection({ error: 'bad gateway' }));
  assert.ok(!isCollection(null));
});

test('test entries are hidden unless the developer flag is set', () => {
  const features = [
    { properties: { id: 'a' } },
    { properties: { id: 'canary', test: true } },
    { properties: { id: 'b', test: false } },
    { properties: null },
  ];
  assert.deepEqual(visibleFeatures(features, false).map((f) => f.properties && f.properties.id), ['a', 'b', null]);
  assert.equal(visibleFeatures(features, true).length, 4);
  assert.ok(isTestEntry({ test: true }));
  assert.ok(!isTestEntry({}));
  assert.ok(!isTestEntry(undefined));
});

test('devModeFrom: ?dev=1 or localStorage mom.dev', () => {
  const store = (v) => ({ getItem: (k) => (k === 'mom.dev' ? v : null) });
  assert.equal(devModeFrom('', null), false);
  assert.equal(devModeFrom('?dev=1', null), true);
  assert.equal(devModeFrom('?x=1&dev=true', store(null)), true);
  assert.equal(devModeFrom('', store('1')), true);
  assert.equal(devModeFrom('', store('0')), false);
  assert.equal(devModeFrom('?dev=0', store('1')), false, 'the address wins over the stored flag');
  assert.equal(devModeFrom('', { getItem() { throw new Error('denied'); } }), false);
});

test('compareStamps orders instants, not strings', () => {
  assert.equal(compareStamps(T1, T1), 0);
  assert.equal(compareStamps(T2, T1), 1);
  assert.equal(compareStamps(T1, T2), -1);
  assert.equal(compareStamps('2026-12-17T10:00:00Z', '2026-12-17T11:00:00+01:00'), 0, 'same instant, another notation');
  assert.equal(compareStamps(null, T1), 0, 'an unstamped side has nothing to reconcile');
  assert.equal(compareStamps(T1, undefined), 0);
});

test('mergeDetail puts the detail fields on the space, in place', () => {
  const s = { id: 'a', name: 'A' };
  assert.equal(mergeDetail(s, { address: 'X', logo: 'l.png' }), s);
  assert.equal(s.address, 'X');
  assert.equal(s.name, 'A');
  assert.equal(mergeDetail(s, undefined), s, 'a space with no detail entry is left alone');
});

test('the detail store fetches once and shares the request', async () => {
  let calls = 0;
  const store = createDetailStore(async () => { calls++; return doc(T1); });
  const [a, b] = await Promise.all([store.load(T1), store.load(T1)]);
  assert.equal(a, b);
  assert.equal(calls, 1);
  assert.equal((await store.load(T1)).generated_at, T1);
  assert.equal(calls, 1, 'served from memory');
  assert.deepEqual(store.peek('a', T1), { address: 'Rue 1' });
  assert.equal(store.peek('a', T2), undefined, 'a detail for another stamp is not this index\'s');
  assert.equal(store.peek('zzz', T1), undefined);
  assert.ok(store.has(T1));
  assert.ok(!store.has(T2));
});

test('the detail store fetches again when the stamp differs', async () => {
  let calls = 0;
  const store = createDetailStore(async () => { calls++; return doc(calls === 1 ? T1 : T2); });
  await store.load(T1);
  const next = await store.load(T2);
  assert.equal(next.generated_at, T2);
  assert.equal(calls, 2);
});

test('a failed fetch is not cached: the next card asks again', async () => {
  let calls = 0;
  const store = createDetailStore(async () => { calls++; if (calls === 1) throw new Error('offline'); return doc(T1); });
  assert.equal(await store.load(T1), null);
  assert.equal((await store.load(T1)).generated_at, T1);
  const bad = createDetailStore(async () => ({ not: 'a detail file' }));
  assert.equal(await bad.load(T1), null);
  const empty = createDetailStore(async () => null);
  assert.equal(await empty.load(T1), null);
});

test('loadDetails: same stamp, no reload', async () => {
  let reloads = 0, stamp = T1;
  const store = createDetailStore(async () => doc(T1));
  const d = await loadDetails({ store, getStamp: () => stamp, reloadIndex: async () => { reloads++; } });
  assert.equal(d.generated_at, T1);
  assert.equal(reloads, 0);
});

test('loadDetails: a newer detail file reloads the index, then asks again', async () => {
  let reloads = 0, stamp = T1, fetches = 0;
  const store = createDetailStore(async () => { fetches++; return doc(T2); });
  const d = await loadDetails({ store, getStamp: () => stamp, reloadIndex: async () => { reloads++; stamp = T2; } });
  assert.equal(reloads, 1);
  assert.equal(d.generated_at, T2);
  assert.equal(fetches, 1, 'the file already held is the one that belongs with the new index');
});

test('loadDetails: an older detail file is fetched once more, never in a loop', async () => {
  let reloads = 0, fetches = 0;
  const store = createDetailStore(async () => { fetches++; return doc(T1); });
  const d = await loadDetails({ store, getStamp: () => T2, reloadIndex: async () => { reloads++; } });
  assert.equal(reloads, 0);
  assert.equal(fetches, 2, 'one fetch, one retry');
  assert.equal(d.generated_at, T1, 'a minute-old address beats an empty card');
});

test('loadDetails: files that really disagree are reconciled once, not on every card', async () => {
  let reloads = 0, fetches = 0;
  const store = createDetailStore(async () => { fetches++; return doc(T2); });
  const args = { store, getStamp: () => T1, reloadIndex: async () => { reloads++; /* the index comes back as old as it was */ } };
  for (let i = 0; i < 5; i++) assert.equal((await loadDetails(args)).generated_at, T2);
  assert.equal(reloads, 1);
  assert.ok(fetches <= 2, 'fetches: ' + fetches);
  // a new index (the 60-second poll) is a new pair: reconciled afresh
  const again = { ...args, getStamp: () => T2 };
  assert.equal((await loadDetails(again)).generated_at, T2);
  assert.equal(reloads, 1, 'now the stamps agree');
});

test('loadDetails: an older detail file settles after one retry for every later card', async () => {
  let fetches = 0;
  const store = createDetailStore(async () => { fetches++; return doc(T1); });
  const args = { store, getStamp: () => T2, reloadIndex: async () => {} };
  for (let i = 0; i < 4; i++) await loadDetails(args);
  assert.equal(fetches, 2);
});

test('loadDetails: a reload that fails keeps what it has; no file at all gives null', async () => {
  const store = createDetailStore(async () => doc(T2));
  const d = await loadDetails({ store, getStamp: () => T1, reloadIndex: async () => { throw new Error('offline'); } });
  assert.equal(d.generated_at, T2);
  const none = createDetailStore(async () => null);
  assert.equal(await loadDetails({ store: none, getStamp: () => T1, reloadIndex: async () => {} }), null);
});
