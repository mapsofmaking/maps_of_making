// node --test: the globe view's camera and edge-case rules (web/js/globe.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overviewZoom, overviewCamera, landingZoom, landingCamera, LANDING_CENTER, regionForTimeZone, REGIONS, isDeepLink, shouldDescend, descentStart, embedBboxUseful, GLOBE_MIN_ZOOM, GLOBE_MAX_ZOOM, CAMERA_PITCH } from '../js/globe.js';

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
  assert.equal(c.pitch, CAMERA_PITCH);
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

test('the landing view is low orbit over Europe, the same slice on every screen', () => {
  assert.ok(Math.abs(landingZoom(1176, 784) - 4.17) < 0.05);   // a 13" laptop: about z4.1
  assert.ok(landingZoom(2560, 1440) > landingZoom(1176, 784));  // a wider screen zooms in to show the same span
  assert.ok(landingZoom(390, 844) >= 2.5);                       // a phone still lands on Europe, not the whole planet
  assert.equal(landingZoom(0, 0), 4);
  const c = landingCamera(1440, 900, 'Europe/Brussels');
  assert.deepEqual(c.center, LANDING_CENTER);
  assert.ok(c.zoom > 3 && c.zoom <= 5 && c.pitch === CAMERA_PITCH);
});

test('the landing region comes from the browser time zone', () => {
  const cases = { 'Europe/Brussels': 'europe', 'Atlantic/Reykjavik': 'europe', 'Europe/Istanbul': 'westAsia',
    'America/New_York': 'northAmerica', 'America/Mexico_City': 'northAmerica', 'America/Sao_Paulo': 'southAmerica',
    'America/Argentina/Buenos_Aires': 'southAmerica', 'Africa/Nairobi': 'africa', 'Asia/Dubai': 'westAsia',
    'Asia/Kolkata': 'southAsia', 'Asia/Tokyo': 'eastAsia', 'Asia/Jakarta': 'southeastAsia', 'Australia/Sydney': 'oceania',
    'Pacific/Auckland': 'oceania', 'Asia/Novosibirsk': 'asia', 'UTC': 'europe', '': 'europe' };
  for (const [tz, want] of Object.entries(cases)) assert.equal(regionForTimeZone(tz), want, tz);
  assert.deepEqual(landingCamera(1440, 900, 'Asia/Tokyo').center, REGIONS.eastAsia.center);
});
test('the descent starts over the visitor region, from the whole planet', () => {
  const s = descentStart({ center: [10, 28], zoom: 1.6 }, 1, [-97, 40]);
  assert.equal(s.center[0], -97 - 35);
  assert.equal(s.zoom, 1);
});
