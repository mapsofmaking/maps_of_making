"""Listed or registered, and test data (provenance.py)."""
from __future__ import annotations

import pytest

from provenance import apply_provenance, listing_networks, provenance_of, why_test

V = "urn:mak:network/vow"


@pytest.mark.parametrize("source, memberships, expected", [
    ("scraped-vow", [V], ["vow"]),
    ("scraped-fabTafel", ["urn:mak:network/fabtafel", "urn:mak:network/vulca"], ["fabtafel"]),
    ("spaceapi-directory", ["urn:mak:network/spaceapi"], ["spaceapi"]),
    ("fabnet-world", [], ["fabnet"]),           # no membership to match: the tag read as a slug
    ("scraped-rff", ["urn:mak:network/vow"], ["rff"]),
])
def test_a_seeders_tag_names_the_network_that_listed_the_space(source, memberships, expected):
    assert listing_networks(source, memberships) == expected


def test_listed_by_a_network():
    assert provenance_of({"source": "scraped-vow", "network_memberships": [V]}) == {"registered": False, "via": "list", "listed_by": ["vow"]}


def test_registered_through_a_pod_or_by_address():
    pod = {"source": "self-registered", "endpoint_url": "https://lab.pod.mapsofmaking.org/space.ttl"}
    url = {"source": "self-registered", "endpoint_url": "https://status.example.de/spaceapi.json"}
    assert provenance_of(pod) == {"registered": True, "via": "pod", "listed_by": []}
    assert provenance_of(url) == {"registered": True, "via": "url", "listed_by": []}
    # the accounts table, when there is one, settles it over the address
    assert provenance_of(url, in_pod=True)["via"] == "pod"
    assert provenance_of(pod, in_pod=False)["via"] == "url"


def test_the_canary_and_the_unknown():
    assert provenance_of({"source": "canary"})["via"] == "canary"
    assert provenance_of({"source": None, "network_memberships": [V]}) == {"registered": False, "via": "unknown", "listed_by": ["vow"]}


@pytest.mark.parametrize("props", [
    {"id": "network_test-mom-orga", "source": "self-registered", "name": "test-mom-orga"},
    {"id": "donerkebab-test", "source": "self-registered", "name": "Donerkebab(test)"},
    {"id": "x", "source": "self-registered", "name": "Test Lab"},
    {"id": "weld-done", "source": "self-registered", "website": "https://welddone.example/"},
    {"id": "m", "source": "scraped-fabnet", "website": "https://mothersands.example.org"},
    {"id": "listed-by-hand"},
])
def test_test_entries_are_found(props):
    explicit = ["listed-by-hand"]
    assert why_test(props, explicit)


@pytest.mark.parametrize("props", [
    {"id": "openfab", "source": "self-registered", "name": "OpenFab", "website": "https://openfab.be/"},
    {"id": "fablab-testelt", "source": "scraped-fabnet", "name": "FabLab Testelt"},
    {"id": "attest-lab", "source": "self-registered", "name": "Attestation Lab"},
    {"id": "greatest", "source": "scraped-vow", "name": "The Test Kitchen"},  # a list holds real spaces: a word is not enough
    {"id": "n", "source": "self-registered", "website": "https://example-makers.org/"},
    # The canaries show: a canary nobody sees is useless (2026-12-23).
    {"id": "mother-sands", "source": "canary", "website": "https://mothersands.example.org",
     "network_memberships": ["urn:mak:network/canary"]},
    {"id": "mother-sand", "source": "self-registered", "name": "Mother Sand", "network_memberships": ["urn:mak:network/canary"]},
])
def test_real_spaces_are_not_flagged(props):
    assert why_test(props) is None


def test_apply_sets_provenance_everywhere_and_test_only_where_true():
    features = [
        {"properties": {"id": "a", "source": "scraped-vow", "network_memberships": [V]}},
        {"properties": {"id": "b", "source": "self-registered", "endpoint_url": "https://b.pod.mapsofmaking.org/space.ttl"}},
        {"properties": {"id": "mother-sands", "source": "canary"}},
    ]
    counts = apply_provenance(features, accounts={"b": {"root": "https://b.pod.mapsofmaking.org/"}})
    assert counts == {"registered": 1, "listed": 2, "test": 0}
    assert [f["properties"]["provenance"]["via"] for f in features] == ["list", "pod", "canary"]
    assert all("test" not in f["properties"] for f in features)


def test_apply_flags_a_test_entry_and_the_config_does_not_list_the_canaries():
    import yaml
    from pathlib import Path
    ids = yaml.safe_load((Path(__file__).parent / "config.yaml").read_text())["test_entries"]["ids"]
    features = [{"properties": {"id": i, "source": s}} for i, s in
                (("donerkebab-test", "self-registered"), ("mother-sand", "self-registered"), ("mother-sands", "canary"))]
    assert apply_provenance(features, test_ids=ids)["test"] == 1
    assert [f["properties"].get("test") for f in features] == [True, None, None]


@pytest.mark.parametrize("props, reason", [
    ({"id": "network_test-mom-orga", "source": "self-registered", "name": "test-mom-orga"}, "test in its name"),
    ({"id": "donerkebab-test", "source": "self-registered", "name": "Donerkebab(test)"}, "test in its name"),
    ({"id": "weld-done", "source": "self-registered", "name": "Weld Done", "website": "https://welddone.example/"},
     "website on a reserved example domain"),
])
def test_the_three_flagged_on_the_live_map_are_flagged_for_these_reasons(props, reason):
    """Without help from config.yaml's test_entries, so the rules alone catch them (reviewed 2026-12-17)."""
    assert why_test(props) == reason
