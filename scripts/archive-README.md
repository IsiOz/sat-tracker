# Sat Tracker data archive

This branch is written by the [Sat Tracker](https://github.com/IsiOz/sat-tracker) pipeline every 2 hours. It is an open dataset of satellite maneuvers and sustained close approaches, derived only from public CelesTrak element sets.

| Path | Content |
| --- | --- |
| `maneuvers/YYYY-MM.ndjson` | One JSON object per detected orbit change |
| `proximity/YYYY-MM.ndjson` | One JSON object per close pair, written when the pair is first seen |
| `proximity/known.json` | Every pair seen so far, with first/last seen time and smallest distance |

## Maneuver fields

`detected` run time · `id` NORAD number · `name` · `cat` Sat Tracker group · `owner` SATCAT owner code · `regime` LEO/MEO/GEO/HEO · `kind` · `from`/`to` epochs of the two element sets (the burn happened in between) · `dv` estimated delta-v in m/s · `dA` semi-major axis change in km · `dI` inclination change in degrees · `alt` mean altitude in km · `mega` part of a mega-constellation · `routine` GEO station-keeping

## Proximity fields

`firstSeen` · `a`/`b` NORAD numbers · `nameA`/`nameB` · `ownerA`/`ownerB` · `minKm` smallest distance in the 24 h window · `tMin` time of that distance · `hours` time spent within the limit · `regime` · `alt` km

## Limits

Element sets are accurate to roughly 1 km in LEO and a few km in GEO. Every entry is a **candidate** derived from public data, not an observation. Method: [docs/METHOD.md](https://github.com/IsiOz/sat-tracker/blob/main/docs/METHOD.md).

Source data: [CelesTrak](https://celestrak.org). Code: MIT. Derived data: free to use, please credit "Sat Tracker / CelesTrak".
