# Changelog

What changed for the people who use the map, newest first. Versions follow the badge next to the
logo (`web/maps-of-making.html`); each release is tagged `vX.Y.Z` on `mom-vps`.

## Live since 0.4.0, without a version number yet

### Added
- **Ask to join a network from its card** (#140): "Request to join" opens the backoffice on that
  network, when its description is public and it has an inbox. `GET /api/collectives?q=` finds
  these networks by name.
- `GET /api/networks` lists the networks the map knows, for Home (#147).

### Changed
- A space's card shows two dates instead of up to five (#143): "File modified on", left out when
  the space's server gives no date, and "Checked on".
- The card says "Listed from VOW" instead of "Listed by VOW", and the same for SpaceAPI (#141).
- A mouse click selects the nearest dot within 8 px, and the hand cursor shows where a click
  selects (#139). It used to have to land on the dot.

### Fixed
- A membership kept in a pod's extended profile now counts (#140): OpenFab had joined Vulca, and
  the map did not show it.
- Mother Sand and Mother Sands, our test spaces, show on the map again, each with a label on its
  card (#138). They had been hidden since 0.3.0.

## 0.4.0 — 2026-12-23

### Added
- **The legend filters the map** (#135): Unclaimed, Claimed and Open now switch on and off. The
  count, Find's filters, presets and `?status=` embeds follow.
- **Near me** shows a "you are here" dot, and says why when it cannot find you (location off, not
  found, too slow).

### Changed
- The map looks down more directly: one tilt of 8 degrees for every view (it was 20 to 22).
- "Register this space" on a card goes to home.mapsofmaking.org (the link carries the
  space's id) instead of opening the Add your space drawer.
- A space listed by SpaceAPI says "Listed by SpaceAPI" and is offered a Solid pod, instead of
  "not yet registered".

### Fixed
- Phones: a finger tap selects the nearest space within 20 px (#136). It used to count only when
  it landed exactly on the dot. A mouse still has to be on the dot.
- Near me no longer stays on "Locating…" when the browser's prompt goes unanswered.

## 0.3.1 — 2026-12-17

### Fixed
- Countries: a space whose stated country is contradicted by where it sits on the map (inside
  another country and more than 10 km from the stated one) now shows the right country. The
  stated value is kept beside it. Border towns, overseas territories and disputed borders are
  left as stated.
- 21 spaces listed by VOW in Austria, Switzerland, Luxembourg, Italy and Greece were recorded as
  German, some placed at the centre of Germany. Their country, city and position are corrected in
  the seed data. This shows on the map once VOW is seeded again.
- City names: placeholders ("-"), a country name used as the city, a leading postcode and stray
  commas are cleaned up.
- Network names: "SpaceAPI", and the Brussels fablab network shows as "Réseau des Fablabs
  Bruxellois".

### Added
- The ontology defines `mom:leftDirectoryAt`, the date a space seeded from the SpaceAPI directory
  was found missing from it.

## 0.3.0 — 2026-12-17

### Added
- **Globe view** (#131): the map opens from space and comes down over the visitor's own part of
  the world, chosen from the browser's time zone (nothing is sent anywhere). The logo goes back
  there; zooming out shows the whole planet.
- **Find, redesigned**: one search bar with two modes.
  - **Places** finds spaces, cities, countries (by name or code, in many languages) and networks,
    tolerating typos and accents.
  - **Capabilities** is a grid of 27 capabilities whose counts follow the map view. `#laser`
    jumps to one; "laser cutting near Gent" works too.
  - Favourites come first. The list shows the spaces in view, nearest first, with no 200-row cap.
  - `/` or Ctrl+K opens Find; on phones it is a bottom sheet.
- A space listed by a network but not registered says so ("Listed by VOW, not yet registered"),
  with a Register button.
- An offline notice ("Offline: data from …") when the data comes from the browser's cache.
- Specialties are mapped to the 27 capabilities of the ontology. Missing countries are filled in
  from the map position. A daily check of the SpaceAPI directory adds new hackerspaces and flags
  those that left.

### Changed
- The map is calmer: it no longer redraws itself while idle, and the "open now" pulse rests
  between beats and stops under reduced motion or when no open space is in view.
- One set of status words everywhere. A space with no news for two years is "silent", not
  "Permanently closed".
- Network names are readable ("Verbund Offener Werkstätten", not "vow").
- Email and phone contacts open the mail app or dialler instead of copying.
- Lighter loading: a slim list of spaces, with the details fetched when a card opens;
  precompressed files; fonts served from our own server, with no requests to Google.
- The page can be zoomed (accessibility).

### Removed
- Test entries are hidden from the public map.
- The "demo" label, the roadmap on the loading screen (it now just says "unrolling the map…") and the
  fake live dot on "Ask the map".
- The made-up "40" on the Find button before the real count arrives.

## 0.2 — before 2026-12-17

The demo map, up to commit `83eaadf`. No changelog was kept before 0.3.0.
