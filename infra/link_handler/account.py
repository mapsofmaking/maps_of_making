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

The root must hold the file and share its origin: the second request never goes to another server than the first.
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

from spaceapi_extract.turtle import safe_iri

logger = logging.getLogger(__name__)

STORAGE_DESCRIPTION = "http://www.w3.org/ns/solid/terms#storageDescription"
_STORAGE = URIRef("http://www.w3.org/ns/pim/space#storage")
_MEMBER_OF = URIRef("http://www.w3.org/ns/org#memberOf")
_WELL_KNOWN = ".well-known/solid"
_LINK = re.compile(r'<([^>]*)>\s*((?:;\s*[^;,="]+\s*=\s*(?:"[^"]*"|[^",;]*)\s*)*)')

MAX_PROFILE_BYTES = 256 * 1024
MAX_MEMBERSHIPS = 50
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


def parse_profile(text: str, root: str) -> Account:
    """The account in `text` (Turtle, at `<root>profile/card`) whose storage is `root`. Raises when it is not Turtle."""
    card = urljoin(root, "profile/card")
    graph = Graph()
    graph.parse(data=text, format="turtle", publicID=card)
    owners = sorted(str(s) for s in set(graph.subjects(_STORAGE, URIRef(root))) if isinstance(s, URIRef))
    # The pod's own account first; else the one other WebID this profile is about.
    webid = card + "#me" if card + "#me" in owners else (owners[0] if len(owners) == 1 else None)
    if webid is None or safe_iri(webid) is None:
        return Account(root)
    claims = {str(o) for o in graph.objects(URIRef(webid), _MEMBER_OF) if isinstance(o, URIRef) and safe_iri(str(o))}
    return Account(root, webid, sorted(claims)[:MAX_MEMBERSHIPS])


async def read_account(client: httpx.AsyncClient, root: str) -> Optional[Account]:
    """The account of the pod at `root`, or None when its profile could not be read this time (a network error,
    a server error, a broken file): the caller keeps what it knew. A profile that is not public, or is gone, is
    an answer: an account with no membership."""
    url = urljoin(root, "profile/card")
    try:
        async with client.stream("GET", url, headers={"Accept": "text/turtle"}, follow_redirects=False) as resp:
            if resp.status_code in _NOT_PUBLIC:
                return Account(root)
            if resp.status_code != 200:
                logger.warning("[account] %s returned %s, keeping what was known", url, resp.status_code)
                return None
            body = bytearray()
            async for chunk in resp.aiter_bytes():
                body.extend(chunk)
                if len(body) > MAX_PROFILE_BYTES:
                    logger.warning("[account] %s is over %d KiB, not read", url, MAX_PROFILE_BYTES // 1024)
                    return None
        return await asyncio.to_thread(parse_profile, bytes(body).decode("utf-8-sig", errors="replace"), root)
    except httpx.HTTPError as e:
        logger.warning("[account] %s: %s, keeping what was known", url, e.__class__.__name__)
    except Exception as e:  # rdflib raises BadSyntax, ValueError, ...: all mean "not a profile we can read"
        logger.warning("[account] %s is not readable Turtle (%s), keeping what was known", url, e.__class__.__name__)
    return None
