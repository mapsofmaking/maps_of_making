"""GET /api/networks: the networks home offers to a space that says which it belongs to."""
from __future__ import annotations

import json

import pytest

import main


def network(slug, **props):
    return {"properties": {"id": f"network_{slug}", "uri": f"urn:mak:network/{slug}", "kind": "network",
                           "endpoint_url": f"https://{slug}.pod.example/space.ttl", **props}}


def space(id_, *slugs, **props):
    return {"properties": {"id": id_, "kind": "space", "network_memberships": [f"urn:mak:network/{s}" for s in slugs], **props}}


@pytest.fixture
def drawn(tmp_path, monkeypatch):
    path = tmp_path / "spaces.geojson"
    monkeypatch.setattr(main, "GEOJSON_OUTPUT", str(path))
    monkeypatch.setattr(main, "_pin_cache", {"mtime": None, "by_id": {}, "networks": {}})

    def write(features, **names):
        networks = {s: {"iri": f"urn:mak:network/{s}", "name": n} for s, n in names.items()}
        path.write_text(json.dumps({"features": features, "networks": networks}))
        main._pin_cache["mtime"] = None
    return write


@pytest.mark.asyncio
async def test_named_and_registered_networks_by_name(drawn):
    drawn([network("vulca"), space("a", "vulca", "fabnet")], vulca="Vulca", fabnet="Fab Lab Network")
    assert await main.list_networks() == {"networks": [
        {"slug": "fabnet", "iri": "urn:mak:network/fabnet", "name": "Fab Lab Network", "has_file": False, "endpoint_url": None},
        {"slug": "vulca", "iri": "urn:mak:network/vulca", "name": "Vulca", "has_file": True,
         "endpoint_url": "https://vulca.pod.example/space.ttl"},
    ]}


@pytest.mark.asyncio
async def test_tests_and_the_directory_are_left_out(drawn):
    drawn([network("trial", test=True), space("a", "spaceapi", "canary", "trial"), space("b", "made-up", test=True)],
          trial="Trial", spaceapi="SpaceAPI", canary="Canary", **{"made-up": "Made Up"})
    assert await main.list_networks() == {"networks": []}


@pytest.mark.asyncio
async def test_no_map_file_yet(drawn):
    assert await main.list_networks() == {"networks": []}
