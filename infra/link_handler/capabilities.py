"""What a space can make, as concepts instead of words.

A space's own words stay as they are (`specialties`: "3d-printing", "3D printing", "Laser cutting"...: 37 spellings of
27 ideas). The materializer adds the ideas beside them (`capabilities`: ["ThreeDPrinting", "LaserCutting"]), by
looking each word up in the dictionary scripts/activity_map.yaml (German, English and French words -> ontology
IRIs). A word the dictionary does not know stays visible in `specialties` and goes to a review list with how many
spaces say it and the nearest known word; a person adds it to the dictionary (or not). Nothing is guessed:
the nearest word is a suggestion in the review list, never a match.

Matching ignores case, accents and the difference between "-", "_" and a space, and nothing else.
"""
from __future__ import annotations

import difflib
import json
import logging
import os
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Optional

import yaml

logger = logging.getLogger(__name__)

HERE = Path(__file__).parent
CONCEPTS_FILE = HERE / "capability_concepts.yaml"
MOM_NS = "https://mapsofmaking.org/ns/mom#"


def fold(word: Any) -> str:
    """The lookup key of a word: case, accents, "-" / "_" / spaces all ignored."""
    text = unicodedata.normalize("NFKD", str(word)).casefold()
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"[\s_\-]+", " ", text).strip()


def default_activity_map_path() -> Path:
    """ACTIVITY_MAP_PATH, then config.yaml's activity_map_path (the container's mount), then the repo's scripts/."""
    env = os.getenv("ACTIVITY_MAP_PATH")
    if env:
        return Path(env)
    try:
        cfg = yaml.safe_load((HERE / "config.yaml").read_text(encoding="utf-8")) or {}
        configured = cfg.get("activity_map_path")
        if configured and Path(configured).exists():
            return Path(configured)
    except OSError:
        pass
    return HERE.parents[1] / "scripts" / "activity_map.yaml"


@dataclass
class Vocabulary:
    """The dictionary and the concepts it points to."""

    words: dict[str, str] = field(default_factory=dict)      # folded word -> concept id
    concepts: dict[str, dict] = field(default_factory=dict)  # concept id -> {iri, label, slug, group}
    groups: dict[str, str] = field(default_factory=dict)     # group id -> label

    def concept_of(self, word: Any) -> Optional[str]:
        return self.words.get(fold(word))

    def suggest(self, word: Any) -> Optional[dict]:
        """The nearest known word to one the dictionary lacks: a hint for the person reviewing, never a match."""
        key = fold(word)
        if not key:
            return None
        near = difflib.get_close_matches(key, list(self.words), n=1, cutoff=0.75)
        if not near:
            # "digital knitting" says "knitting": a known word inside the unknown one, whole words only.
            tokens = set(key.split())
            near = [k for k in self.words if len(k) >= 4 and (" " not in k and k in tokens)][:1]
        if not near:
            return None
        return {"word": near[0], "concept": self.words[near[0]]}

    def public(self) -> dict[str, dict]:
        """What the map is sent: the concepts a word can map to."""
        return {
            cid: {"iri": c["iri"], "label": c["label"], "slug": c["slug"], "group": c["group"],
                  "group_label": self.groups.get(c["group"], "")}
            for cid, c in sorted(self.concepts.items())
        }


def load_vocabulary(activity_map_path: Optional[Path] = None, concepts_path: Path = CONCEPTS_FILE) -> Vocabulary:
    raw_map = yaml.safe_load(Path(activity_map_path or default_activity_map_path()).read_text(encoding="utf-8")) or {}
    spec = yaml.safe_load(concepts_path.read_text(encoding="utf-8")) or {}
    concepts = {
        cid: {"iri": MOM_NS + cid, "label": c["label"], "slug": c["slug"], "group": c.get("group", "")}
        for cid, c in (spec.get("concepts") or {}).items()
    }
    vocab = Vocabulary(concepts=concepts, groups=dict(spec.get("groups") or {}))
    # The ontology's own words first (a concept's id, label and slug), the dictionary after: where they differ,
    # the dictionary, which people curate, wins.
    for cid, c in concepts.items():
        for word in (cid, c["label"], c["slug"]):
            vocab.words.setdefault(fold(word), cid)
    for word, iri in raw_map.items():
        cid = str(iri).rsplit("#", 1)[-1]
        if cid not in concepts:
            logger.warning("[capabilities] %r maps to %s, which is not in capability_concepts.yaml: skipped", word, iri)
            continue
        vocab.words[fold(word)] = cid
    return vocab


def apply_capabilities(features: Iterable[dict], vocab: Vocabulary) -> list[dict]:
    """Add `capabilities` (concept ids, in the order the space names them) beside each feature's `specialties`.

    Returns the review list: the words no concept answers, most used first, each with the spaces that say it.
    """
    unknown: dict[str, dict] = {}
    for feature in features:
        props = feature["properties"]
        found: list[str] = []
        for word in props.get("specialties") or []:
            cid = vocab.concept_of(word)
            if cid:
                if cid not in found:
                    found.append(cid)
                continue
            entry = unknown.setdefault(fold(word), {"word": str(word), "spellings": {}, "count": 0, "spaces": []})
            entry["count"] += 1
            entry["spellings"][str(word)] = entry["spellings"].get(str(word), 0) + 1
            if len(entry["spaces"]) < 5:
                entry["spaces"].append(props.get("id"))
        props["capabilities"] = found
    review = []
    for entry in sorted(unknown.values(), key=lambda e: (-e["count"], e["word"])):
        review.append({
            "word": entry["word"],
            "count": entry["count"],
            "spellings": entry["spellings"],
            "examples": entry["spaces"],
            "suggestion": vocab.suggest(entry["word"]),
        })
    return review


def write_review(review: list[dict], path: Path, generated_at: str) -> None:
    """The review list as a file for the person who maintains the dictionary: private (not under web/data).

    Written only when it changed, so the file's date says when the words last changed."""
    body = {"generated_at": generated_at, "how_to": "add each word you accept to scripts/activity_map.yaml", "unknown": review}
    try:
        if path.exists() and json.loads(path.read_text(encoding="utf-8")).get("unknown") == review:
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(body, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    except OSError as e:  # a review list is a convenience: it must never stop the map from being rebuilt
        logger.warning("[capabilities] review list not written (%s): %s", path, e)
    if review:
        top = ", ".join(f"{e['word']} ({e['count']})" for e in review[:8])
        logger.warning("[capabilities] %d words no concept answers; most used: %s", len(review), top)
