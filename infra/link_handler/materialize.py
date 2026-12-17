"""What the materializer does to the features between the graph and the files.

main.py reads the features from Oxigraph and SQLite; this turns them into what every client should be given
(web, app, plugin, Ask the map), so the map need not repair the data itself:

  country_code       worked out from the coordinates when the record has none (countries.py); marked
                     `country_code_inferred: true`, so a card can tell a stated country from a computed one
  capabilities       the concepts behind a space's own words (capabilities.py); `specialties` stays as written
  provenance, test   listed or registered, and test data (provenance.py)
  networks           each network's display name and member counts (network_names.py)

No I/O of its own except network_names' once-a-day read of a pod's collective.ttl: unit-testable with a few dicts.
"""
from __future__ import annotations

import logging
from typing import Any, Iterable, Optional

from capabilities import Vocabulary, apply_capabilities
from countries import country_at
from network_names import NetworkNames, apply_network_names
from provenance import apply_provenance

logger = logging.getLogger(__name__)


def fill_countries(features: Iterable[dict]) -> int:
    """Set country_code from the coordinates where the record has none. Returns how many were filled."""
    filled = 0
    for f in features:
        props = f["properties"]
        geometry = f.get("geometry")
        if props.get("country_code") or not geometry or props.get("kind") == "network":
            continue
        lon, lat = geometry["coordinates"][:2]
        code = country_at(lat, lon)
        if code:
            props["country_code"] = code
            props["country_code_inferred"] = True
            filled += 1
    return filled


def enrich_features(
    features: list[dict],
    vocab: Vocabulary,
    names: NetworkNames,
    accounts: Optional[dict[str, dict]] = None,
    test_ids: Iterable[str] = (),
) -> dict[str, Any]:
    """Enrich the features in place. Returns what the file carries beside them (`capability_concepts`, `networks`)
    and the capabilities review list (`review`), which is for the person who keeps the dictionary, not for the file."""
    filled = fill_countries(features)
    review = apply_capabilities(features, vocab)
    counts = apply_provenance(features, accounts, test_ids)
    roots = {uid: a["root"] for uid, a in (accounts or {}).items() if a.get("root")}
    registry = apply_network_names(features, names, roots)
    logger.info(
        "[materialize] countries filled from coordinates: %d; capabilities: %d unknown words; "
        "registered %d, listed %d, test %d",
        filled, len(review), counts["registered"], counts["listed"], counts["test"],
    )
    return {"capability_concepts": vocab.public(), "networks": registry, "review": review}
