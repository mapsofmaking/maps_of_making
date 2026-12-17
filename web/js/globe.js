// The globe view's pure parts: where the camera opens, when it descends from space, and when a
// bounding box means something. No DOM and no MapLibre here, so node --test can run it.

export const GLOBE_CENTER = [10, 28];   // Europe and Africa face the viewer; lat 28 (not 35) keeps the planet near the screen's middle
export const GLOBE_PITCH = 22;          // a little tilt: parallax when the planet turns
export const GLOBE_MIN_ZOOM = 1;
export const GLOBE_MAX_ZOOM = 1.6;
// Below this zoom the whole planet is in view and a bounding box says nothing.
export const EMBED_BBOX_MIN_ZOOM = 3;
// The globe is about 163 * 2^zoom px across (512 px world / pi). Fill about 70% of the short side: the planet's centre sits below the camera's, so the edge needs room.
const GLOBE_PX_AT_Z0 = 512 / Math.PI;

// Zoom at which the whole disc fits the window, kept between the floor and about 1.6.
export function overviewZoom(width, height) {
  const side = Math.min(width || 0, height || 0);
  if (!(side > 0)) return GLOBE_MAX_ZOOM;
  const z = Math.log2((0.7 * side) / GLOBE_PX_AT_Z0);
  return Math.min(GLOBE_MAX_ZOOM, Math.max(GLOBE_MIN_ZOOM, Math.round(z * 100) / 100));
}

export function overviewCamera(width, height) {
  return { center: [...GLOBE_CENTER], zoom: overviewZoom(width, height), pitch: GLOBE_PITCH, bearing: 0 };
}

// Where the map lands: low orbit over Europe, the planet's curve still showing at the edge.
// The zoom is set so about LANDING_SPAN_LON degrees of longitude fill the window's width
// (or 1.6 times its height, on a narrow phone held upright), so every screen sees the same slice.
export const LANDING_CENTER = [8, 47];
export const LANDING_SPAN_LON = 46;
export const LANDING_PITCH = 20;
const LANDING_MIN_ZOOM = 2.5, LANDING_MAX_ZOOM = 5;
export function landingZoom(width, height) {
  const side = Math.min(width || 0, (height || 0) * 1.6);
  if (!(side > 0)) return 4;
  const z = Math.log2((side * 360) / (512 * LANDING_SPAN_LON));
  return Math.min(LANDING_MAX_ZOOM, Math.max(LANDING_MIN_ZOOM, Math.round(z * 100) / 100));
}
export function landingCamera(width, height) {
  return { center: [...LANDING_CENTER], zoom: landingZoom(width, height), pitch: LANDING_PITCH, bearing: 0 };
}

// Parameters that mean "show me this place or this slice": no descent from space for these.
const DEEP_LINK_PARAMS = ['lat', 'lon', 'bbox', 'center', 'space', 'preset', 'networks', 'country', 'status', 'specialty', 'q'];
export function isDeepLink(search) {
  const p = new URLSearchParams(search || '');
  return DEEP_LINK_PARAMS.some((k) => p.has(k));
}

// The descent plays once, for a visitor who opened the bare address on a motion-happy browser.
export function shouldDescend({ isEmbed, reducedMotion, search }) {
  return !isEmbed && !reducedMotion && !isDeepLink(search);
}

// Where the descent starts: a little further out and turned away, so it settles into the overview.
export function descentStart(cam, minZoom = GLOBE_MIN_ZOOM) {
  return { center: [cam.center[0] - 35, cam.center[1] - 5], zoom: Math.max(minZoom, cam.zoom - 0.7), pitch: 0, bearing: 0 };
}

// An embed's bbox parameter is left out while the whole planet is in view.
export function embedBboxUseful(zoom) {
  return typeof zoom === 'number' && zoom >= EMBED_BBOX_MIN_ZOOM;
}
