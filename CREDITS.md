# Credits & Third-Party Assets

## Fonts

### Special Elite

- **Designer:** Astigmatic (Brian J. Bonislawsky)
- **License:** Apache License 2.0
- **Source:** [Google Fonts](https://fonts.google.com/specimen/Special+Elite)
- **Vendored at:** `web/fonts/SpecialElite-Regular.woff2`
- **Usage:** Bernard's voice register (`.bernard-voice`) on the map drawer. Self-hosted, no CDN dependency.

No UI attribution is required under Apache 2.0; this note is recorded as good practice.

## Data

### Natural Earth, country outlines

- **Source:** [Natural Earth](https://www.naturalearthdata.com/) 1:50m "Admin 0 - Countries"
- **License:** Public domain
- **Used as:** `infra/link_handler/data/countries.json` (rounded to 0.01 degree by `scripts/build_country_shapes.py`), so the materializer can work out a space's country from its coordinates without a web service.
