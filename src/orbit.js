// Orbit math shared by the renderer, picking and the details card.
// Scene frame: three.js Y-up. ECI (x, y, z) km  ->  scene (x, z, -y) / R.
import { sgp4 } from '../node_modules/satellite.js/dist/propagation.js';

export const R = 6378.137; // km, equatorial radius = 1 scene unit
export const MU = 398600.4418; // km^3/s^2
export const jd = (ms) => ms / 86400000 + 2440587.5;

export function propagate(rec, ms) {
  if (!rec) return null;
  let r = null;
  try { r = sgp4(rec, (jd(ms) - rec.jdsatepoch) * 1440); } catch { r = null; }
  return r && r.position && Number.isFinite(r.position.x) ? r : null;
}

// SGP4 state -> two-body (Kepler) elements in the scene frame.
// The GPU moves each satellite along this ellipse between SGP4 refreshes, which stays
// accurate to well under 1 km for the few seconds to ~30 min (at 1000x) between refreshes.
// Writes into out: P(3) Q(3) = perifocal basis, kep(4) = [a in R, e, M0, n rad/s]. Returns false on failure.
export function stateToKep(pos, vel, out, o3, o4) {
  const rx = pos.x, ry = pos.z, rz = -pos.y, vx = vel.x, vy = vel.z, vz = -vel.y;
  const r = Math.hypot(rx, ry, rz), v2 = vx * vx + vy * vy + vz * vz;
  const hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx, h = Math.hypot(hx, hy, hz);
  const a = 1 / (2 / r - v2 / MU);
  let ex = (vy * hz - vz * hy) / MU - rx / r, ey = (vz * hx - vx * hz) / MU - ry / r, ez = (vx * hy - vy * hx) / MU - rz / r;
  let e = Math.hypot(ex, ey, ez);
  if (!(a > 0) || !(e < 0.98) || !(h > 0)) return false;
  let px, py, pz;
  if (e < 1e-8) { px = rx / r; py = ry / r; pz = rz / r; e = 0; } else { px = ex / e; py = ey / e; pz = ez / e; }
  const qx = (hy * pz - hz * py) / h, qy = (hz * px - hx * pz) / h, qz = (hx * py - hy * px) / h;
  const cosNu = (rx * px + ry * py + rz * pz) / r, sinNu = (rx * qx + ry * qy + rz * qz) / r;
  const E = Math.atan2(Math.sqrt(1 - e * e) * sinNu, e + cosNu);
  out.P[o3] = px; out.P[o3 + 1] = py; out.P[o3 + 2] = pz;
  out.Q[o3] = qx; out.Q[o3 + 1] = qy; out.Q[o3 + 2] = qz;
  out.kep[o4] = a / R; out.kep[o4 + 1] = e; out.kep[o4 + 2] = E - e * Math.sin(E); out.kep[o4 + 3] = Math.sqrt(MU / (a * a * a));
  return true;
}

// Same math as the vertex shader, for picking and markers. dt in seconds.
export function kepPos(st, i, dt, target) {
  const o3 = i * 3, o4 = i * 4, a = st.kep[o4], e = st.kep[o4 + 1], M = st.kep[o4 + 2] + st.kep[o4 + 3] * dt;
  let E = M + e * Math.sin(M);
  for (let k = 0; k < 6; k++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const x = a * (Math.cos(E) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(E);
  target[0] = x * st.P[o3] + y * st.Q[o3];
  target[1] = x * st.P[o3 + 1] + y * st.Q[o3 + 1];
  target[2] = x * st.P[o3 + 2] + y * st.Q[o3 + 2];
  return target;
}

export const KEPLER_GLSL = `
vec3 kepler(vec3 P, vec3 Q, vec4 kep, float dt) {
  float e = kep.y; float M = kep.z + kep.w * dt;
  float E = M + e * sin(M);
  for (int k = 0; k < 6; k++) E -= (E - e * sin(E) - M) / (1.0 - e * cos(E));
  return kep.x * (cos(E) - e) * P + kep.x * sqrt(1.0 - e * e) * sin(E) * Q;
}`;
