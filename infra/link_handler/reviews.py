"""What waits for a person's yes before it goes on the map. Run inside the container to answer:

    ssh mom docker exec maps-link-handler python3 /app/reviews.py list [--all]
    ssh mom docker exec maps-link-handler python3 /app/reviews.py approve <number>
    ssh mom docker exec maps-link-handler python3 /app/reviews.py refuse <number>

First kind, `claim` (Jason, 2026-12-23): a pod's file asks for the name of a space the SpaceAPI directory listed.
The space has a live file of its own, so a same name is no proof (#85); rather than only asking for `mom.movedTo` in
the old file, the map now also queues the request. The proof still works, at once and with no review.

Second kind, `network` (2026-12-23): a file asks to be a network that spaces already name (`fabnet`) and that has no
record of its own. A yes gives it their whole membership, and there is no old file to prove it with.

The queue is kept general for the next kind that needs it (a list of spaces sent in by a registry): `kind`, a `key`
that makes one request one row, and a JSON `details` the reviewer reads. Nothing here is on the web: no route lists,
approves or refuses. The table sits beside the snapshots, in the same file.
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from typing import Any, Optional

from snapshot_store import _get_db_path, mint_observed_at

CLAIM = "claim"
NETWORK = "network"
PENDING, APPROVED, REFUSED = "pending", "approved", "refused"
# Anyone can ask, so the queue is bounded: past this, a request is refused as before and not kept.
MAX_PENDING = 200


def _open() -> sqlite3.Connection:
    con = sqlite3.connect(_get_db_path(), timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("""
        CREATE TABLE IF NOT EXISTS reviews (
            number INTEGER PRIMARY KEY AUTOINCREMENT,
            kind TEXT NOT NULL,
            key TEXT NOT NULL,
            details TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            asked_at TEXT NOT NULL,
            decided_at TEXT,
            UNIQUE (kind, key)
        )
    """)
    return con


def _row(r: sqlite3.Row) -> dict[str, Any]:
    return {**dict(r), "details": json.loads(r["details"])}


def ask(kind: str, key: str, details: dict) -> Optional[str]:
    """The request's status, queued as pending the first time it is made. None when the queue is full."""
    con = _open()
    try:
        with con:
            con.execute("BEGIN IMMEDIATE")
            row = con.execute("SELECT status FROM reviews WHERE kind=? AND key=?", (kind, key)).fetchone()
            if row:
                return row["status"]
            waiting = con.execute("SELECT COUNT(*) FROM reviews WHERE kind=? AND status=?", (kind, PENDING)).fetchone()[0]
            if waiting >= MAX_PENDING:
                return None
            con.execute("INSERT INTO reviews (kind, key, details, asked_at) VALUES (?, ?, ?, ?)",
                        (kind, key, json.dumps(details), mint_observed_at()))
            return PENDING
    finally:
        con.close()


def entries(include_decided: bool = False) -> list[dict]:
    con = _open()
    try:
        where = "" if include_decided else "WHERE status='pending'"
        return [_row(r) for r in con.execute(f"SELECT * FROM reviews {where} ORDER BY number")]
    finally:
        con.close()


def get(number: int) -> Optional[dict]:
    con = _open()
    try:
        r = con.execute("SELECT * FROM reviews WHERE number=?", (number,)).fetchone()
        return _row(r) if r else None
    finally:
        con.close()


def decide(number: int, status: str) -> None:
    con = _open()
    try:
        with con:
            con.execute("UPDATE reviews SET status=?, decided_at=? WHERE number=?",
                        (status, None if status == PENDING else mint_observed_at(), number))
    finally:
        con.close()


# ── The command line ─────────────────────────────────────────────────────────

def _printable(text: Any) -> str:
    """A stranger wrote it and it goes to a terminal: control characters out, one line, not endless."""
    return "".join(c if c.isprintable() else " " for c in str(text))[:300]


def _show(e: dict) -> str:
    lines = [f"#{e['number']}  {e['kind']}  {e['status']}  asked {e['asked_at'][:16].replace('T', ' ')} UTC"]
    lines += [f"    {k}: {_printable(v)}" for k, v in e["details"].items()]
    return "\n".join(lines)


def _register(url: str) -> tuple[bool, str]:
    """The registration the person was waiting for, through the map's own endpoint."""
    import httpx
    base = os.environ.get("API_BASE", "http://localhost:8000").rstrip("/")
    try:
        resp = httpx.post(f"{base}/api/register-url", json={"url": url}, timeout=60.0)
    except httpx.HTTPError as e:
        return False, f"{type(e).__name__}: {e}"
    return resp.status_code == 200, resp.text


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Requests waiting for a person's yes before they go on the map")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("list").add_argument("--all", action="store_true", help="the decided ones too")
    for name in ("approve", "refuse"):
        sub.add_parser(name).add_argument("number", type=int)
    args = parser.parse_args(argv)

    if args.command == "list":
        found = entries(include_decided=args.all)
        print("\n".join(_show(e) for e in found) or "Nothing is waiting.")
        return 0
    entry = get(args.number)
    if entry is None:
        print(f"There is no request #{args.number}.")
        return 1
    if args.command == "refuse":
        if entry["status"] == APPROVED:
            print(f"#{args.number} was approved and is on the map: refusing it now would change nothing.")
            return 1
        decide(args.number, REFUSED)
        print(f"Refused #{args.number}. The map keeps the listing it had.")
        return 0
    decide(args.number, APPROVED)
    ok, said = _register(entry["details"]["new address"])
    if not ok:
        decide(args.number, entry["status"])  # not on the map: as it was, to be tried again
        print(f"#{args.number} is not on the map, and stays {entry['status']}. The map said: {_printable(said)}")
        return 1
    print(f"Approved #{args.number}: {_printable(entry['details'].get('name', ''))} is now read from its new address.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
