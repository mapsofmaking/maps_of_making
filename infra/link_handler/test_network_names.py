"""A network's display name, from its own file (network_names.py)."""
from __future__ import annotations

import json

import pytest

from network_names import NetworkNames, apply_network_names, collective_name, is_slug, spell_out

COLLECTIVE = """@prefix sc: <https://w3id.org/solid-collective/vocab#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix schema: <http://schema.org/>.
<#maakbib> a sc:Collective, foaf:Group;
    foaf:name "MaakBib";
    schema:slogan "Sluit aan bij het MaakBib-netwerk".
"""


def names(tmp_path, fetch=lambda root: None, clock=None, curated=None):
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
    n = names(tmp_path, fetch=lambda root: "MaakBib" if "maakbib" in root else None)
    assert n.name_of("maakbib", "maakbib", "https://maakbib.pod.example/") == "MaakBib"            # the pod's collective
    assert n.name_of("lab", "Lab Collective", "https://lab.pod.example/") == "Lab Collective"      # its record, a real name
    assert n.name_of("solid-mom", "solid-mom", "https://solid-mom.pod.example/") == "Solid Mom"    # the slug again: spelled out
    assert n.name_of("vow", "", None) == "Verbund Offener Werkstätten"                              # a list: networks.yaml
    assert n.name_of("fabnet", "", None) == "Fabnet"


def test_a_pod_is_read_once_a_day_and_a_failed_read_retried_after_an_hour(tmp_path):
    calls, now = [], [1000.0]

    def fetch(root):
        calls.append(root)
        return "MaakBib" if len(calls) != 3 else None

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
    n = names(tmp_path, fetch=lambda root: "MaakBib")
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
    n = names(tmp_path, fetch=lambda root: "MaakBib")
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
