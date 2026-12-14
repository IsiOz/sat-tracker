// Bundles src/ into dist/app.js, copies web/ into dist/, and writes the Content-Security-Policy.
// The CSP allows the page's one inline <style> block by its SHA-256 hash, nothing else inline.
import { build } from 'esbuild';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { catnrOf } from '../src/catnr.js';

const copy = (from, to) => {
  for (const f of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, f.name), b = path.join(to, f.name);
    if (f.isDirectory()) { fs.mkdirSync(b, { recursive: true }); copy(a, b); } else fs.copyFileSync(a, b);
  }
};
fs.mkdirSync('dist', { recursive: true });
copy('web', 'dist');

export function csp(html) {
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
  return [
    "default-src 'none'",
    "script-src 'self'",
    `style-src 'self' ${styles.join(' ')}`,
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}
const SITE = (process.env.SITE_URL || 'https://isioz.github.io/sat-tracker/').replace(/\/?$/, '/');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Impressum & privacy page: built only when the operator's details are configured (repository variables).
// Required: OPERATOR_NAME, OPERATOR_ADDRESS (lines separated by ';'), OPERATOR_EMAIL.
// Optional: OPERATOR_REP (legal representative, e.g. the managing director), OPERATOR_PHONE,
// OPERATOR_REGISTER (register court and number), OPERATOR_VAT (VAT ID). Empty optional fields drop their line.
const env = (k) => (process.env[`OPERATOR_${k}`] || '').trim();
const op = Object.fromEntries(['NAME', 'ADDRESS', 'EMAIL', 'REP', 'PHONE', 'REGISTER', 'VAT'].map((k) => [k, env(k)]));
const hasLegal = Boolean(op.NAME && op.ADDRESS && op.EMAIL);
let index = fs.readFileSync('dist/index.html', 'utf8').replaceAll('__SITE__', SITE);
if (hasLegal) {
  let legal = fs.readFileSync('scripts/legal-template.html', 'utf8')
    .replace(/<!--opt:(\w+)-->([\s\S]*?)<!--\/opt:\1-->/g, (_, k, body) => (op[k] ? body : ''))
    .replaceAll('{{ADDRESS}}', op.ADDRESS.split(';').map((l) => esc(l.trim())).filter(Boolean).join('<br>'))
    .replaceAll('{{RESPONSIBLE}}', esc(op.REP || op.NAME))
    .replaceAll('{{UPDATED}}', new Date().toISOString().slice(0, 10));
  for (const k of ['NAME', 'EMAIL', 'REP', 'PHONE', 'REGISTER', 'VAT']) legal = legal.replaceAll(`{{${k}}}`, esc(op[k]));
  if (/\{\{\w+\}\}/.test(legal)) throw new Error('legal.html: unreplaced placeholder');
  fs.writeFileSync('dist/legal.html', legal.replace('__CSP__', csp(legal)));
} else {
  console.warn('::warning::OPERATOR_NAME / OPERATOR_ADDRESS / OPERATOR_EMAIL not set: no Impressum & privacy page built');
  index = index.replace(/<!--legal-->[\s\S]*?<!--\/legal-->/, '');
}
fs.writeFileSync('dist/index.html', index.replace('__CSP__', csp(index)));

// License texts of everything shipped to the browser
const lic = (title, file) => `${title}\n${'='.repeat(title.length)}\n\n${fs.readFileSync(file, 'utf8').trim()}\n`;
fs.writeFileSync('dist/THIRD_PARTY_LICENSES.txt', [
  'Sat Tracker ships the following third-party software, fonts and data. Sat Tracker itself is MIT licensed (see LICENSE in the repository).\n',
  lic('three.js (bundled in app.js)', 'node_modules/three/LICENSE'),
  lic('satellite.js (bundled in app.js)', 'node_modules/satellite.js/LICENSE.md'),
  lic('Barlow and Barlow Semi Condensed fonts (fonts/)', 'web/fonts/OFL.txt'),
  'Earth texture (earth.jpg)\n========================\n\nDrawn from Natural Earth land and country data (public domain, https://www.naturalearthdata.com) via world-atlas (ISC license, Copyright 2013-2019 Michael Bostock).\n',
  'Orbital data\n============\n\nOrbital elements and SATCAT data: CelesTrak (https://celestrak.org).\n',
].join('\n'));

// Share pages: one tiny static page per satellite, so links show a proper preview card.
// Crawlers read the Open Graph tags; people are forwarded to the app at #<NORAD id>.
if (fs.existsSync('dist/sats.json')) {
  const { sats } = JSON.parse(fs.readFileSync('dist/sats.json', 'utf8'));
  fs.rmSync('dist/s', { recursive: true, force: true }); fs.mkdirSync('dist/s');
  const urls = [SITE];
  for (const [name, l1, l2, , owner, launched] of sats) {
    const id = catnrOf(l1);
    const n = parseFloat(l2.slice(52, 63)), e = parseFloat(`0.${l2.slice(26, 33).trim()}`);
    const a = Math.cbrt(398600.4418 / ((n * 2 * Math.PI) / 86400) ** 2), alt = Math.round(a - 6378.137);
    const orbit = e > 0.25 ? 'highly elliptical orbit' : alt < 2000 ? `low Earth orbit at ${alt} km` : n > 0.98 && n < 1.02 ? 'geostationary orbit' : `orbit at ${alt.toLocaleString('en-US')} km`;
    const desc = `${name} (NORAD ${id}) live on a 3D globe: ${orbit}, one orbit every ${(1440 / n).toFixed(n > 5 ? 0 : 1)} min${launched ? `, launched ${launched}` : ''}. Passes over your location, maneuvers and close approaches.`;
    const url = `${SITE}s/${id}.html`;
    urls.push(url);
    fs.writeFileSync(`dist/s/${id}.html`, `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)} · live position · Sat Tracker</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Sat Tracker">
<meta property="og:title" content="${esc(name)} · live on Sat Tracker"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${SITE}og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0; url=../#${id}">
</head><body><p><a href="../#${id}">Track ${esc(name)} live on Sat Tracker</a></p>${hasLegal ? '<p><a href="../legal.html#impressum">Impressum</a> · <a href="../legal.html#datenschutz">Datenschutz</a></p>' : ''}</body></html>
`);
  }
  fs.writeFileSync('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`);
  fs.writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
  console.log(`${sats.length} share pages`);
}

await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', target: 'es2020', outfile: 'dist/app.js', legalComments: 'eof' });
console.log('built dist/');
