"""A file asks to be a network that spaces already name: a person decides (reviews.py)."""
from __future__ import annotations

import pytest

import main
import reviews
from fakes import NETWORK_TTL, TTL, StoreOxigraph
from test_moved_to import _no_background, _snapshots, endpoints, files, put, refused, register  # noqa: F401

MOM = "https://mapsofmaking.org/ns/mom#"


def network_file(name):
    assert '"Maakbib"' in NETWORK_TTL
    return NETWORK_TTL.replace('"Maakbib"', f'"{name}"')


def member(space, slug):
    s = f"urn:mak:space/{space}"
    return f'INSERT DATA {{ GRAPH <{s}> {{ <{s}> a <{MOM}Space> ; <{MOM}memberOf> <urn:mak:network/{slug}> . }} }}'


@pytest.fixture
def ox(monkeypatch):
    with StoreOxigraph() as ox:
        for space, slug in (("a", "fabnet"), ("b", "fabnet"), ("c", "repaircafe"), ("d", "ziezo")):
            ox.store.update(member(space, slug))
        monkeypatch.setattr(main, "OXIGRAPH_ENDPOINT", ox.url)
        yield ox


@pytest.mark.asyncio
@pytest.mark.parametrize("name, slug", [
    ("Fab Lab Network", "fabnet"),   # networks.yaml's name: its own slug would be fab-lab-network
    ("Repair Caf\u00e9", "repaircafe"),
    ("Ziezo", "ziezo"),              # in no list: the members' slug is enough
    ("FabNet", "fabnet"),
])
async def test_it_waits_then_registers_under_the_iri_its_members_use(ox, files, name, slug):
    url = put(files, "/net.ttl", network_file(name), "text/turtle")
    detail = await refused(url)
    assert detail == {"error": "name_taken", "id": f"network_{slug}", "review": "pending"}
    assert endpoints(ox) == {}
    await refused(url)
    [entry] = reviews.entries()
    assert entry["kind"] == reviews.NETWORK and entry["details"]["new address"] == url
    reviews.decide(entry["number"], reviews.APPROVED)
    assert (await register(url))["id"] == f"network_{slug}"
    assert endpoints(ox) == {f"urn:mak:network/{slug}": url}
    await register(url)   # again, from its own address: nobody is asked
    assert reviews.entries() == []


@pytest.mark.asyncio
async def test_a_network_nobody_names_registers_at_once(ox, files):
    assert (await register(put(files, "/net.ttl", network_file("Reseau Neuf"), "text/turtle")))["id"] == "network_reseau-neuf"
    assert reviews.entries() == []


@pytest.mark.asyncio
async def test_a_refusal_and_an_approval_are_for_one_address(ox, files):
    first = put(files, "/net.ttl", network_file("Fab Lab Network"), "text/turtle")
    other = put(files, "/other.ttl", network_file("Fab Lab Network"), "text/turtle")
    await refused(first)
    await refused(other)
    assert reviews.main(["refuse", "1"]) == 0
    assert (await refused(first))["review"] == "refused"
    reviews.decide(2, reviews.APPROVED)
    await register(other)
    # the network has a record now: a later file is refused as for any registered name, and nothing is queued
    third = await refused(put(files, "/third.ttl", network_file("Fab Lab Network"), "text/turtle"))
    assert third["replaces"] == other and "review" not in third
    assert endpoints(ox) == {"urn:mak:network/fabnet": other}


@pytest.mark.asyncio
async def test_a_full_queue_still_refuses(ox, files, monkeypatch):
    monkeypatch.setattr(reviews, "MAX_PENDING", 0)
    detail = await refused(put(files, "/net.ttl", network_file("Fab Lab Network"), "text/turtle"))
    assert detail == {"error": "name_taken", "id": "network_fabnet"}
    assert endpoints(ox) == {}


@pytest.mark.asyncio
@pytest.mark.parametrize("name, slug", [
    ("R\u00e9seau Bruxelles", "reseau-bruxelles"),   # registered at once before: compared by name alone
    ("FabNet \u00df", "fabnet"),                     # its slug is a known network's, its name is not
])
async def test_the_address_decides_not_the_name(ox, files, name, slug):
    ox.store.update(member("e", "reseau-bruxelles"))
    assert await refused(put(files, "/net.ttl", network_file(name), "text/turtle")) == {
        "error": "name_taken", "id": f"network_{slug}", "review": "pending"}
    assert endpoints(ox) == {}


@pytest.mark.asyncio
@pytest.mark.parametrize("name, slug", [("FabNet", "fabnet"), ("Fab Lab Network", "fabnet")])
async def test_a_space_whose_file_becomes_a_network_waits_too(ox, files, name, slug):
    url = put(files, "/net.ttl", TTL.replace("Atelier du Canal", name), "text/turtle")
    before = await register(url)
    files.clear()
    put(files, "/net.ttl", network_file(name), "text/turtle")
    assert (await refused(url))["review"] == "pending"
    assert endpoints(ox) == {before["space_uri"]: url}   # the space stays as it was meanwhile
    reviews.decide(1, reviews.APPROVED)
    await register(url)
    assert endpoints(ox) == {f"urn:mak:network/{slug}": url}


@pytest.mark.asyncio
async def test_a_record_keeps_the_id_it_has(ox, files):
    """Ids made before accents became plain letters stay: the record is found by its address."""
    url = put(files, "/space.ttl", TTL.replace("Atelier du Canal", "Caf\u00e9 Lab"), "text/turtle")
    old = "urn:mak:space/caf-lab"
    ox.store.update(f'INSERT DATA {{ GRAPH <{old}> {{ <{old}> a <{MOM}Space> ; <https://schema.org/name> "Caf\u00e9 Lab" ; '
                    f'<{MOM}source> "self-registered" ; <{MOM}endpointUrl> <{url}> . }} }}')
    assert (await register(url))["id"] == "caf-lab"
    assert endpoints(ox) == {old: url}


def test_slugs():
    made = {n: main._slug(n) for n in ("R\u00e9seau Bruxelles", "Re\u0301seau Bruxelles", "Reseau  Bruxelles!", "Stra\u00dfe", "K\u00f8benhavn", "OpenFab")}
    assert list(made.values()) == ["reseau-bruxelles"] * 3 + ["stra-e", "k-benhavn", "openfab"]
