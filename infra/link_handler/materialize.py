"""What the materializer does to the features between the graph and the files.

main.py reads the features from Oxigraph and SQLite; this turns them into what every client should be given
(web, app, plugin, Ask the map), so the map need not repair the data itself:

  country_code       worked out from the coordinates when the record has none (countries.py); marked
                     `country_code_inferred: true`, so a card can tell a stated country from a computed one.
                     A stated one the coordinates clearly contradict is replaced the same way, and kept as
                     `country_code_stated`
  city               placeholders, the country itself and a postcode in front are taken out (clean_city)
  capabilities       the concepts behind a space's own words (capabilities.py); `specialties` stays as written
  provenance, test   listed or registered, and test data (provenance.py)
  networks           each network's display name and member counts, and the address to ask to join at (network_names.py)

No I/O of its own except network_names' once-a-day read of a pod's collective.ttl: unit-testable with a few dicts.
"""
from __future__ import annotations

import logging
from typing import Any, Iterable, Optional

from capabilities import Vocabulary, apply_capabilities
import re

from countries import contradicted_country, country_at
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


def correct_countries(features: Iterable[dict]) -> int:
    """Replace a stated country_code the coordinates clearly contradict (countries.contradicted_country).

    The stated one is kept as `country_code_stated` and the code is marked `country_code_inferred: true`. A list can
    be wrong about the country (a seeder that wrote "DE" on every record) while its coordinates are right. Returns
    how many were corrected.
    """
    corrected = 0
    for f in features:
        props = f["properties"]
        geometry = f.get("geometry")
        stated = props.get("country_code")
        if not stated or not geometry or props.get("kind") == "network":
            continue
        lon, lat = geometry["coordinates"][:2]
        code = contradicted_country(lat, lon, stated)
        if code:
            props["country_code_stated"] = stated
            props["country_code"] = code
            props["country_code_inferred"] = True
            logger.info("[countries] %s: stated %s, coordinates in %s", props.get("id"), stated, code)
            corrected += 1
    return corrected


_COUNTRY_NAMES = {  # a city field that holds the country: its names in the languages of the lists
    "DE": ("germany", "deutschland", "allemagne", "duitsland"),
    "AT": ("austria", "österreich", "autriche", "oostenrijk"),
    "CH": ("switzerland", "schweiz", "suisse", "svizzera", "zwitserland"),
    "FR": ("france", "frankreich", "frankrijk"),
    "BE": ("belgium", "belgique", "belgien", "belgië", "belgie"),
    "NL": ("netherlands", "the netherlands", "nederland", "niederlande", "pays-bas", "holland"),
    "IT": ("italy", "italia", "italien", "italie"),
    "ES": ("spain", "españa", "espana", "spanien", "espagne"),
    "GB": ("united kingdom", "uk", "great britain", "england"),
    "US": ("united states", "usa", "united states of america"),
}
_PLACEHOLDER_CITY = re.compile(r"^[\s\-–—.?_/]*$")
_LEADING_POSTCODE = re.compile(r"^(?:[A-Z]{1,2}-)?\d{4,5}\s+(?=[^\W\d_])")


def clean_city(city: str, country_code: str = "") -> str:
    """A city as a city, or "" when the field holds something else. Only what cannot be a real city name:

    - a placeholder ("-", "."): ""
    - the country itself, for the country the record is in ("Germany" in Germany): ""
    - the same name twice ("Germany, Germany", "Berlin, Berlin"): once
    - a postcode in front ("9403 Goldach", "L-4556 Differdange"): the name after it

    A street address in the city field is left as it is: nothing safe tells it from a place.
    """
    text = (city or "").strip()
    if _PLACEHOLDER_CITY.match(text):
        return ""
    parts = [p.strip() for p in text.split(",")]
    if len(parts) > 1 and len({p.casefold() for p in parts if p}) == 1:
        text = parts[0]
    if text.casefold() in _COUNTRY_NAMES.get((country_code or "").upper(), ()):
        return ""
    return _LEADING_POSTCODE.sub("", text, count=1)


def fix_cities(features: Iterable[dict]) -> int:
    """clean_city on every space's city. Returns how many changed."""
    changed = 0
    for f in features:
        props = f["properties"]
        city = props.get("city")
        if props.get("kind") == "network" or not isinstance(city, str):
            continue
        cleaned = clean_city(city, props.get("country_code") or "")
        if cleaned != city:
            props["city"] = cleaned
            changed += 1
    return changed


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
    corrected = correct_countries(features)
    cities = fix_cities(features)
    review = apply_capabilities(features, vocab)
    counts = apply_provenance(features, accounts, test_ids)
    roots = {uid: a["root"] for uid, a in (accounts or {}).items() if a.get("root")}
    registry = apply_network_names(features, names, roots)
    logger.info(
        "[materialize] countries filled from coordinates: %d, corrected: %d; cities cleaned: %d; "
        "capabilities: %d unknown words; registered %d, listed %d, test %d",
        filled, corrected, cities, len(review), counts["registered"], counts["listed"], counts["test"],
    )
    return {"capability_concepts": vocab.public(), "networks": registry, "review": review}
