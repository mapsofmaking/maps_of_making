// node --test: which space a tap means (web/js/tap.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOUCH_REACH, MOUSE_REACH, tapReach, nearestTo } from '../js/tap.js';

const at = (c) => c.p;

test('a touch gets the wider reach, a mouse or a pen the small one', () => {
  assert.equal(tapReach('touch', false), TOUCH_REACH);
  assert.equal(tapReach('mouse', true), MOUSE_REACH);
  assert.equal(tapReach('pen', true), MOUSE_REACH);
});

test('without a pointer type, the device decides', () => {
  assert.equal(tapReach(undefined, true), TOUCH_REACH);
  assert.equal(tapReach('', false), MOUSE_REACH);
});

test('the nearest space wins, not the first', () => {
  const far = { p: { x: 15, y: 0 } }, near = { p: { x: 0, y: 6 } };
  assert.equal(nearestTo({ x: 0, y: 0 }, [far, near], at, TOUCH_REACH), near);
});

test('the reach is a circle; hidden and distant spaces are skipped', () => {
  const corner = { p: { x: 19, y: 19 } }, hidden = { p: null };
  assert.equal(nearestTo({ x: 0, y: 0 }, [corner, hidden], at, TOUCH_REACH), null);
  assert.equal(nearestTo({ x: 0, y: 0 }, [], at, TOUCH_REACH), null);
});

test('on a tie, the space drawn on top wins', () => {
  const top = { p: { x: 3, y: 0 } }, under = { p: { x: 3, y: 0 } };
  assert.equal(nearestTo({ x: 0, y: 0 }, [top, under], at, TOUCH_REACH), top);
});
