// Recorded CelesTrak element-set pairs: real burns must be found, noisy or quiet satellites must not.
import fs from 'node:fs';
import { detectManeuvers } from '../scripts/lib/analysis.mjs';

const cases = JSON.parse(fs.readFileSync(new URL('./fixtures/maneuvers.json', import.meta.url), 'utf8'));
let fail = 0;
for (const c of cases) {
  const ev = detectManeuvers([c.prev], [c.next]);
  const got = ev[0] ? ev[0].kind : null;
  const ok = got === c.expect;
  if (!ok) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${c.name.padEnd(12)} expected ${c.expect ?? 'no maneuver'}, got ${got ?? 'no maneuver'}${ev[0] ? ` (${ev[0].dv} m/s)` : ''}`);
}
process.exit(fail || cases.length < 4 ? 1 : 0);
