"""Which country a point is in, offline.

174 spaces had no country_code, so no country filter could reach them (166 of them came from the SpaceAPI
directory, which gives coordinates and nothing else). The code is worked out here, from outlines bundled in
data/countries.json (Natural Earth 1:50m, public domain; built by scripts/build_country_shapes.py), so the
materializer asks no web service, spends no rate limit and cannot fail on a network error.

A point on the coast of a 1:50m outline can fall a hair outside it: a point within SEA_KM of a country's
outline takes that country, the nearest one when two are in reach. Further out, it has no country (open
sea, or a typo in the coordinates): better empty than wrong.
"""
from __future__ import annotations

import functools
import json
import math
from pathlib import Path
from typing import Optional

DATA = Path(__file__).parent / "data" / "countries.json"
SEA_KM = 25.0
_KM_PER_DEGREE = 111.2


@functools.lru_cache(maxsize=1)
def _countries(path: str = str(DATA)) -> list[dict]:
    return json.loads(Path(path).read_text(encoding="utf-8"))["countries"]


def _inside(lon: float, lat: float, ring: list[list[float]]) -> bool:
    """Even-odd ray casting."""
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def _in_polygon(lon: float, lat: float, polygon: list[list[list[float]]]) -> bool:
    outer, *holes = polygon
    return _inside(lon, lat, outer) and not any(_inside(lon, lat, h) for h in holes)


def _km_to_segment(lon: float, lat: float, a: list[float], b: list[float]) -> float:
    """Distance from a point to a segment, on a plane scaled to kilometres at that latitude."""
    kx = math.cos(math.radians(lat)) * _KM_PER_DEGREE
    px, py = lon * kx, lat * _KM_PER_DEGREE
    ax, ay, bx, by = a[0] * kx, a[1] * _KM_PER_DEGREE, b[0] * kx, b[1] * _KM_PER_DEGREE
    dx, dy = bx - ax, by - ay
    t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def country_at(lat: Optional[float], lon: Optional[float]) -> Optional[str]:
    """The ISO 3166-1 alpha-2 code of the country holding the point, or None."""
    if lat is None or lon is None or not (-90 <= lat <= 90) or not (-180 <= lon <= 180):
        return None
    countries = _countries()
    for c in countries:
        west, south, east, north = c["bbox"]
        if west <= lon <= east and south <= lat <= north and any(_in_polygon(lon, lat, p) for p in c["polygons"]):
            return c["code"]
    reach = SEA_KM / _KM_PER_DEGREE  # degrees: a cheap bbox test before the exact distance
    best, best_km = None, SEA_KM
    for c in countries:
        west, south, east, north = c["bbox"]
        if not (west - reach / max(math.cos(math.radians(lat)), 0.05) <= lon <= east + reach / max(math.cos(math.radians(lat)), 0.05)
                and south - reach <= lat <= north + reach):
            continue
        for polygon in c["polygons"]:
            ring = polygon[0]
            for a, b in zip(ring, ring[1:]):
                km = _km_to_segment(lon, lat, a, b)
                if km < best_km:
                    best, best_km = c["code"], km
    return best
