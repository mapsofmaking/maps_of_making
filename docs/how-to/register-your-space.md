# Register your space

Put your makerspace, fablab, hackerspace or network on
[mapsofmaking.org](https://mapsofmaking.org/). The usual way is
**[home.mapsofmaking.org](https://home.mapsofmaking.org/)**: you answer a few
questions and it writes and publishes your space's file for you. You write no
file and need no hosting.

| Your situation | Go to |
|---|---|
| Most spaces and networks | [Register with Home](#register-with-home) |
| Your space is already on the map, but unclaimed | [Claim a space that is already on the map](#claim-a-space-that-is-already-on-the-map) |
| You already publish a SpaceAPI file, or want to host the file yourself | [Host the file yourself](#host-the-file-yourself) |

## Register with Home

You need your space's name and town, and a mailbox that belongs to the space
rather than to one person. Whoever holds that mailbox can reset the passphrase,
so the space can change hands.

1. Open [home.mapsofmaking.org](https://home.mapsofmaking.org/).
2. **Describe your space.** Choose *A space* or *A network*, then give its name
   and its town (for a network, the area it serves). The street, description,
   contact, website and logo are optional. You see your card before anything is
   public.
3. **Publish it.** Choose *We look after it, you hold the key*. Pick an address
   for your space, give its mailbox, and choose a passphrase of eight characters
   or more. This makes your **pod**: your space's own storage, hosted by Maps of
   Making.
4. Your pod opens its own page. If it asks, enter the passphrase you just chose,
   then press **Authorize**.
5. Press **Put it on the map**. Home writes your space's file in your pod, makes
   that one file public, and gives its address to the map. The pin can take a
   minute to show.

**To change something later**, sign in at
[home.mapsofmaking.org](https://home.mapsofmaking.org/) and edit it there. The
map reads your file again about every 10 minutes: there is nothing to register
twice.

## Claim a space that is already on the map

Many spaces are on the map because a network's list or the SpaceAPI directory
named them. Their card says "Listed", and offers **Register this space**.

1. Open your space's card on the map and press **Register this space →**. Home
   opens with what the map already knows about it.
2. **Keep the name as it is.** The map uses the name and the place to know it is
   the same space; another name makes a second pin.
3. Check the rest, then continue from step 3 of
   [Register with Home](#register-with-home).

**If your space was listed from the SpaceAPI directory**, it already has a file
of its own, so a person checks each request before your pod replaces it. Send
it from Home as above, then wait: the old listing stays on the map meanwhile.

You can skip the wait by proving that the old file is yours. Add the line Home
shows you to that file:

```json
"mom": { "movedTo": "https://your-space.pod.example/public/space.ttl" }
```

Copy the line Home gives you, not this example. Once the old file is online with
it, press *It's added: check again*. If you would rather keep your SpaceAPI file
and not have a pod, [register its address](#give-the-map-its-address) instead:
nothing in the file has to change.

## Host the file yourself

You publish a small JSON file at a public HTTPS address, and the map reads it.
There is no account and no server-side software. You change your space's details
by editing the file.

- **You already publish a SpaceAPI file:** go straight to
  [Give the map its address](#give-the-map-its-address).
- **You don't have a file yet:** Home can write it. Describe your space there,
  then choose *Take the file, look after it yourself* to download it. Or write
  it by hand, as below.

### What goes in the JSON

The format is [SpaceAPI v15](https://spaceapi.io/) — the same format ~250
hackerspaces already use.

Minimal example:

```json
{
  "api_compatibility": ["15"],
  "space": "Example Space",
  "url": "https://example.org",
  "location": {
    "lat": 50.8503,
    "lon": 4.3517,
    "address": "Rue de l'Exemple 12, 1000 Brussels, Belgium",
    "country_code": "BE"
  },
  "state": { "open": null },
  "contact": { "email": "contact@example.org" }
}
```

Add what you have, leave the rest out. Every additional field unlocks more
of the space card:

| Field | Effect |
|---|---|
| `space` + `location.lat`/`lon` | A pin on the map |
| `url`, `opening_hours`, `description` | Full detail card |
| `logo`, `contact`, `api_compatibility: ["15"]`, `state` | Passes the SpaceAPI validator → interop with mapall.space, etc. |
| `knowsAbout: ["3d-printing", "electronics", …]` | Filter chips for specialties |
| `mom: { "memberOf": ["vulca"] }` | The networks your space says it belongs to |

For richer field coverage and tier details, see `web/test-fixtures/SKILL.md`
or the [SpaceAPI v15 spec](https://spaceapi.io/pages/docs.html).

### Where to host the file

You need a stable HTTPS URL. Cheapest options first:

#### GitHub Pages (recommended — durable, free, version-controlled)

1. Create a public repo (or use an existing one).
2. Add a file like `spaceapi.json` at the repo root.
3. Settings → Pages → Source: `main` branch, `/ (root)`. Save.
4. Wait ~1 minute. Your URL is `https://<your-user>.github.io/<repo>/spaceapi.json`.

#### GitLab Pages

Same idea. Add a `.gitlab-ci.yml` with the `pages` job from
[GitLab's static-site template](https://docs.gitlab.com/ee/user/project/pages/),
or use the simpler "Pages from public folder" pattern.

#### Your own website

If your space already has a website, put the file at any path on it —
e.g. `https://yourspace.org/spaceapi.json`. Make sure your web server sends
`Content-Type: application/json` (most do automatically for `.json` files).

#### GitHub Gist (quickest, less durable)

1. Create a public Gist at [gist.github.com](https://gist.github.com/).
2. Name the file `spaceapi.json` and paste the content.
3. Click the **Raw** button — that URL (`https://gist.githubusercontent.com/…/raw/…`) is what you submit.

Gist URLs include a hash and change if you re-create the gist; prefer one
of the other options for anything you intend to maintain long-term.

### Give the map its address

Once your file is online:

1. Go to [mapsofmaking.org](https://mapsofmaking.org/).
2. Open the **Add your space** drawer.
3. Choose **paste your endpoint URL**, paste the address, and press **Fetch &
   validate**. The map reads the file, checks it, and adds your pin.

If your space was already on the map as an unclaimed pin, the same pin usually
becomes yours: either its address is the one SpaceAPI already lists, or the name
is the same and the place is within 25 km.

Some requests wait for a person at Maps of Making to check them. The map says so,
and there is nothing more to do:

- **Your space was listed from the SpaceAPI directory** and you give another
  address than the one listed there.
- **You register a network** that spaces on the map already say they belong to.

### Validate before you submit

```bash
# SpaceAPI official validator
# (paste your URL at https://validator.spaceapi.io)

# Or the mom-side validator (what registration uses):
curl -X POST https://mapsofmaking.org/api/validate-url \
  -H 'Content-Type: application/json' \
  -d '{"url": "https://your-public-url/spaceapi.json"}'
```

Both should return a success / `200 OK`. If something's off, the response
explains which field is missing.

### Common pitfalls

- **`Response is not valid JSON`** — usually unquoted keys (JSON5/HJSON) or a
  UTF-8 BOM. Save as plain UTF-8, quote every key.
- **`Name not found`** — add `"space": "Your Space Name"` at the top level.
- **`Coordinates not found`** — `location.lat` and `location.lon` must be
  **numbers**, not strings.
- **Logo doesn't show** — the URL must be reachable over HTTPS; mixed-content
  HTTP gets blocked by browsers.

### Updating or moving the file

Edit your file: the map picks the change up within about 10 minutes. If the
file's **address** changes, the old file has to say so. See
[Moving to a new address](../reference/space-file.md#moving-to-a-new-address-and-who-may-register-a-name-85).

## Questions

Open an issue at
[github.com/mapsofmaking/maps_of_making](https://github.com/mapsofmaking/maps_of_making/issues).
