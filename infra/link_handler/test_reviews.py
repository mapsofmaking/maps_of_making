"""A pod asks for the name of a space the SpaceAPI directory listed: a person decides (reviews.py)."""
from __future__ import annotations

import json
import sqlite3

import pytest

import main
import reviews
from fakes import TTL, StoreOxigraph
from test_moved_to import SPACE, _no_background, _snapshots, endpoints, files, old_json, put, refused, register  # noqa: F401

MOM = "https://mapsofmaking.org/ns/mom#"


def listing(address, source="spaceapi-directory"):
    return f"""INSERT DATA {{ GRAPH <{SPACE}> {{
      <{SPACE}> a <{MOM}Space> ; <https://schema.org/name> "Atelier du Canal" ;
        <{MOM}source> "{source}" ; <{MOM}endpointUrl> <{address}> ;
        <https://schema.org/geo> [ <https://schema.org/latitude> 50.8391 ; <https://schema.org/longitude> 4.3297 ] . }} }}"""


@pytest.fixture
def listed(files, monkeypatch):
    """The map with one listed space, and the pod file that asks for its name."""
    old = put(files, "/spaceapi.json", old_json(), "application/json")
    pod = put(files, "/space.ttl", TTL, "text/turtle")
    with StoreOxigraph() as ox:
        ox.store.update(listing(old))
        monkeypatch.setattr(main, "OXIGRAPH_ENDPOINT", ox.url)
        yield ox, old, pod


@pytest.mark.asyncio
async def test_the_request_waits_and_the_listing_stays(listed):
    ox, old, pod = listed
    detail = await refused(pod)
    # still name_taken, with the proof: a client that does not know `review` works as before
    assert detail["error"] == "name_taken" and detail["replaces"] == old and detail["add"] == {"mom": {"movedTo": pod}}
    assert detail["review"] == "pending"
    assert endpoints(ox) == {SPACE: old}
    await refused(pod)
    [entry] = reviews.entries()   # asking twice is one request
    assert entry["details"] == {"name": "Atelier du Canal", "id": "atelier-du-canal", "listed from": old, "new address": pod}


@pytest.mark.asyncio
async def test_approved_it_takes_over_the_listing_and_keeps_its_id(listed):
    ox, old, pod = listed
    await refused(pod)
    reviews.decide(1, reviews.APPROVED)
    answer = await register(pod)
    assert answer["id"] == "atelier-du-canal" and answer["moved_from"] == old
    assert endpoints(ox) == {SPACE: pod}
    assert await main._source_in_graph(ox.url, SPACE) == "self-registered"


@pytest.mark.asyncio
async def test_an_approval_is_for_one_address_only(listed, files):
    ox, old, pod = listed
    await refused(pod)
    reviews.decide(1, reviews.APPROVED)
    assert (await refused(put(files, "/other.ttl", TTL, "text/turtle")))["review"] == "pending"
    assert endpoints(ox) == {SPACE: old}


@pytest.mark.asyncio
async def test_refused_stays_refused_and_is_not_asked_again(listed):
    _, _, pod = listed
    await refused(pod)
    assert reviews.main(["refuse", "1"]) == 0
    assert (await refused(pod))["review"] == "refused"
    assert reviews.entries() == []


@pytest.mark.asyncio
async def test_the_old_file_still_proves_it_with_no_review(listed, files):
    ox, old, pod = listed
    await refused(pod)
    files.clear()
    put(files, "/spaceapi.json", old_json(moved_to=pod), "application/json")
    put(files, "/space.ttl", TTL, "text/turtle")
    assert (await register(pod, replaces=old))["moved_from"] == old
    assert endpoints(ox) == {SPACE: pod}


@pytest.mark.asyncio
async def test_a_space_that_registered_itself_is_never_up_for_review(files, monkeypatch):
    with StoreOxigraph() as ox:
        monkeypatch.setattr(main, "OXIGRAPH_ENDPOINT", ox.url)
        await register(put(files, "/spaceapi.json", old_json(), "application/json"))
        assert "review" not in await refused(put(files, "/space.ttl", TTL, "text/turtle"))
    assert reviews.entries() == []


@pytest.mark.asyncio
async def test_an_approval_does_not_outlive_the_listing(listed):
    """Approved, but its owner registered the old address meanwhile: it is theirs, not the listing's any more."""
    ox, old, pod = listed
    await refused(pod)
    reviews.decide(1, reviews.APPROVED)
    await register(old)
    await refused(pod)
    assert endpoints(ox) == {SPACE: old}


@pytest.mark.asyncio
async def test_a_queue_that_is_full_or_broken_refuses_as_before(listed, monkeypatch):
    _, _, pod = listed
    monkeypatch.setattr(reviews, "MAX_PENDING", 0)
    assert "review" not in await refused(pod)

    def broken(*a):
        raise sqlite3.OperationalError("disk")
    monkeypatch.setattr(reviews, "ask", broken)
    assert "review" not in await refused(pod)


def test_the_command_line(monkeypatch, capsys):
    assert reviews.main(["list"]) == 0 and "Nothing is waiting" in capsys.readouterr().out
    reviews.ask(reviews.CLAIM, "k", {"name": "Lab\x1b[2J", "new address": "https://pod.example/space.ttl"})
    reviews.main(["list"])
    out = capsys.readouterr().out
    assert "https://pod.example/space.ttl" in out and "\x1b" not in out
    # the map says no: nothing is approved
    monkeypatch.setattr(reviews, "_register", lambda url: (False, json.dumps({"detail": "unreachable"})))
    assert reviews.main(["approve", "1"]) == 1 and reviews.get(1)["status"] == "pending"
    monkeypatch.setattr(reviews, "_register", lambda url: (True, ""))
    assert reviews.main(["approve", "1"]) == 0 and reviews.get(1)["status"] == "approved"
    assert reviews.main(["refuse", "1"]) == 1 and reviews.get(1)["status"] == "approved"
    assert reviews.main(["approve", "9"]) == 1
