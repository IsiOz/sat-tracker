"""Compares the app's pass predictions (tests/passes.mjs output) with Skyfield.

Pass criteria: every pass at or above 10 deg in Skyfield is found by the app and vice versa
(passes within 0.3 deg of the 10 deg cut-off may differ), rise/set within 3 s, culmination
within 5 s and 0.2 deg.
"""
import json
import sys
from datetime import datetime, timedelta, timezone

from skyfield.api import EarthSatellite, load, wgs84

MIN_EL, EDGE = 10.0, 0.3
ts = load.timescale(builtin=True)
cases = json.load(open(sys.argv[1] if len(sys.argv) > 1 else "passes.json"))
fails = checked = 0


def sky_passes(sat, obs, t0, t1):
    t, ev = sat.find_events(obs, t0, t1, altitude_degrees=0.0)
    out, cur = [], {}
    for ti, e in zip(t, ev):
        ms = ti.utc_datetime().timestamp() * 1000
        if e == 0:
            cur = {"rise": ms}
        elif e == 1:  # long passes (MEO, HEO) can culminate twice: keep the higher one
            el = (sat - obs).at(ti).altaz()[0].degrees
            if el > cur.get("maxEl", -90):
                cur["tMax"], cur["maxEl"] = ms, el
        elif e == 2 and "rise" in cur and "tMax" in cur:
            cur["set"] = ms
            out.append(cur)
            cur = {}
    return out


for c in cases:
    sat = EarthSatellite(c["l1"], c["l2"], c["sat"], ts)
    obs = wgs84.latlon(c["lat"], c["lon"], elevation_m=100)
    start = datetime.fromtimestamp(c["start"] / 1000, tz=timezone.utc)
    t0, t1 = ts.from_datetime(start), ts.from_datetime(start + timedelta(days=2))
    ref = sky_passes(sat, obs, t0, t1)
    mine = [p for p in c["passes"] if not p["inProgress"]]
    label = f'{c["sat"]} over {c["obs"]}'
    for r in ref:
        m = min(mine, key=lambda p: abs(p["tMax"] - r["tMax"]), default=None)
        near = m is not None and abs(m["tMax"] - r["tMax"]) < 600e3
        if r["maxEl"] < MIN_EL - EDGE:
            continue
        if not near:
            if r["maxEl"] > MIN_EL + EDGE:
                print(f"FAIL {label}: missed pass max {r['maxEl']:.1f} deg"); fails += 1
            continue
        checked += 1
        d = (abs(m["rise"] - r["rise"]) / 1e3, abs(m["set"] - r["set"]) / 1e3, abs(m["tMax"] - r["tMax"]) / 1e3, abs(m["maxEl"] - r["maxEl"]))
        if d[0] > 3 or d[1] > 3 or d[2] > 5 or d[3] > 0.2:
            print(f"FAIL {label}: rise {d[0]:.1f}s set {d[1]:.1f}s max {d[2]:.1f}s / {d[3]:.2f} deg"); fails += 1
    for m in mine:
        if m["maxEl"] > MIN_EL + EDGE and not any(abs(m["tMax"] - r["tMax"]) < 600e3 for r in ref):
            print(f"FAIL {label}: extra pass max {m['maxEl']:.1f} deg"); fails += 1

print(f"{checked} passes compared with Skyfield, {fails} failures")
sys.exit(1 if fails or not checked else 0)
