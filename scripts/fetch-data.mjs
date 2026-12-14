// Builds dist/sats.json from CelesTrak.
// - Active catalog: downloaded on every run (the workflow runs every 2 h, CelesTrak's update rate).
// - Group lists + SATCAT (categories, owner, launch date): refreshed at most once per day.
// - GP data comes as OMM CSV: since 2026-07-11 new objects have catalog numbers of 100000+, and CelesTrak
//   publishes those only in the OMM formats, not as TLE. scripts/lib/omm.mjs writes the TLE lines that
//   the app and the analysis read (Alpha-5 catalog field for numbers 100000+).
// - Downloads are cached in .cache/celestrak (persisted by actions/cache). If CelesTrak refuses or
//   fails, the last good copy is used; with no copy at all, the currently deployed sats.json is reused.
// Usage: node scripts/fetch-data.mjs [--offline]   (--offline: process the cache only, no network)
import fs from 'node:fs';
import path from 'node:path';
import { csvRows, ommRecords, ommToTle } from './lib/omm.mjs';

const CACHE = '.cache/celestrak';
const OUT = 'dist/sats.json';
const DEPLOYED = process.env.DEPLOYED_URL || 'https://isioz.github.io/sat-tracker/sats.json';
const UA = 'Sat Tracker (+https://github.com/IsiOz/sat-tracker)';
const GP = (g) => `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(g)}&FORMAT=csv`;
const DAY = 22 * 3600e3;
const offline = process.argv.includes('--offline');

// Category order is priority: the first matching group wins.
const CATS = [
  ['Space stations', ['stations'], /^(ISS |CSS |TIANHE|WENTIAN|MENGTIAN)/],
  ['Starlink', ['starlink'], /^STARLINK/],
  ['OneWeb', ['oneweb'], /^ONEWEB/],
  ['Kuiper', ['kuiper'], /^KUIPER/],
  ['Qianfan & Guowang', ['qianfan', 'hulianwang'], /^(QIANFAN|GUOWANG|HULIANWANG|SATNET)/],
  ['Navigation', ['gnss', 'gps-ops', 'galileo', 'glo-ops', 'beidou', 'sbas', 'nnss', 'musson'], /^(NAVSTAR|GPS |BEIDOU|GSAT0|GALILEO|COSMOS 2[45]\d\d \(GLONASS)/],
  ['Weather & Earth observation', ['weather', 'goes', 'resource', 'planet', 'spire', 'sarsat', 'dmc', 'argos'], /^(NOAA|GOES|METEOSAT|METOP|FENGYUN|HIMAWARI|SENTINEL|LANDSAT|FLOCK|LEMUR)/],
  ['Communications', ['geo', 'intelsat', 'ses', 'eutelsat', 'iridium-NEXT', 'globalstar', 'orbcomm', 'other-comm', 'telesat', 'x-comm', 'tdrss', 'amateur'], /^(IRIDIUM|GLOBALSTAR|ORBCOMM|INTELSAT|SES|EUTELSAT|TDRS)/],
  ['Science & other', [], null],
];

fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const metaFile = path.join(CACHE, 'meta.json');
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
const saveMeta = () => fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));

async function get(url, validate) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60e3) });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.slice(0, 160).replace(/\s+/g, ' ')}`);
  const why = validate(body);
  if (why) throw new Error(`${why}: ${body.slice(0, 160).replace(/\s+/g, ' ')}`);
  return body;
}

// Download `url` into the cache as `file` unless the cached copy is younger than maxAge.
async function cached(file, url, maxAge, validate) {
  const p = path.join(CACHE, file), have = fs.existsSync(p);
  if (offline || (have && Date.now() - (meta[file] || 0) < maxAge)) return have;
  try {
    fs.writeFileSync(p, await get(url, validate));
    meta[file] = Date.now(); saveMeta();
    console.log(`fetched ${file}`);
    return true;
  } catch (e) {
    console.warn(`::warning::${file}: ${e.message}${have ? ' (using cached copy)' : ''}`);
    return have;
  }
}

const gpCheck = (min) => (b) => {
  const r = ommRecords(b);
  return !r ? 'not GP data in OMM CSV form' : r.length < min ? `fewer than ${min} element sets` : null;
};
const readOmm = (file) => { const p = path.join(CACHE, file); return fs.existsSync(p) ? ommRecords(fs.readFileSync(p, 'utf8')) || [] : []; };

// 1. Active catalog. Always attempted; CelesTrak answers 403 when asked twice within its 2 h update cycle.
if (!(await cached('active.csv', GP('active'), 0, gpCheck(5000)))) {
  console.warn('::warning::No active catalog available; reusing the deployed sats.json');
  try {
    const keep = await get(DEPLOYED, (b) => (b.startsWith('{') ? null : 'not JSON'));
    fs.writeFileSync(OUT, keep);
    process.exit(0);
  } catch (e) {
    console.error(`::error::No data at all: ${e.message}`);
    process.exit(1);
  }
}

// 2. Group lists and SATCAT, once a day. Failures fall back to name rules / no metadata.
const groups = [...new Set(CATS.flatMap(([, g]) => g))];
for (const g of groups) await cached(`group-${g}.csv`, GP(g), DAY, gpCheck(1));
await cached('satcat.csv', 'https://celestrak.org/pub/satcat.csv', DAY, (b) => (b.startsWith('OBJECT_NAME,') ? null : 'unexpected SATCAT format'));

// 3. Process. Catalog numbers are compared as numbers here; the app reads them from the TLE lines.
const sets = CATS.map(([, gs]) => new Set(gs.flatMap((g) => readOmm(`group-${g}.csv`).map((o) => +o.NORAD_CAT_ID))));
const catOf = (n, name) => {
  for (let k = 0; k < CATS.length - 1; k++) if (sets[k].has(n)) return k;
  for (let k = 0; k < CATS.length - 1; k++) if (CATS[k][2]?.test(name)) return k;
  return CATS.length - 1;
};

const satcat = new Map();
const scPath = path.join(CACHE, 'satcat.csv');
if (fs.existsSync(scPath)) {
  const [head, ...rows] = csvRows(fs.readFileSync(scPath, 'utf8'));
  const ix = (k) => head.indexOf(k), iId = ix('NORAD_CAT_ID'), iOwn = ix('OWNER'), iLd = ix('LAUNCH_DATE');
  for (const r of rows) satcat.set(String(+r[iId]), [r[iOwn] || '', r[iLd] || '']);
}

const counts = CATS.map(() => 0), sats = [];
let skipped = 0, sixDigit = 0;
for (const o of readOmm('active.csv')) {
  const tle = ommToTle(o);
  if (!tle) { skipped++; continue; } // a value that does not fit the TLE format (e.g. catalog number above 339999)
  const n = +o.NORAD_CAT_ID, name = o.OBJECT_NAME || String(n), c = catOf(n, name), [own, ld] = satcat.get(String(n)) || ['', ''];
  if (n >= 100000) sixDigit++;
  counts[c]++;
  sats.push([name, tle[0], tle[1], c, own, ld]);
}
if (skipped) console.warn(`::warning::${skipped} element sets do not fit the TLE format and were left out`);
const generated = new Date(meta['active.csv'] || Date.now()).toISOString();
fs.writeFileSync(OUT, JSON.stringify({ generated, source: 'CelesTrak', cats: CATS.map(([n]) => n), sats }));
console.log(`${sats.length} objects (${sixDigit} with catalog numbers 100000+), data fetched ${generated}`);
console.log(CATS.map(([n], k) => `  ${n}: ${counts[k]}`).join('\n'));
