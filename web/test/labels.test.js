// node --test: the status words and place names (web/js/labels.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, STATUS_WORDS, statusLabel, statusPhrase, badgeClass, countryLabel, areaLabel } from '../js/labels.js';

test('every state has one label and one phrase', () => {
  for (const k of KINDS) {
    assert.ok(STATUS_WORDS[k] && STATUS_WORDS[k].label && STATUS_WORDS[k].phrase, k);
  }
  const labels = KINDS.map(statusLabel);
  assert.equal(new Set(labels).size, labels.length, 'two states share a label');
});

test('the words do not claim more than the data knows', () => {
  for (const k of KINDS) {
    assert.doesNotMatch(statusLabel(k), /closed permanently|permanently/i);
    assert.doesNotMatch(statusPhrase(k, {}), /permanently|close now/i);
  }
  assert.equal(statusPhrase('shut', {}), 'Reports closed now');
});

test('a silent space says how long, from its thresholds', () => {
  assert.equal(statusPhrase('dead', {}, { operational_state: { dead_days_threshold: 730 } }), 'No updates in over 2 years');
  assert.equal(statusPhrase('dead', {}, { operational_state: { dead_days_threshold: 365 } }), 'No updates in over a year');
});

test('an unknown state shows as itself', () => {
  assert.equal(statusLabel('warning'), 'warning');
  assert.equal(statusPhrase('warning', {}), 'warning');
});

test('badge classes', () => {
  assert.equal(badgeClass('open'), 'sp-badge-open');
  assert.equal(badgeClass('aging'), 'sp-badge-tag');
});

test('country and area names', () => {
  assert.equal(countryLabel('BE'), '🇧🇪 Belgium');
  assert.equal(countryLabel('JP'), 'JP');
  assert.equal(countryLabel(undefined), undefined);
  assert.equal(areaLabel({ code: 'BE-VLG', name: 'Vlaanderen' }), 'Vlaanderen');
  assert.equal(areaLabel('BE-VLG'), 'Flanders');
  assert.equal(areaLabel('DE'), 'Germany');
  assert.equal(areaLabel({ code: 'XX-YY' }), 'XX-YY');
  assert.equal(areaLabel(null), '');
});
