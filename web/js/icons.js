// Find's glyphs: one line drawing per capability and a few for the interface. 24×24, drawn with
// the text colour (stroke="currentColor"), so they follow the theme like the rest of the ink.
// Plain strings of SVG, written here by hand: no icon font, no emoji.
const P = (d) => `<path d="${d}"/>`;
const C = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;

export const CAPABILITY_ICONS = {
  ThreeDPrinting: P('M4 4h16M6 4v4h12V4') + P('M11 8h2v2l-1 1.5L11 10z') + P('M7 20h10M8 17h8M9.5 14h5'),
  LaserCutting: P('M9 3h6v4H9z') + P('M12 7v6') + P('M12 13l-2.5 2M12 13l2.5 2M12 13v3') + P('M3 19l18 0'),
  CNC: P('M9.5 3h5v5h-5z') + P('M11 8h2v5l-1 2-1-2z') + P('M4 17h16v4H4z'),
  Electronics: '<rect x="7" y="7" width="10" height="10" rx="1"/>' + P('M10 7V4M14 7V4M10 20v-3M14 20v-3M7 10H4M7 14H4M20 10h-3M20 14h-3') + C(12, 12, 1.2),
  EmbeddedSystems: '<rect x="5" y="9" width="11" height="9" rx="1"/>' + P('M8 9V7M13 9V7M8 20v-2M13 20v-2') + P('M18 7a3 3 0 0 0-3-3M21 7a6 6 0 0 0-6-6'),
  PCBFabrication: '<rect x="3" y="5" width="18" height="14" rx="1.5"/>' + P('M7 9h4l2 2h4M7 15h3l2-2') + C(7, 9, 0.9) + C(17, 11, 0.9) + C(7, 15, 0.9),
  Woodworking: C(12, 12, 8.5) + C(12, 12, 5) + C(12, 12, 1.6) + P('M12 3.5l1.5 4.5'),
  Metalworking: P('M3 8h12c0 2 2 3.5 6 3.5V13h-5l-1.5 3H16v4H7v-4h1.5L7 13H5C3.8 12 3 10 3 8z'),
  Welding: P('M4 20l8-8') + P('M10 11l3 3') + P('M15.5 3.5c1.5 2.2 3.5 3.3 3.5 6a3.5 3.5 0 0 1-7 0c0-1.6 1.5-3.6 3.5-6z'),
  Turning: P('M2 12h2M20 12h2') + P('M4 9h3l2 2h6l2-3h3v8h-3l-2-3H9l-2 2H4z'),
  VacuumForming: P('M3 19h18') + P('M6 19c0-5 2.7-8 6-8s6 3 6 8') + P('M12 3v5M9.5 5.5L12 8l2.5-2.5'),
  VinylCutting: P('M14 3l7 7-9 9H5v-7z') + P('M5 19l4-4') + P('M3 22c3 0 4-1 6-3'),
  Textiles: P('M7 4h10M7 20h10') + P('M8 4v16M16 4v16') + P('M8 8h8M8 11h8M8 14h8M8 17h8'),
  Embroidery: C(12, 12, 8.5) + C(12, 12, 6.5) + P('M9.5 9.5l5 5M14.5 9.5l-5 5'),
  Ceramics: P('M9 3h6') + P('M10 3c0 3-4 4.5-4 10a6 6 0 0 0 12 0c0-5.5-4-7-4-10') + P('M7 12h10'),
  Stonework: '<ellipse cx="12" cy="18" rx="8" ry="2.6"/><ellipse cx="12" cy="12.6" rx="5.5" ry="2.3"/><ellipse cx="12" cy="7.8" rx="3.2" ry="1.9"/>',
  Plastics: P('M10 2.5h4V5l2 3v11.5a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 8 19.5V8l2-3z') + P('M8 12h8'),
  Painting: P('M12 3a9 9 0 1 0 0 18c1.4 0 2-.9 2-2 0-1.4-1.2-1.8-1.2-3 0-1 .9-1.6 2-1.6H17a4 4 0 0 0 4-4C21 6.4 17 3 12 3z') + C(7.5, 11, 1) + C(10, 7, 1) + C(15, 7.5, 1),
  Photography: '<rect x="3" y="7" width="18" height="13" rx="2"/>' + P('M8 7l1.5-3h5L16 7') + C(12, 13.5, 3.5),
  Printing: P('M6 9V3h12v6') + P('M6 17H4.5A1.5 1.5 0 0 1 3 15.5V11a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4.5a1.5 1.5 0 0 1-1.5 1.5H18') + '<rect x="6" y="14" width="12" height="7"/>',
  DigitalMedia: '<rect x="3" y="4" width="18" height="12" rx="1.5"/>' + P('M8 20h8M12 16v4') + P('M10 7.5l4.5 2.5-4.5 2.5z'),
  Programming: P('M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16'),
  GameDesign: P('M6.5 8h11A4.5 4.5 0 0 1 22 12.5V14a3 3 0 0 1-5.4 1.8L15 14H9l-1.6 1.8A3 3 0 0 1 2 14v-1.5A4.5 4.5 0 0 1 6.5 8z') + P('M7 10.5v3M5.5 12h3') + C(16, 11, 0.8) + C(18, 13, 0.8),
  Biology: P('M9 3h6M10 3v6l-5.2 9a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9V3') + P('M7.5 15h9'),
  FoodProduction: P('M4 11h16v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z') + P('M2 11h20') + P('M9 7.5c0-1 1-1.2 1-2.5M14 7.5c0-1 1-1.2 1-2.5'),
  BicycleRepair: C(6, 16, 4) + C(18, 16, 4) + P('M6 16l4-8h6l2 8M10 8l4 8h-8M9 5.5h3'),
  RepairAndReuse: P('M15 3a5 5 0 0 0-4.6 6.9L3 17.4 6.6 21l7.5-7.4A5 5 0 0 0 21 9l-3 3-3-3 3-3a5 5 0 0 0-3-3z'),
};
// A capability the table above does not know (a concept added to the ontology later).
export const CAPABILITY_FALLBACK = C(12, 12, 8) + P('M12 8v4l3 2');

export const UI_ICONS = {
  search: C(10.5, 10.5, 6.5) + P('M15.5 15.5L21 21'),
  star: P('M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z'),
  country: C(12, 12, 9) + P('M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z'),
  city: P('M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z') + C(12, 10, 2.3),
  network: P('M12 3l9 9-9 9-9-9z') + C(12, 12, 2),
  status: C(12, 12, 4.5),
  close: P('M6 6l12 12M18 6L6 18'),
  near: P('M12 2v3M12 19v3M2 12h3M19 12h3') + C(12, 12, 6),
};

// The markup of one glyph, as an <svg> string. `filled` paints the shape (a chosen star).
export function svg(inner, { size = 18, filled = false, cls = 'ico' } = {}) {
  return `<svg class="${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
}
export function capabilityIcon(id, opts) { return svg(CAPABILITY_ICONS[id] || CAPABILITY_FALLBACK, opts); }
export function uiIcon(name, opts) { return svg(UI_ICONS[name] || '', opts); }
