// CelesTrak GP data in OMM form (CSV with OMM keywords) -> classic TLE lines.
// Since 2026-07-11 CelesTrak publishes new objects (catalog numbers 100000+) only in the OMM formats.
// The app, the analysis and the tests all read TLE lines, so the pipeline downloads OMM and writes
// TLE lines itself, with Alpha-5 catalog fields. CelesTrak's OMM values are the TLE values as printed
// (MEAN_MOTION_DOT is ndot/2, MEAN_MOTION_DDOT is nddot/6). BSTAR and eccentricity carry more digits
// than the TLE fields; CelesTrak rounds BSTAR and truncates eccentricity, and so does this writer.
// Checked against CelesTrak's own TLE lines in tests/omm.mjs (identical, character for character).
import { alpha5 } from '../../src/catnr.js';

// RFC 4180 rows (quoted fields, doubled quotes). Fields never contain line breaks in CelesTrak data.
export function csvRows(txt) {
  const rows = [];
  for (const line of txt.replace(/^﻿/, '').split(/\r?\n/)) {
    if (!line) continue;
    const f = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ',') { f.push(cur); cur = ''; } else cur += c;
    }
    f.push(cur); rows.push(f);
  }
  return rows;
}

const REQUIRED = ['OBJECT_NAME', 'NORAD_CAT_ID', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION',
  'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'];

// OMM records as objects keyed by OMM keyword, or null if the text is not GP data in OMM CSV form.
export function ommRecords(txt) {
  const [head, ...rows] = csvRows(txt);
  if (!head) return null;
  const keys = head.map((h) => h.trim());
  if (!REQUIRED.every((k) => keys.includes(k))) return null;
  return rows.filter((r) => r.length === keys.length).map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i].trim()])));
}

const checksum = (s) => { let c = 0; for (const ch of s) c += ch === '-' ? 1 : ch >= '0' && ch <= '9' ? +ch : 0; return c % 10; };
const fixed = (v, digits, width) => {
  const x = Number(v);
  if (v === '' || !Number.isFinite(x)) return null;
  const s = x.toFixed(digits);
  return s.length > width ? null : s.padStart(width, ' ');
};
// ' .00012345': first derivative of mean motion (as printed: ndot/2), assumed leading zero.
function pointField(v) {
  const x = Number(v);
  if (!Number.isFinite(x) || Math.abs(x) >= 1) return null;
  return (x < 0 ? '-' : ' ') + Math.abs(x).toFixed(8).slice(1);
}
// ' 12345-3' = 0.12345e-3: second derivative of mean motion (nddot/6) and BSTAR.
function expField(v) {
  const x = Number(v);
  if (!Number.isFinite(x)) return null;
  if (x === 0) return ' 00000+0';
  let ex = Math.floor(Math.log10(Math.abs(x))) + 1, m = Math.round((Math.abs(x) / 10 ** ex) * 1e5);
  if (m >= 1e5) { m = 1e4; ex++; }
  if (ex < -9) return ' 00000+0';
  if (ex > 9) return null;
  return (x < 0 ? '-' : ' ') + String(m).padStart(5, '0') + (ex < 0 ? '-' : '+') + Math.abs(ex);
}
// '26348.52083333': two-digit year, then day of the year with its fraction.
function epochField(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)Z?$/.exec(iso);
  if (!m) return null;
  const y = +m[1], ms = Date.UTC(y, +m[2] - 1, +m[3], +m[4], +m[5]) + parseFloat(m[6]) * 1000;
  return String(y % 100).padStart(2, '0') + ((ms - Date.UTC(y, 0, 1)) / 864e5 + 1).toFixed(8).padStart(12, '0');
}
// '98067A  ': international designator, from OBJECT_ID '1998-067A'.
function intlDes(id) {
  const m = /^\d\d(\d\d)-(\d{3})([A-Z]{1,3})$/.exec(id || '');
  return m ? (m[1] + m[2] + m[3]).padEnd(8, ' ') : '        ';
}

// [line1, line2] for one OMM record, or null if a value does not fit the TLE format.
export function ommToTle(o) {
  const sat = alpha5(o.NORAD_CAT_ID), ecc = Number(o.ECCENTRICITY);
  const ep = epochField(o.EPOCH), nd = pointField(o.MEAN_MOTION_DOT), ndd = expField(o.MEAN_MOTION_DDOT), bs = expField(o.BSTAR);
  const inc = fixed(o.INCLINATION, 4, 8), raan = fixed(o.RA_OF_ASC_NODE, 4, 8), argp = fixed(o.ARG_OF_PERICENTER, 4, 8);
  const ma = fixed(o.MEAN_ANOMALY, 4, 8), mm = fixed(o.MEAN_MOTION, 8, 11);
  if (!sat || o.ECCENTRICITY === '' || !(ecc >= 0 && ecc < 0.99999995)) return null;
  if ([ep, nd, ndd, bs, inc, raan, argp, ma, mm].some((p) => p === null)) return null;
  const cls = (o.CLASSIFICATION_TYPE || 'U')[0];
  const eph = (o.EPHEMERIS_TYPE || '0')[0];
  const elset = String(Math.trunc(Number(o.ELEMENT_SET_NO) || 0) % 10000).padStart(4, ' ');
  const rev = String(Math.trunc(Number(o.REV_AT_EPOCH) || 0) % 100000).padStart(5, ' ');
  const l1 = `1 ${sat}${cls} ${intlDes(o.OBJECT_ID)} ${ep} ${nd} ${ndd} ${bs} ${eph} ${elset}`;
  const e7 = String(Math.floor(ecc * 1e7 + 1e-6)).padStart(7, '0'); // truncated to 7 digits, like CelesTrak
  const l2 = `2 ${sat} ${inc} ${raan} ${e7} ${argp} ${ma} ${mm}${rev}`;
  return [l1 + checksum(l1), l2 + checksum(l2)];
}
