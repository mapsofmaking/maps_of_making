#!/usr/bin/env python3
"""Build infra/link_handler/data/countries.json: country outlines for the offline reverse geocoder.

The materializer fills a missing country_code from a space's coordinates (countries.py), so it
needs outlines, not a web service: no request per space, no rate limit, nothing to fail at 3 a.m.

Source: Natural Earth, 1:50m "Admin 0 - Countries" (public domain, https://www.naturalearthdata.com/).
Output: {"source", "countries": [{"code", "bbox", "polygons"}]}, a polygon being [outer ring, *holes],
rings being [[lon, lat], ...] rounded to 0.01 degree (about 1 km) and thinned with Douglas-Peucker.

    python3 scripts/build_country_shapes.py [--source ne_50m_admin_0_countries.geojson]

Without --source it downloads the file from the natural-earth-vector repository.
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

NE_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"
OUT = Path(__file__).resolve().parents[1] / "infra" / "link_handler" / "data" / "countries.json"
TOLERANCE = 0.01  # degrees: the thinning stays inside the rounding


def iso2(props: dict) -> str | None:
    """Natural Earth leaves ISO_A2 at -99 for France, Norway and Kosovo: the "_EH" column and the World Bank code fill in."""
    for key in ("ISO_A2_EH", "ISO_A2", "WB_A2"):
        code = props.get(key)
        if isinstance(code, str) and len(code) == 2 and code.isalpha():
            return code.upper()
    return None


def _distance(p, a, b) -> float:
    (px, py), (ax, ay), (bx, by) = p, a, b
    dx, dy = bx - ax, by - ay
    if dx == dy == 0:
        return ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return ((px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2) ** 0.5


def simplify(points: list[list[float]], tolerance: float) -> list[list[float]]:
    """Douglas-Peucker (iterative: a coastline can be thousands of points deep)."""
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        far, far_at = 0.0, None
        for i in range(first + 1, last):
            d = _distance(points[i], points[first], points[last])
            if d > far:
                far, far_at = d, i
        if far_at is not None and far > tolerance:
            keep[far_at] = True
            stack += [(first, far_at), (far_at, last)]
    return [p for p, k in zip(points, keep) if k]


def ring(points: list) -> list[list[float]] | None:
    rounded: list[list[float]] = []
    for lon, lat, *_ in points:
        p = [round(lon, 2), round(lat, 2)]
        if not rounded or rounded[-1] != p:
            rounded.append(p)
    rounded = simplify(rounded, TOLERANCE)
    return rounded if len(rounded) >= 4 else None  # a closed ring needs three corners


def build(source: dict) -> dict:
    countries = []
    for feature in source["features"]:
        code = iso2(feature["properties"])
        geometry = feature.get("geometry") or {}
        polygons = geometry.get("coordinates", [])
        if geometry.get("type") == "Polygon":
            polygons = [polygons]
        if not code or geometry.get("type") not in ("Polygon", "MultiPolygon"):
            continue
        shaped = []
        for polygon in polygons:
            rings = [ring(r) for r in polygon]
            if rings and rings[0]:  # an islet too small for the outline is dropped
                shaped.append([r for r in rings if r])
        if not shaped:
            continue
        xs = [p[0] for poly in shaped for p in poly[0]]
        ys = [p[1] for poly in shaped for p in poly[0]]
        countries.append({"code": code, "bbox": [min(xs), min(ys), max(xs), max(ys)], "polygons": shaped})
    countries.sort(key=lambda c: c["code"])
    return {
        "source": "Natural Earth 1:50m Admin 0 - Countries (public domain), rounded to 0.01 degree: scripts/build_country_shapes.py",
        "countries": countries,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--source", help="a local copy of ne_50m_admin_0_countries.geojson (default: download it)")
    parser.add_argument("--out", default=str(OUT))
    args = parser.parse_args()
    if args.source:
        source = json.loads(Path(args.source).read_text(encoding="utf-8"))
    else:
        with urllib.request.urlopen(NE_URL, timeout=120) as resp:  # noqa: S310 (a fixed https URL)
            source = json.load(resp)
    data = build(source)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(f"{len(data['countries'])} countries, {out.stat().st_size // 1024} KB -> {out}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
