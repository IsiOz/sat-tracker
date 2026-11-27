# Sat Tracker

**Every active satellite, live — plus the ones that just moved.**

[![Build and deploy](https://github.com/IsiOz/sat-tracker/actions/workflows/deploy.yml/badge.svg)](https://github.com/IsiOz/sat-tracker/actions/workflows/deploy.yml)
[![Tests](https://github.com/IsiOz/sat-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/IsiOz/sat-tracker/actions/workflows/ci.yml)
[![CodeQL](https://github.com/IsiOz/sat-tracker/actions/workflows/codeql.yml/badge.svg)](https://github.com/IsiOz/sat-tracker/actions/workflows/codeql.yml)
[![Validated against Skyfield](https://img.shields.io/badge/passes-validated%20against%20Skyfield-2ea44f)](docs/METHOD.md#passes)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

### ▶ [Open the live tracker](https://isioz.github.io/sat-tracker/)

![Sat Tracker demo: globe, ISS orbit at 100x speed, a close GEO pair](docs/demo.gif)

15,000+ satellites on a 3D globe, updated from CelesTrak every 2 hours. A live radar screen for orbit, with a security analyst's twist:

- **Maneuver detector** — every new element set is compared with the previous one. Orbit raises, plane changes and GEO relocations show up with an estimated delta-v.
- **Proximity watch** — satellites of *different* owners that stay within tens of km of each other for hours. In GEO, that is where inspection satellites show up.
- **Your sky** — what is above you right now, and the next passes of any satellite, with "visible to the eye" flags.
- **Time machine** — pause, 1×–1000×, scrub −24 h to +72 h. "Watch" jumps straight to a pass.
- **Shareable** — every satellite has its own link with a preview card: `isioz.github.io/sat-tracker/s/25544.html`
- **Feed + dataset** — [Atom feed](https://isioz.github.io/sat-tracker/feed.xml) of unusual maneuvers and new close pairs; full history as NDJSON on the [`data` branch](https://github.com/IsiOz/sat-tracker/tree/data).

Keys: `/` search · `Space` pause · `L` live · `Esc` close

## How it works

```
CelesTrak ──every 2 h──▶ GitHub Action ──────────────▶ GitHub Pages ──every 10 min──▶ browser
                          fetch · detect maneuvers      sats.json                    SGP4 + GPU
                          · find close pairs            maneuvers.json
                                  │                     proximity.json · feed.xml
                                  └──▶ data branch (NDJSON archive)
```

Satellites don't broadcast their position the way planes do with ADS-B. Positions are **predicted** from public orbital elements:

1. **Browser** — SGP4 (`satellite.js`) recomputes ~600 satellites per frame. Each result becomes a two-body ellipse, and the vertex shader moves every satellite along it at 60 fps. Error vs. full SGP4: ~1 km at 1000× speed.
2. **Passes** — full SGP4 + look angles, horizon crossings refined by bisection. CI checks 159 passes against [Skyfield](https://rhodesmill.org/skyfield/): rise/set within 3 s, culmination within 0.2°.
3. **Maneuvers** — propagate the previous element set to the new epoch, compare semi-major axis and orbit plane, convert to delta-v. Thresholds calibrated on 3 weeks of history (~200k element-set pairs).
4. **Proximity** — 24 h of positions for all satellites in 10-min steps, spatial grid, pairs that stay close for ≥ 6 h. Same launch, same owner, same constellation and docked objects are filtered out.

Details and limits: **[docs/METHOD.md](docs/METHOD.md)**. Everything here is a *candidate* from public data, accurate to about 1 km in LEO and a few km in GEO — not an observation, and not proof of intent.

## Security

Static site, no backend, no accounts, no cookies. Your location stays in your browser. Strict Content-Security-Policy, all external data rendered as text, every GitHub Action pinned to a commit SHA, least-privilege workflow permissions, and the job that runs npm code has read-only access. See [SECURITY.md](SECURITY.md).

## Develop

```sh
npm ci
npm run data      # fetch CelesTrak into .cache/, write dist/sats.json
npm run analyze   # maneuvers, close pairs, feed (needs the deployed site or PREV_DIR)
npm run build     # bundle, share pages, CSP
npm run serve     # http://localhost:8080
npm test          # SGP4/GPU error, maneuver fixtures, passes vs Skyfield (needs: pip install skyfield)
```

## Credits

Orbital elements and SATCAT: [CelesTrak](https://celestrak.org) (Dr. T.S. Kelso). Propagation: [satellite.js](https://github.com/shashwatak/satellite-js). Rendering: [three.js](https://threejs.org). Coastlines: [Natural Earth](https://www.naturalearthdata.com) via world-atlas.

MIT License.
