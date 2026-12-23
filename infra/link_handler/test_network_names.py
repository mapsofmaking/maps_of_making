"""A network's display name, from its own file (network_names.py)."""
from __future__ import annotations

import json

import httpx
import pytest

import network_names
from network_names import (
    CollectiveRead, NetworkNames, apply_network_names, can_be_asked, collective_name, fetch_collective, is_slug, spell_out,
)

COLLECTIVE = """@prefix sc: <https://w3id.org/solid-collective/vocab#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix schema: <http://schema.org/>.
<#maakbib> a sc:Collective, foaf:Group;
    foaf:name "MaakBib";
    schema:slogan "Sluit aan bij het MaakBib-netwerk".
"""


POD = "https://m.pod.example/"
ADDRESS = POD + "collective.ttl"
JOINABLE = """@prefix sc: <https://w3id.org/solid-collective/vocab#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix ldp: <http://www.w3.org/ns/ldp#>.
<#m> a sc:Collective, foaf:Group; foaf:name "MaakBib"; sc:roster <collective/members.ttl>; ldp:inbox <inbox/>.
"""
MOVED = "@prefix owl: <http://www.w3.org/2002/07/owl#>. <#m> owl:sameAs <collective.ttl#m>."


def names(tmp_path, fetch=lambda root: CollectiveRead(), clock=None, curated=None):
    ticks = clock or (lambda: 1000.0)
    return NetworkNames(curated={"vow": "Verbund Offener Werkstätten"} if curated is None else curated,
                        cache_path=tmp_path / "names.json", fetch=fetch, now=ticks)


def test_the_name_in_a_collective_file():
    assert collective_name(COLLECTIVE, "https://maakbib.pod.example/collective.ttl") == "MaakBib"
    assert collective_name("this is not turtle {", "https://x.example/c.ttl") is None
    assert collective_name("@prefix a: <http://a/>. <#x> a:b 1.", "https://x.example/c.ttl") is None


def test_slugs_are_spelled_out():
    assert spell_out("solid-mom") == "Solid Mom" and spell_out("rfb") == "RFB" and spell_out("repair_cafe") == "Repair Cafe"
    assert is_slug("Maakbib", "maakbib") and is_slug("test-mom-orga", "test_mom_orga") and is_slug("", "x")
    assert not is_slug("MaakBib Vlaanderen", "maakbib")


def test_name_priority(tmp_path):
    n = names(tmp_path, fetch=lambda root: CollectiveRead("MaakBib" if "maakbib" in root else None))
    assert n.name_of("maakbib", "maakbib", "https://maakbib.pod.example/") == "MaakBib"            # the pod's collective
    assert n.name_of("lab", "Lab Collective", "https://lab.pod.example/") == "Lab Collective"      # its record, a real name
    assert n.name_of("solid-mom", "solid-mom", "https://solid-mom.pod.example/") == "Solid Mom"    # the slug again: spelled out
    assert n.name_of("vow", "", None) == "Verbund Offener Werkstätten"                              # a list: networks.yaml
    assert n.name_of("fabnet", "", None) == "Fabnet"


def test_a_pod_is_read_once_a_day_and_a_failed_read_retried_after_an_hour(tmp_path):
    calls, now = [], [1000.0]

    def fetch(root):
        calls.append(root)
        return CollectiveRead("MaakBib", ADDRESS) if len(calls) != 3 else CollectiveRead(failed=True)

    n = names(tmp_path, fetch=fetch, clock=lambda: now[0])
    root = "https://m.pod.example/"
    assert n.pod_name("m", root) == "MaakBib" and n.pod_name("m", root) == "MaakBib"
    assert len(calls) == 1
    now[0] += 24 * 3600 + 1
    assert n.pod_name("m", root) == "MaakBib" and len(calls) == 2   # refreshed
    now[0] += 24 * 3600 + 1
    assert n.pod_name("m", root) == "MaakBib" and len(calls) == 3   # this read failed: the last name stays
    assert n.pod_name("m", root) == "MaakBib" and len(calls) == 3   # not retried at once
    now[0] += 3601
    n.pod_name("m", root)
    assert len(calls) == 4


def test_the_cache_survives_a_restart_and_a_broken_pod_stops_nothing(tmp_path):
    n = names(tmp_path, fetch=lambda root: CollectiveRead("MaakBib", ADDRESS))
    n.pod_name("m", "https://m.pod.example/")
    n.save()
    assert json.loads((tmp_path / "names.json").read_text())["m"]["name"] == "MaakBib"

    def boom(root):
        raise RuntimeError("pod down")

    again = names(tmp_path, fetch=boom)
    assert again.pod_name("m", "https://m.pod.example/") == "MaakBib"   # from the cache, no fetch
    assert names(tmp_path / "other", fetch=boom).pod_name("x", "https://x.pod.example/") is None


def feature(id_, kind="space", name="", memberships=(), registered=False, uri=None):
    return {"properties": {"id": id_, "kind": kind, "name": name or id_, "uri": uri or f"urn:mak:space/{id_}",
                           "network_memberships": list(memberships), "provenance": {"registered": registered}}}


def test_every_network_is_named_and_counted(tmp_path):
    n = names(tmp_path, fetch=lambda root: CollectiveRead("MaakBib", "https://maakbib.pod.example/collective.ttl"))
    network = feature("network_maakbib", "network", "maakbib", uri="urn:mak:network/maakbib")
    features = [
        network,
        feature("a", memberships=["urn:mak:network/maakbib"], registered=True),
        feature("b", memberships=["urn:mak:network/vow"]),
        feature("c", memberships=["urn:mak:network/vow", "urn:mak:network/maakbib"], registered=True),
    ]
    registry = apply_network_names(features, n, roots={"network_maakbib": "https://maakbib.pod.example/"})
    assert registry["maakbib"] == {"iri": "urn:mak:network/maakbib", "name": "MaakBib", "has_file": True, "registered": 2, "listed": 0}
    assert registry["vow"] == {"iri": "urn:mak:network/vow", "name": "Verbund Offener Werkstätten", "has_file": False,
                               "registered": 1, "listed": 1}
    # the network's own feature carries the display name; the name its file gave is kept
    assert network["properties"]["name"] == "MaakBib" and network["properties"]["file_name"] == "maakbib"
    assert network["properties"]["collective"] == "https://maakbib.pod.example/collective.ttl"


def test_a_network_one_cannot_ask_to_join_has_no_address(tmp_path):
    n = names(tmp_path, fetch=lambda root: CollectiveRead("MaakBib"))
    network = feature("network_m", "network", "m", uri="urn:mak:network/m")
    apply_network_names([network], n, roots={"network_m": POD})
    assert network["properties"]["name"] == "MaakBib" and "collective" not in network["properties"]


def test_what_can_be_asked_to_join():
    assert can_be_asked(JOINABLE, ADDRESS)
    assert can_be_asked(JOINABLE.replace("https://w3id.org/solid-collective/vocab#", "https://pod.nicolasdb.eu/hyperscope/vocab#"), ADDRESS)
    assert not can_be_asked(COLLECTIVE, ADDRESS)                                    # no inbox
    assert not can_be_asked(JOINABLE.replace(" ldp:inbox <inbox/>", ""), ADDRESS)
    assert not can_be_asked(JOINABLE.replace("a sc:Collective, foaf:Group;", ""), ADDRESS)
    assert not can_be_asked(JOINABLE + "<#other> a sc:Collective.", ADDRESS)        # which one?
    assert not can_be_asked(MOVED, POD + "config.ttl")
    assert not can_be_asked("not turtle {", ADDRESS)


@pytest.fixture
def pod(monkeypatch):
    """The pod's files: {file name: (status, text)}, or an exception to raise."""
    files = {}

    def get(url, **_):
        answer = files.get(url.rsplit("/", 1)[1], (404, ""))
        if isinstance(answer, Exception):
            raise answer
        return httpx.Response(answer[0], text=answer[1])

    monkeypatch.setattr(network_names.httpx, "get", get)
    return files


@pytest.mark.parametrize("collective, config, expected", [
    ((200, JOINABLE), (200, MOVED), CollectiveRead("MaakBib", ADDRESS)),
    ((401, ""), (200, JOINABLE), CollectiveRead("MaakBib", POD + "config.ttl")),
    ((401, ""), (401, ""), CollectiveRead()),
    ((401, ""), (200, MOVED), CollectiveRead()),                          # moved to a file that is not public
    ((200, COLLECTIVE), (404, ""), CollectiveRead("MaakBib")),            # a name, and nowhere to ask
    ((503, ""), (404, ""), CollectiveRead(failed=True)),
    (httpx.ConnectError("down"), (200, JOINABLE), CollectiveRead(failed=True)),
])
def test_what_a_pod_answers(pod, collective, config, expected):
    pod.update({"collective.ttl": collective, "config.ttl": config})
    assert fetch_collective(POD) == expected


def test_the_address_stays_through_a_failed_read_and_goes_when_the_file_is_private(tmp_path, pod):
    now = [1000.0]
    n = names(tmp_path, fetch=fetch_collective, clock=lambda: now[0])
    pod["collective.ttl"] = (401, "")
    assert n.collective("m", POD) is None
    pod["collective.ttl"] = (200, JOINABLE)
    assert n.collective("m", POD) is None
    now[0] += 3601                                                        # went public: seen within the hour
    assert n.collective("m", POD) == ADDRESS
    pod["collective.ttl"] = (503, "")
    now[0] += 24 * 3600 + 1
    assert n.collective("m", POD) == ADDRESS and n.cache["m"]["failed"]
    pod["collective.ttl"] = (403, "")
    now[0] += 3601
    assert n.collective("m", POD) is None and n.pod_name("m", POD) == "MaakBib"


def test_another_pod_does_not_inherit_the_address(tmp_path):
    names_of = {POD: CollectiveRead("MaakBib", ADDRESS)}
    n = names(tmp_path, fetch=lambda root: names_of.get(root, CollectiveRead(failed=True)))
    assert n.collective("m", POD) == ADDRESS
    assert n.collective("m", "https://elsewhere.example/") is None


def test_a_cache_entry_from_before_the_address_is_read_again_at_once(tmp_path):
    (tmp_path / "names.json").write_text(json.dumps({"m": {"root": POD, "name": "MaakBib", "at": 999.0, "failed": False}}))
    n = names(tmp_path, fetch=lambda root: CollectiveRead("MaakBib", ADDRESS))
    assert n.collective("m", POD) == ADDRESS


def test_the_names_in_networks_yaml_are_the_networks_own():
    """Checked against each network's own site (2026-12-17): fabfoundation.org "Fab Lab Network", spaceapi.io "SpaceAPI",
    offene-werkstaetten.org "Verbund Offener Werkstätten", vulca.eu "VULCA", repaircafe.org "Repair Café",
    fablabs.brussels "Réseau des Fablabs Bruxellois" (RFB)."""
    import yaml
    from network_names import NAMES_FILE

    curated = yaml.safe_load(NAMES_FILE.read_text(encoding="utf-8"))
    assert curated["fabnet"] == "Fab Lab Network"
    assert curated["spaceapi"] == "SpaceAPI"
    assert curated["vow"] == "Verbund Offener Werkstätten"
    assert curated["fabtafel"] == "FabTafel"
    assert curated["vulca"] == "VULCA"
    assert curated["repaircafe"] == "Repair Café"
    assert curated["rfb"] == "Réseau des Fablabs Bruxellois"
