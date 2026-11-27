// Builds dist/sats.json from CelesTrak.
// - Active catalog (TLE): downloaded on every run (the workflow runs every 2 h, CelesTrak's update rate).
// - Group lists + SATCAT (categories, owner, launch date): refreshed at most once per day.
// - Downloads are cached in .cache/celestrak (persisted by actions/cache). If CelesTrak refuses or
//   fails, the last good copy is used; with no copy at all, the currently deployed sats.json is reused.
// Usage: node scripts/fetch-data.mjs [--offline]   (--offline: process the cache only, no network)
import fs from 'node:fs';
import path from 'node:path';

const CACHE = '.cache/celestrak';
const OUT = 'dist/sats.json';
const DEPLOYED = process.env.DEPLOYED_URL || 'https://isioz.github.io/satradar24/sats.json';
const UA = 'satradar24 (+https://github.com/IsiOz/satradar24)';
const GP = (g) => `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(g)}&FORMAT=tle`;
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
  ['Weather & Earth observation', ['weather', 'noaa', 'goes', 'resource', 'planet', 'spire', 'sarsat', 'dmc', 'argos'], /^(NOAA|GOES|METEOSAT|METOP|FENGYUN|HIMAWARI|SENTINEL|LANDSAT|FLOCK|LEMUR)/],
  ['Communications', ['geo', 'intelsat', 'ses', 'eutelsat', 'iridium-NEXT', 'globalstar', 'orbcomm', 'other-comm', 'telesat', 'x-comm', 'tdrss', 'amateur'], /^(IRIDIUM|GLOBALSTAR|ORBCOMM|INTELSAT|SES|EUTELSAT|TDRS)/],
  ['Science & other', [], null],
];

fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const metaFile = path.join(CACHE, 'meta.json');
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
const saveMeta = () => fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));

function parseTle(txt) {
  const L = txt.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean), out = [];
  for (let i = 0; i < L.length; i++) {
    if (L[i].startsWith('1 ') && L[i + 1]?.startsWith('2 ') && L[i].length >= 69 && L[i + 1].length >= 69) {
      const name = i > 0 && !L[i - 1].startsWith('2 ') && !L[i - 1].startsWith('1 ') ? L[i - 1].replace(/^0 /, '').trim() : L[i].slice(2, 7).trim();
      out.push([name, L[i], L[i + 1]]); i++;
    }
  }
  return out;
}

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

const tleCheck = (min) => (b) => (parseTle(b).length >= min ? null : `fewer than ${min} element sets`);

// 1. Active catalog. Always attempted; CelesTrak answers 403 when asked twice within its 2 h update cycle.
if (!(await cached('active.tle', GP('active'), 0, tleCheck(5000)))) {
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
for (const g of groups) await cached(`group-${g}.tle`, GP(g), DAY, tleCheck(1));
await cached('satcat.csv', 'https://celestrak.org/pub/satcat.csv', DAY, (b) => (b.startsWith('OBJECT_NAME,') ? null : 'unexpected SATCAT format'));

// 3. Process.
const idOf = (l1) => l1.slice(2, 7).trim();
const sets = CATS.map(([, gs]) => {
  const s = new Set();
  for (const g of gs) {
    const p = path.join(CACHE, `group-${g}.tle`);
    if (fs.existsSync(p)) for (const [, l1] of parseTle(fs.readFileSync(p, 'utf8'))) s.add(idOf(l1));
  }
  return s;
});
const catOf = (id, name) => {
  for (let k = 0; k < CATS.length - 1; k++) if (sets[k].has(id)) return k;
  for (let k = 0; k < CATS.length - 1; k++) if (CATS[k][2]?.test(name)) return k;
  return CATS.length - 1;
};

function csvRows(txt) {
  const rows = [];
  for (const line of txt.split(/\r?\n/)) {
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
const satcat = new Map();
const scPath = path.join(CACHE, 'satcat.csv');
if (fs.existsSync(scPath)) {
  const [head, ...rows] = csvRows(fs.readFileSync(scPath, 'utf8'));
  const ix = (k) => head.indexOf(k), iId = ix('NORAD_CAT_ID'), iOwn = ix('OWNER'), iLd = ix('LAUNCH_DATE');
  for (const r of rows) satcat.set(String(+r[iId]), [r[iOwn] || '', r[iLd] || '']);
}

const active = parseTle(fs.readFileSync(path.join(CACHE, 'active.tle'), 'utf8'));
const counts = CATS.map(() => 0);
const sats = active.map(([name, l1, l2]) => {
  const id = idOf(l1), c = catOf(id, name), [own, ld] = satcat.get(String(+id)) || ['', ''];
  counts[c]++;
  return [name, l1, l2, c, own, ld];
});
const generated = new Date(meta['active.tle'] || Date.now()).toISOString();
fs.writeFileSync(OUT, JSON.stringify({ generated, source: 'CelesTrak', cats: CATS.map(([n]) => n), sats }));
console.log(`${sats.length} objects, data fetched ${generated}`);
console.log(CATS.map(([n], k) => `  ${n}: ${counts[k]}`).join('\n'));
