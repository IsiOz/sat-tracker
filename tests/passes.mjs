// Writes the app's pass predictions for the fixture satellites and observers as JSON,
// for tests/check_skyfield.py to compare against Skyfield.
import fs from 'node:fs';
import { twoline2satrec } from '../node_modules/satellite.js/dist/io.js';
import { predictPasses, observer } from '../src/passes.js';

export const OBSERVERS = [['Munich', 48.137, 11.575], ['Sydney', -33.87, 151.21], ['Fairbanks', 64.84, -147.72], ['Quito', -0.18, -78.47]];
const L = fs.readFileSync(new URL('./fixtures/sample.tle', import.meta.url), 'utf8').trim().split('\n');
const T = Date.UTC(2026, 10, 28), out = [];
for (let i = 0; i < L.length; i += 3) {
  const rec = twoline2satrec(L[i + 1], L[i + 2]);
  for (const [name, lat, lon] of OBSERVERS) {
    const p = predictPasses(rec, observer(lat, lon), T, { days: 2, minEl: 10, max: 50 });
    out.push({ sat: L[i].trim(), l1: L[i + 1], l2: L[i + 2], obs: name, lat, lon, start: T, kind: p.kind, passes: (p.list || []).map((x) => ({ rise: x.rise, set: x.set, tMax: x.tMax, maxEl: x.maxEl, inProgress: x.inProgress })) });
  }
}
fs.writeFileSync(process.argv[2] || 'passes.json', JSON.stringify(out));
console.log(`${out.length} satellite/observer cases written`);
