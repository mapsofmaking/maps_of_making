"""The materializer end to end, offline: a faked Oxigraph answers, a temporary directory receives the files.

What reaches the map: concepts beside the words, countries from coordinates, listed vs registered, test flags,
network names, a slim index and a detail file with one generated_at, each precompressed.
"""
from __future__ import annotations

import gzip
import json
from pathlib import Path

import pytest

import main
from network_names import CollectiveRead
from pipeline_helpers import source_modified_at
from snapshot_store import write_account, write_snapshot

MOM = "https://mapsofmaking.org/ns/mom#"


def binding(uri, name, lat=None, lon=None, kind="Space", **extra):
    b = {"spaceUri": {"value": uri}, "type": {"value": MOM + kind}, "name": {"value": name}}
    if lat is not None:
        b["latitude"] = {"value": str(lat)}
        b["longitude"] = {"value": str(lon)}
    for key, value in extra.items():
        b[key] = {"value": value}
    return b


BINDINGS = [
    binding("urn:mak:space/lab-berlin", "Lab Berlin", 52.52, 13.40, source="spaceapi-directory", specialties="3d-printing|Laser cutting|waterjet",
            networkMemberships="urn:mak:network/spaceapi", endpointUrl="https://lab.example.de/spaceapi.json"),
    binding("urn:mak:space/ghent-lab", "Ghent Lab", 51.05, 3.72, source="scraped-vow", countryCode="BE", city="Gent",
            specialties="holz", networkMemberships="urn:mak:network/vow", address="Korenmarkt 1", website="https://ghentlab.be/"),
    binding("urn:mak:space/openfab", "OpenFab", 50.85, 4.36, source="self-registered", countryCode="BE",
            endpointUrl="https://openfab.pod.mapsofmaking.org/space.ttl", networkMemberships="urn:mak:network/maakbib"),
    binding("urn:mak:space/gone", "Gone Lab", 48.86, 2.35, source="spaceapi-directory", directoryLeftAt="2026-12-01T04:30:00Z"),
    binding("urn:mak:canary/mother-sands", "Mother Sands", 10.0, 10.0, source="canary", countryCode="XZ"),
    binding("urn:mak:space/fnord", "Fnord", 52.5, 13.4, source="self-registered", endpointUrl="https://status.fnord.example.de/spaceapi.json"),
    binding("urn:mak:network/maakbib", "maakbib", kind="Network", source="self-registered", countryCode="BE",
            endpointUrl="https://maakbib.pod.mapsofmaking.org/space.ttl"),
]


@pytest.fixture
def stack(httpserver, tmp_path, monkeypatch):
    httpserver.expect_request("/query", method="POST").respond_with_json({"results": {"bindings": BINDINGS}})
    monkeypatch.setattr(main, "OXIGRAPH_ENDPOINT", httpserver.url_for("").rstrip("/"))
    monkeypatch.setenv("SNAPSHOT_DB_PATH", str(tmp_path / "tasks" / "snapshot_store.db"))
    monkeypatch.setenv("NETWORK_NAMES_CACHE", str(tmp_path / "tasks" / "network_names.json"))
    monkeypatch.setenv("CAPABILITIES_REVIEW", str(tmp_path / "tasks" / "capabilities_review.json"))
    web = tmp_path / "web_data"
    monkeypatch.setattr(main, "GEOJSON_OUTPUT", str(web / "spaces.geojson"))
    # Two pods hold an account: a space's and the network's, whose collective.ttl says its name.
    write_account("openfab", "https://openfab.pod.mapsofmaking.org/", None, [])
    write_account("network_maakbib", "https://maakbib.pod.mapsofmaking.org/", None, [])
    monkeypatch.setattr("network_names.fetch_collective", lambda root: CollectiveRead("MaakBib", root + "collective.ttl"))
    return web, tmp_path / "tasks"


def by_id(doc):
    return {f["properties"]["id"]: f["properties"] for f in doc["features"]}


@pytest.mark.asyncio
async def test_the_map_is_given_clean_data(stack):
    web, tasks = stack
    await main._rematerialize_geojson_locked()
    full = json.loads((web / "spaces.geojson").read_text())
    p = by_id(full)

    # capabilities: the words stay, the concepts come beside them
    assert set(p["lab-berlin"]["specialties"]) == {"3d-printing", "Laser cutting", "waterjet"}   # as written
    assert set(p["lab-berlin"]["capabilities"]) == {"ThreeDPrinting", "LaserCutting"}
    assert p["ghent-lab"]["capabilities"] == ["Woodworking"]            # "holz", German
    assert full["capability_concepts"]["LaserCutting"]["label"] == "Laser Cutting"
    review = json.loads((tasks / "capabilities_review.json").read_text())
    assert [e["word"] for e in review["unknown"]] == ["waterjet"]       # the unknown word waits for a person

    # a missing country is worked out from the coordinates, and marked
    assert p["lab-berlin"]["country_code"] == "DE" and p["lab-berlin"]["country_code_inferred"] is True
    assert p["ghent-lab"]["country_code"] == "BE" and "country_code_inferred" not in p["ghent-lab"]

    # listed or registered
    assert p["ghent-lab"]["provenance"] == {"registered": False, "via": "list", "listed_by": ["vow"]}
    assert p["lab-berlin"]["provenance"]["listed_by"] == ["spaceapi"]
    assert p["openfab"]["provenance"] == {"registered": True, "via": "pod", "listed_by": []}   # the accounts table says so
    assert p["fnord"]["provenance"] == {"registered": True, "via": "url", "listed_by": []}

    # the canary shows like a space (test data is flagged: test_provenance.py)
    assert "test" not in p["mother-sands"] and "test" not in p["ghent-lab"]

    # a space that left the SpaceAPI directory is still there, with the date
    assert p["gone"]["directory_left_at"] == "2026-12-01T04:30:00Z" and "directory_left_at" not in p["ghent-lab"]

    # network names: the registry, and the network's own feature
    assert full["networks"]["vow"]["name"] == "Verbund Offener Werkstätten" and full["networks"]["vow"]["listed"] == 1
    assert full["networks"]["maakbib"]["name"] == "MaakBib" and p["network_maakbib"]["name"] == "MaakBib"  # its collective.ttl
    assert p["network_maakbib"]["file_name"] == "maakbib"
    # and where to ask to join it: the map's button reads the index
    index = by_id(json.loads((web / "spaces.index.json").read_text()))
    assert index["network_maakbib"]["collective"] == "https://maakbib.pod.mapsofmaking.org/collective.ttl"


@pytest.mark.asyncio
async def test_index_detail_and_the_whole_file_agree_and_are_precompressed(stack):
    web, _ = stack
    await main._rematerialize_geojson_locked()
    full, index, detail = (json.loads((web / n).read_text()) for n in ("spaces.geojson", "spaces.index.json", "spaces.detail.json"))
    assert full["generated_at"] == index["generated_at"] == detail["generated_at"]
    assert len(index["features"]) == len(full["features"]) == len(detail["details"])
    assert "address" not in by_id(index)["ghent-lab"] and detail["details"]["ghent-lab"]["address"] == "Korenmarkt 1"
    assert by_id(full)["ghent-lab"]["address"] == "Korenmarkt 1"          # the old file is whole until clients move
    for name in ("spaces.geojson", "spaces.index.json", "spaces.detail.json"):
        for suffix in (".zst", ".br", ".gz"):
            assert (web / (name + suffix)).stat().st_size > 0
        assert json.loads(gzip.decompress((web / (name + ".gz")).read_bytes())) == json.loads((web / name).read_text())
    assert not [p for p in Path(web).iterdir() if p.suffix == ".tmp"]


@pytest.mark.asyncio
async def test_the_card_is_told_when_the_file_changed(stack):
    """source_modified_at is the server's Last-Modified, not mom:updatedAt (when the map first read the file)."""
    web, _ = stack
    write_snapshot("openfab", "2026-12-23T10:00:00Z", {"space": "OpenFab"}, last_modified="Thu, 11 Jun 2026 00:08:43 GMT")
    write_snapshot("fnord", "2026-12-23T10:00:00Z", {"space": "Fnord"})
    await main._rematerialize_geojson_locked()
    p = by_id(json.loads((web / "spaces.geojson").read_text()))
    assert p["openfab"]["source_modified_at"] == "2026-06-11T00:08:43Z"
    assert p["openfab"]["observed_at"] == "2026-12-23T10:00:00Z"
    assert p["fnord"]["source_modified_at"] is None
    # read by the card only: in the detail file, not in the index every visitor loads
    details = json.loads((web / "spaces.detail.json").read_text())["details"]
    assert details["openfab"]["source_modified_at"] == "2026-06-11T00:08:43Z"
    assert "source_modified_at" not in by_id(json.loads((web / "spaces.index.json").read_text()))["openfab"]


@pytest.mark.parametrize("header, expected", [
    ("Thu, 11 Jun 2026 02:08:43 +0200", "2026-06-11T00:08:43Z"),
    ("Thu, 11 Jun 2026 00:08:43 -0000", "2026-06-11T00:08:43Z"),
    (None, None),
    ("yesterday", None),
    ("Thu, 01 Jan 1970 00:00:01 GMT", None),   # a build tool's stamp
    ("Fri, 01 Jan 2027 00:00:00 GMT", None),   # later than the read
])
def test_source_modified_at(header, expected):
    assert source_modified_at(header, "2026-12-23T10:00:00.123456Z") == expected
