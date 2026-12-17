"""The slim index, the detail file and the precompressed copies (outputs.py)."""
from __future__ import annotations

import gzip
import json

import pytest

import outputs
from outputs import INDEX_FIELDS, build_documents, split_feature, write_documents, write_with_copies


def feature(id_, **extra):
    props = {
        "id": id_, "uri": f"urn:mak:space/{id_}", "kind": "space", "name": id_.title(), "city": "Gent", "country": "",
        "country_code": "BE", "specialties": ["laser"], "capabilities": ["LaserCutting"], "network_memberships": [],
        "open_now": None, "last_open_change": None, "observed_at": "2026-12-17T10:00:00Z", "updated_at": None,
        "last_fetch_status": "ok", "source": "scraped-vow", "provenance": {"registered": False, "via": "list", "listed_by": ["vow"]},
        "address": "Korenmarkt 1, 9000 Gent", "website": "https://x.example", "description": "A long description " * 5,
        "contact": {"email": "a@b.example"}, "timezone": "Europe/Brussels", "geolocationFidelity": "exact",
        "logo": "https://x.example/l.png", **extra,
    }
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [3.7, 51.05]}, "properties": props}


def collection(*features):
    return {"type": "FeatureCollection", "generated_at": "2026-12-17T10:30:00Z", "thresholds": {"x": 1},
            "capability_concepts": {"LaserCutting": {"label": "Laser Cutting"}}, "networks": {"vow": {"name": "VOW"}},
            "features": list(features)}


def test_a_feature_splits_into_what_the_map_reads_and_what_a_card_reads():
    slim, rest = split_feature(feature("a"))
    assert set(slim["properties"]) <= set(INDEX_FIELDS)
    assert {"id", "name", "city", "country_code", "specialties", "capabilities", "provenance"} <= set(slim["properties"])
    assert {"address", "website", "description", "contact", "timezone", "geolocationFidelity", "logo"} == set(rest)
    assert slim["geometry"] == {"type": "Point", "coordinates": [3.7, 51.05]}


def test_index_and_detail_share_one_generated_at_and_cover_each_space_once():
    docs = build_documents(collection(feature("a"), feature("b")))
    assert docs["index"]["generated_at"] == docs["detail"]["generated_at"] == docs["full"]["generated_at"] == "2026-12-17T10:30:00Z"
    assert docs["index"]["type"] == "FeatureCollection" and [f["properties"]["id"] for f in docs["index"]["features"]] == ["a", "b"]
    assert set(docs["detail"]["details"]) == {"a", "b"}
    # what the map needs beside the features comes with the index
    assert docs["index"]["thresholds"] == {"x": 1} and docs["index"]["networks"] == {"vow": {"name": "VOW"}}
    # nothing is lost in the split
    for f in docs["full"]["features"]:
        i = next(x for x in docs["index"]["features"] if x["properties"]["id"] == f["properties"]["id"])
        merged = {**i["properties"], **docs["detail"]["details"][f["properties"]["id"]]}
        assert merged == f["properties"]


def test_the_index_is_much_smaller_than_the_whole():
    many = collection(*[feature(f"s{i}") for i in range(200)])
    docs = build_documents(many)
    assert len(json.dumps(docs["index"])) < len(json.dumps(docs["full"])) * 0.7


def test_writes_the_three_files_and_their_compressed_copies(tmp_path):
    full = tmp_path / "web" / "spaces.geojson"
    paths = write_documents(full, collection(feature("a")))
    assert {k: p.name for k, p in paths.items()} == {"full": "spaces.geojson", "index": "spaces.index.json", "detail": "spaces.detail.json"}
    for path in paths.values():
        raw = path.read_bytes()
        assert gzip.decompress(path.with_name(path.name + ".gz").read_bytes()) == raw
        import brotli, zstandard
        assert brotli.decompress(path.with_name(path.name + ".br").read_bytes()) == raw
        assert zstandard.ZstdDecompressor().decompressobj().decompress(path.with_name(path.name + ".zst").read_bytes()) == raw
    assert json.loads(paths["full"].read_text())["features"][0]["properties"]["address"].startswith("Korenmarkt")  # the old file is whole
    assert json.loads(paths["index"].read_text())["generated_at"] == json.loads(paths["detail"].read_text())["generated_at"]
    assert not list(full.parent.glob("*.tmp"))


def test_a_rebuild_replaces_the_copies_too(tmp_path):
    path = tmp_path / "spaces.geojson"
    write_with_copies(path, b'{"v": 1}')
    write_with_copies(path, b'{"v": 2}')
    assert gzip.decompress((tmp_path / "spaces.geojson.gz").read_bytes()) == b'{"v": 2}'


def test_an_encoder_that_is_missing_leaves_no_stale_copy(tmp_path, monkeypatch):
    path = tmp_path / "spaces.geojson"
    write_with_copies(path, b'{"v": 1}')
    assert (tmp_path / "spaces.geojson.br").exists()

    def no_brotli(data):
        raise ImportError("no brotli")

    monkeypatch.setitem(outputs.ENCODERS, ".br", no_brotli)
    written = write_with_copies(path, b'{"v": 2}')
    assert ".br" not in written and not (tmp_path / "spaces.geojson.br").exists()  # Caddy would serve it, however old
    assert path.read_bytes() == b'{"v": 2}' and (tmp_path / "spaces.geojson.gz").exists()
