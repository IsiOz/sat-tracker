// Maneuver detection and proximity watch, from public element sets only.
//
// Maneuvers: propagate the previous element set of each satellite to the epoch of its new set and
// compare the predicted mean orbit with the new one. A change in semi-major axis means an in-plane
// burn; a tilt of the orbit plane means a plane-change burn. Each change is converted into the
// smallest delta-v that explains it. Thresholds are set above the noise measured on 3 weeks of
// CelesTrak history (see docs/METHOD.md).
//
// Proximity: propagate every satellite over the next 24 h and find pairs that stay close for hours,
// not just pass each other. Pairs from the same launch, the same owner or the same constellation
// are left out, and so are docked objects.
import { twoline2satrec } from '../../node_modules/satellite.js/dist/io.js';
import { sgp4 } from '../../node_modules/satellite.js/dist/propagation.js';
import { catnrOf } from '../../src/catnr.js';

const MU = 398600.4418, RE = 6378.137, DEG = 180 / Math.PI;
const MEGA = new Set([1, 2, 3, 4]); // Starlink, OneWeb, Kuiper, Qianfan & Guowang

// Smallest change reported, per orbit regime: delta-v in m/s from a semi-major axis change (inPlane)
// and from a tilt of the orbit plane (plane). Highly elliptical orbits get far higher limits because
// their element sets are much noisier (e.g. MMS: +-350 km apparent jumps without a burn).
export const THRESHOLDS = {
  LEO: { inPlane: 0.25, plane: 1.5 },
  MEO: { inPlane: 0.25, plane: 0.8 },
  GEO: { inPlane: 0.25, plane: 0.8 },
  HEO: { inPlane: 6, plane: 3 },
  minDa: 0.15, // km
};

const aOf = (nRadMin) => Math.cbrt(MU / ((nRadMin / 60) ** 2));
const regime = (altKm, e) => (e > 0.25 ? 'HEO' : altKm < 2000 ? 'LEO' : altKm < 30000 ? 'MEO' : 'GEO');
const epochMs = (rec) => (rec.jdsatepoch - 2440587.5) * 86400000;
const id = catnrOf; // catalog number; Alpha-5 fields (100000+) become plain numbers
const launch = (l1) => l1.slice(9, 14).trim(); // international designator: year + launch number

function rec(s) {
  try { const r = twoline2satrec(s[1], s[2]); return r.error ? null : r; } catch { return null; }
}

export function compareSets(prev, next) {
  const o = rec(prev), n = rec(next);
  if (!o || !n) return null;
  const dtMin = (n.jdsatepoch - o.jdsatepoch) * 1440;
  if (dtMin < 1 || dtMin > 14 * 1440) return null; // same set, or too far apart to predict
  let r;
  try { r = sgp4(o, dtMin); } catch { return null; }
  if (!r || !r.meanElements) return null;
  const me = r.meanElements;
  const aP = aOf(me.nm), aN = aOf(n.no), v = Math.sqrt(MU / aN);
  const cosT = Math.cos(me.im) * Math.cos(n.inclo) + Math.sin(me.im) * Math.sin(n.inclo) * Math.cos(n.nodeo - me.Om);
  const tilt = Math.acos(Math.min(1, Math.max(-1, cosT)));
  const dvA = (v / 2) * (Math.abs(aN - aP) / aN) * 1000;
  const dvP = 2 * v * Math.sin(tilt / 2) * 1000;
  return { dA: aN - aP, dI: (n.inclo - me.im) * DEG, tilt: tilt * DEG, dvA, dvP, from: epochMs(o), to: epochMs(n), alt: aN - RE, e: n.ecco };
}

// prev, next: arrays of [name, l1, l2, cat, owner, launchDate]
export function detectManeuvers(prev, next, T = THRESHOLDS) {
  const before = new Map(prev.map((s) => [id(s[1]), s]));
  const events = [];
  for (const s of next) {
    const p = before.get(id(s[1]));
    if (!p || p[1] === s[1]) continue;
    const c = compareSets(p, s);
    if (!c || !Number.isFinite(c.dvA) || !Number.isFinite(c.dvP)) continue;
    const reg = regime(c.alt, c.e), lim = T[reg];
    const inPlane = c.dvA >= lim.inPlane && Math.abs(c.dA) >= T.minDa;
    const plane = c.dvP >= lim.plane;
    if (!inPlane && !plane) continue;
    // Routine: GEO station-keeping keeps a satellite in its slot (plane burns, small drift trims).
    // A GEO change of more than 5 km in semi-major axis starts or stops a drift: a relocation.
    let kind, routine = false;
    if (reg === 'GEO' && Math.abs(c.dA) > 5) kind = c.dA > 0 ? 'GEO relocation (drift west)' : 'GEO relocation (drift east)';
    else if (reg === 'GEO' && plane && !inPlane) { kind = 'station-keeping (north-south)'; routine = true; }
    else if (reg === 'GEO') { kind = 'station-keeping (east-west)'; routine = true; }
    else kind = inPlane && plane ? 'combined' : plane ? 'plane change' : c.dA > 0 ? 'orbit raise' : 'orbit lower';
    events.push({
      id: id(s[1]), name: s[0], cat: s[3], owner: s[4] || '', regime: reg, kind,
      from: new Date(c.from).toISOString(), to: new Date(c.to).toISOString(),
      dv: +Math.hypot(inPlane ? c.dvA : 0, plane ? c.dvP : 0).toFixed(2),
      dA: +c.dA.toFixed(2), dI: +c.dI.toFixed(4), alt: Math.round(c.alt),
      mega: MEGA.has(s[3]), routine,
    });
  }
  return events.sort((a, b) => b.dv - a.dv);
}

// Pairs that stay within `km` of each other for at least `minHours` of the next `hours`.
export function findProximity(sats, startMs, { hours = 24, stepMin = 10, minHours = 6 } = {}) {
  const recs = sats.map(rec), N = sats.length, steps = Math.round((hours * 60) / stepMin) + 1;
  const limitFor = (altKm) => (altKm < 2000 ? 25 : altKm < 30000 ? 50 : 75);
  const cell = 75;
  const pos = new Float64Array(N * 3), ok = new Uint8Array(N), alt = new Float64Array(N);
  const pairs = new Map();
  for (let k = 0; k < steps; k++) {
    const t = startMs + k * stepMin * 60e3, grid = new Map();
    for (let i = 0; i < N; i++) {
      const r = recs[i];
      ok[i] = 0;
      if (!r) continue;
      let o;
      try { o = sgp4(r, ((t / 86400000 + 2440587.5) - r.jdsatepoch) * 1440); } catch { o = null; }
      if (!o || !o.position || !Number.isFinite(o.position.x)) continue;
      const { x, y, z } = o.position;
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; ok[i] = 1;
      alt[i] = Math.hypot(x, y, z) - RE;
      const key = `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
      let b = grid.get(key); if (!b) grid.set(key, (b = [])); b.push(i);
    }
    for (const [key, list] of grid) {
      const [cx, cy, cz] = key.split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const other = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
        if (!other) continue;
        for (const i of list) for (const j of other) {
          if (j <= i) continue;
          const d = Math.hypot(pos[i * 3] - pos[j * 3], pos[i * 3 + 1] - pos[j * 3 + 1], pos[i * 3 + 2] - pos[j * 3 + 2]);
          if (d > limitFor(Math.min(alt[i], alt[j]))) continue;
          const pk = i * N + j;
          let p = pairs.get(pk);
          if (!p) pairs.set(pk, (p = { i, j, n: 0, min: Infinity, max: 0, tMin: 0 }));
          p.n++; p.max = Math.max(p.max, d);
          if (d < p.min) { p.min = d; p.tMin = t; }
        }
      }
    }
  }
  const out = [];
  for (const p of pairs.values()) {
    const a = sats[p.i], b = sats[p.j], hrs = (p.n * stepMin) / 60;
    if (hrs < minHours) continue;
    if (launch(a[1]) === launch(b[1])) continue; // same launch: deployment trains, rideshares
    if (a[4] && a[4] === b[4]) continue; // same owner: formations, co-located fleets
    if (MEGA.has(a[3]) && a[3] === b[3]) continue; // same constellation
    if (p.max < 2) continue; // docked or co-located the whole time
    const lo = Math.min(alt[p.i] || 0, alt[p.j] || 0);
    out.push({
      a: id(a[1]), b: id(b[1]), nameA: a[0], nameB: b[0], ownerA: a[4] || '', ownerB: b[4] || '', catA: a[3], catB: b[3],
      minKm: +p.min.toFixed(1), tMin: new Date(p.tMin).toISOString(), hours: +hrs.toFixed(1),
      regime: regime(lo, 0), alt: Math.round(lo),
    });
  }
  return out.sort((x, y) => x.minKm - y.minKm);
}
