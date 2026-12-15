"""#102: a space belongs to the networks its account declares (`org:memberOf` in the pod's profile).

Offline: the pod is a local pytest-httpserver (it says where its storage is, as CSS does), the snapshot store a
temporary SQLite file, Oxigraph an rdflib store that runs what it is sent.
"""
from __future__ import annotations

import json

import httpx
import pytest
from pytest_httpserver import HTTPServer
from werkzeug.wrappers import Response

from account import STORAGE_DESCRIPTION, parse_profile, pod_root
from fakes import StoreOxigraph
from main import _id_of
from memberships import sync_memberships
from pipeline import run_space_pipeline
from snapshot_store import read_accounts, read_snapshot, write_account, write_snapshot

MOM = "https://mapsofmaking.org/ns/mom#"
SPACE, NETWORK = "urn:mak:space/lab", "urn:mak:network/maakbib"
NETWORK_ROOT = "https://maakbib.pod.example/"
MOVED, BEFORE = NETWORK_ROOT + "collective.ttl#maakbib", NETWORK_ROOT + "config.ttl#maakbib"


def record(subject, endpoint, type_="Space", source="self-registered", member_of=()):
    named = "".join(f"<{subject}> <{MOM}memberOf> <{m}> . " for m in member_of)
    return f"""INSERT DATA {{ GRAPH <{subject}> {{ <{subject}> a <{MOM}{type_}> ; <https://schema.org/name> "X" ;
      <{MOM}endpointUrl> <{endpoint}> ; <{MOM}source> "{source}" . {named} }} }} ;\n"""


def member_of(ox, subject=SPACE):
    rows = ox.select(f"SELECT ?m WHERE {{ GRAPH ?g {{ <{subject}> <{MOM}memberOf> ?m }} }}")
    return sorted(r["m"]["value"] for r in rows)


class Pod:
    """A pod as a stranger sees it: `space.ttl`, `profile/card`, and where the server says the storage is."""

    def __init__(self, server):
        self.server, self.claims, self.named, self.status, self.storage = server, [], [], 200, None
        self.described, self.card = True, None
        self.root = server.url_for("/")
        server.expect_request("/space.ttl").respond_with_handler(self._space)
        server.expect_request("/profile/card").respond_with_handler(self._profile)

    def _space(self, _request):
        named = "".join(f" ; <{MOM}memberOf> <{m}>" for m in self.named)
        answer = Response(f'<#space> a <{MOM}Space> ; <https://schema.org/name> "Lab"{named} .', content_type="text/turtle")
        answer.headers.add("Link", '<http://www.w3.org/ns/ldp#Resource>; rel="type"')
        if self.described:
            answer.headers.add("Link", f'<{self.root}.well-known/solid>; rel="{STORAGE_DESCRIPTION}"')
        return answer

    def _profile(self, _request):
        claims = "".join(f" ; <http://www.w3.org/ns/org#memberOf> <{c}>" for c in self.claims)
        card = f"<#me> <http://www.w3.org/ns/pim/space#storage> <{self.storage or self.root}>{claims} ."
        return Response(self.card or card, status=self.status, content_type="text/turtle")


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.setenv("SNAPSHOT_DB_PATH", str(tmp_path / "snap.db"))


@pytest.fixture
def pod(db):
    server = HTTPServer(host="127.0.0.1", port=0)
    server.start()
    yield Pod(server)
    server.clear()
    server.stop()


@pytest.fixture
def ox(pod):
    write_account("network_maakbib", NETWORK_ROOT, NETWORK_ROOT + "profile/card#me", [])
    with StoreOxigraph(record(SPACE, pod.root + "space.ttl") + record(NETWORK, NETWORK_ROOT + "space.ttl", "Network")) as store:
        yield store


async def tick(ox, pod):
    await run_space_pipeline("lab", pod.root + "space.ttl", SPACE, SPACE, ox.url)
    return await sync_memberships(ox.url, _id_of)


# ── Joining and leaving ─────────────────────────────────────────────────────

@pytest.mark.asyncio
@pytest.mark.parametrize("claims", [[MOVED], [BEFORE], [BEFORE, MOVED], [NETWORK_ROOT + "space.ttl#space"]])
async def test_an_account_that_joined_makes_its_space_a_member(pod, ox, claims):
    pod.claims = claims
    await tick(ox, pod)
    assert member_of(ox) == [NETWORK]


@pytest.mark.asyncio
async def test_joining_and_leaving_show_though_the_space_file_never_changes(pod, ox):
    await tick(ox, pod)
    assert member_of(ox) == []
    updated = ox.select(f"SELECT ?t WHERE {{ GRAPH ?g {{ <{SPACE}> <{MOM}updatedAt> ?t }} }}")
    pod.claims = [MOVED]
    await tick(ox, pod)
    assert member_of(ox) == [NETWORK]
    pod.claims = []
    await tick(ox, pod)
    assert member_of(ox) == []
    # Neither counts as an update of the space.
    assert ox.select(f"SELECT ?t WHERE {{ GRAPH ?g {{ <{SPACE}> <{MOM}updatedAt> ?t }} }}") == updated


@pytest.mark.asyncio
async def test_a_network_its_own_file_stops_naming_goes(pod, ox):
    pod.named = ["urn:mak:network/vulca"]
    await tick(ox, pod)
    assert member_of(ox) == ["urn:mak:network/vulca"]
    pod.named = []
    await tick(ox, pod)
    assert member_of(ox) == []


@pytest.mark.asyncio
async def test_the_file_and_the_account_add_up_and_an_edit_of_one_keeps_the_other(pod, ox):
    pod.named, pod.claims = ["urn:mak:network/vulca"], [MOVED]
    await tick(ox, pod)
    assert member_of(ox) == [NETWORK, "urn:mak:network/vulca"]
    pod.named = ["urn:mak:network/fabtafel"]
    await tick(ox, pod)
    assert member_of(ox) == ["urn:mak:network/fabtafel", NETWORK]


@pytest.mark.asyncio
async def test_an_ordinary_pass_writes_nothing(pod, ox):
    pod.claims = [MOVED]
    await tick(ox, pod)
    sent = len(ox.updates)
    assert await tick(ox, pod) == 0
    assert len(ox.updates) == sent


# ── What is not the map's business, and what is not proof ───────────────────

@pytest.mark.asyncio
async def test_a_collective_the_map_does_not_know_stays_out(pod, ox):
    pod.claims = [MOVED, "https://team.pod.example/collective.ttl#team"]
    await tick(ox, pod)
    assert member_of(ox) == [NETWORK]


@pytest.mark.asyncio
async def test_a_profile_that_names_another_storage_says_nothing_for_this_pod(pod, ox):
    pod.claims, pod.storage = [MOVED], "https://someone-else.pod.example/"
    await tick(ox, pod)
    assert member_of(ox) == []


@pytest.mark.asyncio
async def test_a_file_outside_a_pod_has_no_account(pod, ox):
    pod.claims, pod.described = [MOVED], False
    await tick(ox, pod)
    assert member_of(ox) == [] and "lab" not in read_accounts()


@pytest.mark.parametrize("target, expected", [
    ("https://lab.pod.example/.well-known/solid", "https://lab.pod.example/"),
    ("/.well-known/solid", "https://lab.pod.example/"),
    ("https://lab.pod.example/files/.well-known/solid", "https://lab.pod.example/files/"),
    ("https://lab.pod.example/other/.well-known/solid", None),  # another pod on the same server
    ("https://evil.example/.well-known/solid", None),
    ("http://127.0.0.1:7878/.well-known/solid", None),
    ("https://lab.pod.example/storage", None),
])
def test_the_pod_is_the_one_that_holds_the_file(target, expected):
    link = f'<http://www.w3.org/ns/ldp#Resource>; rel="type", <{target}>; rel="{STORAGE_DESCRIPTION}", <x.acl>; rel="acl"'
    assert pod_root("https://lab.pod.example/files/space.ttl", link) == expected


def test_the_account_is_kept_with_its_claim():
    root = "https://lab.pod.example/"
    account = parse_profile(f"""@prefix org: <http://www.w3.org/ns/org#> .
        <#me> <http://www.w3.org/ns/pim/space#storage> <{root}> ; org:memberOf <{MOVED}>, "text", <javascript:x> .
        <#other> org:memberOf <https://other.example/c#x> .""", root)
    assert (account.webid, account.member_of) == (root + "profile/card#me", [MOVED])


# ── A profile that can't be read ────────────────────────────────────────────

@pytest.mark.asyncio
@pytest.mark.parametrize("status, card", [(500, None), (200, "<#me> broken"), (302, None)])
async def test_a_profile_that_fails_this_time_keeps_what_was_known(pod, ox, status, card):
    pod.claims = [MOVED]
    await tick(ox, pod)
    pod.status, pod.card = status, card
    await tick(ox, pod)
    assert member_of(ox) == [NETWORK]


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [401, 403, 404])
async def test_a_profile_taken_out_of_public_view_declares_nothing(pod, ox, status):
    pod.claims = [MOVED]
    await tick(ox, pod)
    pod.status = status
    await tick(ox, pod)
    assert member_of(ox) == []


# ── Records that are not the owner's, and JSON files ────────────────────────

@pytest.mark.asyncio
async def test_a_seeded_record_keeps_its_federation_s_tag(db):
    """About 200 records come from the SpaceAPI directory: their files never name that network, and they are fetched too."""
    write_snapshot("lab", "2026-12-15T00:00:00Z", {"space": "Lab"})
    seed = record(SPACE, "https://lab.example/space.json", source="spaceapi-directory", member_of=["urn:mak:network/spaceapi"])
    with StoreOxigraph(seed) as ox:
        assert await sync_memberships(ox.url, _id_of) == 0
        assert member_of(ox) == ["urn:mak:network/spaceapi"]


@pytest.mark.asyncio
async def test_a_json_file_still_joins_and_now_leaves(db):
    both = ["urn:mak:network/vulca", NETWORK]
    with StoreOxigraph(record(SPACE, "https://lab.example/space.json", member_of=both)) as ox:
        write_snapshot("lab", "2026-12-15T00:00:00Z", {"space": "Lab", "mom": {"memberOf": both}})
        assert await sync_memberships(ox.url, _id_of) == 0
        write_snapshot("lab", "2026-12-15T00:10:00Z", {"space": "Lab", "mom": {"memberOf": ["vulca"]}})
        assert await sync_memberships(ox.url, _id_of) == 1
        assert member_of(ox) == ["urn:mak:network/vulca"]


@pytest.mark.asyncio
async def test_a_record_never_fetched_is_left_alone(db):
    with StoreOxigraph(record(SPACE, "https://lab.example/space.json", member_of=["urn:mak:network/vulca"])) as ox:
        assert await sync_memberships(ox.url, _id_of) == 0
        assert member_of(ox) == ["urn:mak:network/vulca"]
