// Pass prediction for one satellite over one observer, using full SGP4.
import { gstime } from '../node_modules/satellite.js/dist/propagation.js';
import { eciToEcf, ecfToLookAngles } from '../node_modules/satellite.js/dist/transforms.js';
import { sunPos } from '../node_modules/satellite.js/dist/sun.js';
import { propagate, jd, R } from './orbit.js';

const AU = 149597870.7, DEG = 180 / Math.PI;

export const observer = (latDeg, lonDeg) => ({ latitude: latDeg / DEG, longitude: lonDeg / DEG, height: 0.1 });

export function look(rec, ms, gd) {
  const r = propagate(rec, ms);
  if (!r) return null;
  const la = ecfToLookAngles(gd, eciToEcf(r.position, gstime(new Date(ms))));
  return { el: la.elevation * DEG, az: la.azimuth * DEG, pos: r.position };
}

export function sunEci(ms) {
  const s = sunPos(jd(ms)).rsun;
  return { x: (s.x ?? s[0]) * AU, y: (s.y ?? s[1]) * AU, z: (s.z ?? s[2]) * AU };
}

// Cylindrical Earth shadow: good enough to tell "lit" from "in shadow".
export function sunlit(p, sun) {
  const sl = Math.hypot(sun.x, sun.y, sun.z), ux = sun.x / sl, uy = sun.y / sl, uz = sun.z / sl;
  const d = p.x * ux + p.y * uy + p.z * uz;
  if (d > 0) return true;
  return Math.hypot(p.x - d * ux, p.y - d * uy, p.z - d * uz) > R;
}

export function sunElevation(ms, gd) {
  return ecfToLookAngles(gd, eciToEcf(sunEci(ms), gstime(new Date(ms)))).elevation * DEG;
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (az) => COMPASS[Math.round((((az % 360) + 360) % 360) / 45) % 8];

// Returns { kind: 'passes', list } | { kind: 'always', el } | { kind: 'never' }.
// A pass is listed when its highest point is at least minEl degrees.
export function predictPasses(rec, gd, fromMs, { days = 3, minEl = 10, max = 6 } = {}) {
  const periodS = (2 * Math.PI / rec.no) * 60;
  const step = Math.min(300, Math.max(30, periodS / 90)) * 1000;
  const end = fromMs + days * 864e5;
  const el = (ms) => { const l = look(rec, ms, gd); return l ? l.el : -90; };
  const edge = (a, b, rising) => { // bisection on the horizon crossing between a and b
    for (let k = 0; k < 14; k++) { const m = (a + b) / 2; if ((el(m) > 0) === rising) b = m; else a = m; }
    return (a + b) / 2;
  };
  const list = [];
  let prevT = fromMs, prev = el(fromMs), rise = prev > 0 ? fromMs : null, best = prev, bestT = fromMs, everUp = prev > 0, everDown = prev <= 0;
  for (let t = fromMs + step; t <= end && list.length < max; t += step) {
    const e = el(t);
    if (e > 0) everUp = true; else everDown = true;
    if (rise === null && e > 0) { rise = edge(prevT, t, true); best = e; bestT = t; }
    else if (rise !== null && e > best) { best = e; bestT = t; }
    if (rise !== null && e <= 0) {
      const set = edge(prevT, t, false);
      let a = Math.max(rise, bestT - step), b = Math.min(set, bestT + step);
      for (let k = 0; k < 30; k++) { const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3; if (el(m1) < el(m2)) a = m1; else b = m2; }
      const tMax = (a + b) / 2, top = look(rec, tMax, gd);
      if (top && top.el >= minEl) {
        const lr = look(rec, rise, gd), ls = look(rec, set, gd);
        list.push({
          rise, set, tMax, maxEl: top.el, azRise: lr ? lr.az : 0, azSet: ls ? ls.az : 0, azMax: top.az,
          inProgress: rise === fromMs,
          visible: sunlit(top.pos, sunEci(tMax)) && sunElevation(tMax, gd) < -6,
        });
      }
      rise = null;
    }
    prevT = t; prev = e;
  }
  if (!list.length && everUp && !everDown) return { kind: 'always', el: el(fromMs) };
  if (!list.length && !everUp) return { kind: 'never' };
  return { kind: 'passes', list };
}
