# Operate the VPS

## Where the map runs now (since 2026-11-01)

The map, its Oxigraph and Bernard run on the **MoM VPS** (`ssh mom`), not on Hetzner. Hostnames and
TLS are the shared gateway's (Caddy, repo `mapsofmaking/vps-infra`, `gateway/sites/mom-map.caddy`);
everything else is this repo's `infra/web/Caddyfile` in the `maps-web` container.

| What | Where |
|---|---|
| Code, compose, `.env`, `data/` | `/srv/mom-map` (branch `mom-vps`, owner `deploy`; `.env` mode 600 at its root) |
| Containers | `maps-web`, `maps-link-handler`, `maps-oxigraph` (1 GiB limit), `maps-agent-bot` (compose profile `bot`) |
| Deploy | push to `mom-vps` → `images` workflow builds `sha-<7>` images → its `deploy` job runs `mom-map-deploy` over a forced SSH key. By hand: `gh workflow run images.yml --ref mom-vps` |
| Roll back | `mom-map-deploy <earlier 40-hex commit>` as the `deploy` user (it records `MAP_TAG` in `.env`) |
| Logs | `ssh mom 'docker logs --tail 100 maps-link-handler'` (same for the others); the script's own: `journalctl -t mom-map-deploy` |
| First-time setup, secrets | [`infra/deploy/README.md`](../../infra/deploy/README.md) |
| Moving data between servers | vps-infra `migration/map/copy-map-data.sh` |

There is no admin page: `web/admin` and `admin.` were retired (a future admin would log in with Solid OIDC).

**Everything below describes the old Hetzner operation.** Keep it only for the rollback window (Hetzner's
map containers are stopped, not deleted, until about 15 Nov 2026) and as history. Dendrite and Hermes
are still on Hetzner.

## Hetzner (legacy)

Operational recipes for the Hetzner VPS that hosted Maps of Making until 2026-11-01. For the box's architecture,
domains, and Makefile target inventory, see [vps-topology.md](../reference/vps-topology.md).

## SSH login is root — `~` traps

`ssh hetzner` logs in as **root** by default (`$HOME=/root`), not `nicolas`. All project files live under `/home/nicolas/maps_of_making`, never `/root/...`.

Any `cd ~/maps_of_making` or bare relative `cd maps_of_making` run from an unexpected CWD as root resolves against `/root`, not `/home/nicolas`. This has already created an orphan `/root/maps_of_making/data/oxigraph/` (empty, unmounted by any container — harmless but confusing) after a `docker compose up` was run with CWD wrongly resolved to `/root` via `~`.

**Always use the absolute path** when operating as root on this VPS:
```
cd /home/nicolas/maps_of_making
```
Never rely on `~` or a bare relative `cd` for this repo in a root shell.

## `make publish` vs `make vps-reset`

| | `publish` | `vps-reset` |
|---|---|---|
| Intent | Push latest dev code | Factory-reset all state |
| Touches code on VPS | Yes (rsync) | No (uses whatever is there) |
| Touches `data/` | No | **Wipes** Oxigraph + SQLite + materialized GeoJSON |
| Rebuilds containers | Yes | Yes |
| Seeds canary | No | Yes (Mother Sand only) |
| Triggers heartbeat | No | No (next 10-min cycle picks it up) |
| Reloads gateway | (recommended) | Yes |

The bulk-seed path (`scripts/seed_import.py`) was deprecated in Story 3.4b. Neither target uses it.

## The 502-after-rebuild gotcha

Whenever the maps-nginx container is recreated (any `down`/`up --build`, or `vps-reset`), the **outer** `nginx-gateway` may keep returning 502 for a while even after maps-nginx is healthy.

Cause: the gateway's `proxy_pass` uses a `set $upstream http://maps-nginx:80;` variable with `resolver 127.0.0.11`. When the upstream disappears mid-flight, nginx fail-caches the resolution and doesn't recheck reliably.

Fix (idempotent, safe):

```bash
ssh hetzner 'docker exec nginx-gateway nginx -s reload'
```

This is now baked into `make vps-reset`. After `make publish`, run it manually if you see 502s — or we can fold it into `publish` once that target is rewritten.

## Clean re-deploy from scratch (when `rm -rf maps_of_making` route is taken)

There are no named Docker volumes for this project (see [vps-topology.md](../reference/vps-topology.md)) — deleting the repo folder genuinely wipes everything.

To rebuild from zero:

1. `rsync` (or `git clone`) the repo to `/home/nicolas/maps_of_making/`
2. Recreate `.env` and `infra/.env` symlink (see `infra_env_symlink` memory)
3. `make vps-reset` (runs full down → wipe → up → canary → reload)
4. Claim additional spaces via the admin UI

## Requests waiting for approval

A pod that asks for the name of a space listed from the SpaceAPI directory waits for a person's yes
([why](../reference/space-file.md#moving-to-a-new-address-and-who-may-register-a-name-85)). So does a file that asks to
be a network which spaces already name (Fab Lab Network). An email lists what waits every morning at 8:00 (Brussels), and
none is sent when nothing waits. The list is also on the server:

```bash
ssh mom docker exec maps-link-handler python3 /app/reviews.py list          # --all: the decided ones too
ssh mom docker exec maps-link-handler python3 /app/reviews.py approve 3
ssh mom docker exec maps-link-handler python3 /app/reviews.py refuse 3
```

**Setting up the email.** In `infra/.env` on the server, set `REVIEW_MAIL_TO` (several addresses with commas between),
`REVIEW_MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT` (587 or 465), `SMTP_USER` and `SMTP_PASSWORD`, for a mail account allowed to
send from that address. Start the container again with `docker compose up -d mak-link-handler`, then send a test:

```bash
ssh mom docker exec maps-link-handler python3 /app/reviews.py mail --test
```

Until then nothing is sent, and the log says so on a day something waits. The time is in `config.yaml` (`review_mail`).

Before approving, check that both files are the same space's: write to the contact address in the **old** file
(`listed from`), not the one in the new file, which whoever asked wrote. Approving puts the space on the map at once and
keeps its id and links. A `network` request has no old file: write to an address you already have for that network, or
one on its website. Approving gives it every space that names it (`spaces that name it`). If the map can't read the new
file, or the file has another name by then, nothing is written and the request stays as it was. A refused request can
still be approved later.

## Quick checks

```bash
# public reachability
curl -sI https://mapsofmaking.org/ | head -3

# inner stack health (from host)
ssh hetzner 'docker ps --filter name=maps- --format "{{.Names}} {{.Status}}"'

# gateway → maps-nginx reachability (bypasses external DNS / TLS)
ssh hetzner 'docker exec nginx-gateway curl -sI http://maps-nginx/'

# count features in materialized GeoJSON
curl -s https://mapsofmaking.org/data/spaces.geojson | jq '.features | length'

# gateway error log (filter out unrelated services)
ssh hetzner 'docker logs nginx-gateway --tail 200 2>&1 | grep -i mapsofmaking'
```

## ⚠️ Stale doc flag — diagnose-a-broken-map.md is broken

[diagnose-a-broken-map.md](diagnose-a-broken-map.md) was written against the **old** canary target
names (`make canary-reset`, `make canary-b-aging`, …) before the rename to
`c-reset` / `cb-aging`. It also calls `make canary-report` 8+ times — a target
that **no longer exists in the Makefile at all**. Following that runbook today
fails on every line with "No rule to make target". It needs a naming sweep
(`canary-*` → `c*`/`cb-*`) and either a restored `canary-report`/`c-report`
target or removal of those calls. Tracked separately from this pass.
