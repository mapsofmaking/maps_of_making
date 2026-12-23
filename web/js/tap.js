// Which space a click or a tap means. No DOM and no MapLibre here, so node --test can run it.
// The dots are 3 to 12 px wide at most zooms: far too small for a fingertip, and hard to hit with a
// mouse too, the grey ones most of all (dim, on a dark map). So both pick the nearest dot within reach.
export const TOUCH_REACH = 20; // px around the tap: a 40 px target
export const MOUSE_REACH = 8;  // px around the pointer (a pen too): the cursor turns into a hand there

// The click's own pointer type when the browser gives it (a laptop can have both a mouse and a
// touch screen); otherwise whether the device's main pointer is a finger.
export function tapReach(pointerType, coarse) {
  const touch = pointerType ? pointerType === 'touch' : !!coarse;
  return touch ? TOUCH_REACH : MOUSE_REACH;
}

// The candidate nearest to the tap. at(candidate) gives its {x, y} on screen, or null to skip it.
// Candidates come topmost first, so on a tie the one drawn on top wins.
export function nearestTo(point, candidates, at, reach) {
  let best = null, bestD = Infinity;
  for (const c of candidates) {
    const p = at(c);
    if (!p) continue;
    const d = Math.hypot(p.x - point.x, p.y - point.y);
    if (d <= reach && d < bestD) { best = c; bestD = d; }
  }
  return best;
}
