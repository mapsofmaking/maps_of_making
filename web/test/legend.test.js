import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEGEND_ROWS, LEGEND_KINDS, legendRowOn, toggleLegendRow } from '../js/legend.js';
import { KINDS } from '../js/labels.js';

test('the three rows cover every marker exactly once', () => {
  const all = LEGEND_ROWS.flatMap((r) => LEGEND_KINDS[r]);
  assert.deepEqual([...all].sort(), [...KINDS].sort());
  assert.equal(new Set(all).size, all.length);
});

test('no state chosen: every row is on', () => {
  for (const r of LEGEND_ROWS) assert.equal(legendRowOn(new Set(), r), true);
});

test('switching Unclaimed off keeps the claimed and open markers', () => {
  const s = toggleLegendRow(new Set(), 'seeded');
  assert.equal(s.has('seeded'), false);
  assert.ok(s.has('open') && s.has('confirmed') && s.has('aging') && s.has('shut'));
  assert.equal(legendRowOn(s, 'seeded'), false);
  assert.equal(legendRowOn(s, 'confirmed'), true);
});

test('switching it back on empties the set (all states)', () => {
  const s = toggleLegendRow(toggleLegendRow(new Set(), 'seeded'), 'seeded');
  assert.equal(s.size, 0);
});

test('the last row on stays on', () => {
  let s = toggleLegendRow(new Set(), 'seeded');
  s = toggleLegendRow(s, 'confirmed');
  assert.deepEqual([...s], ['open']);
  assert.deepEqual([...toggleLegendRow(s, 'open')], ['open']);
});

test('a status chosen in Find turns its row on and the others off', () => {
  const s = new Set(['aging']);
  assert.equal(legendRowOn(s, 'confirmed'), true);
  assert.equal(legendRowOn(s, 'open'), false);
  const t = toggleLegendRow(s, 'open');
  assert.ok(t.has('aging') && t.has('open'));
});

test('the set passed in is not changed', () => {
  const s = new Set(['open']);
  toggleLegendRow(s, 'seeded');
  assert.deepEqual([...s], ['open']);
});
