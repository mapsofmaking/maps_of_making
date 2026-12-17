"""The SpaceAPI directory watcher: new spaces seeded, leavers flagged, nothing deleted (watch_spaceapi.py)."""
from __future__ import annotations

import json
from datetime import datetime, timezone

import pytest

import seed_spaceapi as seed
import watch_spaceapi as watch
from watch_spaceapi import LEFT, SOURCE, Plan, norm, plan_changes, run_watch

NOW = datetime(2026, 12, 17, 4, 30, tzinfo=timezone.utc)


def record(name, source=SOURCE, left_at=None):
    return {"graph": f"urn:mak:space/{name}", "subject": f"urn:mak:space/{name}", "source": source, "left_at": left_at}


def directory(n, start=0):
    return {f"Space {i}": f"https://space{i}.example.org/spaceapi.json" for i in range(start, start + n)}


def known_for(directory_, **overrides):
    return {norm(url): record(name.replace(" ", "-").lower()) for name, url in directory_.items()} | overrides


def test_addresses_compare_without_scheme_case_trailing_slash_or_fragment():
    assert norm("HTTPS://Space.Example.org/api/") == norm("https://space.example.org/api") == "https://space.example.org/api"
    assert norm("https://a.example/x?y=1") != norm("https://a.example/x")


def test_nothing_changed_nothing_to_do():
    d = directory(30)
    plan = plan_changes(d, known_for(d))
    assert plan == Plan(new=[], left=[], returned=[], outage=False)


def test_a_space_new_to_the_directory_is_new_whatever_holds_its_address_not():
    d = directory(30)
    known = known_for(directory(29))
    assert plan_changes(d, known).new == [("Space 29", "https://space29.example.org/spaceapi.json")]


def test_an_address_a_registered_space_already_holds_is_not_seeded_again():
    d = directory(30)
    known = known_for(d)
    known[norm(d["Space 3"])] = record("space-3", source="self-registered")
    assert plan_changes(d, known).new == [] and plan_changes(d, known).left == []


def test_a_space_that_left_is_flagged_once_and_one_that_returned_is_unflagged():
    d = directory(30)
    known = known_for(d)
    gone = norm(d.pop("Space 7"))  # the directory drops it
    plan = plan_changes(d, known)
    assert [r["graph"] for r in plan.left] == [known[gone]["graph"]]
    known[gone]["left_at"] = "2026-12-16T04:30:00Z"            # flagged yesterday: not flagged again
    assert plan_changes(d, known).left == []
    d["Space 7"] = "https://space7.example.org/spaceapi.json"  # and back
    assert [r["graph"] for r in plan_changes(d, known).returned] == [known[gone]["graph"]]


def test_only_spaceapi_seeded_spaces_can_be_flagged():
    d = directory(30)
    known = known_for(d)
    known["https://other.example/vow"] = record("vow-lab", source="scraped-vow")
    known["https://pod.example/space.ttl"] = record("registered", source="self-registered")
    assert plan_changes(d, known).left == []


def test_a_directory_that_shrinks_to_nothing_is_an_outage_not_a_mass_departure():
    full = directory(100)
    known = known_for(full)
    half = dict(list(full.items())[:40])
    assert plan_changes(half, known).outage and plan_changes(half, known).left == []
    assert plan_changes({}, known).outage
    tiny = directory(5)
    assert plan_changes(tiny, known_for(tiny)).outage  # too small to trust either way


def test_a_run_seeds_at_most_max_new():
    d = directory(30)
    assert len(plan_changes(d, {}, max_new=7).new) == 7


# ── a whole run against a faked Oxigraph ────────────────────────────────────

def sparql_known(rows):
    return {"results": {"bindings": [
        {"graph": {"value": r["graph"]}, "subject": {"value": r["subject"]}, "endpoint": {"value": url},
         **({"source": {"value": r["source"]}} if r["source"] else {}), **({"left": {"value": r["left_at"]}} if r["left_at"] else {})}
        for url, r in rows.items()]}}


@pytest.fixture
def store(httpserver):
    """Oxigraph that answers the watcher's queries and keeps its updates."""
    updates, state = [], {"known": {}, "existing_graphs": set()}

    def query(request):
        from werkzeug.wrappers import Response
        text = request.get_data(as_text=True)
        if text.startswith("ASK"):
            graph = text.split("GRAPH <")[1].split(">")[0]
            return Response(json.dumps({"boolean": graph in state["existing_graphs"]}), content_type="application/json")
        return Response(json.dumps(sparql_known(state["known"])), content_type="application/json")

    def update(request):
        from werkzeug.wrappers import Response
        updates.append(request.get_data(as_text=True))
        return Response("", status=204)

    httpserver.expect_request("/query", method="POST").respond_with_handler(query)
    httpserver.expect_request("/update", method="POST").respond_with_handler(update)
    return httpserver.url_for("").rstrip("/"), updates, state


def payload(name, lat=51.0, lon=3.7):
    return {"api": "0.13", "space": name, "url": "https://x.example.org", "location": {"lat": lat, "lon": lon}}


def test_a_run_flags_the_leaver_seeds_the_newcomer_and_deletes_nothing(store, monkeypatch):
    endpoint, updates, state = store
    d = directory(30)
    known = known_for(d)
    leaver = norm(d.pop("Space 4"))
    state["known"] = known
    d["Brand New"] = "https://brandnew.example.org/spaceapi.json"
    d["No Position"] = "https://nopos.example.org/spaceapi.json"
    d["Unreachable"] = "https://down.example.org/spaceapi.json"

    async def fetch_all(entries):
        by_name = {
            "Brand New": payload("Brand New"),
            "No Position": {"space": "No Position", "url": "https://x.example.org"},
        }
        return [(name, url, net, by_name.get(name), None if name in by_name else "fetch_failed") for name, url, net in entries]

    monkeypatch.setattr(seed, "fetch_all", fetch_all)
    report = run_watch(endpoint, directory=d, now=lambda: NOW)

    assert report["new"] == 3 and report["seeded"] == 1 and report["skipped"] == {"no_geo": 1, "fetch_failed": 1}
    assert report["left"] == 1 and report["returned"] == 0 and not report["outage"]
    flag = [u for u in updates if LEFT in u]
    assert len(flag) == 1 and known[leaver]["graph"] in flag[0] and '"2026-12-17T04:30:00Z"^^' in flag[0]
    seeded = [u for u in updates if "INSERT DATA" in u and LEFT not in u]
    assert len(seeded) == 1 and "Brand New" in seeded[0] and f'"{SOURCE}"' in seeded[0] and "urn:mak:network/spaceapi" in seeded[0]
    assert not [u for u in updates if "DELETE" in u or "DROP" in u or "CLEAR" in u]    # nothing is ever deleted


def test_a_returner_loses_its_flag_and_only_that_triple_goes(store):
    endpoint, updates, state = store
    d = directory(30)
    known = known_for(d)
    known[norm(d["Space 2"])]["left_at"] = "2026-12-01T04:30:00Z"
    state["known"] = known
    report = run_watch(endpoint, directory=d, now=lambda: NOW)
    assert report["returned"] == 1 and report["left"] == 0
    assert len(updates) == 1 and updates[0].startswith("DELETE WHERE") and LEFT in updates[0] and "urn:mak:space/space-2" in updates[0]


def test_an_outage_flags_nobody(store):
    endpoint, updates, state = store
    state["known"] = known_for(directory(100))
    report = run_watch(endpoint, directory=directory(10), now=lambda: NOW)
    assert report["outage"] and report["left"] == 0 and not [u for u in updates if LEFT in u]


def test_dry_run_changes_nothing_and_says_what_it_would_do(store):
    endpoint, updates, state = store
    d = directory(30)
    state["known"] = known_for(d)
    d.pop("Space 1")
    d["Brand New"] = "https://brandnew.example.org/spaceapi.json"
    report = run_watch(endpoint, directory=d, dry_run=True)
    assert updates == [] and report["would_flag"] == ["urn:mak:space/space-1"] and report["would_seed"] == ["Brand New"]


def test_the_directory_is_read_as_a_name_to_url_map(httpserver):
    httpserver.expect_request("/dir").respond_with_json({"A": "https://a.example/s.json", "B": 3, "C": "ftp://x", "D": "http://d.example/s"})
    import httpx
    with httpx.Client() as client:
        assert watch.fetch_directory(client, httpserver.url_for("/dir")) == {"A": "https://a.example/s.json", "D": "http://d.example/s"}
    httpserver.expect_request("/list").respond_with_json([1, 2])
    with httpx.Client() as client, pytest.raises(RuntimeError):
        watch.fetch_directory(client, httpserver.url_for("/list"))
