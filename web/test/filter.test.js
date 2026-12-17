// node --test: Find's filter (web/js/filter.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, spaceSearchText, filterSpaces, isFindActive, FILTER_GROUPS, textQuery, searchScorer, orderResults, km } from '../js/filter.js';
import { capabilitiesOf, conceptOf, foldWord, searchCapabilities, setConcepts, conceptLabel } from '../js/capabilities.js';
import { countryName, countryNames, cityKey, buildPlaces, placeIndex, searchPlaces } from '../js/places.js';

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
const filters = () => ({ networks: new Set(), countries: new Set(), cities: new Set(), statuses: new Set(), specialties: new Set(), capabilities: new Set() });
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

// ── Phase 1: places, capabilities, fuzzy search, order

// Old data (specialties only) and new data (capabilities beside them) side by side.
const MIXED = [
  { id: 'timelab', name: 'Timelab', city: 'Gent', country_code: 'BE', specialties: ['3d-printing', 'wood'], coordinates: { lat: 51.05, lon: 3.72 } },
  { id: 'leuven', name: 'Fablab Leuven', city: 'Leuven', country_code: 'BE', specialties: ['Laser cutting'], capabilities: ['LaserCutting'], coordinates: { lat: 50.88, lon: 4.7 } },
  { id: 'berlin', name: 'Offene Werkstatt', city: 'Berlin', country_code: 'DE', specialties: ['holz', 'laser'], coordinates: { lat: 52.52, lon: 13.4 } },
  { id: 'ghent2', name: 'Gentse Werkplaats', city: 'GENT', country_code: 'BE', specialties: ['laser', 'wood'], coordinates: { lat: 51.06, lon: 3.71 } },
  { id: 'net', kind: 'network', uri: 'urn:mak:network/vow', name: 'VOW' },
];
const runM = (f, search = '', extra = {}) => filterSpaces(MIXED.filter((s) => !s.kind), {
  filters: f, search, markerOf: () => 'seeded', searchText: (s) => spaceSearchText(s),
  searchScore: searchScorer(MIXED, search), ...extra,
}).map((s) => s.id);

test('capabilities: from the file when it has them, else folded from the words', () => {
  assert.deepEqual(capabilitiesOf(MIXED[0]), ['ThreeDPrinting', 'Woodworking']);
  assert.deepEqual(capabilitiesOf(MIXED[1]), ['LaserCutting']);
  assert.deepEqual(capabilitiesOf(MIXED[2]), ['Woodworking', 'LaserCutting']);
  assert.equal(conceptOf('3D printing'), 'ThreeDPrinting');
  assert.equal(conceptOf('Découpe-Laser'), 'LaserCutting');
  assert.equal(conceptOf('waterjet'), null);
  assert.equal(foldWord('CNC-Fräse'), 'cnc frase');
  assert.deepEqual(capabilitiesOf({}), []);
});

test('capabilities filter: every chosen one (AND)', () => {
  const f = filters();
  f.capabilities.add('LaserCutting');
  assert.deepEqual(runM(f), ['leuven', 'berlin', 'ghent2']);
  f.capabilities.add('Woodworking');
  assert.deepEqual(runM(f), ['berlin', 'ghent2']);
});

test('where: a chosen country or a chosen city (OR), cities by country and folded name', () => {
  assert.equal(cityKey(MIXED[3]), 'BE|gent');
  assert.equal(cityKey({ name: 'x' }), null);
  const f = filters();
  f.cities.add('BE|gent');
  assert.deepEqual(runM(f), ['timelab', 'ghent2']);
  f.countries.add('DE');
  assert.deepEqual(runM(f), ['timelab', 'berlin', 'ghent2']);
  assert.deepEqual(runM(f, '', {}).length, 3);
  assert.deepEqual(filterSpaces(MIXED.filter((s) => !s.kind), { filters: f, markerOf: () => 'x', searchText: () => '' }, 'cities').map((s) => s.id), ['berlin']);
});

test('#laser filters nothing by itself', () => {
  assert.equal(textQuery('  #laser'), '');
  assert.equal(textQuery(' gent '), 'gent');
  assert.equal(isFindActive(filters(), '#laser'), false);
  assert.deepEqual(runM(filters(), '#laser').length, 4);
});

test('fuzzy search: names, typos, country names in several languages and codes', () => {
  assert.deepEqual(runM(filters(), 'timelab'), ['timelab']);
  assert.deepEqual(runM(filters(), 'timelba'), ['timelab']);
  assert.deepEqual(runM(filters(), 'Allemagne'), ['berlin']);
  assert.deepEqual(runM(filters(), 'deutschland'), ['berlin']);
  assert.deepEqual(runM(filters(), 'germany'), ['berlin']);
  assert.deepEqual(runM(filters(), 'belgique').sort(), ['ghent2', 'leuven', 'timelab']);
  assert.deepEqual(runM(filters(), 'gent'), ['timelab', 'ghent2']);
  assert.deepEqual(runM(filters(), 'laser gent'), ['ghent2'], 'a capability and a city together');
  assert.deepEqual(runM(filters(), 'woodworking').sort(), ['berlin', 'ghent2', 'timelab'], 'the concept finds the words holz and wood');
});

test('results order: best match first, then the nearest; without words, the nearest', () => {
  const spaces = MIXED.filter((s) => !s.kind);
  const centre = { lat: 52.5, lon: 13.4 };
  const distance = (s) => km(s.coordinates, centre);
  assert.deepEqual(orderResults(spaces, { distance }).map((s) => s.id), ['berlin', 'leuven', 'timelab', 'ghent2']);
  const searchScore = searchScorer(MIXED, 'gentse');
  assert.equal(orderResults(spaces.filter((s) => searchScore(s) > 0), { distance, searchScore })[0].id, 'ghent2');
  assert.ok(Math.abs(km({ lat: 51.05, lon: 3.72 }, { lat: 50.85, lon: 4.35 }) - 49) < 3, 'Gent to Brussels is about 49 km');
  assert.equal(km(null, centre), Infinity);
});

test('country names: a name, never a bare code; several languages and aliases', () => {
  assert.equal(countryName('DE'), 'Germany');
  assert.equal(countryName('XZ'), 'International waters');
  assert.equal(countryName(''), '');
  const de = countryNames('DE');
  for (const n of ['Germany', 'Allemagne', 'Deutschland', 'Duitsland', 'Alemania']) assert.ok(de.includes(n), n);
  assert.ok(countryNames('NL').includes('Holland'));
});

test('places: countries by name or code, cities, networks and states', () => {
  const places = buildPlaces(MIXED, { networkName: (n) => (n === 'urn:mak:network/vow' ? 'VOW' : n), isNetwork: (s) => s.kind === 'network' });
  const index = placeIndex(places);
  const first = (q) => searchPlaces(places, index, q)[0]?.place;
  assert.equal(first('DE').key, 'DE');
  assert.equal(first('allemagne').key, 'DE');
  assert.equal(first('belgie').key, 'BE');
  assert.equal(first('gent').type, 'city');
  assert.equal(first('gent').count, 2, 'Gent and GENT are one city');
  assert.ok(!searchPlaces(places, index, 'gent').some((r) => r.place.key === 'AR'), 'not Argentina');
  assert.equal(first('vow').type, 'network');
  assert.equal(first('open now').key, 'open');
  assert.deepEqual(searchPlaces(places, index, ''), []);
});

test('capability search: labels, the dictionary\'s words, typos', () => {
  assert.equal(searchCapabilities('laser')[0].id, 'LaserCutting');
  assert.equal(searchCapabilities('holz')[0].id, 'Woodworking');
  assert.equal(searchCapabilities('3d')[0].id, 'ThreeDPrinting');
  assert.equal(searchCapabilities('ceramcs')[0].id, 'Ceramics');
  assert.deepEqual(searchCapabilities(''), []);
});

test('the data file\'s concept labels win over the map\'s copy', () => {
  setConcepts({ LaserCutting: { label: 'Laser', slug: 'laser-cutting', group: '', group_label: '' } });
  assert.equal(conceptLabel('LaserCutting'), 'Laser');
  assert.equal(conceptLabel('Woodworking'), 'Woodworking');
  setConcepts(null);
  assert.equal(conceptLabel('LaserCutting'), 'Laser Cutting');
});
