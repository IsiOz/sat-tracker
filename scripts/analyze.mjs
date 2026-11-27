// Runs after fetch-data.mjs. Reads dist/sats.json and the previously deployed data, then:
//   1. detects maneuvers (new vs previous element sets) and appends them to the archive,
//   2. finds sustained close pairs over the next 24 h and tracks when each pair was first seen,
//   3. writes dist/maneuvers.json, dist/proximity.json and the Atom feed dist/feed.xml.
// The archive (ARCHIVE_DIR, the `data` branch in CI) is a public NDJSON dataset, one file per month.
import fs from 'node:fs';
import path from 'node:path';
import { detectManeuvers, findProximity } from './lib/analysis.mjs';

const ARCHIVE = process.env.ARCHIVE_DIR || 'archive';
const SITE = (process.env.SITE_URL || 'https://isioz.github.io/sat-tracker/').replace(/\/?$/, '/');
const PREV = process.env.PREV_DIR; // optional local folder with the previous sats.json / proximity.json
const DAYS = 7;
const UA = 'Sat Tracker (+https://github.com/IsiOz/sat-tracker)';

const readJson = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } };
async function previous(file) {
  if (PREV) return readJson(path.join(PREV, file), null);
  try {
    const r = await fetch(SITE + file, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60e3) });
    return r.ok ? await r.json() : null;
  } catch (e) { console.warn(`::warning::previous ${file}: ${e.message}`); return null; }
}
const month = (iso) => iso.slice(0, 7);
const appendNdjson = (dir, rows) => {
  if (!rows.length) return;
  fs.mkdirSync(path.join(ARCHIVE, dir), { recursive: true });
  const byMonth = new Map();
  for (const r of rows) { const k = month(r.detected || r.firstSeen); byMonth.set(k, (byMonth.get(k) || '') + JSON.stringify(r) + '\n'); }
  for (const [m, text] of byMonth) fs.appendFileSync(path.join(ARCHIVE, dir, `${m}.ndjson`), text);
};
const readRecent = (dir, sinceMs) => {
  const p = path.join(ARCHIVE, dir);
  if (!fs.existsSync(p)) return [];
  const out = [];
  for (const f of fs.readdirSync(p).filter((f) => f.endsWith('.ndjson')).sort().slice(-2)) {
    for (const line of fs.readFileSync(path.join(p, f), 'utf8').split('\n')) {
      if (!line) continue;
      try { const r = JSON.parse(line); if (Date.parse(r.detected || r.firstSeen) >= sinceMs) out.push(r); } catch { /* skip bad line */ }
    }
  }
  return out;
};

const now = readJson('dist/sats.json', null);
if (!now) { console.error('::error::dist/sats.json missing'); process.exit(1); }
fs.mkdirSync(ARCHIVE, { recursive: true });
const since = Date.parse(now.generated) - DAYS * 864e5;

// 1. Maneuvers
const prev = await previous('sats.json');
if (prev && prev.generated !== now.generated && Array.isArray(prev.sats)) {
  const events = detectManeuvers(prev.sats, now.sats).map((e) => ({ detected: now.generated, ...e }));
  // mega-constellation burns are thousands per day: archive them without the descriptive fields
  appendNdjson('maneuvers', events.map((e) => (e.mega ? { detected: e.detected, id: e.id, cat: e.cat, kind: e.kind, from: e.from, to: e.to, dv: e.dv, dA: e.dA, alt: e.alt, mega: true } : e)));
  console.log(`maneuvers: ${events.length} detected (${events.filter((e) => !e.mega).length} outside mega-constellations)`);
} else console.log('maneuvers: no new element sets to compare');

const seen = new Set(), recent = [];
for (const e of readRecent('maneuvers', since).reverse()) { // newest first, one entry per burn
  const k = `${e.id}|${e.to}`;
  if (!seen.has(k)) { seen.add(k); recent.push(e); }
}
const megaDaily = {};
for (const e of recent.filter((x) => x.mega)) {
  const day = e.detected.slice(0, 10);
  megaDaily[day] ??= {}; megaDaily[day][e.cat] = (megaDaily[day][e.cat] || 0) + 1;
}
const megaCut = Date.parse(now.generated) - 48 * 3.6e6;
fs.writeFileSync('dist/maneuvers.json', JSON.stringify({
  generated: now.generated, days: DAYS,
  events: recent.filter((e) => !e.mega).map(({ mega, ...e }) => e),
  megaDaily,
  // compact: [id, to, dv, dA, kind] for the last 48 h, so the details card can show a Starlink's burns
  megaRecent: recent.filter((e) => e.mega && Date.parse(e.detected) >= megaCut).map((e) => [e.id, e.to, e.dv, e.dA, e.kind]),
}));

// 2. Proximity
const t0 = performance.now();
const pairs = findProximity(now.sats, Date.parse(now.generated));
const knownPath = path.join(ARCHIVE, 'proximity', 'known.json');
const known = readJson(knownPath, {});
const fresh = [];
for (const p of pairs) {
  const k = `${p.a}-${p.b}`;
  if (!known[k]) { known[k] = { firstSeen: now.generated, nameA: p.nameA, nameB: p.nameB }; fresh.push({ firstSeen: now.generated, ...p }); }
  known[k].lastSeen = now.generated;
  known[k].minKm = Math.min(known[k].minKm ?? Infinity, p.minKm);
  p.firstSeen = known[k].firstSeen;
}
fs.mkdirSync(path.dirname(knownPath), { recursive: true });
fs.writeFileSync(knownPath, JSON.stringify(known, null, 1));
appendNdjson('proximity', fresh);
fs.writeFileSync('dist/proximity.json', JSON.stringify({ generated: now.generated, hours: 24, pairs }));
console.log(`proximity: ${pairs.length} pairs (${fresh.length} new) in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// 3. Atom feed: notable maneuvers and newly seen close pairs
const x = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const entries = [
  ...recent.filter((e) => !e.mega && !e.routine).map((e) => ({
    id: `maneuver-${e.id}-${e.to}`, updated: e.detected, link: `${SITE}s/${e.id}.html`,
    title: `${e.name}: ${e.kind}, ≈${e.dv} m/s`,
    summary: `${e.name} (NORAD ${e.id}, ${e.regime}) changed its orbit between ${e.from} and ${e.to}: semi-major axis ${e.dA > 0 ? '+' : ''}${e.dA} km, estimated delta-v ≈${e.dv} m/s. Detected from public element sets.`,
  })),
  ...Object.entries(known).filter(([, v]) => Date.parse(v.firstSeen) >= since).map(([k, v]) => ({
    id: `proximity-${k}-${v.firstSeen}`, updated: v.firstSeen, link: `${SITE}s/${k.split('-')[0]}.html`,
    title: `Close pair: ${v.nameA} and ${v.nameB}`,
    summary: `${v.nameA} and ${v.nameB} stay within ${v.minKm} km of each other for hours (candidate from public element sets, accuracy a few km). First seen ${v.firstSeen}.`,
  })),
].sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 100);
fs.writeFileSync('dist/feed.xml', `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>Sat Tracker: maneuvers and close pairs</title>
<subtitle>Orbit changes and sustained close approaches detected from public CelesTrak element sets</subtitle>
<id>${x(SITE)}feed.xml</id>
<link rel="self" href="${x(SITE)}feed.xml"/>
<link href="${x(SITE)}"/>
<updated>${x(now.generated)}</updated>
<author><name>Sat Tracker</name></author>
${entries.map((e) => `<entry><id>tag:sat-tracker,2026:${x(e.id)}</id><title>${x(e.title)}</title><updated>${x(e.updated)}</updated><link href="${x(e.link)}"/><summary>${x(e.summary)}</summary></entry>`).join('\n')}
</feed>
`);

if (!fs.existsSync(path.join(ARCHIVE, 'README.md'))) fs.copyFileSync('scripts/archive-README.md', path.join(ARCHIVE, 'README.md'));
