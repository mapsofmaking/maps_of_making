// node --test: favourites and their store seam (web/js/favourites.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clean, favKey, useStore, favourites, isFavourite, toggleFavourite, onFavouritesChange, loadFavourites, currentStore } from '../js/favourites.js';

const memoryStore = (initial = []) => {
  const s = { name: 'memory', saved: null, async load() { return initial; }, async save(list) { s.saved = list.slice(); } };
  return s;
};

test('clean drops what is not a favourite and duplicates', () => {
  const out = clean([
    { type: 'space', key: 'a', label: 'A' }, { type: 'space', key: 'a', label: 'again' },
    { type: 'nope', key: 'b' }, { type: 'country', key: '' }, null, 'x',
    { type: 'capability', key: 'LaserCutting' },
  ]);
  assert.deepEqual(out.map(favKey), ['space:a', 'capability:LaserCutting']);
  assert.equal(out[1].label, 'LaserCutting');
  assert.deepEqual(clean('not a list'), []);
});

test('toggle adds then removes, saves, tells the listeners', async () => {
  const store = memoryStore();
  await useStore(store, { merge: false });
  let heard = 0;
  const off = onFavouritesChange(() => heard++);
  assert.equal(toggleFavourite({ type: 'network', key: 'urn:mak:network/vow', label: 'VOW' }), true);
  assert.ok(isFavourite('network', 'urn:mak:network/vow'));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(store.saved.map(favKey), ['network:urn:mak:network/vow']);
  assert.equal(toggleFavourite({ type: 'network', key: 'urn:mak:network/vow' }), false);
  assert.deepEqual(favourites(), []);
  assert.equal(heard, 2);
  off();
});

test('a new store (a pod after login) gets what the browser kept, merged after its own', async () => {
  await useStore(memoryStore(), { merge: false });
  toggleFavourite({ type: 'space', key: 'timelab', label: 'Timelab' });
  const pod = memoryStore([{ type: 'country', key: 'BE', label: 'Belgium' }, { type: 'space', key: 'timelab', label: 'Timelab' }]);
  const list = await useStore(pod);
  assert.deepEqual(list.map(favKey), ['country:BE', 'space:timelab']);
  assert.deepEqual(pod.saved.map(favKey), ['country:BE', 'space:timelab']);
  assert.equal(currentStore(), pod);
  assert.deepEqual((await loadFavourites()).map(favKey), ['country:BE', 'space:timelab']);
});
