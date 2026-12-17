// node --test: Find's fuzzy matcher (web/js/fuzzy.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, words, editDistance, directScore, typoScore, matchWord, scoreText, createIndex, ranked } from '../js/fuzzy.js';

test('fold drops case, accents and punctuation', () => {
  assert.equal(fold('Zürich-Straße'), 'zurich strasse');
  assert.equal(fold("Fab'Lab  GÉNT"), 'fab lab gent');
  assert.equal(fold('Øresund Æble'), 'oresund aeble');
  assert.equal(fold(undefined), '');
  assert.deepEqual(words('  3D-printing, Laser '), ['3d', 'printing', 'laser']);
});

test('edit distance counts a swap of neighbours as one', () => {
  assert.equal(editDistance('leuven', 'leuven'), 0);
  assert.equal(editDistance('lueven', 'leuven'), 1);
  assert.equal(editDistance('allemange', 'allemagne'), 1);
  assert.equal(editDistance('gent', 'kent'), 1);
  assert.equal(editDistance('abc', 'xyz', 1), 2, 'stops above max');
  assert.equal(editDistance('a', 'abcdef', 2), 3, 'length alone is too far');
});

test('a word matches whole, by its beginning, by a part, then with a typo', () => {
  assert.equal(directScore('gent', 'gent'), 1);
  assert.ok(directScore('gen', 'gent') > 0.8);
  assert.ok(directScore('lab', 'fablab') > 0.5 && directScore('lab', 'fablab') < 0.8);
  assert.equal(directScore('de', 'gouda'), 0, 'two letters only match a beginning');
  assert.ok(directScore('de', 'deutschland') > 0.8);
  assert.equal(typoScore('lueven', 'leuven'), 0.7);
  assert.equal(typoScore('3d', '3e'), 0, 'too short for a typo');
  assert.equal(typoScore('1234', '1235'), 0, 'numbers have no typos');
  assert.ok(typoScore('allemagen', 'allemagne') > 0);
  assert.ok(typoScore('leuvn', 'leuvense') > 0, 'a beginning with a typo');
  assert.ok(matchWord('gent', 'gent') > matchWord('gnet', 'gent'));
});

test('scoreText: every query word must match', () => {
  assert.ok(scoreText('fab gent', 'Fab Lab Gent') > 0);
  assert.equal(scoreText('fab paris', 'Fab Lab Gent'), 0);
  assert.equal(scoreText('', 'anything'), 0);
});

const SPACES = [
  { name: 'Timelab', city: 'Gent', country: 'Belgium' },
  { name: 'Fab Lab Leuven', city: 'Leuven', country: 'Belgium' },
  { name: 'FabLab Kent', city: 'Canterbury', country: 'United Kingdom' },
  { name: 'Zürich Makerspace', city: 'Zürich', country: 'Switzerland' },
  { name: 'Gentse Werkplaats', city: 'Gent', country: 'Belgium' },
];
const index = createIndex(SPACES, (s) => [[s.name, 1], [s.city, 0.85], [s.country, 0.6]]);
const top = (q) => ranked(SPACES, index.search(q)).map((r) => r.item.name);

test('index: names first, the city and the country also find a space', () => {
  assert.deepEqual(top('timelab'), ['Timelab']);
  assert.deepEqual(top('gent').slice(0, 2).sort(), ['Gentse Werkplaats', 'Timelab']);
  assert.equal(top('belgium').length, 3);
  assert.equal(index.search('   '), null);
});

test('index: accents and typos', () => {
  assert.deepEqual(top('zurich'), ['Zürich Makerspace']);
  assert.ok(top('lueven').includes('Fab Lab Leuven'));
  assert.ok(top('makrspace').includes('Zürich Makerspace'));
});

test('index: a typo is not tried when a word begins with the query ("gent" is not Kent)', () => {
  assert.ok(!top('gent').includes('FabLab Kent'));
});

test('index: joined words ("fablab" finds "Fab Lab"), several words narrow', () => {
  assert.ok(top('fablab').includes('Fab Lab Leuven'));
  assert.deepEqual(top('fab leuven'), ['Fab Lab Leuven']);
  assert.deepEqual(top('fab gent'), []);
});

test('index: a name that begins with the query ranks above a city match', () => {
  assert.equal(top('gents')[0], 'Gentse Werkplaats');
});

test('index: a part of a word counts only in heavy fields (partMinWeight)', () => {
  const items = [{ name: 'Lab Argentina', country: 'Peru' }, { name: 'Casa', country: 'Argentina' }];
  const idx = createIndex(items, (s) => [[s.name, 1], [s.country, 0.6]], { partMinWeight: 0.85 });
  const r = ranked(items, idx.search('gent')).map((x) => x.item.name);
  assert.deepEqual(r, ['Lab Argentina']);
});

test('ranked: best first, limited', () => {
  const r = ranked(SPACES, index.search('lab'), 1);
  assert.equal(r.length, 1);
  assert.ok(r[0].score > 0);
  assert.deepEqual(ranked(SPACES, null), []);
});
