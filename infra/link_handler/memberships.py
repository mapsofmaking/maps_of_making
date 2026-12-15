"""Keeps `mom:memberOf` in the index equal to what each space declares (#102).

Two places declare a membership, each the only one for its kind:

- the **account's profile**, `org:memberOf`, for a space in a pod (account.py). Kept only when it names a network
  the map knows: an account belongs to many things (a team, a working group) that are not the map's business;
- the **space's own file**: `mom.memberOf` in SpaceAPI JSON, or `mom:memberOf` in Turtle, for a network with no
  collective to join (`urn:mak:network/vulca`).

The index holds the two together, so every reader of it (the map, the bot, public queries) sees one list. Leaving
works too: what is no longer declared goes. write_payload_fields could not do that, since it only rewrites the
fields the file still has.

Only `self-registered` records: a seeded one carries its federation's tag (`spaceapi`, `vow`), which no file
declares and which must stay until the space is claimed.
"""
from __future__ import annotations

import logging
from typing import Callable, Optional
from urllib.parse import urljoin

import httpx

from pipeline import MOM_NS, _sparql_update, fields_for
from snapshot_store import read_accounts, read_snapshot
from spaceapi_extract.turtle import _BAD_IRI

logger = logging.getLogger(__name__)

_NETWORK = f"{MOM_NS}Network"
# Where a pod describes its collective, at its root (solid-kit ADR 006 §10): the name today, and the one before,
# which members who have not followed the move yet still point at.
COLLECTIVE_FILES = ("collective.ttl", "config.ttl")

_RECORDS = f"""PREFIX mom: <{MOM_NS}>
SELECT ?graph ?subject ?type ?endpoint ?source ?network WHERE {{
  GRAPH ?graph {{
    ?subject a ?type ; mom:endpointUrl ?endpoint .
    OPTIONAL {{ ?subject mom:source ?source }}
    OPTIONAL {{ ?subject mom:memberOf ?network }}
    FILTER (?type IN (mom:Space, mom:Network))
  }}
  FILTER (STRSTARTS(STR(?graph), "urn:mak:"))
}}"""


def _bare(iri: str) -> str:
    return iri.split("#", 1)[0]


async def _records(oxigraph_endpoint: str) -> dict[str, dict]:
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(
            f"{oxigraph_endpoint}/query",
            content=_RECORDS,
            headers={"Content-Type": "application/sparql-query", "Accept": "application/sparql-results+json"},
        )
        resp.raise_for_status()
    out: dict[str, dict] = {}
    for b in resp.json()["results"]["bindings"]:
        subject = b["subject"]["value"]
        r = out.setdefault(subject, {"graph": b["graph"]["value"], "endpoint": b["endpoint"]["value"],
                                     "source": b.get("source", {}).get("value"), "network": False, "member_of": set()})
        r["network"] = r["network"] or b["type"]["value"] == _NETWORK
        if b.get("network", {}).get("value"):
            r["member_of"].add(b["network"]["value"])
    return out


def network_addresses(records: dict[str, dict], roots: dict[str, str]) -> dict[str, str]:
    """Every document address that means a network the map knows -> the network's IRI: its own file, and the
    collective described at the root of the same pod. Same pod, so the same owner: nothing more to prove."""
    out: dict[str, str] = {}
    for subject, r in records.items():
        if not r["network"]:
            continue
        out[_bare(r["endpoint"])] = subject
        if subject in roots:
            for name in COLLECTIVE_FILES:
                out[urljoin(roots[subject], name)] = subject
    return out


def named_network(iri: str, by_address: dict[str, str]) -> str:
    """The network `iri` means, by one of its addresses (network_addresses); an IRI that is none of them, as it is."""
    return by_address.get(_bare(iri), iri)


def asked_to_join(account: Optional[dict], network: str, endpoint: str, network_root: Optional[str]) -> bool:
    """Whether the account itself says it belongs to `network` (registered from `endpoint`, in the pod at
    `network_root` if it is in one). What the space's own file says is not a request to join."""
    roots = {network: network_root} if network_root else {}
    by_address = network_addresses({network: {"network": True, "endpoint": endpoint}}, roots)
    return any(named_network(m, by_address) == network for m in (account or {}).get("member_of") or [])


async def sync_memberships(oxigraph_endpoint: str, uid_of: Callable[[str], str], db_path: Optional[str] = None) -> int:
    """Write `mom:memberOf` where the index differs from what is declared. Returns how many records were written
    (none on an ordinary pass: every update grows the store's log, see pipeline.py)."""
    records = await _records(oxigraph_endpoint)
    if not records:
        return 0
    accounts = read_accounts(db_path=db_path)
    roots = {s: accounts[uid_of(s)]["root"] for s in records if uid_of(s) in accounts}
    by_address = network_addresses(records, roots)
    networks = {s for s, r in records.items() if r["network"]}

    updates: list[str] = []
    for subject, r in records.items():
        if r["source"] != "self-registered":
            continue
        uid = uid_of(subject)
        snap = read_snapshot(uid, db_path=db_path)
        if snap is None:
            continue  # never read: nothing says what it declares
        declared = fields_for(snap).get("mom:memberOf") or []
        wanted = {named_network(str(m), by_address) for m in declared if not _BAD_IRI.search(str(m))}
        claims = {named_network(m, by_address) for m in accounts.get(uid, {}).get("member_of", [])}
        wanted = (wanted | (claims & networks)) - {subject}
        if wanted == r["member_of"]:
            continue
        target = f"<{subject}> <{MOM_NS}memberOf>"
        update = f"DELETE WHERE {{ GRAPH <{r['graph']}> {{ {target} ?n . }} }}"
        if wanted:
            triples = " ".join(f"{target} <{m}> ." for m in sorted(wanted))
            update += f" ;\nINSERT DATA {{ GRAPH <{r['graph']}> {{ {triples} }} }}"
        updates.append(update)
        logger.info("[membership] %s: %s -> %s", uid, sorted(r["member_of"]), sorted(wanted))
    if updates:
        await _sparql_update(oxigraph_endpoint, " ;\n".join(updates))
    return len(updates)
