import re
import unicodedata
from typing import Optional
from urllib.parse import urlparse

MOM = "https://mapsofmaking.org/ns/mom#"
SCHEMA = "https://schema.org/"

_ALLOWED_SCHEMES = {"http", "https", "urn"}


def _sparql_str(s: str) -> str:
    """Escape a string for use in a SPARQL double-quoted literal."""
    return s.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t")


def _sparql_iri(url: str) -> Optional[str]:
    """Validate and return a safe IRI string, or None if invalid."""
    parsed = urlparse(url)
    if parsed.scheme not in _ALLOWED_SCHEMES:
        return None
    if "<" in url or ">" in url or " " in url:
        return None
    return url


def _slug(name: str) -> str:
    """The id a name makes. Home makes a network's with the same rule (mom-home, slugOf): change both together.

    Accents become plain letters (2026-12-30): "R\u00e9seau" was `r-seau`, and "Reseau" another network. A record keeps
    the id it has: registering again finds it by its address, never by a new slug."""
    plain = "".join(c for c in unicodedata.normalize("NFKD", name) if not unicodedata.category(c).startswith("M"))
    return re.sub(r'[^a-z0-9]+', '-', plain.lower()).strip('-')
