"""The files the map loads, written from one list of features.

    spaces.geojson        the whole list, as it always was (kept until every client has moved)
    spaces.index.json     what the map and the result list need for every space: a GeoJSON FeatureCollection
    spaces.detail.json    the rest, by space id, loaded when a card opens: {"details": {<id>: {...}}}

All three carry the same `generated_at`, so a client can tell a detail file that belongs to its index from one
that does not. Each is written next to `.zst`, `.br` and `.gz` copies (Caddy's file_server `precompressed`
sends those as they are, instead of compressing 4.8 MB again on every request).

The split is by what the map reads for *every* space (INDEX_FIELDS); the rest is read for one. A field a client
needs in the index belongs in INDEX_FIELDS: that is the only thing to change.
"""
from __future__ import annotations

import gzip
import json
import logging
import uuid
from pathlib import Path
from typing import Any, Callable, Optional

logger = logging.getLogger(__name__)

# Read for every space: markers, the result list, filters, search, freshness.
INDEX_FIELDS = (
    "id", "uri", "kind", "name", "city", "country", "country_code", "country_code_inferred",
    "specialties", "capabilities", "network_memberships", "members", "area_served",
    "open_now", "last_open_change", "observed_at", "updated_at", "last_fetch_status", "thresholds_override",
    "source", "provenance", "test", "directory_left_at",
    "collective",
)
_INDEX = frozenset(INDEX_FIELDS)

INDEX_NAME = "spaces.index.json"
DETAIL_NAME = "spaces.detail.json"


def split_feature(feature: dict) -> tuple[dict, dict]:
    """(the feature with its index fields, its other properties)."""
    props = feature["properties"]
    slim = {k: v for k, v in props.items() if k in _INDEX}
    rest = {k: v for k, v in props.items() if k not in _INDEX}
    return {"type": "Feature", "geometry": feature["geometry"], "properties": slim}, rest


def build_documents(geojson: dict) -> dict[str, dict]:
    """{"full", "index", "detail"}: the compatibility file and its two halves, with one generated_at."""
    index_features, details = [], {}
    for feature in geojson["features"]:
        slim, rest = split_feature(feature)
        index_features.append(slim)
        details[feature["properties"]["id"]] = rest
    shared = {k: v for k, v in geojson.items() if k not in ("features", "type")}
    return {
        "full": geojson,
        "index": {"type": "FeatureCollection", **shared, "features": index_features},
        "detail": {"generated_at": geojson["generated_at"], "details": details},
    }


# ── compression ────────────────────────────────────────────────────────────

def _zstd(data: bytes) -> bytes:
    import zstandard
    return zstandard.ZstdCompressor(level=15).compress(data)


def _brotli(data: bytes) -> bytes:
    import brotli
    return brotli.compress(data, quality=9)


def _gzip(data: bytes) -> bytes:
    return gzip.compress(data, compresslevel=9, mtime=0)


ENCODERS: dict[str, Callable[[bytes], bytes]] = {".zst": _zstd, ".br": _brotli, ".gz": _gzip}


def _publish(path: Path, data: bytes) -> None:
    """Atomic: a per-run temp name (two rebuilds must not truncate each other's file), then replace."""
    tmp = path.with_suffix(f"{path.suffix}.{uuid.uuid4().hex}.tmp")
    try:
        tmp.write_bytes(data)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def write_with_copies(path: Path, data: bytes) -> list[str]:
    """Write `path` and its compressed copies, the copies first. Returns the suffixes written.

    An encoder that is not installed (or fails) removes its old copy rather than leaving it: Caddy sends a
    precompressed copy whatever its age, so a stale one would outlive every rebuild.
    """
    written = []
    for suffix, encode in ENCODERS.items():
        sibling = path.with_name(path.name + suffix)
        try:
            _publish(sibling, encode(data))
            written.append(suffix)
        except Exception as e:  # ImportError when brotli/zstandard are not installed
            logger.warning("[outputs] %s not written (%s): %s", sibling.name, type(e).__name__, e)
            sibling.unlink(missing_ok=True)
    _publish(path, data)
    return written


def _dumps(obj: Any, indent: Optional[int] = None) -> bytes:
    if indent:
        return json.dumps(obj, indent=indent).encode("utf-8")
    return json.dumps(obj, separators=(",", ":")).encode("utf-8")


def write_documents(full_path: Path, geojson: dict) -> dict[str, Path]:
    """Write the three files beside `full_path` (spaces.geojson). The detail goes first and the compatibility file
    last: a client that fetches the index and then the detail never finds a detail older than its index."""
    docs = build_documents(geojson)
    full_path.parent.mkdir(parents=True, exist_ok=True)
    paths = {
        "detail": full_path.with_name(DETAIL_NAME),
        "index": full_path.with_name(INDEX_NAME),
        "full": full_path,
    }
    for kind in ("detail", "index", "full"):
        write_with_copies(paths[kind], _dumps(docs[kind], indent=2 if kind == "full" else None))
    return paths
