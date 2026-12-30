// node --test: the status words and place names (web/js/labels.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, STATUS_WORDS, statusLabel, statusPhrase, agedNotice, badgeClass, countryLabel, areaLabel, cardDates } from '../js/labels.js';
import { FALLBACK_THRESHOLDS } from '../js/freshness.js';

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
  assert.equal(statusPhrase('dead', {}, { operational_state: { dead_days_threshold: 730 } }), 'Details unchanged for over 2 years');
  assert.equal(statusPhrase('dead', {}, { operational_state: { dead_days_threshold: 365 } }), 'Details unchanged for over a year');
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

test('cardDates: when the file changed and when the map read it, nothing else', () => {
  const s = { source_modified_at: '2026-06-11T12:08:43Z', observed_at: '2026-12-23T12:00:00Z', updated_at: '2026-11-02T12:00:00Z' };
  const lines = cardDates(s, 'en-GB');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^File modified on 11 Jun 2026$/);
  assert.match(lines[1], /^Checked on 23 Dec 2026/);
  // no modification date from the server: left out, never replaced by updated_at
  assert.deepEqual(cardDates({ ...s, source_modified_at: null }, 'en-GB'), [lines[1]]);
  assert.deepEqual(cardDates({ observed_at: 'garbage' }), []);
  assert.deepEqual(cardDates(null), []);
});

test('the unchanged labels name the delays the thresholds set', () => {
  const { aging_days_threshold: a, zombie_days_threshold: z, dead_days_threshold: d } = FALLBACK_THRESHOLDS.operational_state;
  assert.deepEqual([a, z, d], [180, 365, 730]);
  assert.deepEqual(['aging', 'zombie', 'dead'].map(statusLabel), ['unchanged 6+ months', 'unchanged 1+ year', 'unchanged 2+ years']);
});

test('an old space the map cannot read now is not said to be unchanged', () => {
  const unread = { last_fetch_status: 'unreachable' };
  for (const kind of ['aging', 'zombie', 'dead']) {
    const words = [statusLabel(kind, unread), statusPhrase(kind, unread), agedNotice(kind, unread)];
    assert.ok(words.every((w) => !/changed/.test(w)), words.join(' | '));
    assert.match(agedNotice(kind, unread), /could not be read/);
    assert.match(agedNotice(kind, { last_fetch_status: 'ok' }), /^These details have not changed/);
  }
  assert.equal(statusLabel('open', unread), 'open now');
  assert.equal(agedNotice('confirmed', unread), null);
  assert.doesNotMatch(agedNotice('dead', { kind: 'network' }), /space/);
});
