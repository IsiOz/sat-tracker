# Method

Sat Tracker uses only public general perturbations (GP) element sets from CelesTrak. Nothing here is a direct observation. Every result is a candidate with known limits.

The pipeline downloads the element sets in OMM form (CSV), because since 2026-07-11 new objects get catalog numbers of 100000 and up, and CelesTrak does not publish those as TLEs. It then writes classic TLE lines for SGP4, with Alpha-5 catalog fields (A0000 = 100000). For objects below 100000 these lines are identical to CelesTrak's own TLEs (checked in `tests/omm.mjs`).

## Positions

The browser propagates every element set with SGP4 (`satellite.js`), about 600 satellites per frame. Each SGP4 state is converted to a two-body ellipse, and the GPU moves each satellite along it until the next SGP4 update. Test `tests/kepler.mjs` checks that this stays within 3 km of full SGP4 over 450 s, the longest gap at 1000× speed (measured: about 1 km in LEO).

## Passes

Full SGP4 plus topocentric look angles, sampled every ~1/90 of an orbit, horizon crossings refined by bisection, culmination by ternary search. "Visible to the eye": the satellite is in sunlight (cylindrical shadow model) and the sun is more than 6° below the observer's horizon. CI (`tests/check_skyfield.py`) compares 159 passes of 8 satellites (LEO, SSO, MEO, GEO, HEO) over 4 observers with [Skyfield](https://rhodesmill.org/skyfield/): rise/set within 3 s, culmination within 5 s and 0.2°.

## Maneuver detector

Every 2 h, for each satellite with a new element set:

1. Propagate the **previous** set to the epoch of the **new** set with SGP4 (this includes drag and J2 drift).
2. Compare the predicted mean orbit with the new one.
   - Semi-major axis change Δa → in-plane delta-v ≈ v · |Δa| / 2a
   - Angle between the two orbit planes θ → plane-change delta-v ≈ 2v · sin(θ/2)
3. Report a maneuver when the delta-v is above the noise floor for the orbit regime.

| Regime | In-plane limit | Plane limit |
| --- | --- | --- |
| LEO (< 2000 km) | 0.25 m/s and Δa ≥ 0.15 km | 1.5 m/s |
| MEO, GEO | 0.25 m/s | 0.8 m/s |
| HEO (e > 0.25) | 6 m/s | 3 m/s |

The limits come from 3 weeks of CelesTrak history (≈200,000 consecutive element-set pairs). In-plane delta-v between consecutive sets of non-Starlink LEO satellites: median 0.00 m/s, 90th percentile 0.01 m/s, 99th percentile 0.34 m/s. The tail above the limit is dominated by real burns. Highly elliptical orbits are much noisier (MMS shows ±350 km apparent jumps without burns), hence the higher limits.

Labels: GEO plane burns are north-south station-keeping, small GEO in-plane burns east-west station-keeping (both marked `routine`). A GEO Δa above 5 km starts or stops a drift: a relocation. Mega-constellations (Starlink, OneWeb, Kuiper, Qianfan/Guowang) maneuver constantly; they are archived but hidden from the default view.

Limits: a burn between two element sets is found, but its time is only known to lie between the two epochs. Two burns that cancel out are missed. A bad element-set fit can look like a burn.

## Proximity watch

Every 2 h: propagate all ~16,000 satellites over the next 24 h in 10-minute steps, find neighbours with a spatial grid, and keep pairs that stay within the limit (LEO 25 km, MEO 50 km, GEO 75 km) for at least 6 hours in total.

Left out: pairs from the same launch (deployment trains, rideshares), the same owner (formations, co-located fleets), the same mega-constellation, and pairs that never separate by more than 2 km (docked).

What is left is a mix of commercial co-location at shared GEO slots and inspection or rendezvous behaviour. The data cannot tell them apart. Element sets are accurate to a few km in GEO, so distances below ~5 km are not meaningful.
