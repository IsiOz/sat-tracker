# satradar24

Real-time 3D tracker for every active satellite — like Flightradar24, but for orbit.

**Live:** https://isioz.github.io/satradar24/

## How it works

Satellites don't broadcast their position the way planes do with ADS-B. Their positions are *predicted* from public orbital elements.

```
CelesTrak ──every 2 h──▶ GitHub Action ──▶ GitHub Pages (sats.json) ──every 10 min──▶ browser
                                                                                    SGP4 + GPU
```

1. **Data** — `scripts/fetch-data.mjs` downloads the CelesTrak active catalog (~16k objects) every 2 h, plus group lists and SATCAT (owner, launch date) once a day. Downloads are cached; if CelesTrak refuses, the last good copy is used.
2. **Propagation** — the browser runs SGP4 (`satellite.js`) on a round-robin, ~600 satellites per frame. Each SGP4 state is turned into a two-body ellipse, and the vertex shader moves every satellite along its ellipse at 60 fps. The error vs. full SGP4 stays under ~1 km, even at 1000× speed.
3. **Passes** — full SGP4 + look angles for the selected satellite over your location, 3 days ahead, rise/set refined by bisection. "Visible to the eye" = satellite in sunlight and the sun more than 6° below your horizon.

## Features

- 3D globe with day/night, 9 satellite groups, search by name or NORAD ID
- Click a satellite: altitude, speed, position, orbit, owner, launch date, element age, orbit path
- Your sky: satellites above you now, upcoming passes, "Watch" jumps to a pass
- Time controls: pause, 1×–1000×, scrub −24 h to +72 h
- New data loads in the background, no reload

Keys: `/` search · `Space` pause · `L` live · `Esc` close

## Develop

```sh
npm ci
npm run data     # fetch CelesTrak into .cache/ and write dist/sats.json
npm run build    # bundle src/ + copy web/ into dist/
npm run serve    # http://localhost:8080
```

`npm run data -- --offline` processes the cache without network access.

## Data

Orbital elements and SATCAT: [CelesTrak](https://celestrak.org) (Dr. T.S. Kelso), from the US Space Force's public catalog. Positions are predictions; accuracy for low orbits degrades over days.
