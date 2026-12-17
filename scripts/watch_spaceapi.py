#!/usr/bin/env python3
"""Watch the SpaceAPI directory: add the spaces that joined it, flag the ones that left, delete nothing.

seed_spaceapi.py reads directory.spaceapi.io once. This reads it every day and keeps the map's seeded SpaceAPI spaces
in step with it:

  new        an endpoint in the directory that no graph in the store holds (whatever its source) is seeded exactly as
             seed_spaceapi.py seeds it: a mom:Space with source "spaceapi-directory", member of urn:mak:network/spaceapi.
             An endpoint that cannot be read, or has no usable position, is skipped and tried again tomorrow.
  left       a seeded space ("spaceapi-directory") whose endpoint the directory no longer lists gets
             `mom:leftDirectoryAt "<when>"^^xsd:dateTime` in its own graph. It stays on the map (its endpoint may well
             answer, and the heartbeat keeps asking it); the materializer sends the flag as `directory_left_at`.
  returned   a flagged space that is listed again loses its flag.

Never deleted, and never touched once a space registered itself or another network seeded it: only graphs whose
source is "spaceapi-directory" are flagged. SpaceAPI stays a seed network.

Two guards against a bad day at the directory. A directory with fewer than half the spaces we hold from it (or
under MIN_DIRECTORY entries) is an outage, not a mass departure: nothing is flagged. And at most MAX_NEW spaces
are seeded in one run.

Scheduled in-process by link-handler, daily (main.py, config.yaml `directory_watch`), the way the heartbeat is
scheduled; `POST /api/directory-watch/run` runs it on demand. By hand:

    python3 scripts/watch_spaceapi.py --dry-run     # say what it would do
    python3 scripts/watch_spaceapi.py               # do it (OXIGRAPH_ENDPOINT, default http://localhost:7878)
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import urlsplit

import httpx

sys.path.insert(0, str(Path(__file__).parent))
import seed_spaceapi as seed  # noqa: E402  (the seeding itself is not copied here)

log = logging.getLogger("watch_spaceapi")

MOM_NS = "https://mapsofmaking.org/ns/mom#"
LEFT = f"{MOM_NS}leftDirectoryAt"
SOURCE = seed.source_tag(seed.DEFAULT_NETWORK)  # "spaceapi-directory"
MIN_DIRECTORY = 20
MAX_NEW = 100


def norm(url: str) -> str:
    """An endpoint address as the two sides spell it: scheme and host in lower case, no trailing slash, no fragment."""
    parts = urlsplit(url.strip())
    return f"{parts.scheme.lower()}://{parts.netloc.lower()}{parts.path.rstrip('/')}" + (f"?{parts.query}" if parts.query else "")


@dataclass
class Plan:
    new: list[tuple[str, str]] = field(default_factory=list)  # (name, endpoint)
    left: list[dict] = field(default_factory=list)            # known records to flag
    returned: list[dict] = field(default_factory=list)        # known records to unflag
    outage: bool = False


def plan_changes(directory: dict[str, str], known: dict[str, dict], max_new: int = MAX_NEW) -> Plan:
    """What to do, from the directory ({name: endpoint}) and the store's records ({norm(endpoint): {graph, subject,
    source, left_at}}). Pure: no request, no clock."""
    listed = {norm(url): name for name, url in directory.items() if isinstance(url, str) and url.strip()}
    ours = {u: r for u, r in known.items() if r["source"] == SOURCE}
    plan = Plan()
    plan.new = [(name, url) for name, url in directory.items()
                if isinstance(url, str) and url.strip() and norm(url) not in known][:max_new]
    plan.outage = len(listed) < MIN_DIRECTORY or len(listed) < len(ours) / 2
    if not plan.outage:
        plan.left = [r for u, r in ours.items() if u not in listed and not r["left_at"]]
    plan.returned = [r for u, r in ours.items() if u in listed and r["left_at"]]
    return plan


def fetch_directory(client: httpx.Client, url: str = seed.DIRECTORY_URL) -> dict[str, str]:
    resp = client.get(url, timeout=20.0, follow_redirects=True)
    resp.raise_for_status()
    data = resp.json()
    if not isinstance(data, dict):
        raise RuntimeError(f"the directory is not a name -> url map: {type(data).__name__}")
    return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str) and v.startswith(("http://", "https://"))}


_KNOWN = f"""PREFIX mom: <{MOM_NS}>
SELECT ?graph ?subject ?endpoint ?source ?left WHERE {{
  GRAPH ?graph {{
    ?subject mom:endpointUrl ?endpoint .
    OPTIONAL {{ ?subject mom:source ?source }}
    OPTIONAL {{ ?subject <{LEFT}> ?left }}
  }}
  FILTER (STRSTARTS(STR(?graph), "urn:mak:"))
}}"""


def _sparql(client: httpx.Client, endpoint: str, query: str) -> list[dict]:
    resp = client.post(f"{endpoint}/query", content=query,
                       headers={"Content-Type": "application/sparql-query", "Accept": "application/sparql-results+json"})
    resp.raise_for_status()
    return resp.json()["results"]["bindings"]


def _update(client: httpx.Client, endpoint: str, update: str) -> None:
    client.post(f"{endpoint}/update", content=update,
                headers={"Content-Type": "application/sparql-update"}).raise_for_status()


def known_records(client: httpx.Client, endpoint: str) -> dict[str, dict]:
    """Every record in the store that has an endpoint: {norm(endpoint): {graph, subject, source, left_at}}."""
    out: dict[str, dict] = {}
    for b in _sparql(client, endpoint, _KNOWN):
        url = norm(b["endpoint"]["value"])
        # Two records on one address: keep the one that is not ours, so a registered space shields the seeded twin.
        mine = {"graph": b["graph"]["value"], "subject": b["subject"]["value"],
                "source": b.get("source", {}).get("value"), "left_at": b.get("left", {}).get("value")}
        if url not in out or mine["source"] != SOURCE:
            out[url] = mine
    return out


def run_watch(oxigraph_endpoint: Optional[str] = None, directory_url: str = seed.DIRECTORY_URL, dry_run: bool = False,
              max_new: int = MAX_NEW, now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
              directory: Optional[dict[str, str]] = None) -> dict[str, Any]:
    """One pass. Returns a report: {listed, known, new, seeded, left, returned, outage, skipped, dry_run}."""
    endpoint = oxigraph_endpoint or os.getenv("OXIGRAPH_ENDPOINT", "http://localhost:7878")
    with httpx.Client(timeout=15.0, headers={"User-Agent": "MapsOfMaking-directory-watch/1.0"}) as client:
        if directory is None:
            directory = fetch_directory(client, directory_url)
        known = known_records(client, endpoint)
        plan = plan_changes(directory, known, max_new)
        report: dict[str, Any] = {
            "listed": len(directory), "known": len(known), "new": len(plan.new), "seeded": 0,
            "left": len(plan.left), "returned": len(plan.returned), "outage": plan.outage, "skipped": {}, "dry_run": dry_run,
        }
        if plan.outage:
            log.warning("directory lists %d spaces, we hold %d from it: an outage, not a departure: nobody flagged",
                        len(directory), sum(1 for r in known.values() if r["source"] == SOURCE))
        if dry_run:
            report["would_seed"] = [name for name, _ in plan.new]
            report["would_flag"] = [r["graph"] for r in plan.left]
            report["would_unflag"] = [r["graph"] for r in plan.returned]
            return report

        stamp = now().isoformat().replace("+00:00", "Z")
        for r in plan.left:
            _update(client, endpoint, f'INSERT DATA {{ GRAPH <{r["graph"]}> {{ <{r["subject"]}> <{LEFT}> '
                                      f'"{stamp}"^^<http://www.w3.org/2001/XMLSchema#dateTime> }} }}')
            log.info("left the directory: %s", r["graph"])
        for r in plan.returned:
            _update(client, endpoint, f'DELETE WHERE {{ GRAPH <{r["graph"]}> {{ <{r["subject"]}> <{LEFT}> ?x }} }}')
            log.info("back in the directory: %s", r["graph"])

        if plan.new:
            import asyncio
            results = asyncio.run(seed.fetch_all([(name, url, seed.DEFAULT_NETWORK) for name, url in plan.new]))
            for name, url, network, payload, err in results:
                if err or payload is None:
                    report["skipped"][err or "no_payload"] = report["skipped"].get(err or "no_payload", 0) + 1
                    continue
                chosen, lat, lon, _site = seed.extract_fields(payload)
                chosen = chosen or name
                if lat is None or lon is None or not (-90 <= lat <= 90) or not (-180 <= lon <= 180):
                    report["skipped"]["no_geo"] = report["skipped"].get("no_geo", 0) + 1
                    continue
                graph, insert = seed.build_insert(chosen, url, payload, network)
                if _graph_exists(client, endpoint, graph):  # same name and address as one we hold: nothing new
                    continue
                _update(client, endpoint, insert)
                report["seeded"] += 1
                log.info("new in the directory: %s (%s)", chosen, graph)
    log.info("directory watch: %s", json.dumps({k: v for k, v in report.items() if k != "dry_run"}))
    return report


def _graph_exists(client: httpx.Client, endpoint: str, graph: str) -> bool:
    resp = client.post(f"{endpoint}/query", content=f"ASK {{ GRAPH <{graph}> {{ ?s ?p ?o }} }}",
                       headers={"Content-Type": "application/sparql-query", "Accept": "application/sparql-results+json"})
    resp.raise_for_status()
    return bool(resp.json().get("boolean"))


def main() -> int:
    parser = argparse.ArgumentParser(description="Watch the SpaceAPI directory: add, flag, never delete")
    parser.add_argument("--directory", default=seed.DIRECTORY_URL)
    parser.add_argument("--dry-run", action="store_true", help="say what would change, change nothing")
    parser.add_argument("--max-new", type=int, default=MAX_NEW)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        report = run_watch(directory_url=args.directory, dry_run=args.dry_run, max_new=args.max_new)
    except (httpx.HTTPError, RuntimeError, ValueError) as e:
        log.error("directory watch failed: %s", e)
        return 1
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
