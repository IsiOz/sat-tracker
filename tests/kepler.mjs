// The GPU moves satellites on a two-body ellipse between SGP4 refreshes.
// This checks that the ellipse stays close to full SGP4 over the longest gap the app allows (1000x speed).
import fs from 'node:fs';
import { twoline2satrec } from '../node_modules/satellite.js/dist/io.js';
import { propagate, stateToKep, kepPos, R } from '../src/orbit.js';

const L = fs.readFileSync(new URL('./fixtures/sample.tle', import.meta.url), 'utf8').trim().split('\n');
const T = Date.UTC(2026, 10, 28);
let fail = 0;
for (let i = 0; i < L.length; i += 3) {
  const rec = twoline2satrec(L[i + 1], L[i + 2]);
  const st = { P: new Float64Array(3), Q: new Float64Array(3), kep: new Float64Array(4) };
  const r0 = propagate(rec, T);
  if (!stateToKep(r0.position, r0.velocity, st, 0, 0)) { console.error(`FAIL ${L[i]}: no elements`); fail++; continue; }
  const errAt = (dt) => { const k = kepPos(st, 0, dt, [0, 0, 0]), r = propagate(rec, T + dt * 1e3).position; return Math.hypot(k[0] * R - r.x, k[1] * R - r.z, k[2] * R + r.y); };
  const e1 = errAt(1), e450 = errAt(450);
  const ok = e1 < 0.01 && e450 < 3;
  if (!ok) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${L[i].trim().padEnd(22)} 1 s: ${(e1 * 1000).toFixed(1)} m   450 s: ${e450.toFixed(2)} km`);
}
process.exit(fail ? 1 : 0);
