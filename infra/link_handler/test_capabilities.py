"""Capabilities as concepts: the dictionary applied to a space's own words (capabilities.py)."""
from __future__ import annotations

import json
from pathlib import Path

import pytest
import yaml

import capabilities as caps
from capabilities import apply_capabilities, fold, load_vocabulary, write_review

REPO = Path(__file__).resolve().parents[2]
ACTIVITY_MAP = REPO / "scripts" / "activity_map.yaml"
ONTOLOGY = REPO / "ontology" / "mom.ttl"


@pytest.fixture(scope="module")
def vocab():
    return load_vocabulary(ACTIVITY_MAP)


def feature(id_, *words):
    return {"type": "Feature", "geometry": None, "properties": {"id": id_, "specialties": list(words)}}


def test_fold_ignores_case_accents_and_separators():
    assert fold("Découpe-Laser") == fold("decoupe laser") == fold("decoupe_laser") == "decoupe laser"
    assert fold("  3D   Printing ") == fold("3d-printing")


@pytest.mark.parametrize("word, concept", [
    ("3d-printing", "ThreeDPrinting"), ("3D printing", "ThreeDPrinting"), ("3d printing", "ThreeDPrinting"),
    ("laser", "LaserCutting"), ("Laser cutting", "LaserCutting"), ("laser-cutting", "LaserCutting"),
    ("cnc-milling", "CNC"), ("precision-milling", "CNC"), ("wood", "Woodworking"), ("Woodworking", "Woodworking"),
    ("Textile", "Textiles"), ("textiles", "Textiles"), ("biology-chemistry", "Biology"), ("stone", "Stonework"),
    ("Découpe laser", "LaserCutting"), ("Laserschneiden", "LaserCutting"), ("Fahrrad", "BicycleRepair"),
    ("food", "FoodProduction"), ("plastics", "Plastics"), ("digital embroidery", "Embroidery"),
])
def test_the_spellings_the_data_uses_reach_their_concept(vocab, word, concept):
    assert vocab.concept_of(word) == concept


def test_a_space_keeps_its_own_words_and_gains_its_concepts(vocab):
    f = feature("a", "3d-printing", "laser", "cnc", "3D printing", "wood")
    apply_capabilities([f], vocab)
    assert f["properties"]["specialties"] == ["3d-printing", "laser", "cnc", "3D printing", "wood"]  # as written
    # Two spellings of one idea count once; the order is the order the space names them.
    assert f["properties"]["capabilities"] == ["ThreeDPrinting", "LaserCutting", "CNC", "Woodworking"]


def test_a_space_without_words_has_no_capabilities_but_the_field(vocab):
    f = {"type": "Feature", "geometry": None, "properties": {"id": "b"}}
    apply_capabilities([f], vocab)
    assert f["properties"]["capabilities"] == []


def test_unknown_words_stay_visible_and_go_to_the_review_list(vocab):
    a, b, c = feature("a", "waterjet", "laser"), feature("b", "Waterjet"), feature("c", "plasma cutter")
    review = apply_capabilities([a, b, c], vocab)
    assert a["properties"]["specialties"] == ["waterjet", "laser"]  # the unknown word is not hidden
    assert a["properties"]["capabilities"] == ["LaserCutting"]
    assert [(e["word"], e["count"]) for e in review] == [("waterjet", 2), ("plasma cutter", 1)]  # most used first
    assert review[0]["examples"] == ["a", "b"] and review[0]["spellings"] == {"waterjet": 1, "Waterjet": 1}


def test_a_near_miss_is_a_suggestion_never_a_match(vocab):
    f = feature("a", "lasercuting", "digital knitting machine")
    review = {e["word"]: e for e in apply_capabilities([f], vocab)}
    assert f["properties"]["capabilities"] == []  # nothing guessed
    assert review["lasercuting"]["suggestion"]["concept"] == "LaserCutting"


def test_every_word_of_the_dictionary_points_at_a_known_concept(vocab):
    raw = yaml.safe_load(ACTIVITY_MAP.read_text(encoding="utf-8"))
    missing = {iri for iri in raw.values() if iri.rsplit("#", 1)[-1] not in vocab.concepts}
    assert not missing, f"capability_concepts.yaml lacks {sorted(missing)}"
    assert len(vocab.concepts) == 27


@pytest.mark.skipif(not ONTOLOGY.exists(), reason="the ontology is not checked out")
def test_concepts_file_agrees_with_the_ontology(vocab):
    from rdflib import Graph, Namespace, URIRef
    from rdflib.namespace import RDFS

    skos = Namespace("http://www.w3.org/2004/02/skos/core#")
    g = Graph()
    g.parse(ONTOLOGY)
    for cid, c in vocab.concepts.items():
        node = URIRef(c["iri"])
        assert str(g.value(node, RDFS.label)) == c["label"], cid
        assert str(g.value(node, skos.prefLabel)) == c["slug"], cid
        broader = g.value(node, skos.broader)
        assert (str(broader).rsplit("#", 1)[-1] if broader else "") == c["group"], cid
        # the concept's own plain word reaches it
        assert vocab.concept_of(c["slug"]) == cid, cid


def test_the_map_is_sent_the_concepts_with_labels(vocab):
    public = vocab.public()
    assert public["ThreeDPrinting"] == {
        "iri": "https://mapsofmaking.org/ns/mom#ThreeDPrinting", "label": "3D Printing", "slug": "3d-printing",
        "group": "DigitalFabrication", "group_label": "Digital Fabrication",
    }


def test_review_file_is_written_only_when_the_words_change(tmp_path):
    path = tmp_path / "tasks" / "capabilities_review.json"
    review = [{"word": "waterjet", "count": 2, "spellings": {"waterjet": 2}, "examples": ["a"], "suggestion": None}]
    write_review(review, path, "2026-12-17T10:00:00Z")
    first = json.loads(path.read_text())
    assert first["unknown"] == review and first["generated_at"] == "2026-12-17T10:00:00Z"
    write_review(review, path, "2026-12-17T11:00:00Z")  # same words: untouched, so its date means something
    assert json.loads(path.read_text())["generated_at"] == "2026-12-17T10:00:00Z"
    write_review([], path, "2026-12-17T12:00:00Z")
    assert json.loads(path.read_text())["unknown"] == []


def test_a_review_file_that_cannot_be_written_does_not_stop_the_rebuild(tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x")
    write_review([{"word": "w", "count": 1, "spellings": {}, "examples": [], "suggestion": None}],
                 blocker / "sub" / "review.json", "now")  # a file where a directory should be: no exception


def test_a_dictionary_entry_for_an_unknown_concept_is_skipped(tmp_path):
    dictionary = tmp_path / "map.yaml"
    dictionary.write_text('"laser": "https://mapsofmaking.org/ns/mom#LaserCutting"\n"xyz": "https://mapsofmaking.org/ns/mom#Nope"\n')
    v = load_vocabulary(dictionary)
    assert v.concept_of("laser") == "LaserCutting" and v.concept_of("xyz") is None


def test_the_dictionary_path_follows_the_environment(monkeypatch, tmp_path):
    monkeypatch.setenv("ACTIVITY_MAP_PATH", str(tmp_path / "x.yaml"))
    assert caps.default_activity_map_path() == tmp_path / "x.yaml"
