import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { twoline2satrec } from '../node_modules/satellite.js/dist/io.js';
import { gstime } from '../node_modules/satellite.js/dist/propagation.js';
import { eciToGeodetic } from '../node_modules/satellite.js/dist/transforms.js';
import { sunPos } from '../node_modules/satellite.js/dist/sun.js';
import { R, MU, jd, propagate, stateToKep, kepPos, KEPLER_GLSL } from './orbit.js';
import { observer, predictPasses, compass, sunlit, sunEci } from './passes.js';

const COLORS = ['#ffffff', '#8fb4d9', '#e07bd6', '#ff9f43', '#ff6b6b', '#ffd84d', '#5fe0a0', '#4dd2ff', '#a3a8b4'];
const SIZES = [6, 1.9, 2.4, 2.4, 2.4, 3.4, 2.6, 2.6, 2.2];
const OWNERS = { US: 'United States', PRC: 'China', CIS: 'Russia / CIS', UK: 'United Kingdom', FR: 'France', GER: 'Germany', JPN: 'Japan', IND: 'India', ESA: 'European Space Agency', EUME: 'EUMETSAT', EUTE: 'Eutelsat', SES: 'SES', ISS: 'ISS partners', GLOB: 'Globalstar', ORB: 'ORBCOMM', O3B: 'O3b (SES)', ITSO: 'Intelsat', IT: 'Italy', SPN: 'Spain', CA: 'Canada', SKOR: 'South Korea', NKOR: 'North Korea', ISRA: 'Israel', TURK: 'Türkiye', UAE: 'United Arab Emirates', SAUD: 'Saudi Arabia', BRAZ: 'Brazil', ARGN: 'Argentina', AUS: 'Australia', NZ: 'New Zealand', LUXE: 'Luxembourg', FIN: 'Finland', NOR: 'Norway', SWED: 'Sweden', DEN: 'Denmark', NETH: 'Netherlands', BEL: 'Belgium', SWTZ: 'Switzerland', POL: 'Poland', IRAN: 'Iran', ROC: 'Taiwan', SING: 'Singapore', INDO: 'Indonesia', MALA: 'Malaysia', THAI: 'Thailand', VTNM: 'Vietnam', PAKI: 'Pakistan', KAZ: 'Kazakhstan', UKR: 'Ukraine', AB: 'Arabsat', AC: 'AsiaSat', ABS: 'ABS', MEX: 'Mexico', EGYP: 'Egypt', SAFR: 'South Africa', AZER: 'Azerbaijan', GREC: 'Greece', POR: 'Portugal', CZCH: 'Czechia', HUN: 'Hungary', AUT: 'Austria', IM: 'Inmarsat', RASC: 'RascomStar', TBD: 'Unknown' };
const DEFAULT_CATS = ['Space stations', 'Starlink', 'OneWeb', 'Kuiper', 'Qianfan & Guowang', 'Navigation', 'Weather & Earth observation', 'Communications', 'Science & other'];
const MIN_EL = 10, DEG = 180 / Math.PI;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex3 = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);
const fmt = (n, d = 0) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };

// ---------- simulation clock ----------
const T0 = Date.now();
const tOf = (ms) => (ms - T0) / 1000;
const clock = { base: Date.now(), real: Date.now(), rate: 1, paused: false };
const simNow = () => clock.base + (clock.paused ? 0 : (Date.now() - clock.real) * clock.rate);
const reanchor = () => { clock.base = simNow(); clock.real = Date.now(); };
const isLive = () => !clock.paused && clock.rate === 1 && Math.abs(simNow() - Date.now()) < 3000;
function setSim(ms) { clock.base = ms; clock.real = Date.now(); resyncAll(); passesDirty = true; refreshTime(); }
function setRate(r) { reanchor(); clock.rate = r; clock.paused = false; refreshTime(); }
function togglePause() { reanchor(); clock.paused = !clock.paused; refreshTime(); }
function goLive() { clock.rate = 1; clock.paused = false; setSim(Date.now()); }

// ---------- scene ----------
const canvas = $('globe');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 600);
const controls = new OrbitControls(camera, canvas);
Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minDistance: 1.2, maxDistance: 40, rotateSpeed: 0.5, zoomSpeed: 0.8 });

const earthMat = new THREE.ShaderMaterial({
  uniforms: { map: { value: null }, sunDir: { value: new THREE.Vector3(1, 0, 0) } },
  vertexShader: `varying vec2 vUv; varying vec3 vN;
    void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D map; uniform vec3 sunDir; varying vec2 vUv; varying vec3 vN;
    void main(){ vec3 c = texture2D(map, vUv).rgb; float l = smoothstep(-0.12, 0.22, dot(normalize(vN), sunDir));
      c = c * mix(0.48, 1.3, l) + vec3(0.0, 0.012, 0.03) * l; gl_FragColor = vec4(c, 1.0); }`,
});
const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 80), earthMat);
scene.add(earth);
new THREE.TextureLoader().load('earth.jpg', (tx) => { tx.anisotropy = renderer.capabilities.getMaxAnisotropy(); earthMat.uniforms.map.value = tx; });

scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.045, 96, 48), new THREE.ShaderMaterial({
  side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  vertexShader: `varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `varying vec3 vN; void main(){ float i = pow(max(0.0, 0.72 + dot(vN, vec3(0.0, 0.0, 1.0))), 3.0); gl_FragColor = vec4(0.25, 0.55, 0.95, 1.0) * i * 0.9; }`,
})));

{
  const n = 1800, sp = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u) * 300;
    sp.set([r * Math.cos(a), u * 300, r * Math.sin(a)], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x6f7f96, size: 1.1, sizeAttenuation: false, transparent: true, opacity: 0.55, depthWrite: false })));
}

const satMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: { t: { value: 0 }, pr: { value: 1 } },
  vertexShader: `attribute vec3 Q; attribute vec4 kep; attribute float t0; attribute vec3 color; attribute float sz; attribute float vis;
    uniform float t; uniform float pr; varying vec3 vC; ${KEPLER_GLSL}
    void main(){ vC = color;
      if (vis < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
      vec3 p = kepler(position, Q, kep, t - t0);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = sz * pr; }`,
  fragmentShader: `varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
      gl_FragColor = vec4(vC, smoothstep(0.5, 0.2, d)); }`,
});
const ringShader = (size) => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, uniforms: { pr: { value: 1 }, col: { value: new THREE.Vector3(1, 1, 1) } },
  vertexShader: `uniform float pr; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = ${size.toFixed(1)} * pr; }`,
  fragmentShader: `uniform vec3 col; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.06, 0.0, abs(d - 0.36)) + smoothstep(0.14, 0.05, d);
      if (a < 0.02) discard; gl_FragColor = vec4(mix(vec3(1.0), col, step(0.2, d)), min(a, 1.0)); }`,
});
const marker = (mat, parent) => {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
  const m = new THREE.Points(g, mat); m.frustumCulled = false; m.visible = false; m.renderOrder = 3; parent.add(m); return m;
};
const line = (n, opacity) => {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity })); l.frustumCulled = false; l.visible = false; scene.add(l); return l;
};
const ringMat = ringShader(26), obsMat = ringShader(18);
obsMat.uniforms.col.value.set(...hex3('#ffd84d'));
const ring = marker(ringMat, scene), obsMark = marker(obsMat, earth);
const orbit = line(257, 0.85), nadir = line(2, 0.35), sight = line(2, 0.7);
sight.material.color.set('#ffd84d');

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  satMat.uniforms.pr.value = ringMat.uniforms.pr.value = obsMat.uniforms.pr.value = renderer.getPixelRatio();
  if (w < 760 && sel >= 0) camera.setViewOffset(w, h, 0, h * 0.22, w, h); else camera.clearViewOffset();
}
const ro = new ResizeObserver(resize); ro.observe(canvas);

// ---------- catalog state ----------
let cats = DEFAULT_CATS, sats = [], recs = [], N = 0, cursor = 0, points = null, dataGen = '';
const st = { P: null, Q: null, kep: null, t0: null };
let vis, alive;
const catOn = COLORS.map(() => true);
let sel = -1, follow = false, fly = null, obs = null, passesDirty = true;
const noradOf = (i) => sats[i].l1.slice(2, 7).trim();

function setVis(i) { vis[i] = alive[i] && catOn[sats[i].cat] ? 1 : 0; }
function prop(i, ms) {
  const r = propagate(recs[i], ms);
  const ok = !!r && stateToKep(r.position, r.velocity, st, i * 3, i * 4);
  if (ok) st.t0[i] = tOf(ms);
  if (!!alive[i] !== ok) { alive[i] = ok ? 1 : 0; setVis(i); }
  return ok ? r : null;
}
function markAll() {
  if (!points) return;
  for (const a of Object.values(points.geometry.attributes)) { a.clearUpdateRanges(); a.needsUpdate = true; }
}
function resyncAll() {
  if (!N) return;
  const ms = simNow();
  for (let i = 0; i < N; i++) if (recs[i]) prop(i, ms);
  cursor = 0; markAll();
}

function build(list, generated) {
  const keep = sel >= 0 ? noradOf(sel) : null;
  if (points) { scene.remove(points); points.geometry.dispose(); }
  sats = list; N = list.length; cursor = 0; sel = -1; dataGen = generated;
  recs = new Array(N);
  st.P = new Float32Array(N * 3); st.Q = new Float32Array(N * 3); st.kep = new Float32Array(N * 4); st.t0 = new Float32Array(N);
  vis = new Float32Array(N); alive = new Uint8Array(N);
  const col = new Float32Array(N * 3), sz = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = list[i];
    try { recs[i] = twoline2satrec(s.l1, s.l2); if (recs[i].error) recs[i] = null; } catch { recs[i] = null; }
    col.set(hex3(COLORS[s.cat]), i * 3); sz[i] = SIZES[s.cat];
  }
  const g = new THREE.BufferGeometry();
  const A = (a, k) => new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', A(st.P, 3)); g.setAttribute('Q', A(st.Q, 3)); g.setAttribute('kep', A(st.kep, 4));
  g.setAttribute('t0', A(st.t0, 1)); g.setAttribute('vis', A(vis, 1));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('sz', new THREE.BufferAttribute(sz, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  points = new THREE.Points(g, satMat); points.frustumCulled = false; points.renderOrder = 2; scene.add(points);
  resyncAll();
  renderLegend(); updateCount(); updateDataAge();
  const again = keep ? sats.findIndex((s) => s.l1.slice(2, 7).trim() === keep) : -1;
  if (again >= 0 && vis[again]) select(again, false); else closeCard();
}

function updateCount() { let n = 0; for (let i = 0; i < N; i++) n += vis[i]; $('count').textContent = fmt(n); }
function updateDataAge() {
  if (!dataGen) return;
  const d = new Date(dataGen), min = Math.round((Date.now() - d) / 6e4);
  $('snap').textContent = `Orbit data from CelesTrak, fetched ${d.toUTCString().slice(17, 22)} UTC (${min < 90 ? `${Math.max(0, min)} min` : `${fmt(min / 60, 1)} h`} ago). The page checks for new data every 10 min.`;
}

// ---------- legend ----------
function renderLegend() {
  const counts = cats.map(() => 0); sats.forEach((s, i) => { if (alive[i]) counts[s.cat]++; });
  $('legend').innerHTML = cats.map((c, k) => `<button class="lg" data-k="${k}" aria-pressed="${catOn[k]}">
    <span class="dot" style="--c:${COLORS[k]}"></span><span class="nm">${esc(c)}</span><span class="ct">${fmt(counts[k])}</span></button>`).join('');
  $('showall').hidden = catOn.every(Boolean);
}
$('legend').addEventListener('click', (e) => {
  const b = e.target.closest('.lg'); if (!b) return;
  const k = +b.dataset.k;
  if (e.altKey || e.metaKey) catOn.forEach((_, j) => (catOn[j] = j === k)); else catOn[k] = !catOn[k];
  applyFilter();
});
$('showall').addEventListener('click', () => { catOn.fill(true); applyFilter(); });
function applyFilter() {
  for (let i = 0; i < N; i++) setVis(i);
  points.geometry.attributes.vis.needsUpdate = true;
  if (sel >= 0 && !vis[sel]) closeCard();
  renderLegend(); updateCount(); overhead();
}
$('layers').addEventListener('click', () => {
  const p = $('panel'), open = p.dataset.open !== 'true';
  p.dataset.open = open; $('layers').setAttribute('aria-expanded', open);
});

// ---------- positions & picking ----------
const v3 = [0, 0, 0];
const posAt = (i, t) => kepPos(st, i, t - st.t0[i], v3);
const M4 = new THREE.Matrix4();
function occluded(X, Y, Z) {
  const C = camera.position, dx = X - C.x, dy = Y - C.y, dz = Z - C.z;
  const a = dx * dx + dy * dy + dz * dz, b = 2 * (C.x * dx + C.y * dy + C.z * dz), c = C.lengthSq() - 1;
  const disc = b * b - 4 * a * c; if (disc < 0) return false;
  const s = (-b - Math.sqrt(disc)) / (2 * a); return s > 0 && s < 1;
}
function pick(cx, cy, rad) {
  if (!N) return -1;
  const rc = canvas.getBoundingClientRect(), x = cx - rc.left, y = cy - rc.top, w = rc.width, h = rc.height;
  camera.updateMatrixWorld(); M4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const e = M4.elements, t = tOf(simNow());
  let best = -1, bd = rad * rad;
  for (let i = 0; i < N; i++) {
    if (!vis[i]) continue;
    const [X, Y, Z] = posAt(i, t);
    const cw = e[3] * X + e[7] * Y + e[11] * Z + e[15]; if (cw <= 0) continue;
    const sx = ((e[0] * X + e[4] * Y + e[8] * Z + e[12]) / cw * 0.5 + 0.5) * w;
    const sy = (0.5 - (e[1] * X + e[5] * Y + e[9] * Z + e[13]) / cw * 0.5) * h;
    const dd = (sx - x) * (sx - x) + (sy - y) * (sy - y);
    if (dd < bd && !occluded(X, Y, Z)) { bd = dd; best = i; }
  }
  return best;
}
let down = null, hoverQ = null;
canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]); down = null;
  if (moved > 6) return;
  const i = pick(e.clientX, e.clientY, e.pointerType === 'mouse' ? 12 : 24);
  if (i >= 0) select(i, false); else closeCard();
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || e.buttons) { $('tip').hidden = true; return; }
  if (hoverQ) return;
  hoverQ = requestAnimationFrame(() => {
    hoverQ = null;
    const i = pick(e.clientX, e.clientY, 10), tip = $('tip');
    canvas.style.cursor = i >= 0 ? 'pointer' : '';
    if (i < 0) { tip.hidden = true; return; }
    tip.innerHTML = `<span class="dot" style="--c:${COLORS[sats[i].cat]}"></span>${esc(sats[i].name)}`;
    tip.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 12}px)`; tip.hidden = false;
  });
});
canvas.addEventListener('pointerleave', () => { $('tip').hidden = true; });

// ---------- selection & details ----------
function select(i, flyTo) {
  sel = i; follow = false; syncFollow(); passesDirty = true;
  const c = COLORS[sats[i].cat];
  orbit.material.color.set(c); nadir.material.color.set(c); ringMat.uniforms.col.value.set(...hex3(c));
  drawOrbit(); ring.visible = orbit.visible = nadir.visible = true;
  $('card').hidden = false; $('card').style.setProperty('--c', c); resize();
  fillCard(true); renderPasses();
  if (flyTo) {
    const t = tOf(simNow()), [X, Y, Z] = posAt(i, t), r = Math.hypot(X, Y, Z), o = i * 3;
    const d = Math.max(camera.position.length(), r + 1.6), pos = new THREE.Vector3(X, Y, Z);
    const nrm = new THREE.Vector3(st.P[o], st.P[o + 1], st.P[o + 2]).cross(new THREE.Vector3(st.Q[o], st.Q[o + 1], st.Q[o + 2]));
    startFly(pos.normalize().addScaledVector(nrm, 0.75).setLength(d));
  }
}
function closeCard() {
  sel = -1; follow = false; syncFollow();
  $('card').hidden = true; ring.visible = orbit.visible = nadir.visible = sight.visible = false; resize();
}
$('close').addEventListener('click', closeCard);
$('follow').addEventListener('click', () => { follow = !follow; syncFollow(); });
function syncFollow() { $('follow').setAttribute('aria-pressed', follow); $('follow').textContent = follow ? 'Following' : 'Follow'; controls.enableRotate = !follow; }
let orbitReal = 0, orbitSim = 0;
function drawOrbit() {
  const s = recs[sel]; if (!s) return;
  const ms = simNow(), per = (2 * Math.PI / s.no) * 60e3, a = orbit.geometry.attributes.position.array;
  let last = null;
  for (let k = 0; k <= 256; k++) {
    const r = propagate(s, ms + (per * k) / 256);
    if (r) last = [r.position.x / R, r.position.z / R, -r.position.y / R];
    if (last) a.set(last, k * 3);
  }
  orbit.geometry.attributes.position.needsUpdate = true; orbitReal = Date.now(); orbitSim = ms;
}
function startFly(to) {
  if (reduce) { camera.position.copy(to); return; }
  fly = { from: camera.position.clone(), to, t: performance.now() };
}

const cospar = (l1) => { const y = +l1.slice(9, 11), n = l1.slice(11, 14), p = l1.slice(14, 17).trim(); return isNaN(y) || !n.trim() ? '—' : `${y < 57 ? 2000 + y : 1900 + y}-${n}${p}`; };
function orbitClass(apo, peri, e, perMin) {
  if (e > 0.25) return 'HEO, highly elliptical';
  if (perMin > 1400 && perMin < 1480) return 'GEO, geosynchronous';
  const mean = (apo + peri) / 2;
  return mean < 2000 ? 'LEO, low Earth orbit' : mean < 35000 ? 'MEO, medium Earth orbit' : 'High orbit';
}
const ago = (ms) => { const h = (Date.now() - ms) / 3.6e6; return h < 0 ? 'newer than now' : h < 48 ? `${fmt(h, h < 10 ? 1 : 0)} h old` : `${fmt(h / 24, 1)} days old`; };
function fillCard(full) {
  const s = sats[sel], rec = recs[sel]; if (!rec) return;
  const ms = simNow(), r = propagate(rec, ms);
  if (!r) return;
  const g = eciToGeodetic(r.position, gstime(new Date(ms)));
  const lat = g.latitude * DEG, lon = ((g.longitude * DEG + 540) % 360) - 180;
  $('alt').textContent = fmt(g.height);
  $('spd').textContent = fmt(Math.hypot(r.velocity.x, r.velocity.y, r.velocity.z) * 3600);
  $('lat').textContent = `${fmt(Math.abs(lat), 2)}° ${lat >= 0 ? 'N' : 'S'}`;
  $('lon').textContent = `${fmt(Math.abs(lon), 2)}° ${lon >= 0 ? 'E' : 'W'}`;
  $('light').textContent = sunlit(r.position, sunEci(ms)) ? 'In sunlight' : 'In Earth’s shadow';
  if (!full) return;
  const n = rec.no / 60, a = Math.cbrt(MU / (n * n)), e = rec.ecco, per = (2 * Math.PI) / rec.no;
  const apo = a * (1 + e) - R, peri = a * (1 - e) - R, epochMs = (rec.jdsatepoch - 2440587.5) * 86400000;
  $('nm').textContent = s.name;
  $('cat').textContent = cats[s.cat];
  $('ids').textContent = `NORAD ${noradOf(sel)} · COSPAR ${cospar(s.l1)}`;
  const rows = [
    ['Orbit', orbitClass(apo, peri, e, per)],
    ['Inclination', `${fmt(rec.inclo * DEG, 2)}°`],
    ['Period', per < 120 ? `${fmt(per, 1)} min` : `${fmt(per / 60, 2)} h`],
    ['Apogee', `${fmt(apo)} km`], ['Perigee', `${fmt(peri)} km`],
    ['Eccentricity', fmt(e, 5)],
    ['Owner', s.own ? OWNERS[s.own] || s.own : '—'],
    ['Launched', s.ld || '—'],
    ['Elements', ago(epochMs)],
  ];
  $('facts').innerHTML = rows.map(([k, val]) => `<div><dt>${k}</dt><dd>${esc(val)}</dd></div>`).join('');
  $('stale').hidden = !(Math.abs(ms - epochMs) / 864e5 > 3 && per < 200);
}

// ---------- passes over the observer ----------
let passes = null, passFor = -1, passFrom = 0;
const localTime = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
function dayLabel(ms) {
  const d = new Date(ms), now = new Date(simNow());
  const k = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  return k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
function renderPasses() {
  const box = $('passes');
  if (sel < 0) return;
  if (!obs) { box.innerHTML = '<p class="muted">Set your location in the panel to see when this satellite passes over you.</p>'; return; }
  if (passesDirty || passFor !== sel) {
    passesDirty = false; passFor = sel; passFrom = simNow();
    box.innerHTML = '<p class="muted">Calculating passes…</p>';
    const i = sel;
    setTimeout(() => {
      if (sel !== i) return;
      passes = predictPasses(recs[i], observer(obs.lat, obs.lon), passFrom, { minEl: MIN_EL });
      drawPasses();
    }, 30);
    return;
  }
  drawPasses();
}
function drawPasses() {
  const box = $('passes'), p = passes;
  if (!p) return;
  if (p.kind === 'always') { box.innerHTML = `<p class="muted">Always above your horizon, at ${fmt(p.el, 0)}° elevation. It never sets.</p>`; return; }
  if (p.kind === 'never' || !p.list.length) { box.innerHTML = `<p class="muted">No pass higher than ${MIN_EL}° over ${esc(obs.label)} in the next 3 days.</p>`; return; }
  box.innerHTML = `<ol class="plist">${p.list.map((x, k) => `<li>
      <div class="pt"><span class="pday">${x.inProgress ? 'Now' : esc(dayLabel(x.rise))}</span> <span class="num">${esc(localTime(x.rise))}</span>${x.visible ? '<span class="vis">Visible to the eye</span>' : ''}</div>
      <div class="pd num">Max ${fmt(x.maxEl, 0)}° · ${compass(x.azRise)} → ${compass(x.azSet)} · ${fmt(Math.max(1, (x.set - x.rise) / 6e4), 0)} min</div>
      <button class="watch" data-k="${k}">Watch</button></li>`).join('')}</ol>
    <p class="muted small">Local time. Rise and set at the horizon; passes below ${MIN_EL}° are left out.</p>`;
}
$('passes').addEventListener('click', (e) => {
  const b = e.target.closest('.watch'); if (!b || !passes) return;
  const x = passes.list[+b.dataset.k], keep = passes;
  clock.rate = 10; clock.paused = false; setSim(Math.max(x.rise - 60e3, Date.now() - 864e5));
  passes = keep; passesDirty = false; passFrom = simNow(); drawPasses();
  const o = obsEci(simNow());
  startFly(new THREE.Vector3(o.px, o.py, o.pz).setLength(Math.max(2.2, Math.min(camera.position.length(), 3))));
  follow = false; syncFollow();
});

// observer position and local axes in the scene's inertial frame (spherical Earth: fine for display)
function obsEci(ms) {
  const la = obs.lat / DEG, lo = obs.lon / DEG, g = gstime(new Date(ms)), c = Math.cos(g), s = Math.sin(g);
  const rot = (x, y, z) => [x * c + z * s, y, -x * s + z * c];
  const [ux, uy, uz] = rot(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo));
  const [nx, ny, nz] = rot(-Math.sin(la) * Math.cos(lo), Math.cos(la), Math.sin(la) * Math.sin(lo));
  const [ex, ey, ez] = rot(-Math.sin(lo), 0, -Math.cos(lo));
  return { px: ux, py: uy, pz: uz, ux, uy, uz, nx, ny, nz, ex, ey, ez };
}
function lookFrom(o, X, Y, Z) {
  const dx = X - o.px, dy = Y - o.py, dz = Z - o.pz, d = Math.hypot(dx, dy, dz);
  return { el: Math.asin((dx * o.ux + dy * o.uy + dz * o.uz) / d) * DEG, az: Math.atan2(dx * o.ex + dy * o.ey + dz * o.ez, dx * o.nx + dy * o.ny + dz * o.nz) * DEG };
}
function overhead() {
  if (!obs || !N) return;
  const ms = simNow(), t = tOf(ms), o = obsEci(ms), up = [];
  for (let i = 0; i < N; i++) {
    if (!vis[i]) continue;
    const [X, Y, Z] = posAt(i, t);
    if ((X - o.px) * o.ux + (Y - o.py) * o.uy + (Z - o.pz) * o.uz <= 0) continue; // below the horizon plane
    const l = lookFrom(o, X, Y, Z);
    if (l.el >= MIN_EL) up.push([i, l.el, l.az]);
  }
  up.sort((a, b) => b[1] - a[1]);
  $('ovcount').textContent = `${fmt(up.length)} satellites more than ${MIN_EL}° above your horizon`;
  $('overhead').innerHTML = up.slice(0, 6).map(([i, el, az]) => `<li><button class="rowbtn" data-i="${i}"><span class="dot" style="--c:${COLORS[sats[i].cat]}"></span>
    <span class="nm">${esc(sats[i].name)}</span><span class="ct">${fmt(el, 0)}° ${compass(az)}</span></button></li>`).join('');
}
$('overhead').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) select(+b.dataset.i, true); });

function setObs(lat, lon, label) {
  obs = { lat, lon, label };
  store.set('sr24-obs', obs);
  const la = lat / DEG, lo = lon / DEG;
  obsMark.geometry.attributes.position.array.set([Math.cos(la) * Math.cos(lo) * 1.003, Math.sin(la) * 1.003, -Math.cos(la) * Math.sin(lo) * 1.003]);
  obsMark.geometry.attributes.position.needsUpdate = true; obsMark.visible = true;
  $('lat-in').value = fmt(lat, 4).replace(/,/g, ''); $('lon-in').value = fmt(lon, 4).replace(/,/g, '');
  $('locnow').textContent = `${label}: ${fmt(Math.abs(lat), 2)}° ${lat >= 0 ? 'N' : 'S'}, ${fmt(Math.abs(lon), 2)}° ${lon >= 0 ? 'E' : 'W'}`;
  $('locset').hidden = false; $('locclear').hidden = false; $('locmsg').textContent = '';
  passesDirty = true; overhead(); if (sel >= 0) renderPasses();
}
$('geo').addEventListener('click', () => {
  if (!navigator.geolocation) { $('locmsg').textContent = 'This browser cannot share its location. Enter it below.'; return; }
  $('locmsg').textContent = 'Asking your browser…';
  navigator.geolocation.getCurrentPosition(
    (p) => setObs(p.coords.latitude, p.coords.longitude, 'Your location'),
    (err) => { $('locmsg').textContent = `Location not available (${err.message || 'denied'}). Enter it below.`; },
    { enableHighAccuracy: false, timeout: 15000, maximumAge: 6e5 },
  );
});
$('locform').addEventListener('submit', (e) => {
  e.preventDefault();
  const lat = parseFloat($('lat-in').value.replace(',', '.')), lon = parseFloat($('lon-in').value.replace(',', '.'));
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) { $('locmsg').textContent = 'Latitude must be −90 to 90, longitude −180 to 180.'; return; }
  setObs(lat, lon, 'Custom location');
});
$('locclear').addEventListener('click', () => {
  obs = null; store.set('sr24-obs', null); obsMark.visible = sight.visible = false;
  $('locset').hidden = true; $('locclear').hidden = true; $('overhead').innerHTML = ''; $('ovcount').textContent = '';
  if (sel >= 0) renderPasses();
});

// ---------- search ----------
const q = $('q'), res = $('res');
let hits = [];
q.addEventListener('input', () => {
  const v = q.value.trim().toLowerCase();
  if (!v) { res.hidden = true; return; }
  const num = /^\d+$/.test(v), a = [], b = [];
  for (let i = 0; i < N && a.length < 8; i++) {
    if (!alive[i]) continue;
    const nm = sats[i].name.toLowerCase(), id = noradOf(i);
    if (num ? id === v : nm.startsWith(v)) a.push(i);
    else if (b.length < 8 && (num ? id.startsWith(v) : nm.includes(v))) b.push(i);
  }
  hits = a.concat(b).slice(0, 8);
  res.innerHTML = hits.length ? hits.map((i) => `<li><button data-i="${i}"><span class="dot" style="--c:${COLORS[sats[i].cat]}"></span>
    <span class="nm">${esc(sats[i].name)}</span><span class="ct">${esc(noradOf(i))}</span></button></li>`).join('')
    : '<li class="none">No match in the tracked catalog</li>';
  res.hidden = false;
});
function choose(i) {
  if (!catOn[sats[i].cat]) { catOn[sats[i].cat] = true; applyFilter(); }
  q.value = ''; res.hidden = true; q.blur(); select(i, true);
}
res.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) choose(+b.dataset.i); });
q.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && hits.length) choose(hits[0]);
  if (e.key === 'Escape') { q.value = ''; res.hidden = true; q.blur(); }
});
addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea')) return;
  if (e.key === '/') { e.preventDefault(); q.focus(); }
  else if (e.key === 'Escape') closeCard();
  else if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); togglePause(); }
  else if (e.key === 'l' || e.key === 'L') goLive();
});

// ---------- time controls ----------
const scrub = $('scrub');
let scrubbing = false, scrubT = null;
scrub.addEventListener('input', () => {
  scrubbing = true;
  if (scrubT) return;
  scrubT = setTimeout(() => { scrubT = null; setSim(Date.now() + parseFloat(scrub.value) * 3.6e6); }, 90);
});
scrub.addEventListener('change', () => { scrubbing = false; setSim(Date.now() + parseFloat(scrub.value) * 3.6e6); });
$('live').addEventListener('click', goLive);
$('play').addEventListener('click', togglePause);
$('speeds').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setRate(+b.dataset.r); });
function offsetLabel(d) {
  const m = Math.round(Math.abs(d) / 6e4), sign = d < 0 ? '−' : '+';
  if (m < 1) return 'now';
  return m < 60 ? `${sign}${m} min` : m < 2880 ? `${sign}${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${sign}${fmt(m / 1440, 1)} days`;
}
function refreshTime() {
  const ms = simNow(), live = isLive(), d = ms - Date.now();
  $('clock').textContent = new Date(ms).toUTCString().slice(17, 25) + ' UTC';
  $('mode').textContent = live ? 'Live' : clock.paused ? 'Paused' : 'Simulated';
  document.body.classList.toggle('sim', !live);
  $('simtime').textContent = new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  $('simoff').textContent = live ? 'live' : offsetLabel(d);
  $('live').disabled = live;
  $('play').setAttribute('aria-label', clock.paused ? 'Play' : 'Pause');
  $('play').dataset.state = clock.paused ? 'paused' : 'playing';
  for (const b of $('speeds').children) b.setAttribute('aria-pressed', !clock.paused && +b.dataset.r === clock.rate);
  if (!scrubbing) scrub.value = Math.max(-24, Math.min(72, d / 3.6e6));
}

// ---------- live data ----------
async function loadData(first) {
  try {
    const r = await fetch('sats.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    if (d.generated === dataGen) return;
    cats = d.cats || DEFAULT_CATS;
    build(d.sats.map(([name, l1, l2, cat, own, ld]) => ({ name, l1, l2, cat, own, ld })), d.generated);
    $('loader').hidden = true;
    if (!first) toast(`New orbit data loaded: ${fmt(N)} objects`);
  } catch (err) {
    if (first) $('loader').textContent = `Catalog failed to load (${err.message}). Reload the page to try again.`;
  }
}
let toastT = null;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4000); }

// ---------- loop ----------
const tmp = new THREE.Vector3();
function frame() {
  requestAnimationFrame(frame);
  const ms = simNow(), date = new Date(ms), t = tOf(ms);
  earth.rotation.y = gstime(date);
  const sp = sunPos(jd(ms)).rsun;
  earthMat.uniforms.sunDir.value.set(sp.x ?? sp[0], sp.z ?? sp[2], -(sp.y ?? sp[1])).normalize();
  satMat.uniforms.t.value = t;
  if (N) {
    const first = cursor, start = performance.now(); let n = 0;
    while (n < N) { if (recs[cursor]) prop(cursor, ms); cursor = (cursor + 1) % N; n++; if ((n & 63) === 0 && performance.now() - start > 4) break; }
    const at = points.geometry.attributes;
    const mark = (s, c) => { for (const [a, k] of [[at.position, 3], [at.Q, 3], [at.kep, 4], [at.t0, 1], [at.vis, 1]]) a.addUpdateRange(s * k, c * k); };
    if (first + n <= N) mark(first, n); else { mark(first, N - first); mark(0, first + n - N); }
    at.position.needsUpdate = at.Q.needsUpdate = at.kep.needsUpdate = at.t0.needsUpdate = at.vis.needsUpdate = true;
  }
  if (sel >= 0) {
    const [X, Y, Z] = posAt(sel, t);
    ring.geometry.attributes.position.array.set([X, Y, Z]); ring.geometry.attributes.position.needsUpdate = true;
    tmp.set(X, Y, Z).setLength(1.0);
    nadir.geometry.attributes.position.array.set([X, Y, Z, tmp.x, tmp.y, tmp.z]); nadir.geometry.attributes.position.needsUpdate = true;
    if (Date.now() - orbitReal > 20000 || Math.abs(ms - orbitSim) > 6e5) drawOrbit();
    if (obs) {
      const o = obsEci(ms), up = (X - o.px) * o.ux + (Y - o.py) * o.uy + (Z - o.pz) * o.uz > 0;
      sight.visible = up;
      if (up) { sight.geometry.attributes.position.array.set([o.px * 1.003, o.py * 1.003, o.pz * 1.003, X, Y, Z]); sight.geometry.attributes.position.needsUpdate = true; }
    }
    if (follow && !fly) camera.position.lerp(tmp.set(X, Y, Z).setLength(camera.position.length()), 0.08);
  }
  if (fly) {
    const k = Math.min(1, (performance.now() - fly.t) / 1100), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    const len = fly.from.length() + (fly.to.length() - fly.from.length()) * e;
    camera.position.copy(fly.from).lerp(fly.to, e).setLength(len);
    if (k >= 1) fly = null;
  }
  controls.update();
  renderer.render(scene, camera);
}

setInterval(() => { refreshTime(); if (sel >= 0) fillCard(false); }, 250);
setInterval(() => {
  overhead();
  if (sel >= 0) {
    fillCard(true);
    const p = passes, ms = simNow();
    if (obs && p && p.kind === 'passes' && (ms < passFrom - 6e4 || ms > passFrom + 6 * 3.6e6 || (p.list[0] && ms > p.list[0].set))) { passesDirty = true; renderPasses(); }
  }
}, 1500);
setInterval(updateDataAge, 6e4);
setInterval(() => loadData(false), 10 * 6e4);

// initial view: above the saved location, else Central Europe
{
  const saved = store.get('sr24-obs');
  const lat0 = saved ? saved.lat : 38, lon0 = saved ? saved.lon : 12;
  const lat = lat0 / DEG, lon = lon0 / DEG + gstime(new Date());
  resize();
  const half = Math.min(21, Math.atan(Math.tan(21 / DEG) * camera.aspect) * DEG) / DEG;
  camera.position.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon)).multiplyScalar(Math.min(9, 1.32 / Math.sin(half)));
  if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lon)) setObs(saved.lat, saved.lon, saved.label || 'Saved location');
}
refreshTime();
frame();
loadData(true);
