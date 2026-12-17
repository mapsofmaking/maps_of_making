// The globe view's pure parts: where the camera opens, when it descends from space, and when a
// bounding box means something. No DOM and no MapLibre here, so node --test can run it.

// The camera's tilt everywhere the map sets one (degrees from looking straight down: 0 is straight
// down, MapLibre allows up to 85). The overview, the landing view, the ?lat/?lon view and Near me all
// use this one value, so tune it here. It was 20 to 22 until 0.3.1; a lower value looks down more
// directly and keeps the dots round, at the cost of some parallax when the planet turns.
export const CAMERA_PITCH = 8;

export const GLOBE_CENTER = [10, 28];   // Europe and Africa face the viewer; lat 28 (not 35) keeps the planet near the screen's middle
export const GLOBE_PITCH = CAMERA_PITCH;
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

// Where the map lands: low orbit over the visitor's own part of the world. The region comes from
// the browser's time zone (Intl), not the IP address: nothing is sent anywhere, no GeoIP database.
// The zoom is set so about span degrees of longitude fill the window's width (or 1.6 times its
// height, on a narrow phone held upright), so every screen sees the same slice.
export const REGIONS = {
  europe:        { center: [8, 47],     span: 46 },
  northAmerica:  { center: [-97, 40],   span: 62 },
  southAmerica:  { center: [-60, -17],  span: 56 },
  africa:        { center: [19, 3],     span: 64 },
  westAsia:      { center: [45, 31],    span: 44 },
  southAsia:     { center: [79, 22],    span: 40 },
  eastAsia:      { center: [122, 34],   span: 48 },
  southeastAsia: { center: [112, 6],    span: 46 },
  oceania:       { center: [148, -30],  span: 56 },
  asia:          { center: [90, 35],    span: 70 },
};
export const LANDING_CENTER = REGIONS.europe.center;
export const LANDING_PITCH = CAMERA_PITCH;
const LANDING_MIN_ZOOM = 2.5, LANDING_MAX_ZOOM = 5;
const SOUTH_AMERICA = /^America\/(Argentina|Sao_Paulo|Santiago|Lima|Bogota|Caracas|La_Paz|Montevideo|Asuncion|Guayaquil|Fortaleza|Recife|Bahia|Belem|Manaus|Cuiaba|Porto_Velho|Rio_Branco|Boa_Vista|Campo_Grande|Araguaina|Maceio|Noronha|Santarem|Cayenne|Paramaribo|Guyana|Punta_Arenas|Buenos_Aires|Cordoba|Mendoza|Catamarca|Jujuy|Rosario)/;
const WEST_ASIA = /^(Asia\/(Dubai|Riyadh|Tehran|Baghdad|Jerusalem|Tel_Aviv|Beirut|Amman|Damascus|Kuwait|Qatar|Bahrain|Muscat|Aden|Tbilisi|Yerevan|Baku|Nicosia|Famagusta|Gaza|Hebron)|Europe\/Istanbul)$/;
const SOUTH_ASIA = /^Asia\/(Kolkata|Calcutta|Karachi|Dhaka|Dacca|Kathmandu|Katmandu|Colombo|Thimphu|Kabul)$/;
const EAST_ASIA = /^Asia\/(Tokyo|Seoul|Pyongyang|Shanghai|Chongqing|Harbin|Urumqi|Hong_Kong|Macau|Taipei|Ulaanbaatar)$/;
const SOUTHEAST_ASIA = /^Asia\/(Bangkok|Jakarta|Pontianak|Makassar|Jayapura|Manila|Singapore|Kuala_Lumpur|Kuching|Ho_Chi_Minh|Saigon|Phnom_Penh|Vientiane|Yangon|Rangoon|Brunei|Dili)$/;
export function regionForTimeZone(tz) {
  const z = String(tz || '');
  if (WEST_ASIA.test(z)) return 'westAsia';
  if (z.startsWith('Europe/') || /^Atlantic\/(Reykjavik|Canary|Madeira|Azores|Faroe|Faeroe)$/.test(z)) return 'europe';
  if (SOUTH_AMERICA.test(z)) return 'southAmerica';
  if (z.startsWith('America/') || z.startsWith('US/') || z.startsWith('Canada/') || z === 'Pacific/Honolulu') return 'northAmerica';
  if (z.startsWith('Africa/')) return 'africa';
  if (SOUTH_ASIA.test(z)) return 'southAsia';
  if (EAST_ASIA.test(z)) return 'eastAsia';
  if (SOUTHEAST_ASIA.test(z)) return 'southeastAsia';
  if (z.startsWith('Australia/') || /^Pacific\/(Auckland|Chatham|Fiji|Port_Moresby|Noumea|Guam)$/.test(z)) return 'oceania';
  if (z.startsWith('Asia/')) return 'asia';
  return 'europe'; // UTC, unknown: where most spaces are today
}
export function visitorTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}
export function landingZoom(width, height, span = REGIONS.europe.span) {
  const side = Math.min(width || 0, (height || 0) * 1.6);
  if (!(side > 0)) return 4;
  const z = Math.log2((side * 360) / (512 * span));
  return Math.min(LANDING_MAX_ZOOM, Math.max(LANDING_MIN_ZOOM, Math.round(z * 100) / 100));
}
export function landingCamera(width, height, tz = visitorTimeZone()) {
  const r = REGIONS[regionForTimeZone(tz)];
  return { center: [...r.center], zoom: landingZoom(width, height, r.span), pitch: LANDING_PITCH, bearing: 0 };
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
// cam is the camera the descent starts from (the whole planet); pass the landing camera's centre
// as "toward" so the planet turns toward the visitor's region as it comes closer.
export function descentStart(cam, minZoom = GLOBE_MIN_ZOOM, toward = null) {
  if (toward) cam = { ...cam, center: [toward[0], Math.max(-30, Math.min(30, toward[1] - 15))] };
  return { center: [cam.center[0] - 35, cam.center[1] - 5], zoom: Math.max(minZoom, cam.zoom - 0.7), pitch: 0, bearing: 0 };
}

// An embed's bbox parameter is left out while the whole planet is in view.
export function embedBboxUseful(zoom) {
  return typeof zoom === 'number' && zoom >= EMBED_BBOX_MIN_ZOOM;
}
