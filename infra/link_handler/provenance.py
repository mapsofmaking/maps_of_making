"""How a space got on the map, and whether it is a real one.

Listed or registered. 3,100 of the 3,200 spaces were put on the map by someone else: a network's list (FabNet, VOW,
FabTafel) or the SpaceAPI directory. Only about 40 registered themselves. The card tells the two apart ("Listed from VOW,
not yet registered", with the invitation to register), so each feature carries:

    provenance: {registered: bool, via: str, listed_by: [network slug, ...]}

    via   "pod"        registered by the space itself through its Solid pod (solid-css-overlay)
          "url"        registered by the space itself, from the address of its own file
          "list"       listed by a network's list or the SpaceAPI directory, nothing more
          "canary"     the diagnostic instrument
          "unknown"    a source this code does not know
    listed_by   the networks that listed it, as slugs; empty once the space registered

It is read from `mom:source` (what the seeders and the register endpoint write), which is already in the graph:
nothing to migrate, and the answer cannot drift from the data.

Test entries. test-mom-orga, donerkebab-test and the like are on the same map as the real spaces.
They carry `test: true` and the map hides them by default. A rule finds them (an example.org website, a "test" in
the id), and config.yaml's test_entries.ids lists the ones no rule can see.

The canaries are not test entries: Mother Sands (the canary source) and Mother Sand (in the canary network) are how
we see on the public map that the pipeline works, so they show, with a label on their card (web/js/labels.js).
They were hidden from 2026-12-17 to 2026-12-23; a canary nobody sees is useless.
"""
from __future__ import annotations

import logging
import re
from typing import Any, Iterable, Optional
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

NETWORK_PREFIX = "urn:mak:network/"
SELF_REGISTERED = "self-registered"
CANARY_SOURCE = "canary"
CANARY_NETWORK = NETWORK_PREFIX + "canary"

# A seeder's tag names its network: scraped-vow, scraped-fabTafel, spaceapi-directory, fabnet-world.
_TAG_AFFIXES = re.compile(r"^(scraped|seed)[-_]|[-_](directory|world|list|csv|bundle)$", re.I)

_TEST_WORD = re.compile(r"(^|[-_ (])test([-_ )]|$)", re.I)
_EXAMPLE_HOST = re.compile(r"(^|\.)example(\.(org|com|net))?$|\.(test|invalid|localhost)$|^localhost$", re.I)


def network_slug(iri: str) -> str:
    return iri[len(NETWORK_PREFIX):] if iri.startswith(NETWORK_PREFIX) else iri


def listing_networks(source: Optional[str], memberships: Iterable[str]) -> list[str]:
    """The slugs of the networks a seeder's tag stands for: the memberships it matches, else the tag read as a slug."""
    tag = _TAG_AFFIXES.sub("", _TAG_AFFIXES.sub("", source or "")).lower()
    slugs = [network_slug(m) for m in memberships if m.startswith(NETWORK_PREFIX)]
    named = [s for s in slugs if s.lower() == tag]
    if named:
        return named
    return [tag] if tag else []


def provenance_of(props: dict, in_pod: Optional[bool] = None) -> dict:
    """`in_pod`: the space's file is in a Solid pod (the accounts table says so); None when that is not known."""
    source = props.get("source") or ""
    memberships = props.get("network_memberships") or []
    if source == SELF_REGISTERED:
        if in_pod is None:  # no account table to ask: a pod's file is Turtle at its own address
            in_pod = ".pod." in (props.get("endpoint_url") or "") or (props.get("endpoint_url") or "").endswith(".ttl")
        return {"registered": True, "via": "pod" if in_pod else "url", "listed_by": []}
    if source == CANARY_SOURCE:
        return {"registered": False, "via": "canary", "listed_by": []}
    if source:
        return {"registered": False, "via": "list", "listed_by": listing_networks(source, memberships)}
    return {"registered": False, "via": "unknown", "listed_by": [network_slug(m) for m in memberships]}


def _host(url: Any) -> str:
    try:
        return (urlparse(str(url or "")).hostname or "").lower()
    except ValueError:
        return ""


def why_test(props: dict, explicit_ids: Iterable[str] = ()) -> Optional[str]:
    """Why a feature is test data, or None. The reason is logged, not published."""
    ident = str(props.get("id") or "")
    bare = ident[len("network_"):] if ident.startswith("network_") else ident
    if ident in set(explicit_ids) or bare in set(explicit_ids):
        return "listed in test_entries"
    # A canary shows, whatever the rules below say (Mother Sands' website is on example.org).
    if props.get("source") == CANARY_SOURCE or CANARY_NETWORK in (props.get("network_memberships") or []):
        return None
    # Only a record someone registered by hand can be a test; a list does not hold them.
    if props.get("source") == SELF_REGISTERED and (
        _TEST_WORD.search(bare) or re.search(r"\(test\)\s*$|^test[-_ ]", str(props.get("name") or ""), re.I)
    ):
        return "test in its name"
    for key in ("website", "endpoint_url"):
        if _EXAMPLE_HOST.search(_host(props.get(key))):
            return f"{key} on a reserved example domain"
    return None


def apply_provenance(features: Iterable[dict], accounts: Optional[dict[str, dict]] = None,
                     test_ids: Iterable[str] = ()) -> dict[str, int]:
    """Set `provenance` on every feature and `test: true` on the test ones. Returns counts for the log."""
    counts = {"registered": 0, "listed": 0, "test": 0}
    test_ids = list(test_ids)
    for feature in features:
        props = feature["properties"]
        # An empty accounts table says nothing (no pod space has been read yet): the address is the guess then.
        in_pod = props.get("id") in accounts if accounts else None
        prov = provenance_of(props, in_pod=in_pod)
        props["provenance"] = prov
        counts["registered" if prov["registered"] else "listed"] += 1
        reason = why_test(props, test_ids)
        if reason:
            props["test"] = True
            counts["test"] += 1
            logger.info("[test] %s is test data: %s", props.get("id"), reason)
    return counts
