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
    reviews.ask(reviews.CLAIM, "lab", "https://pod.example/space.ttl", {"name": "Lab\x1b[2J", "new address": "https://pod.example/space.ttl"})
    reviews.main(["list"])
    out = capsys.readouterr().out
    assert "https://pod.example/space.ttl" in out and "\x1b" not in out
    # the map says no: nothing is approved
    monkeypatch.setattr(reviews, "_register", lambda url, subject: (False, json.dumps({"detail": "unreachable"})))
    assert reviews.main(["approve", "1"]) == 1 and reviews.get(1)["status"] == "pending"
    monkeypatch.setattr(reviews, "_register", lambda url, subject: (True, ""))
    assert reviews.main(["approve", "1"]) == 0 and reviews.get(1)["status"] == "approved"
    assert reviews.main(["refuse", "1"]) == 1 and reviews.get(1)["status"] == "approved"
    assert reviews.main(["approve", "9"]) == 1


@pytest.mark.asyncio
async def test_a_yes_is_for_the_record_asked_even_if_the_file_changed_its_name(listed, files):
    """The review of 2026-12-30: `approve` said the listing had moved, while another pin had been made."""
    ox, old, pod = listed
    await refused(pod)
    reviews.decide(1, reviews.APPROVED)
    files.clear()
    put(files, "/space.ttl", TTL.replace("Atelier du Canal", "Autre Atelier"), "text/turtle")
    with pytest.raises(main.HTTPException) as err:
        await main.register_url(main.UrlRequest(url=pod, expects="atelier-du-canal"), main.BackgroundTasks())
    assert err.value.detail["error"] == "not_expected_record" and err.value.detail["name"] == "Autre Atelier"
    assert endpoints(ox) == {SPACE: old}


def test_approve_checks_the_record_that_comes_back(monkeypatch, capsys):
    import httpx
    url = "https://pod.example/space.ttl"
    reviews.ask(reviews.CLAIM, "lab", url, {"name": "Lab"})
    sent = []

    def answer(landed):
        def post(address, json, timeout):
            sent.append(json)
            return httpx.Response(200, json={"id": landed})
        return post
    monkeypatch.setattr(httpx, "post", answer("other-lab"))
    assert reviews.main(["approve", "1"]) == 1 and reviews.get(1)["status"] == "pending"
    assert "Approved" not in capsys.readouterr().out
    monkeypatch.setattr(httpx, "post", answer("lab"))
    assert reviews.main(["approve", "1"]) == 0
    assert sent[0] == {"url": url, "expects": "lab"}


def test_a_flood_leaves_room_for_the_owner_and_for_other_listings():
    def ask(subject, url):
        return reviews.ask(reviews.CLAIM, subject, url, {})
    assert [ask("lab", f"https://bad.example/f?{n}") for n in range(5)] == ["pending"] * 3 + [None] * 2
    assert ask("lab", "https://bad.example/f?0") == "pending"   # already in the list: still answered
    assert ask("lab", "https://owner.example/space.ttl") == "pending"
    assert ask("other", "https://bad.example/f?9") == "pending"
    for n in range(20):
        ask("lab", f"https://h{n}.example/f")
    assert len([e for e in reviews.entries() if e["subject"] == "lab"]) == reviews.MAX_PER_SUBJECT
