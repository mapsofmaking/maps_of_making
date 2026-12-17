"""link-handler runs the SpaceAPI directory watcher (scripts/watch_spaceapi.py) and rebuilds the map when it changed anything."""
from __future__ import annotations

import sys
import types

import pytest

import main


def fake_watcher(monkeypatch, report):
    calls = []
    module = types.ModuleType("watch_spaceapi")
    module.run_watch = lambda endpoint, dry_run=False, max_new=100: calls.append((endpoint, dry_run, max_new)) or report
    monkeypatch.setitem(sys.modules, "watch_spaceapi", module)
    rebuilt = []

    async def rematerialize():
        rebuilt.append(True)

    monkeypatch.setattr(main, "_rematerialize_geojson", rematerialize)
    return calls, rebuilt


@pytest.mark.asyncio
@pytest.mark.parametrize("change", [{"seeded": 1}, {"left": 2}, {"returned": 1}])
async def test_a_change_rebuilds_the_map(monkeypatch, change):
    calls, rebuilt = fake_watcher(monkeypatch, {"seeded": 0, "left": 0, "returned": 0, **change})
    assert (await main.run_directory_watch())["seeded"] == change.get("seeded", 0)
    assert calls == [(main.OXIGRAPH_ENDPOINT, False, 100)] and rebuilt == [True]


@pytest.mark.asyncio
async def test_no_change_leaves_the_map_alone_and_a_dry_run_never_rebuilds(monkeypatch):
    calls, rebuilt = fake_watcher(monkeypatch, {"seeded": 0, "left": 0, "returned": 0})
    await main.run_directory_watch()
    assert rebuilt == []
    calls2, rebuilt2 = fake_watcher(monkeypatch, {"seeded": 3, "left": 1, "returned": 0})
    await main.run_directory_watch(dry_run=True)
    assert calls2[0][1] is True and rebuilt2 == []


@pytest.mark.asyncio
async def test_a_failing_job_is_logged_not_raised(monkeypatch):
    async def boom(dry_run=False):
        raise RuntimeError("directory down")

    monkeypatch.setattr(main, "run_directory_watch", boom)
    await main._directory_watch_job()  # the scheduler must survive it


def test_the_job_is_scheduled_daily_from_config():
    watch = main.get_config()["directory_watch"]
    assert watch["enabled"] is True and 0 <= watch["hour_utc"] < 24 and watch["max_new_per_run"] > 0
