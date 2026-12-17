// node --test: Find's filter (web/js/filter.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, spaceSearchText, filterSpaces, isFindActive, FILTER_GROUPS } from '../js/filter.js';

const NET_VOW = 'urn:mak:network/vow';
const NET_FAB = 'urn:mak:network/fabtafel';
const SPACES = [
  { id: 'timelab', name: 'Timelab', city: 'Gent', country_code: 'BE', specialties: ['3d-printing', 'wood'], network_memberships: [NET_VOW], _m: 'open' },
  { id: 'leuven', name: 'Fablab Leuven', city: 'Leuven', country_code: 'BE', specialties: ['laser'], network_memberships: [NET_VOW, NET_FAB], _m: 'confirmed' },
  { id: 'zurich', name: 'Zürich Makerspace', city: 'Zürich', country_code: 'CH', specialties: ['electronics'], _m: 'seeded' },
  { id: 'nocity', name: 'No City Lab', country_code: 'DE', _m: 'dead' },
];
const names = { [NET_VOW]: 'VOW', [NET_FAB]: 'FabTafel' };
const searchText = (s) => spaceSearchText(s, (n) => names[n] || n);
const filters = () => ({ networks: new Set(), countries: new Set(), statuses: new Set(), specialties: new Set() });
const run = (f, search = '', exclude = null) =>
  filterSpaces(SPACES, { filters: f, search, markerOf: (s) => s._m, searchText }, exclude).map((s) => s.id);

test('normalize drops accents and case', () => {
  assert.equal(normalize('ZÜRICH Gënt'), 'zurich gent');
  assert.equal(normalize(undefined), '');
});

test('search text leaves missing fields out (no "undefined")', () => {
  const t = searchText(SPACES[3]);
  assert.ok(!t.includes('undefined'), t);
  assert.ok(t.includes('germany') && t.includes('de'), t);
  assert.deepEqual(run(filters(), 'undefined'), []);
});

test('search text carries the network names and the country label', () => {
  assert.ok(searchText(SPACES[1]).includes('fabtafel'));
  assert.ok(searchText(SPACES[0]).includes('belgium'));
});

test('no filter: every space', () => {
  assert.deepEqual(run(filters()), ['timelab', 'leuven', 'zurich', 'nocity']);
});

test('search needs two letters, matches accents loosely', () => {
  assert.deepEqual(run(filters(), 'z'), ['timelab', 'leuven', 'zurich', 'nocity']);
  assert.deepEqual(run(filters(), 'zuri'), ['zurich']);
  assert.deepEqual(run(filters(), '  GENT '), ['timelab']);
  assert.deepEqual(run(filters(), 'vow'), ['timelab', 'leuven']);
});

test('each group filters, groups combine with AND, values within a group with OR', () => {
  const f = filters();
  f.countries.add('BE');
  assert.deepEqual(run(f), ['timelab', 'leuven']);
  f.statuses.add('open');
  assert.deepEqual(run(f), ['timelab']);
  f.statuses.add('confirmed');
  assert.deepEqual(run(f), ['timelab', 'leuven']);
  f.specialties.add('laser');
  assert.deepEqual(run(f), ['leuven']);
  const g = filters();
  g.networks.add(NET_FAB);
  assert.deepEqual(run(g), ['leuven']);
});

test('exclude leaves one group out (chip counts)', () => {
  const f = filters();
  f.countries.add('CH');
  f.statuses.add('open');
  assert.deepEqual(run(f), []);
  assert.deepEqual(run(f, '', 'countries'), ['timelab']);
  assert.deepEqual(run(f, '', 'statuses'), ['zurich']);
});

test('the marker is only asked when a state is chosen', () => {
  let asked = 0;
  filterSpaces(SPACES, { filters: filters(), search: '', markerOf: () => { asked++; return 'open'; }, searchText });
  assert.equal(asked, 0);
});

test('isFindActive', () => {
  const f = filters();
  assert.equal(isFindActive(f, ''), false);
  assert.equal(isFindActive(f, ' a '), false);
  assert.equal(isFindActive(f, 'ab'), true);
  for (const g of FILTER_GROUPS) {
    const h = filters();
    h[g].add('x');
    assert.equal(isFindActive(h, ''), true, g);
  }
});
