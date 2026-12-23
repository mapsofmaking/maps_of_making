import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, outcomeOf, nearMeCamera, GEO_OPTIONS, WATCHDOG_MS, NEAR_ME_MESSAGES } from '../js/near-me.js';
import { CAMERA_PITCH } from '../js/globe.js';

// A fake timer: run() fires the pending callback, as if WATCHDOG_MS had passed.
function timers() {
  let fn = null;
  return { setTimer: (f) => { fn = f; return 1; }, clearTimer: () => { fn = null; }, run: () => fn && fn(), pending: () => !!fn };
}

test('success flies with the position and clears the watchdog', () => {
  const t = timers();
  const calls = [];
  locate({ getCurrentPosition: (ok) => ok({ coords: { latitude: 50.85, longitude: 4.35 } }) }, (o, c) => calls.push([o, c]), t);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'ok');
  assert.equal(t.pending(), false);
  assert.deepEqual(nearMeCamera(calls[0][1]), { center: [4.35, 50.85], zoom: 12, pitch: CAMERA_PITCH });
});

test('denied, unavailable and timeout each say so', () => {
  for (const [code, want] of [[1, 'denied'], [2, 'unavailable'], [3, 'timeout']]) {
    const out = [];
    locate({ getCurrentPosition: (_ok, err) => err({ code }) }, (o) => out.push(o), timers());
    assert.deepEqual(out, [want]);
    assert.ok(NEAR_ME_MESSAGES[want]);
  }
});

test('a prompt nobody answers: the watchdog ends it, and a late answer is ignored', () => {
  const t = timers();
  let late;
  const out = [];
  locate({ getCurrentPosition: (ok) => { late = ok; } }, (o) => out.push(o), t);
  assert.deepEqual(out, []);
  t.run();
  late({ coords: { latitude: 1, longitude: 2 } });
  assert.deepEqual(out, ['timeout']);
});

test('no geolocation at all', () => {
  const out = [];
  locate(undefined, (o) => out.push(o), timers());
  assert.deepEqual(out, ['unsupported']);
});

test('a throwing browser does not leave the button stuck', () => {
  const out = [];
  locate({ getCurrentPosition: () => { throw new Error('nope'); } }, (o) => out.push(o), timers());
  assert.deepEqual(out, ['unavailable']);
});

test('options: a timeout around 10 s, a maximumAge, and a watchdog longer than the timeout', () => {
  assert.equal(GEO_OPTIONS.timeout, 10000);
  assert.ok(GEO_OPTIONS.maximumAge > 0);
  assert.ok(WATCHDOG_MS > GEO_OPTIONS.timeout);
  assert.equal(outcomeOf(null), 'unavailable');
});
