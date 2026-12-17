"""Country from coordinates, offline (countries.py, materialize.fill_countries)."""
from __future__ import annotations

import pytest

from countries import country_at
from countries import contradicted_country
from materialize import clean_city, correct_countries, fill_countries, fix_cities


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


# --- a stated country the coordinates contradict --------------------------------------------------------------

@pytest.mark.parametrize("lat, lon, stated, expected", [
    (47.266, 11.394, "DE", "AT"),    # werkstattcouch: Innsbruck, listed as Germany by a seeder that wrote "DE" everywhere
    (46.998, 8.605, "DE", "CH"),     # Ingenbohl
    (49.611, 6.130, "DE", "LU"),     # Luxembourg
    (39.622, 20.886, "DE", "GR"),    # Katsikas, near Ioannina
])
def test_a_country_the_coordinates_contradict_is_named(lat, lon, stated, expected):
    assert contradicted_country(lat, lon, stated) == expected


@pytest.mark.parametrize("lat, lon, stated", [
    (52.52, 13.40, "DE"),     # agrees
    (47.659, 9.166, "DE"),    # Konstanz, 1 km from the Swiss line of a 1:50m outline: a border, not an error
    (47.551, 9.724, "DE"),    # Lindau, the same on the Austrian line
    (47.425, 12.849, "DE"),   # Saalfelden is Austrian, but 8 km from the German line: within BORDER_KM, left to the seed
    (46.252, 6.113, "FR"),    # Ferney-Voltaire, next to Geneva
    (31.761, -106.491, "US"), # El Paso, on the Mexican line
    (26.861, 91.465, "BT"),   # Deothang, Bhutan
    (22.510, 114.055, "CN"),  # Shenzhen, next to Hong Kong
    (-21.258, 55.442, "RE"),  # Réunion: not an outline of its own, cannot be checked
    (18.498, -67.022, "US"),  # Puerto Rico is the US
    (44.958, 34.092, "UA"),   # Crimea: disputed, the list's word stands
    (31.769, 35.214, "IL"),   # Jerusalem
    (0.0, 0.0, "DE"),         # open sea: nothing to contradict with
    (None, 4.0, "DE"),
    (52.52, 13.40, ""),       # no stated country: that is fill_countries' case
])
def test_borders_territories_and_disputes_are_not_contradictions(lat, lon, stated):
    assert contradicted_country(lat, lon, stated) is None


def test_correct_countries_replaces_and_remembers_the_stated_one():
    wrong = feature("w", 11.394, 47.266, country_code="DE")
    right = feature("r", 13.40, 52.52, country_code="DE")
    border = feature("b", 9.166, 47.659, country_code="DE")
    network = feature("n", 11.394, 47.266, kind="network", country_code="DE")
    assert correct_countries([wrong, right, border, network]) == 1
    assert wrong["properties"]["country_code"] == "AT"
    assert wrong["properties"]["country_code_stated"] == "DE" and wrong["properties"]["country_code_inferred"] is True
    assert right["properties"]["country_code"] == "DE" and "country_code_stated" not in right["properties"]
    assert border["properties"]["country_code"] == "DE"
    assert network["properties"]["country_code"] == "DE"


# --- cities ---------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("city, cc, expected", [
    ("Berlin", "DE", "Berlin"),
    ("-", "DE", ""), ("", "DE", ""), (" . ", "FR", ""),
    ("Germany", "DE", ""), ("Deutschland", "DE", ""), ("Netherlands", "NL", ""), ("France", "FR", ""),
    ("Germany, Germany", "DE", ""), ("Berlin, Berlin", "DE", "Berlin"),
    ("9403 Goldach", "CH", "Goldach"), ("1050 Wien", "AT", "Wien"), ("L-4556 Differdange", "LU", "Differdange"),
    ("CH-8005 Zürich", "CH", "Zürich"),
    ("Luxembourg", "LU", "Luxembourg"),     # a city that is also its country's name
    ("Germany", "AT", "Germany"),           # not the record's own country: not ours to guess
    ("Kempten (Allgäu)", "DE", "Kempten (Allgäu)"), ("Biel/Bienne", "CH", "Biel/Bienne"),
    ("Taipei City 100", "TW", "Taipei City 100"), ("Praha 3 - Zizkov", "CZ", "Praha 3 - Zizkov"),
    ("Apenrader Str. 49", "DE", "Apenrader Str. 49"),   # a street: left as it is
    ("Mar Roukoz, Dekwaneh", "LB", "Mar Roukoz, Dekwaneh"),
])
def test_clean_city(city, cc, expected):
    assert clean_city(city, cc) == expected


def test_fix_cities_counts_and_skips_networks():
    a = feature("a", 8.0, 47.0, city="9403 Goldach", country_code="CH")
    b = feature("b", 8.0, 47.0, city="Zürich", country_code="CH")
    n = feature("n", 8.0, 47.0, kind="network", city="-")
    assert fix_cities([a, b, n]) == 1
    assert a["properties"]["city"] == "Goldach" and b["properties"]["city"] == "Zürich" and n["properties"]["city"] == "-"
