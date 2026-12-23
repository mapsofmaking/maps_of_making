// Near me: the visitor's position, the camera flown there, a "you are here" dot.
//
// Why it used to stay on "Locating…": the click asked navigator.permissions.query first and called
// getCurrentPosition in its .then(), after the click's user activation had been used up. And the
// `timeout` option only counts from the moment permission is granted, not while the browser's prompt
// waits: a prompt that never shows (some browsers drop it outside a user gesture) or that the visitor
// ignores calls neither callback, ever. So: getCurrentPosition is called in the click itself, and a
// watchdog of our own puts the button back whatever the browser does.
import { CAMERA_PITCH } from './globe.js';

export const NEAR_ME_ZOOM = 12;
// What the browser gets: 10 s to find the position once allowed, a position up to 5 minutes old is fine.
export const GEO_OPTIONS = { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 };
// Our own limit, prompt included: past it the button is back, whatever the browser does later.
export const WATCHDOG_MS = 20000;

// The friendly sentence for each outcome that did not move the map (GeolocationPositionError codes).
export const NEAR_ME_MESSAGES = {
  denied: 'Location is off for this site. Allow it in your browser settings to use Near me.',
  unavailable: "Your device couldn't find where you are. Try again in a moment.",
  timeout: 'Finding your location took too long. Try again.',
  unsupported: "This browser can't share your location.",
};
export function outcomeOf(err) {
  if (!err) return 'unavailable';
  if (err.code === 1) return 'denied';
  if (err.code === 3) return 'timeout';
  return 'unavailable';
}
// Where the camera goes: the position, a town-sized view, the map's usual tilt.
export function nearMeCamera(coords) {
  return { center: [coords.longitude, coords.latitude], zoom: NEAR_ME_ZOOM, pitch: CAMERA_PITCH };
}

// Asks once; calls done(outcome, coords) exactly once: 'ok', 'denied', 'unavailable', 'timeout' or
// 'unsupported'. `geo` and the timer functions are passed in so node --test can drive it.
export function locate(geo, done, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let settled = false;
  const finish = (outcome, coords) => {
    if (settled) return;
    settled = true;
    clearTimer(watchdog);
    done(outcome, coords);
  };
  if (!geo || typeof geo.getCurrentPosition !== 'function') { done('unsupported'); return; }
  const watchdog = setTimer(() => finish('timeout'), WATCHDOG_MS);
  try {
    geo.getCurrentPosition(
      (pos) => finish('ok', pos && pos.coords),
      (err) => finish(outcomeOf(err)),
      GEO_OPTIONS,
    );
  } catch (e) {
    finish('unavailable');
  }
}
