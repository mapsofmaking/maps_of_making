"""GET /api/collectives: the networks one can ask to join, by name (the backoffice's search).

Through the app itself, not the function: what a browser on another origin gets includes the headers.
"""
from __future__ import annotations

import json

import httpx
import pytest

import main

ORIGIN = "https://backoffice.mapsofmaking.org"


def network(slug, name, **props):
    base = {"id": f"network_{slug}", "kind": "network", "name": name, "description": "",
            "collective": f"https://{slug}.pod.example/collective.ttl", **props}
    return {"type": "Feature", "geometry": None, "properties": {k: v for k, v in base.items() if v is not None}}


@pytest.fixture
def ask(tmp_path, monkeypatch):
    path = tmp_path / "spaces.geojson"
    monkeypatch.setattr(main, "GEOJSON_OUTPUT", str(path))
    monkeypatch.setattr(main, "_pin_cache", {"mtime": None, "by_id": {}})

    async def get(features, **params):
        path.write_text(json.dumps({"type": "FeatureCollection", "features": features}))
        main._pin_cache["mtime"] = None
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            return await client.get("/api/collectives", params=params, headers={"Origin": ORIGIN})

    return get


def ids(resp):
    assert resp.status_code == 200
    return [c["id"] for c in resp.json()["collectives"]]


@pytest.mark.asyncio
async def test_finds_a_collective_by_part_of_its_name_and_a_browser_elsewhere_can_read_it(ask):
    resp = await ask([network("vulca", "Vulca", description="European makers"), network("maakbib", "MaakBib")], q=" vulc ")
    assert resp.status_code == 200 and resp.headers["access-control-allow-origin"] == "*"
    assert resp.json() == {"collectives": [{"id": "network_vulca", "name": "Vulca", "description": "European makers",
                                            "collective": "https://vulca.pod.example/collective.ttl"}]}


@pytest.mark.asyncio
async def test_case_accents_and_ids(ask):
    features = [network("rfb", "Réseau Bruxellois"), network("vulca", "Vulca")]
    assert ids(await ask(features, q="RESEAU")) == ["network_rfb"]
    assert ids(await ask(features, q="brüx")) == ["network_rfb"]
    assert ids(await ask(features, q="network_rfb")) == ["network_rfb"]
    assert ids(await ask(features, q="network_rf")) == []      # an id is matched whole
    assert (await ask(features, q="nothing")).json() == {"collectives": []}
    assert (await ask([network("rfb", "RFB")], q="rfb")).json()["collectives"][0]["description"] is None


@pytest.mark.asyncio
async def test_best_match_first_and_ten_at_most(ask):
    features = [network("a", "Remaker"), network("b", "The Makers"), network("c", "Maker Club"), network("d", "Maker")]
    assert ids(await ask(features, q="maker")) == ["network_d", "network_c", "network_b", "network_a"]
    assert len(ids(await ask([network(f"n{i}", f"Maker {i}") for i in range(12)], q="maker"))) == 10


@pytest.mark.asyncio
async def test_what_is_never_returned(ask):
    space = network("lab", "Vulca lab", id="lab", kind="space")
    assert ids(await ask([network("t", "Vulca test", test=True), network("p", "Vulca private", collective=None), space], q="vulca")) == []


@pytest.mark.asyncio
@pytest.mark.parametrize("params", [{}, {"q": ""}, {"q": " v "}, {"q": chr(0x301) * 2}])
async def test_a_query_too_short_is_refused_readably(ask, params):
    resp = await ask([network("vulca", "Vulca")], **params)
    assert resp.status_code == 400 and resp.json() == {"detail": {"error": "bad_query"}}
    assert resp.headers["access-control-allow-origin"] == "*"
