// OMM -> TLE conversion and catalog numbers from 100000 up (Alpha-5).
// 1. Catalog field encoding and decoding.
// 2. Every fixture element set survives TLE -> OMM -> TLE unchanged, character for character.
// 3. A satellite numbered 100000+ gets an Alpha-5 TLE that SGP4 reads like the OMM itself.
// 4. Real CelesTrak data (fixtures/celestrak-*.csv/.tle): OMM CSV rebuilds CelesTrak's own TLE lines.
import fs from 'node:fs';
import { twoline2satrec, json2satrec } from '../node_modules/satellite.js/dist/io.js';
import { propagate } from '../node_modules/satellite.js/dist/propagation.js';
import { alpha5, catnr, catnrOf } from '../src/catnr.js';
import { ommRecords, ommToTle } from '../scripts/lib/omm.mjs';

let fail = 0;
const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };
const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url);

// 1. Alpha-5
for (const [n, f] of [[5, '00005'], [25544, '25544'], [69999, '69999'], [99999, '99999'], [100000, 'A0000'], [100123, 'A0123'], [179999, 'H9999'], [180000, 'J0000'], [230000, 'P0000'], [339999, 'Z9999']]) {
  check(alpha5(n) === f && catnr(f) === (n < 100000 ? f : String(n)), `catalog ${n} <-> ${f}`);
}
check(alpha5(340000) === null && alpha5(-1) === null && alpha5(1.5) === null, 'numbers outside the TLE range give null');

// 2. Round trip of the fixture element sets
const parseExp = (f) => { const m = /^([ +-]?)(\d{5})([+-])(\d)$/.exec(f); return (m[1] === '-' ? -1 : 1) * Number(`0.${m[2]}`) * 10 ** Number(m[3] + m[4]); };
function epochIso(l1) {
  const yy = +l1.slice(18, 20), year = yy < 57 ? 2000 + yy : 1900 + yy;
  const ms = Date.UTC(year, 0, 1) + (parseFloat(l1.slice(20, 32)) - 1) * 864e5, whole = Math.floor(ms / 1000) * 1000;
  return `${new Date(whole).toISOString().slice(0, 19)}.${String(Math.round((ms - whole) * 1000)).padStart(6, '0')}`;
}
const tleToOmm = (name, l1, l2) => ({
  OBJECT_NAME: name, OBJECT_ID: `${+l1.slice(9, 11) < 57 ? 20 : 19}${l1.slice(9, 11)}-${l1.slice(11, 14)}${l1.slice(14, 17).trim()}`,
  EPOCH: epochIso(l1), MEAN_MOTION: l2.slice(52, 63).trim(), ECCENTRICITY: `0.${l2.slice(26, 33)}`, INCLINATION: l2.slice(8, 16).trim(),
  RA_OF_ASC_NODE: l2.slice(17, 25).trim(), ARG_OF_PERICENTER: l2.slice(34, 42).trim(), MEAN_ANOMALY: l2.slice(43, 51).trim(),
  EPHEMERIS_TYPE: l1[62], CLASSIFICATION_TYPE: l1[7], NORAD_CAT_ID: catnr(l1.slice(2, 7)), ELEMENT_SET_NO: l1.slice(64, 68).trim(),
  REV_AT_EPOCH: l2.slice(63, 68).trim(), BSTAR: String(parseExp(l1.slice(53, 61))), MEAN_MOTION_DOT: l1.slice(33, 43).trim(),
  MEAN_MOTION_DDOT: String(parseExp(l1.slice(44, 52))),
});
const L = fs.readFileSync(fixture('sample.tle'), 'utf8').trim().split('\n').map((l) => l.trimEnd());
for (let i = 0; i < L.length; i += 3) {
  const t = ommToTle(tleToOmm(L[i].trim(), L[i + 1], L[i + 2]));
  check(t && t[0] === L[i + 1] && t[1] === L[i + 2], `round trip ${L[i].trim()}${t && t[0] !== L[i + 1] ? `\n     ${L[i + 1]}\n     ${t[0]}` : ''}${t && t[1] !== L[i + 2] ? `\n     ${L[i + 2]}\n     ${t[1]}` : ''}`);
}

// 3. A six-digit catalog number: Alpha-5 TLE vs the OMM read directly by satellite.js
const omm = { ...tleToOmm('TEST SAT', L[1], L[2]), NORAD_CAT_ID: '100123', OBJECT_ID: '2026-150B' };
const t6 = ommToTle(omm);
check(t6 && t6[0].slice(2, 7) === 'A0123' && catnrOf(t6[0]) === '100123', `six-digit number written as ${t6 && t6[0].slice(2, 7)}`);
const a = twoline2satrec(t6[0], t6[1]), b = json2satrec(omm);
check(!a.error && !b.error, 'satellite.js reads the Alpha-5 TLE and the OMM');
const at = (rec, min) => propagate(rec, new Date((rec.jdsatepoch - 2440587.5) * 86400000 + min * 60e3)).position;
const d = Math.max(...[0, 90, 1440, 4320].map((min) => { const p = at(a, min), q = at(b, min); return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z); }));
check(d < 0.01, `Alpha-5 TLE and OMM agree within ${(d * 1000).toFixed(2)} m over 3 days`);

// 4. Real CelesTrak data (2026-12-14, group "stations"): the same objects as OMM CSV and as TLE.
// CelesTrak has no TLE for the six objects numbered 100000+ (Soyuz MS-29, Crew Dragon 13, ...).
const recs = ommRecords(fs.readFileSync(fixture('celestrak-stations.csv'), 'utf8'));
const tle = fs.readFileSync(fixture('celestrak-stations.tle'), 'utf8').trim().split(/\r?\n/).map((l) => l.trimEnd());
const want = new Map();
for (let i = 0; i < tle.length; i += 3) want.set(catnr(tle[i + 1].slice(2, 7)), [tle[i + 1], tle[i + 2]]);
let same = 0, n = 0;
for (const o of recs.filter((x) => +x.NORAD_CAT_ID < 100000)) {
  const w = want.get(String(o.NORAD_CAT_ID).padStart(5, '0')), t = ommToTle(o);
  n++;
  if (w && t && t[0] === w[0] && t[1] === w[1]) same++;
  else console.log(`     ${o.OBJECT_NAME}\n     want ${w && w[0]}\n     got  ${t && t[0]}\n     want ${w && w[1]}\n     got  ${t && t[1]}`);
}
check(n === 4 && same === n, `CelesTrak OMM CSV rebuilds CelesTrak's own TLE lines: ${same}/${n}`);
const six = recs.filter((o) => +o.NORAD_CAT_ID >= 100000);
const ok6 = six.filter((o) => {
  const t = ommToTle(o);
  if (!t || twoline2satrec(t[0], t[1]).error || catnrOf(t[0]) !== String(+o.NORAD_CAT_ID)) return false;
  const p = at(twoline2satrec(t[0], t[1]), 600), q = at(json2satrec(o), 600);
  return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 0.01;
});
check(six.length === 6 && ok6.length === six.length, `objects numbered 100000+ (no TLE at CelesTrak) converted and checked: ${ok6.length}/${six.length}`);

process.exit(fail ? 1 : 0);
