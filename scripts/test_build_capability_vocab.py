"""The map's copy of the capability vocabulary (web/js/capability-vocab.js) matches the pipeline's files."""
from __future__ import annotations

import build_capability_vocab as build


def test_the_committed_copy_is_current():
    assert build.main(["--check"]) == 0, "run python3 scripts/build_capability_vocab.py"


def test_every_word_points_to_a_concept():
    text = build.render()
    assert "export const CONCEPTS" in text and "export const WORDS" in text
    assert '"laser": "LaserCutting"' in text
    assert '"holz": "Woodworking"' in text
