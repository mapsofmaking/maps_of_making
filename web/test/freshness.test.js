// node --test: the freshness rules (web/js/freshness.js), run on the cases the Python mirror
// in tests/test_canary_three_axis_e2e.py runs too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FALLBACK_THRESHOLDS, computeAxisA, computeAxisB, computeAxisC, computeMarker,
  lastActivity, silentFor, timeAgo, ageMinutes,
} from '../js/freshness.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/freshness-cases.json', import.meta.url), 'utf8'));
const NOW = Date.parse(fixture.now);

for (const c of fixture.cases) {
  test(`shared case: ${c.name}`, () => {
    const got = {
      a: computeAxisA(c.space, fixture.thresholds, NOW),
      b: computeAxisB(c.space, fixture.thresholds, NOW),
      c: computeAxisC(c.space),
      marker: computeMarker(c.space, fixture.thresholds, NOW),
    };
    assert.deepEqual(got, c.expect);
  });
}

test('the shared cases cover every marker', () => {
  const markers = new Set(fixture.cases.map((c) => c.expect.marker));
  for (const k of ['seeded', 'confirmed', 'open', 'shut', 'aging', 'zombie', 'dead', 'broken']) assert.ok(markers.has(k), k);
});

test('no space at all', () => {
  assert.equal(computeMarker(null, fixture.thresholds, NOW), 'seeded');
  assert.equal(computeAxisA(null), 'broken');
  assert.equal(computeAxisB(null), 'dead');
  assert.equal(computeAxisC(undefined), 'opt-out');
});

test('missing thresholds fall back to FALLBACK_THRESHOLDS', () => {
  const s = { observed_at: new Date(NOW - 15 * 60000).toISOString(), updated_at: new Date(NOW - 200 * 86400000).toISOString() };
  assert.equal(computeAxisA(s, undefined, NOW), 'unresponsive');
  assert.equal(computeAxisB(s, {}, NOW), 'aging');
  assert.equal(FALLBACK_THRESHOLDS.operational_state.dead_days_threshold, 730);
});

test('lastActivity reads ISO strings and epoch seconds', () => {
  assert.equal(lastActivity({ updated_at: '2026-06-01T12:00:00Z' }), NOW);
  assert.equal(lastActivity({ updated_at: '2026-06-01T12:00:00' }), NOW);
  assert.equal(lastActivity({ updated_at: NOW / 1000 }), NOW);
  assert.equal(lastActivity({ updated_at: 'garbage' }), null);
  assert.equal(lastActivity({}), null);
});

test('ageMinutes', () => {
  assert.equal(ageMinutes('2026-06-01T11:30:00Z', NOW), 30);
  assert.equal(ageMinutes(null, NOW), null);
  assert.equal(ageMinutes('nope', NOW), null);
});

test('timeAgo', () => {
  const ago = (ms) => new Date(NOW - ms).toISOString();
  assert.equal(timeAgo(ago(30 * 1000), NOW), '30s');
  assert.equal(timeAgo(ago(5 * 60000), NOW), '5m');
  assert.equal(timeAgo(ago(3 * 3600000), NOW), '3h');
  assert.equal(timeAgo(ago(12 * 86400000), NOW), '12d');
  assert.equal(timeAgo(null, NOW), 'never');
  assert.equal(timeAgo('nope', NOW), 'unknown');
});

test('silentFor says how long, from the threshold that applies', () => {
  assert.equal(silentFor({}, fixture.thresholds), 'over 2 years');
  assert.equal(silentFor({}, { operational_state: { dead_days_threshold: 400 } }), 'over a year');
  assert.equal(silentFor({ thresholds_override: { operational_state: { dead_days_threshold: 8 / 86400 } } }, fixture.thresholds), 'a long time');
});
