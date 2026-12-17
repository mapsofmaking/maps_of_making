"""Country from coordinates, offline (countries.py, materialize.fill_countries)."""
from __future__ import annotations

import pytest

from countries import country_at
from materialize import fill_countries


@pytest.mark.parametrize("lat, lon, code", [
    (50.85, 4.36, "BE"), (52.52, 13.40, "DE"), (48.86, 2.35, "FR"), (51.50, -0.12, "GB"), (40.71, -74.0, "US"),
    (-33.87, 151.2, "AU"), (47.37, 8.54, "CH"), (49.61, 6.13, "LU"), (47.14, 9.52, "LI"), (43.73, 7.42, "MC"),
    (-29.6, 28.2, "LS"),   # Lesotho, a hole in South Africa
    (-26.2, 28.0, "ZA"),   # Johannesburg
    (35.68, 139.7, "JP"), (64.1, -21.9, "IS"), (59.9, 10.75, "NO"), (35.0, 10.0, "TN"),
])
def test_cities_get_their_country(lat, lon, code):
    assert country_at(lat, lon) == code


def test_a_point_just_off_the_coast_takes_the_coast():
    assert country_at(55.45, 8.2) == "DK"   # in the North Sea off Esbjerg, within reach of the outline


def test_open_sea_and_nonsense_have_no_country():
    assert country_at(0.0, 0.0) is None
    assert country_at(53.99, 8.0) is None   # the North Sea, 40 km from the nearest shore
    assert country_at(52.0, 3.0) is None
    assert country_at(None, 4.0) is None
    assert country_at(95.0, 4.0) is None


def feature(id_, lon, lat, **props):
    geometry = {"type": "Point", "coordinates": [lon, lat]} if lon is not None else None
    return {"type": "Feature", "geometry": geometry, "properties": {"id": id_, "kind": "space", "country_code": "", **props}}


def test_missing_codes_are_filled_and_marked_and_stated_ones_left_alone():
    missing = feature("a", 13.40, 52.52)
    stated = feature("b", 13.40, 52.52, country_code="AT")  # the record says Austria: not ours to correct
    network = feature("n", 4.4, 51.0, kind="network")
    nowhere = feature("c", 0.0, 0.0)
    placeless = feature("d", None, None)
    assert fill_countries([missing, stated, network, nowhere, placeless]) == 1
    assert missing["properties"]["country_code"] == "DE" and missing["properties"]["country_code_inferred"] is True
    assert stated["properties"]["country_code"] == "AT" and "country_code_inferred" not in stated["properties"]
    assert network["properties"]["country_code"] == "" and nowhere["properties"]["country_code"] == ""
