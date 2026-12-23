"""What the account of a pod says it belongs to: `org:memberOf` in its profile (#102).

Membership is declared once, by the account, in its own profile (solid-kit ADR 006 §2): the backoffice writes
`org:memberOf <the collective's IRI>` there when a member asks to join. A space described by a file in that pod
(`space.ttl`) belongs to what its account declares, so the map reads the profile beside the file instead of asking
for a second copy of the same fact in `space.ttl`.

This is a **claim**. Whether the collective accepted it is in its roster, which is private: the map cannot say
"confirmed" (#127). The WebID is kept with the claim, because a roster lists WebIDs, not spaces.

Which profile, and on what proof:

- the pod's root is what the server says it is, in the file's own answer (`Link: <…/.well-known/solid>;
  rel="…#storageDescription"`, Solid Protocol). No such header: the file is not in a pod, and nothing is read;
- the profile is `<root>profile/card`, where the Community Solid Server puts it;
- its subject counts only when it names that root as its `pim:storage`. So a profile speaks for its own pod only,
  and a file cannot borrow someone else's memberships.

The root must hold the file and share its origin.

Some accounts sign in with a WebID kept outside the pod, a static file no app can write (OpenFab:
`https://id.openfab.be/profile/card#me`). What apps change is then in the pod, in `<root>profile/about.ttl`, the
"extended profile" (solid-kit ADR 002, amendment of 2026-11-26), so that file is read too. Anyone can write anyone's
WebID in their own pod, and the WebID kept here is compared with rosters, so its lines count only on proof:

- a WebID outside the pod: its own document names this root as its `pim:storage` and links `about.ttl`
  (`rdfs:seeAlso` or `foaf:isPrimaryTopicOf`). It is then the account's WebID;
- the pod's own WebID: `profile/card` links `about.ttl` the same way.

So most reads stay on the file's own server, but proving an outside WebID takes one request to a server the pod's
owner chose. That request is https only, to a public address, follows no redirect, and is capped in size and time.
Known gap, as in source.non_public_host: the name is resolved again for the request (DNS rebinding).
"""
from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass, field
from typing import Optional
from urllib.parse import urljoin, urlparse

import httpx
from rdflib import Graph, URIRef

from source import non_public_host
from spaceapi_extract.turtle import safe_iri

logger = logging.getLogger(__name__)

STORAGE_DESCRIPTION = "http://www.w3.org/ns/solid/terms#storageDescription"
_STORAGE = URIRef("http://www.w3.org/ns/pim/space#storage")
_MEMBER_OF = URIRef("http://www.w3.org/ns/org#memberOf")
_SEE_ALSO = URIRef("http://www.w3.org/2000/01/rdf-schema#seeAlso")
_PRIMARY_TOPIC = URIRef("http://xmlns.com/foaf/0.1/primaryTopic")
_PRIMARY_TOPIC_OF = URIRef("http://xmlns.com/foaf/0.1/isPrimaryTopicOf")
_WELL_KNOWN = ".well-known/solid"
_LINK = re.compile(r'<([^>]*)>\s*((?:;\s*[^;,="]+\s*=\s*(?:"[^"]*"|[^",;]*)\s*)*)')

MAX_PROFILE_BYTES = 256 * 1024
MAX_MEMBERSHIPS = 50
# For the whole request to an outside WebID: a server the pod's owner chose must not hold up the heartbeat.
OUTSIDE_TIMEOUT_S = 15.0
# The server answered, and the profile is not public (any more): the account declares nothing to a stranger.
_NOT_PUBLIC = {401, 403, 404, 410}


@dataclass
class Account:
    """A pod's root, the account that names it as its storage, and what it says it belongs to (IRIs, sorted)."""

    root: str
    webid: Optional[str] = None
    member_of: list[str] = field(default_factory=list)


def pod_root(url: str, link_header: Optional[str]) -> Optional[str]:
    """The root of the pod that holds `url`, from the Link header its server sent, or None."""
    for target, params in _LINK.findall(link_header or ""):
        rel = re.search(r';\s*rel\s*=\s*"?([^";]*)"?', params)
        if not rel or STORAGE_DESCRIPTION not in rel.group(1).split():
            continue
        described = urljoin(url, target)
        if not described.endswith("/" + _WELL_KNOWN):
            continue
        root = described[: -len(_WELL_KNOWN)]
        a, b = urlparse(root), urlparse(url)
        if (a.scheme, a.netloc) == (b.scheme, b.netloc) and url.startswith(root) and safe_iri(root):
            return root
    return None


def _parse(text: str, url: str) -> Graph:
    graph = Graph()
    graph.parse(data=text, format="turtle", publicID=url)
    return graph


def _claims(graph: Graph, webid: str) -> set[str]:
    return {str(o) for o in graph.objects(URIRef(webid), _MEMBER_OF) if isinstance(o, URIRef) and safe_iri(str(o))}


def _links(graph: Graph, webid: str, document: str) -> bool:
    linked = [*graph.objects(URIRef(webid), _SEE_ALSO), *graph.objects(URIRef(webid), _PRIMARY_TOPIC_OF)]
    return any(isinstance(o, URIRef) and str(o).split("#", 1)[0] == document for o in linked)


def _card_owner(card: Graph, root: str) -> Optional[str]:
    """The WebID that names `root` as its storage in the pod's `profile/card`."""
    own = urljoin(root, "profile/card") + "#me"
    owners = sorted(str(s) for s in set(card.subjects(_STORAGE, URIRef(root))) if isinstance(s, URIRef))
    # The pod's own account first; else the one other WebID this profile is about.
    webid = own if own in owners else (owners[0] if len(owners) == 1 else None)
    return webid if webid and safe_iri(webid) else None


def _outside_webid(about: Graph, root: str) -> Optional[str]:
    """The WebID outside the pod that `about.ttl` is about: its primary topic, else the one it declares memberships
    for. Several: none, so that a pod cannot make the map ask many servers."""
    topics = about.objects(URIRef(urljoin(root, "profile/about.ttl")), _PRIMARY_TOPIC)
    for found in (topics, about.subjects(_MEMBER_OF, None)):
        outside = {str(w) for w in found if isinstance(w, URIRef) and safe_iri(str(w)) and not str(w).startswith(root)}
        if outside:
            return outside.pop() if len(outside) == 1 else None
    return None


async def _read(client: httpx.AsyncClient, url: str) -> Optional[Graph]:
    """The Turtle at `url`: an empty graph when it is not public or not there (an answer), None when it could not
    be read this time."""
    try:
        async with client.stream("GET", url, headers={"Accept": "text/turtle"}, follow_redirects=False) as resp:
            if resp.status_code in _NOT_PUBLIC:
                return Graph()
            if resp.status_code != 200:
                logger.warning("[account] %s returned %s, keeping what was known", url, resp.status_code)
                return None
            body = bytearray()
            async for chunk in resp.aiter_bytes():
                body.extend(chunk)
                if len(body) > MAX_PROFILE_BYTES:
                    logger.warning("[account] %s is over %d KiB, not read", url, MAX_PROFILE_BYTES // 1024)
                    return None
        return await asyncio.to_thread(_parse, bytes(body).decode("utf-8-sig", errors="replace"), url)
    except httpx.HTTPError as e:
        logger.warning("[account] %s: %s, keeping what was known", url, e.__class__.__name__)
    except Exception as e:  # rdflib raises BadSyntax, ValueError, ...: all mean "not a profile we can read"
        logger.warning("[account] %s is not readable Turtle (%s), keeping what was known", url, e.__class__.__name__)
    return None


async def _read_outside(client: httpx.AsyncClient, webid: str) -> Optional[Graph]:
    """The document of a WebID outside the pod, read as _read does; an empty graph (no proof) when its address is
    not one the map asks: not https, or not on the public internet."""
    url = webid.split("#", 1)[0]
    refused = "not https" if urlparse(url).scheme != "https" else await non_public_host(url)
    if refused:
        logger.warning("[account] %s not asked: %s", url, refused)
        return Graph()
    try:
        return await asyncio.wait_for(_read(client, url), OUTSIDE_TIMEOUT_S)
    except asyncio.TimeoutError:
        logger.warning("[account] %s took over %d s, keeping what was known", url, OUTSIDE_TIMEOUT_S)
        return None


async def read_account(client: httpx.AsyncClient, root: str) -> Optional[Account]:
    """The account of the pod at `root`, or None when a document it needs could not be read this time (a network
    error, a server error, a broken file): the caller keeps what it knew. A profile that is not public, or is gone,
    is an answer: an account with no membership."""
    about_url = urljoin(root, "profile/about.ttl")
    card = await _read(client, urljoin(root, "profile/card"))
    if card is None:
        return None
    about = await _read(client, about_url)  # most pods have none: an empty graph
    if about is None:
        return None

    webid = _card_owner(card, root)
    claims: set[str] = set()
    if webid:
        claims = _claims(card, webid)
        if not webid.startswith(root):
            webid = None  # the pod's word alone does not make it somebody else's WebID
        elif _links(card, webid, about_url):
            claims |= _claims(about, webid)

    outside = _outside_webid(about, root)
    if outside:
        document = await _read_outside(client, outside)
        if document is None:
            return None
        storages = {str(o).rstrip("/") + "/" for o in document.objects(URIRef(outside), _STORAGE) if isinstance(o, URIRef)}
        if root in storages and _links(document, outside, about_url):
            webid = outside
            claims |= _claims(document, outside) | _claims(about, outside)
    return Account(root, webid, sorted(claims)[:MAX_MEMBERSHIPS])
