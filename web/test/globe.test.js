// node --test: the globe view's camera and edge-case rules (web/js/globe.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overviewZoom, overviewCamera, isDeepLink, shouldDescend, descentStart, embedBboxUseful, GLOBE_MIN_ZOOM, GLOBE_MAX_ZOOM } from '../js/globe.js';

test('the overview zoom fits the planet on a phone and a desktop', () => {
  assert.equal(overviewZoom(1440, 900), GLOBE_MAX_ZOOM);
  const phone = overviewZoom(390, 844);
  assert.ok(phone >= GLOBE_MIN_ZOOM && phone < GLOBE_MAX_ZOOM, String(phone));
  assert.equal(overviewZoom(100, 100), GLOBE_MIN_ZOOM);
  assert.equal(overviewZoom(0, 0), GLOBE_MAX_ZOOM);
});

test('the overview camera looks at Europe with a tilt', () => {
  const c = overviewCamera(1440, 900);
  assert.deepEqual(c.center, [10, 28]);
  assert.ok(c.pitch >= 20 && c.pitch <= 25);
});

test('a place or a filter in the address means no descent', () => {
  for (const s of ['?lat=1&lon=2', '?space=x', '?bbox=1,2,3,4', '?preset=a', '?country=BE', '?q=wood', '?center=1,2']) assert.ok(isDeepLink(s), s);
  for (const s of ['', '?', '?utm_source=x', '?lang=fr']) assert.ok(!isDeepLink(s), s);
});

test('the descent plays only for the bare address with motion allowed, outside embeds', () => {
  assert.ok(shouldDescend({ isEmbed: false, reducedMotion: false, search: '' }));
  assert.ok(!shouldDescend({ isEmbed: true, reducedMotion: false, search: '' }));
  assert.ok(!shouldDescend({ isEmbed: false, reducedMotion: true, search: '' }));
  assert.ok(!shouldDescend({ isEmbed: false, reducedMotion: false, search: '?space=a' }));
});

test('the descent never starts below the zoom floor', () => {
  const s = descentStart({ center: [10, 35], zoom: 1.2 });
  assert.equal(s.zoom, GLOBE_MIN_ZOOM);
  assert.equal(descentStart({ center: [10, 35], zoom: 2.4 }).zoom, 1.7);
});

test('the embed bbox is left out while the planet is in view', () => {
  assert.ok(!embedBboxUseful(1.6));
  assert.ok(!embedBboxUseful(2.9));
  assert.ok(embedBboxUseful(3));
  assert.ok(!embedBboxUseful(undefined));
});
