"""2026-12-12: the heartbeat writes to Oxigraph only what changed.

A write per space per tick (~1,400 an hour) grew the store from ~10 MB of data to
2.1 GB of write-ahead log and its whole 1 GiB of RAM. Offline: a fake Oxigraph
holding an rdflib Dataset (fakes.StoreOxigraph).
"""
from __future__ import annotations

import pytest

from fakes import StoreOxigraph
from pipeline import _same_open_state, write_open_now
from pipeline_helpers import detect_diff

G = "urn:mak:space/x"
MOM = "https://mapsofmaking.org/ns/mom#"
SEED = f"""PREFIX mom: <{MOM}> PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
INSERT DATA {{ GRAPH <{G}> {{ <{G}> mom:openNow "true"^^xsd:boolean ;
  mom:lastOpenChange "2026-12-12T11:33:11Z"^^xsd:dateTime . }} }}"""


@pytest.mark.asyncio
async def test_the_same_state_is_not_written_again():
    with StoreOxigraph(SEED) as ox:
        # Same instant, other spelling: still the same state.
        assert await write_open_now(ox.url, G, G, True, "2026-12-12T11:33:11+00:00") is False
        assert ox.updates == []


@pytest.mark.asyncio
async def test_a_change_is_written_once():
    with StoreOxigraph(SEED) as ox:
        assert await write_open_now(ox.url, G, G, False, "2026-12-12T13:00:00+00:00") is True
        assert await write_open_now(ox.url, G, G, False, "2026-12-12T13:00:00+00:00") is False
        assert len(ox.updates) == 1


@pytest.mark.asyncio
async def test_opting_out_clears_once():
    with StoreOxigraph(SEED) as ox:
        assert await write_open_now(ox.url, G, G, None, None) is True
        assert await write_open_now(ox.url, G, G, None, None) is False
        assert len(ox.updates) == 1


@pytest.mark.asyncio
async def test_a_space_seen_for_the_first_time_is_written():
    with StoreOxigraph() as ox:
        assert await write_open_now(ox.url, G, G, True, None) is True


def test_a_dropped_last_change_is_a_change():
    rows = [(f"{MOM}openNow", "true"), (f"{MOM}lastOpenChange", "2026-12-12T11:33:11Z")]
    assert _same_open_state(rows, True, None) is False
    assert _same_open_state(rows, True, "2026-12-12T11:33:11+00:00") is True


def test_spaceapi_0_13_top_level_state_is_not_a_content_change():
    old = {"space": "Lab", "open": False, "lastchange": 1797075300, "location": {"lat": 1, "lon": 2}}
    new = {**old, "open": True, "lastchange": 1797075900}
    assert detect_diff(old, new) is None
    assert detect_diff(old, {**new, "space": "Lab 2"}) is not None
