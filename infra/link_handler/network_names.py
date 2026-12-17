"""A network's name, as its own file says it.

The map showed "maakbib" and "test-mom-orga": the slug in `urn:mak:network/<slug>`. A network says its name itself:

1. its pod's collective description (collective.ttl at the pod root, solid-kit ADR 006 §10; config.ttl before it):
   `foaf:name "MaakBib"`. Read once a day and kept in a small cache file, so a pod that is down for an hour
   changes nothing;
2. its own record, when that is a name and not the slug again;
3. networks.yaml, for the networks that are only a list (FabNet, VOW, FabTafel, SpaceAPI), which have no file;
4. the slug, spelled out ("solid-mom" -> "Solid Mom").

The materializer sends the answer for every network the map knows, as `networks` at the top of the file, and
sets it as `name` on the network's own feature (the record's name is kept as `file_name`).
"""
from __future__ import annotations

import json
import logging
import os
import re
import time
from pathlib import Path
from typing import Any, Callable, Iterable, Optional
from urllib.parse import urljoin

import httpx
import yaml

from provenance import NETWORK_PREFIX, network_slug

logger = logging.getLogger(__name__)

HERE = Path(__file__).parent
NAMES_FILE = HERE / "networks.yaml"
COLLECTIVE_FILES = ("collective.ttl", "config.ttl")  # memberships.COLLECTIVE_FILES, without importing a module that needs the store
REFRESH_SECONDS = 24 * 3600
RETRY_SECONDS = 3600
FETCH_TIMEOUT = 5.0

_NAME_PREDICATES = (
    "http://xmlns.com/foaf/0.1/name",
    "http://schema.org/name",
    "https://schema.org/name",
    "http://www.w3.org/2000/01/rdf-schema#label",
)


def spell_out(slug: str) -> str:
    """"solid-mom" -> "Solid Mom"; a short slug is an acronym ("rfb" -> "RFB")."""
    words = [w for w in re.split(r"[-_\s]+", slug) if w]
    if len(words) == 1 and len(words[0]) <= 3:
        return words[0].upper()
    return " ".join(w[:1].upper() + w[1:] for w in words)


def is_slug(name: str, slug: str) -> bool:
    """The name is the slug again, in any case or spacing."""
    flat = lambda s: re.sub(r"[-_\s]+", "", s).casefold()  # noqa: E731
    return not name.strip() or flat(name) == flat(slug)


def collective_name(turtle: str, base: str) -> Optional[str]:
    """The name a collective.ttl gives its collective."""
    from rdflib import Graph, URIRef

    graph = Graph()
    try:
        graph.parse(data=turtle, format="turtle", publicID=base)
    except Exception as e:  # a pod's file is not ours to keep well-formed
        logger.info("[network-names] %s is not readable Turtle: %s", base, e)
        return None
    for predicate in _NAME_PREDICATES:
        names = sorted(str(o) for o in graph.objects(None, URIRef(predicate)) if str(o).strip())
        if names:
            return names[0].strip()
    return None


def fetch_collective_name(root: str) -> Optional[str]:
    """The name in the collective description at a pod's root, or None."""
    for filename in COLLECTIVE_FILES:
        url = urljoin(root if root.endswith("/") else root + "/", filename)
        try:
            resp = httpx.get(url, timeout=FETCH_TIMEOUT, follow_redirects=True, headers={"Accept": "text/turtle"})
        except httpx.HTTPError as e:
            logger.info("[network-names] %s unreachable: %s", url, e)
            return None
        if resp.status_code == 200:
            name = collective_name(resp.text, url)
            if name:
                return name
    return None


def default_cache_path() -> Path:
    env = os.getenv("NETWORK_NAMES_CACHE")
    if env:
        return Path(env)
    return Path(os.getenv("SNAPSHOT_DB_PATH") or "/app/tasks/snapshot_store.db").parent / "network_names.json"


class NetworkNames:
    def __init__(self, curated: Optional[dict[str, str]] = None, cache_path: Optional[Path] = None,
                 fetch: Optional[Callable[[str], Optional[str]]] = None, now: Callable[[], float] = time.time):
        self.curated = curated if curated is not None else (yaml.safe_load(NAMES_FILE.read_text(encoding="utf-8")) or {})
        self.cache_path = cache_path or default_cache_path()
        self.fetch = fetch or (lambda root: fetch_collective_name(root))  # looked up at call time: a test can replace it
        self.now = now
        try:
            self.cache: dict[str, dict] = json.loads(self.cache_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.cache = {}
        self._dirty = False

    def pod_name(self, slug: str, root: Optional[str]) -> Optional[str]:
        """The collective's name from its pod, from the cache when it is fresh. A failed read is retried an hour
        later and the last name stays meanwhile."""
        if not root:
            return None
        entry = self.cache.get(slug) or {}
        age = self.now() - entry.get("at", 0)
        if entry.get("root") == root and age < (RETRY_SECONDS if entry.get("failed") or not entry.get("name") else REFRESH_SECONDS):
            return entry.get("name")
        try:
            name = self.fetch(root)
        except Exception as e:  # never let a pod stop the map's rebuild
            logger.warning("[network-names] %s: %s", root, e)
            name = None
        self.cache[slug] = {"root": root, "name": name or entry.get("name"), "at": self.now(), "failed": name is None}
        self._dirty = True
        return self.cache[slug]["name"]

    def name_of(self, slug: str, file_name: str = "", root: Optional[str] = None) -> str:
        return (
            self.pod_name(slug, root)
            or (file_name.strip() if not is_slug(file_name, slug) else None)
            or self.curated.get(slug)
            or spell_out(slug)
        )

    def save(self) -> None:
        if not self._dirty:
            return
        try:
            self.cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.cache_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.cache, indent=1, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.cache_path)
            self._dirty = False
        except OSError as e:
            logger.warning("[network-names] cache not written (%s): %s", self.cache_path, e)


def apply_network_names(features: list[dict], names: NetworkNames, roots: Optional[dict[str, str]] = None) -> dict[str, dict]:
    """Name every network the features mention. Returns the registry the file carries:

        {slug: {iri, name, has_file: bool, registered: n, listed: n}}

    `registered` and `listed` count the member spaces by how they arrived (provenance.py), so the map can say
    "VOW: 566 spaces listed, 3 registered". `roots`: network id -> pod root.
    """
    roots = roots or {}
    by_iri: dict[str, dict] = {}
    for f in features:
        p = f["properties"]
        if p.get("kind") == "network":
            by_iri[p["uri"]] = p
    iris: dict[str, None] = dict(by_iri)
    for f in features:
        for m in f["properties"].get("network_memberships") or []:
            iris.setdefault(m, None)
    registry: dict[str, dict] = {}
    for iri in iris:
        slug = network_slug(iri)
        own = by_iri.get(iri)
        file_name = (own or {}).get("name", "")
        name = names.name_of(slug, file_name, roots.get((own or {}).get("id", "")))
        registry[slug] = {"iri": iri, "name": name, "has_file": own is not None, "registered": 0, "listed": 0}
        if own is not None:
            own["file_name"] = file_name
            own["name"] = name
    for f in features:
        p = f["properties"]
        if p.get("kind") == "network":
            continue
        registered = (p.get("provenance") or {}).get("registered")
        for m in p.get("network_memberships") or []:
            if network_slug(m) in registry:
                registry[network_slug(m)]["registered" if registered else "listed"] += 1
    names.save()
    return registry
