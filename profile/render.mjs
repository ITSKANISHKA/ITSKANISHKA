// Draws every card (light + dark) into profile/cards/ and writes README.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const cardsDir = path.join(here, 'cards');
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
const LOOP = 14; // seconds per build / hold / clear cycle

const FONT = {
  400: fs.readFileSync(path.join(root, 'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff')),
  700: fs.readFileSync(path.join(root, 'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff')),
};

const THEMES = {
  light: { card: '#F3F7FC', border: '#CFDDEE', text: '#0B1A2E', sub: '#566F8F', sq: ['#E3ECF7', '#B7D3F5', '#6FA8EE', '#1F6FEB', '#0B3D91'], lang: ['#0B3D91', '#1F6FEB', '#6FA8EE', '#B7D3F5', '#B5C4D6'] },
  dark: { card: '#0A1018', border: '#1A2A3F', text: '#EAF2FC', sub: '#8FA7C4', sq: ['#101C2E', '#0F3366', '#1558B8', '#1F6FEB', '#58A6FF'], lang: ['#58A6FF', '#1F6FEB', '#1558B8', '#0F3366', '#4A5E78'] },
};

// ---------- helpers ----------
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rd = v => Math.round(v * 10) / 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function fnv(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let a = fnv(seed); return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hash7 = s => fnv(s).toString(16).padStart(8, '0').slice(0, 7);
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => { const A = hex(a), B = hex(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
function shades7(sq) { const s = [sq[1], sq[2], sq[3], sq[4]]; return Array.from({ length: 7 }, (_, i) => { const p = (i * 3) / 6, k = Math.min(2, Math.floor(p)); return mix(s[k], s[k + 1], p - k); }); }
function wrap(str, max) { const out = []; let line = ''; for (const w of str.split(/\s+/)) { if ((line + ' ' + w).trim().length > max) { out.push(line); line = w; } else line = (line + ' ' + w).trim(); } if (line) out.push(line); return out; }
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '.' : s);
const fmtDate = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const fmtNum = n => n.toLocaleString('en-US');

// timeline: build ripples in during 0.2..3.2s, holds, clears 11.4..12.8s
const tb = (f, span = 3) => 0.2 + f * span;
const to = (f, span = 1.4) => 11.4 + f * span;

// ---------- animation registry (all cards share one absolute 14s clock, no delays) ----------
function makeAnim() {
  const map = new Map();
  const q = v => Math.round(v * 10) / 10;
  const FROM = { pop: 'opacity:0;transform:scale(.2)', fade: 'opacity:0;transform:translateY(10px)', drop: 'opacity:0;transform:translateY(-40px)', flip: 'opacity:0;transform:scaleX(0)', grow: 'opacity:0;transform:scaleY(0)', show: 'opacity:0' };
  const PEAK = { pop: 'opacity:1;transform:scale(1.18)', drop: 'opacity:1;transform:translateY(4px)' };
  const REST = { pop: 'opacity:1;transform:scale(1)', fade: 'opacity:1;transform:none', drop: 'opacity:1;transform:none', flip: 'opacity:1;transform:scaleX(1)', grow: 'opacity:1;transform:scaleY(1)', show: 'opacity:1' };
  const OUT = { pop: 'opacity:0;transform:scale(.5)', fade: 'opacity:0;transform:translateY(-6px)', drop: 'opacity:0;transform:translateY(14px)', flip: 'opacity:0;transform:scaleX(0)', grow: 'opacity:0;transform:scaleY(1)', show: 'opacity:0' };
  return {
    cls(type, on, off) {
      on = q(on); off = q(off || 0);
      const key = `${type}|${on}|${off}`;
      if (!map.has(key)) map.set(key, { id: 'a' + map.size.toString(36), type, on, off });
      return map.get(key).id;
    },
    css() {
      const p = s => Math.min(100, (s / LOOP) * 100).toFixed(2);
      let kf = '', rules = '';
      for (const { id, type, on, off } of map.values()) {
        if (type === 'flash') kf += `@keyframes ${id}{0%,${p(on)}%{opacity:0}${p(on + 0.3)}%{opacity:.75}${p(on + 0.9)}%,100%{opacity:0}}`;
        else kf += `@keyframes ${id}{0%,${p(on)}%{${FROM[type]}}${PEAK[type] ? `${p(on + 0.35)}%{${PEAK[type]}}` : ''}${p(on + 0.5)}%,${p(off)}%{${REST[type]}}${p(off + 0.35)}%,100%{${OUT[type]}}}`;
        rules += `.${id}{animation:${id} ${LOOP}s ease-out infinite both}`;
      }
      return `.t{transform-box:fill-box;transform-origin:center}.g{transform-origin:50% 0}@media (prefers-reduced-motion:no-preference){${kf}${rules}}`;
    },
  };
}

// ---------- card base ----------
class Card {
  constructor(name, w, h, theme, label) {
    Object.assign(this, { name, w, h, theme, label, th: THEMES[theme], out: [], chars: new Set('Sample data'), a: makeAnim(), bold: false });
  }
  add(s) { this.out.push(s); }
  an(type, on, off) { return `t ${this.a.cls(type, on, off)}${type === 'grow' ? ' g' : ''}`; }
  sq(x, y, s, fill, rx = 2, an = '') { this.add(`<rect x="${rd(x)}" y="${rd(y)}" width="${rd(s)}" height="${rd(s)}" rx="${rx}" fill="${fill}"${an ? ` class="${an}"` : ''}/>`); }
  rect(x, y, w, h, fill, { rx = 0, an = '', stroke = '', sw = 1 } = {}) {
    this.add(`<rect x="${rd(x)}" y="${rd(y)}" width="${rd(w)}" height="${rd(h)}" rx="${rx}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${sw}"` : ''}${an ? ` class="${an}"` : ''}/>`);
  }
  text(x, y, str, { size = 20, fill = this.th.text, weight = 400, anchor = 'start', an = '' } = {}) {
    for (const ch of String(str)) this.chars.add(ch);
    if (weight >= 700) this.bold = true;
    this.add(`<text x="${rd(x)}" y="${rd(y)}" font-size="${size}"${weight >= 700 ? ' font-weight="700"' : ''} fill="${fill}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${an ? ` class="${an}"` : ''}>${esc(str)}</text>`);
  }
  sampleLabel(x, y, anchor = 'end') { this.text(x, y, 'Sample data', { size: 13, fill: this.th.sub, anchor }); }
  async svg() {
    const chars = [...this.chars].join('') + ' ';
    let faces = '';
    for (const wt of this.bold ? [400, 700] : [400]) {
      const buf = await subsetFont(FONT[wt], chars, { targetFormat: 'woff2' });
      faces += `@font-face{font-family:JB;font-weight:${wt};src:url(data:font/woff2;base64,${buf.toString('base64')}) format('woff2')}`;
    }
    const css = `${faces}text{font-family:JB,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}${this.a.css()}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(this.label)}"><title>${esc(this.label)}</title><style>${css}</style><rect x=".5" y=".5" width="${this.w - 1}" height="${this.h - 1}" rx="14" fill="${this.th.card}" stroke="${this.th.border}"/>${this.out.join('')}</svg>`;
  }
}

// ---------- icons ----------
const iconBySlug = new Map(Object.values(simpleIcons).filter(i => i && i.slug && i.path).map(i => [i.slug, i]));
const FALLBACK = {
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10.5V16M8 7.6v.1M12 16v-5.5M12 12.8c0-1.4 1-2.3 2.4-2.3S17 11.4 17 12.8V16"/>',
  openjdk: '<path d="M5 10h11v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4v-5zM16 11h1.5a2 2 0 0 1 0 4H16M8 3v3M12 3v3"/>',
  default: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14"/>',
};
function icon(slug, x, y, size, fill) {
  const ic = iconBySlug.get(slug);
  if (ic) return `<path transform="translate(${rd(x)} ${rd(y)}) scale(${rd(size / 24)})" d="${ic.path}" fill="${fill}"/>`;
  return `<g transform="translate(${rd(x)} ${rd(y)}) scale(${rd(size / 24)})" fill="none" stroke="${fill}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${FALLBACK[slug] || FALLBACK.default}</g>`;
}

// ---------- 5x7 pixel font ----------
const GLYPH = {
  A: '01110/10001/10001/11111/10001/10001/10001', B: '11110/10001/10001/11110/10001/10001/11110', C: '01110/10001/10000/10000/10000/10001/01110',
  D: '11110/10001/10001/10001/10001/10001/11110', E: '11111/10000/10000/11110/10000/10000/11111', F: '11111/10000/10000/11110/10000/10000/10000',
  G: '01110/10001/10000/10111/10001/10001/01111', H: '10001/10001/10001/11111/10001/10001/10001', I: '01110/00100/00100/00100/00100/00100/01110',
  J: '00111/00010/00010/00010/00010/10010/01100', K: '10001/10010/10100/11000/10100/10010/10001', L: '10000/10000/10000/10000/10000/10000/11111',
  M: '10001/11011/10101/10101/10001/10001/10001', N: '10001/11001/10101/10011/10001/10001/10001', O: '01110/10001/10001/10001/10001/10001/01110',
  P: '11110/10001/10001/11110/10000/10000/10000', Q: '01110/10001/10001/10001/10101/10010/01101', R: '11110/10001/10001/11110/10100/10010/10001',
  S: '01111/10000/10000/01110/00001/00001/11110', T: '11111/00100/00100/00100/00100/00100/00100', U: '10001/10001/10001/10001/10001/10001/01110',
  V: '10001/10001/10001/10001/10001/01010/00100', W: '10001/10001/10001/10101/10101/11011/10001', X: '10001/10001/01010/00100/01010/10001/10001',
  Y: '10001/10001/01010/00100/00100/00100/00100', Z: '11111/00001/00010/00100/01000/10000/11111',
  0: '01110/10001/10011/10101/11001/10001/01110', 1: '00100/01100/00100/00100/00100/00100/01110', 2: '01110/10001/00001/00010/00100/01000/11111',
  3: '11110/00001/00001/01110/00001/00001/11110', 4: '00010/00110/01010/10010/11111/00010/00010', 5: '11111/10000/11110/00001/00001/10001/01110',
  6: '00110/01000/10000/11110/10001/10001/01110', 7: '11111/00001/00010/00100/01000/01000/01000', 8: '01110/10001/10001/01110/10001/10001/01110',
  9: '01110/10001/10001/01111/00001/00010/01100', '-': '00000/00000/00000/11111/00000/00000/00000', _: '00000/00000/00000/00000/00000/00000/11111',
  '.': '00000/00000/00000/00000/00000/01100/01100', ' ': '000/000/000/000/000/000/000',
};
function nameBitmap(name) {
  const cols = []; // each column is an array of 7 booleans
  [...name.toUpperCase()].forEach((ch, i) => {
    const rows = (GLYPH[ch] || GLYPH[' ']).split('/');
    if (i > 0) cols.push(Array(7).fill(false));
    for (let x = 0; x < rows[0].length; x++) cols.push(rows.map(r => r[x] === '1'));
  });
  return cols;
}

// ---------- face ----------
let faceCache;
function silhouette() {
  const t = [];
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    const head = ((x - 20) / 8.5) ** 2 + ((y - 15) / 10.5) ** 2 < 1;
    const body = ((x - 20) / 17) ** 2 + ((y - 41) / 14) ** 2 < 1;
    t.push(head ? clamp(0.75 + (x - 20) / 60, 0, 1) : body ? 0.45 : -1);
  }
  return t;
}
async function getFace() {
  if (faceCache) return faceCache;
  const a = cfg.avatar || {};
  const file = path.join(here, a.file || 'avatar.jpg');
  if (!fs.existsSync(file)) return (faceCache = { sample: true, t: silhouette() });
  const buf = await sharp(file).rotate().toBuffer();
  const { width: W, height: H } = await sharp(buf).metadata();
  const side = Math.floor(Math.min(W, H) / (a.zoom || 1));
  const left = Math.round(clamp((a.focusX ?? 0.5) * W - side / 2, 0, W - side));
  const top = Math.round(clamp((a.focusY ?? 0.42) * H - side / 2, 0, H - side));
  const { data } = await sharp(buf).extract({ left, top, width: side, height: side }).resize(40, 40, { fit: 'fill' }).flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const N = 40, px = i => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  const border = [];
  for (let i = 0; i < N; i++) border.push(i, (N - 1) * N + i, i * N, i * N + N - 1);
  const med = c => { const v = border.map(i => px(i)[c]).sort((p, q) => p - q); return v[v.length >> 1]; };
  const bg = [med(0), med(1), med(2)];
  const tol = a.bgTolerance ?? 42;
  const near = i => { const p = px(i); return Math.hypot(p[0] - bg[0], p[1] - bg[1], p[2] - bg[2]) < tol; };
  const isBg = new Uint8Array(N * N), queue = [];
  for (const i of new Set(border)) if (near(i)) { isBg[i] = 1; queue.push(i); }
  while (queue.length) {
    const i = queue.pop(), x = i % N, y = (i / N) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
      const j = ny * N + nx;
      if (!isBg[j] && near(j)) { isBg[j] = 1; queue.push(j); }
    }
  }
  const lum = i => { const p = px(i); return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]; };
  const fg = []; for (let i = 0; i < N * N; i++) if (!isBg[i]) fg.push(lum(i));
  fg.sort((p, q) => p - q);
  const lo = fg[Math.floor(fg.length * 0.05)] ?? 0, hi = fg[Math.floor(fg.length * 0.95)] ?? 255;
  const t = Array.from({ length: N * N }, (_, i) => (isBg[i] ? -1 : clamp((lum(i) - lo) / Math.max(1, hi - lo), 0, 1)));
  return (faceCache = { sample: false, t });
}

// ---------- data ----------
function sampleData() {
  const rand = rng('sample-' + cfg.username);
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 364); start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const days = [];
  for (let d = new Date(start), i = 0; d <= end; d.setUTCDate(d.getUTCDate() + 1), i++) {
    const wk = d.getUTCDay(), b = rand();
    let count = wk === 0 || wk === 6 ? (b < 0.6 ? 0 : Math.floor(rand() * 4)) : b < 0.25 ? 0 : Math.floor(rand() * 9);
    if (i > 190 && i < 214) count = 1 + Math.floor(rand() * 7);
    days.push({ date: d.toISOString().slice(0, 10), count, level: count === 0 ? 0 : count <= 2 ? 1 : count <= 4 ? 2 : count <= 7 ? 3 : 4 });
  }
  const total = days.reduce((s, d) => s + d.count, 0);
  return {
    sample: true,
    stats: { commits: Math.round(total * 0.8), prs: 14, issues: 6, stars: 9, repos: 12 },
    languages: [{ name: 'Python', size: 410 }, { name: 'JavaScript', size: 270 }, { name: 'TypeScript', size: 150 }, { name: 'HTML', size: 90 }, { name: 'CSS', size: 50 }, { name: 'Shell', size: 30 }],
    calendar: { total, days },
  };
}
function loadData() {
  const p = path.join(here, 'data', 'github.json');
  if (fs.existsSync(p)) { try { return { ...JSON.parse(fs.readFileSync(p, 'utf8')), sample: false }; } catch { /* fall through */ } }
  return sampleData();
}
function streaks(days) {
  let best = { len: 0, s: 0, e: -1 }, cur = 0, cs = 0;
  days.forEach((d, i) => { if (d.count > 0) { if (!cur) cs = i; cur++; if (cur > best.len) best = { len: cur, s: cs, e: i }; } else cur = 0; });
  let i = days.length - 1; if (i >= 0 && days[i].count === 0) i--;
  let c = 0; while (i >= 0 && days[i].count > 0) { c++; i--; }
  return { best, current: { len: c, s: i + 1, e: i + c } };
}

// ---------- cards ----------
async function headerCard(theme) {
  const c = new Card('header', 1280, 420, theme, `${cfg.name} GitHub profile header: a portrait and the name drawn with contribution squares`);
  const th = c.th, sh = shades7(th.sq), face = await getFace();
  const P = 8.5, S = 7.4, fx = 50, fy = 40;
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    const t = face.t[y * 40 + x];
    if (t < 0) { c.sq(fx + x * P, fy + y * P, S, th.sq[0], 1.6); continue; }
    const lvl = theme === 'light' ? Math.round((1 - t) * 6) : Math.round(t * 6);
    const f = (x + y) / 78;
    c.sq(fx + x * P, fy + y * P, S, sh[lvl], 1.6, c.an('pop', tb(f), to(f)));
  }
  if (face.sample) c.text(fx, 404, 'Sample portrait. Add profile/avatar.jpg', { size: 13, fill: th.sub });

  const COLS = 47, ROWS = 11, GP = 17, GS = 13.5, gx = 430, gy = 66;
  const bmp = nameBitmap(cfg.name.slice(0, 8)), start = Math.max(0, Math.floor((COLS - bmp.length) / 2));
  const lit = new Set();
  bmp.forEach((col, i) => col.forEach((on, row) => on && lit.add(`${start + i},${row + 2}`)));
  const rand = rng(cfg.username);
  for (let col = 0; col < COLS; col++) for (let row = 0; row < ROWS; row++) {
    const v = rand(), lvl = v < 0.45 ? 0 : v < 0.75 ? 1 : 2;
    const f = col / (COLS - 1), x = gx + col * GP, y = gy + row * GP;
    if (lvl === 0) c.sq(x, y, GS, th.sq[0], 2.5);
    else c.sq(x, y, GS, th.sq[lvl], 2.5, c.an('pop', tb(f), to(f)));
  }
  for (const key of lit) {
    const [col, row] = key.split(',').map(Number), f = col / (COLS - 1), x = gx + col * GP, y = gy + row * GP;
    c.sq(x, y, GS, theme === 'dark' ? th.sq[4] : th.sq[3], 2.5, c.an('pop', 3.4 + f * 2.4, to(f)));
    c.add(`<rect x="${rd(x)}" y="${rd(y)}" width="${GS}" height="${GS}" rx="2.5" fill="#ffffff" opacity="0" class="${c.an('flash', 6.3 + f * 2)}"/>`);
  }
  const ry = gy + ROWS * GP + 44;
  wrap(cfg.role, 50).forEach((ln, i) => c.text(gx, ry + i * 32, ln, { size: 24, weight: 700, an: c.an('fade', 3.8, 11.8) }));
  c.text(gx, ry + wrap(cfg.role, 50).length * 32 + 4, `// ${cfg.location}`, { size: 18, fill: th.sub, an: c.an('fade', 4.2, 12) });
  return c;
}

function aboutCard(theme) {
  const items = cfg.about, n = items.length, rowH = 64, y0 = 112, h = y0 + (n - 1) * rowH + 54;
  const c = new Card('about', 1280, h, theme, 'About me as a git log graph'), th = c.th;
  [th.sq[3], th.sq[2], th.sq[1]].forEach((col, i) => c.add(`<circle cx="${48 + i * 24}" cy="34" r="7" fill="${col}"/>`));
  c.text(124, 40, `~/${cfg.username} $ git log --graph`, { size: 18, fill: th.sub });
  c.add(`<rect x="0" y="64" width="1280" height="1" fill="${th.border}"/>`);
  c.rect(68.5, 80, 3, y0 - 80, th.sq[2], { an: c.an('grow', 0.3, 11.8) });
  items.forEach((it, i) => {
    const cy = y0 + i * rowH, f = n > 1 ? i / (n - 1) : 0, on = 0.6 + i * 0.9, off = 11.6 + f * 0.6;
    if (i < n - 1) c.rect(68.5, cy, 3, rowH, th.sq[2], { an: c.an('grow', on + 0.3, off) });
    c.add(`<circle cx="70" cy="${cy}" r="9" fill="${i === 0 ? th.sq[3] : th.card}" stroke="${th.sq[3]}" stroke-width="3" class="${c.an('pop', on, off)}"/>`);
    const an = c.an('fade', on + 0.1, off);
    c.text(110, cy + 7, hash7(it.message), { size: 20, fill: th.sq[3], an });
    let mx = 262;
    if (i === 0) { c.text(262, cy + 7, '(HEAD -> main)', { size: 20, weight: 700, fill: th.sq[3], an }); mx = 262 + 15 * 12; }
    c.text(mx, cy + 7, trunc(it.message, Math.floor((1060 - mx) / 12)), { size: 20, an });
    c.text(1240, cy + 6, it.date, { size: 17, fill: th.sub, anchor: 'end', an });
  });
  return c;
}

function stackCard(theme) {
  const items = cfg.stack, cols = 8, tw = 134, tH = 128, gap = 16, rows = Math.ceil(items.length / cols);
  const c = new Card('stack', 1280, 100 + rows * (tH + gap), theme, 'Tech stack'), th = c.th;
  c.text(48, 56, 'stack', { size: 26, weight: 700 });
  c.text(1232, 56, `${items.length} tools`, { size: 18, fill: th.sub, anchor: 'end' });
  items.forEach((it, i) => {
    const x = 48 + (i % cols) * (tw + gap), y = 84 + Math.floor(i / cols) * (tH + gap), f = i / Math.max(1, items.length - 1);
    c.add(`<g class="${c.an('flip', tb(f, 3.2), to(f))}">`);
    c.rect(x, y, tw, tH, th.sq[0], { rx: 10, stroke: th.border });
    c.add(icon(it.slug, x + tw / 2 - 24, y + 22, 48, th.sq[3]));
    c.text(x + tw / 2, y + tH - 20, it.name, { size: 17, anchor: 'middle' });
    c.add('</g>');
  });
  return c;
}

function statsCard(theme, data) {
  const c = new Card('stats', 630, 420, theme, 'GitHub stats as towers of blocks'), th = c.th, s = data.stats;
  c.text(36, 52, 'stats', { size: 26, weight: 700 });
  c.text(594, 52, 'log scale', { size: 14, fill: th.sub, anchor: 'end' });
  const cols = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  const base = 340;
  cols.forEach(([label, v], i) => {
    const cx = 91 + i * 112, n = v <= 0 ? 0 : Math.min(10, 1 + Math.floor(Math.log2(v))), f = i / 4;
    for (let j = 0; j < n; j++) {
      const color = th.sq[1 + Math.min(3, Math.floor((j * 4) / 10))];
      c.rect(cx - 32, base - (j + 1) * 22 + 4, 64, 18, color, { rx: 3, an: c.an('drop', 0.3 + i * 0.25 + j * 0.07, to(f)) });
    }
    c.text(cx, base - n * 22 - 8, fmtNum(v), { size: 24, weight: 700, anchor: 'middle', an: c.an('fade', 0.5 + i * 0.25 + n * 0.07, to(f)) });
    c.text(cx, 372, label, { size: 17, fill: th.sub, anchor: 'middle' });
  });
  c.add(`<rect x="36" y="${base + 6}" width="558" height="2" fill="${th.border}"/>`);
  c.text(36, 404, 'commits = last 12 months', { size: 13, fill: th.sub });
  if (data.sample) c.sampleLabel(594, 404);
  return c;
}

function allocate(langs) {
  const total = langs.reduce((a, l) => a + l.size, 0);
  const top = langs.slice(0, 5), rest = total - top.reduce((a, l) => a + l.size, 0);
  const items = top.map(l => ({ name: l.name, size: l.size }));
  if (rest > 0) items.push({ name: 'other', size: rest });
  if (!total) return [];
  items.forEach(i => { const e = (i.size / total) * 100; i.count = Math.floor(e); i.frac = e - i.count; });
  let left = 100 - items.reduce((a, i) => a + i.count, 0);
  [...items].sort((a, b) => b.frac - a.frac).slice(0, left).forEach(i => i.count++);
  return items;
}
function languagesCard(theme, data) {
  const c = new Card('languages', 630, 420, theme, 'Most used languages as 100 squares'), th = c.th;
  c.text(36, 52, 'languages', { size: 26, weight: 700 });
  const items = allocate(data.languages), seq = [];
  items.forEach((it, k) => { for (let i = 0; i < it.count; i++) seq.push(k); });
  for (let i = 0; i < 100; i++) {
    const x = 40 + (i % 10) * 30, y = 90 + Math.floor(i / 10) * 30, k = seq[i];
    if (k === undefined) { c.sq(x, y, 26, th.sq[0], 4); continue; }
    const color = items[k].name === 'other' ? th.sq[0] : th.lang[Math.min(k, 4)];
    const f = i / 99;
    c.add(`<rect x="${x}" y="${y}" width="26" height="26" rx="4" fill="${color}"${items[k].name === 'other' ? ` stroke="${th.border}"` : ''} class="${c.an('pop', 0.3 + f * 2.8, to(f))}"/>`);
  }
  items.forEach((it, k) => {
    const y = 112 + k * 46, an = c.an('fade', 1 + k * 0.4, 11.8);
    c.add(`<rect x="372" y="${y - 15}" width="20" height="20" rx="4" fill="${it.name === 'other' ? th.sq[0] : th.lang[Math.min(k, 4)]}"${it.name === 'other' ? ` stroke="${th.border}"` : ''} class="${an}"/>`);
    c.text(402, y + 1, trunc(it.name, 11), { size: 19, an });
    c.text(594, y + 1, `${it.count}%`, { size: 19, fill: th.sub, anchor: 'end', an });
  });
  c.text(36, 404, '1 square = 1% of my code', { size: 13, fill: th.sub });
  if (data.sample) c.sampleLabel(594, 404);
  return c;
}

function streakCard(theme, data) {
  const c = new Card('streak', 1280, 330, theme, 'Contribution graph with the longest streak lighting up'), th = c.th;
  const days = data.calendar.days, { best, current } = streaks(days);
  c.text(40, 52, 'contributions', { size: 26, weight: 700 });
  const x0 = 40, y0 = 104, pitch = 17, size = 13.6;
  const first = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const pos = days.map((d, i) => { const idx = i + first; return { col: Math.floor(idx / 7), row: idx % 7 }; });
  const lastCol = pos[pos.length - 1].col;
  let lastMonth = -1;
  days.forEach((d, i) => {
    const { col, row } = pos[i], m = new Date(d.date + 'T00:00:00Z').getUTCMonth();
    if (row === 0 && m !== lastMonth && col < lastCol - 1) { lastMonth = m; c.text(x0 + col * pitch, 90, new Date(d.date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 13, fill: th.sub }); }
    const f = col / Math.max(1, lastCol), x = x0 + col * pitch, y = y0 + row * pitch;
    if (d.level === 0) c.sq(x, y, size, th.sq[0], 2.5);
    else c.sq(x, y, size, th.sq[d.level], 2.5, c.an('pop', tb(f), to(f)));
  });
  if (best.len > 0) {
    const step = Math.min(0.12, 4 / best.len);
    for (let k = 0; k < best.len; k++) {
      const { col, row } = pos[best.s + k];
      c.add(`<rect x="${rd(x0 + col * pitch)}" y="${rd(y0 + row * pitch)}" width="${size}" height="${size}" rx="2.5" fill="${th.sq[4]}" stroke="${th.text}" stroke-width="1.5" class="${c.an('show', 3.8 + k * step, 11.6 + (k / best.len) * 0.8)}"/>`);
    }
  }
  c.text(x0, 262, 'less', { size: 13, fill: th.sub });
  for (let i = 0; i < 5; i++) c.sq(x0 + 44 + i * 19, 250, 13.6, th.sq[i], 2.5);
  c.text(x0 + 44 + 5 * 19 + 6, 262, 'more', { size: 13, fill: th.sub });
  c.text(x0 + 440, 262, 'highlighted = longest streak', { size: 13, fill: th.sub });
  const range = s => (s.len ? `${fmtDate(days[s.s].date)} - ${fmtDate(days[s.e].date)}` : 'no streak yet');
  const px = 1000;
  [['contributions this year', fmtNum(data.calendar.total), 'last 12 months'], ['current streak', `${current.len} days`, range(current)], ['longest streak', `${best.len} days`, range(best)]].forEach(([label, big, sub], i) => {
    const y = 78 + i * 76, an = c.an('fade', 1 + i * 0.4, 11.8);
    c.text(px, y + 24, big, { size: 34, weight: 700, fill: th.sq[3], an });
    c.text(px, y + 46, label, { size: 15, an });
    c.text(px, y + 64, sub, { size: 12, fill: th.sub, an });
  });
  if (data.sample) c.sampleLabel(40, 312, 'start');
  return c;
}

function projectsTitleCard(theme) {
  const c = new Card('projects-title', 1280, 110, theme, 'Projects'), th = c.th, rand = rng('projects');
  c.text(40, 54, '$ ls ~/projects', { size: 30, weight: 700 });
  c.text(40, 86, `${cfg.projects.length} things I built. Click a card to open the repo.`, { size: 17, fill: th.sub });
  for (let col = 0; col < 18; col++) for (let row = 0; row < 4; row++) {
    const v = rand(), lvl = v < 0.35 ? 0 : v < 0.65 ? 1 : v < 0.85 ? 2 : v < 0.95 ? 3 : 4, f = col / 17;
    const x = 940 + col * 18, y = 20 + row * 18;
    if (lvl === 0) c.sq(x, y, 14.4, th.sq[0], 2.5); else c.sq(x, y, 14.4, th.sq[lvl], 2.5, c.an('pop', tb(f), to(f)));
  }
  return c;
}

function projectCard(theme, p, idx) {
  const c = new Card(`project-${idx + 1}`, 630, 210, theme, `${p.name}: ${p.description}`), th = c.th, rand = rng(p.name);
  c.text(36, 56, p.name, { size: 26, weight: 700, fill: th.sq[3], an: c.an('fade', 0.4, 11.8) });
  if (wrap(p.description, 52).length > 2) console.warn(`Description for ${p.name} is too long for 2 lines.`);
  wrap(p.description, 52).slice(0, 2).forEach((ln, i) => c.text(36, 98 + i * 26, ln, { size: 17, an: c.an('fade', 0.8 + i * 0.3, 11.9) }));
  for (let col = 0; col < 4; col++) for (let row = 0; row < 3; row++) {
    const v = rand(), lvl = v < 0.3 ? 0 : v < 0.6 ? 1 : v < 0.82 ? 2 : v < 0.94 ? 3 : 4, f = (col + row) / 5;
    const x = 540 + col * 18, y = 30 + row * 18;
    if (lvl === 0) c.sq(x, y, 14.4, th.sq[0], 2.5); else c.sq(x, y, 14.4, th.sq[lvl], 2.5, c.an('pop', tb(f, 1.5), to(f, 1)));
  }
  c.add(`<circle cx="42" cy="171" r="6" fill="${th.sq[3]}" class="${c.an('pop', 1.2, 11.8)}"/>`);
  c.text(56, 177, p.language, { size: 16, an: c.an('fade', 1.2, 11.8) });
  let x = 56 + p.language.length * 9.6 + 22;
  p.tags.forEach((tag, i) => {
    const w = tag.length * 8.6 + 22, an = c.an('fade', 1.5 + i * 0.25, 11.8);
    c.rect(x, 156, w, 28, th.sq[0], { rx: 6, stroke: th.border, an });
    c.text(x + w / 2, 175, tag, { size: 14, fill: th.sub, anchor: 'middle', an });
    x += w + 8;
  });
  return c;
}

function linkCard(theme, l, idx) {
  const c = new Card(`link-${l.label.toLowerCase()}`, 300, 92, theme, `${l.label} link button`), th = c.th, rand = rng(l.label);
  c.add(`<g class="${c.an('pop', 0.4 + idx * 0.2, 11.8)}">${icon(l.slug, 30, 26, 40, th.sq[3])}</g>`);
  c.text(86, 56, l.label, { size: 22, weight: 700, an: c.an('fade', 0.7 + idx * 0.2, 11.8) });
  for (let col = 0; col < 3; col++) for (let row = 0; row < 2; row++) {
    const v = rand(), lvl = 1 + Math.floor(v * 4), f = (col + row) / 3;
    c.sq(236 + col * 18, 30 + row * 18, 14.4, th.sq[lvl], 2.5, c.an('pop', 0.8 + f, 11.8 + f * 0.4));
  }
  return c;
}

function footerCard(theme) {
  const c = new Card('footer', 1280, 200, theme, 'git push origin main, everything up-to-date'), th = c.th;
  c.text(40, 56, '$ git push origin main', { size: 24, weight: 700, an: c.an('fade', 0.3, 11.8) });
  const N = 50;
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1);
    c.sq(40 + i * 24, 86, 20, th.sq[0], 3);
    c.sq(40 + i * 24, 86, 20, th.sq[1 + Math.min(3, Math.floor(f * 4))], 3, c.an('pop', 1.2 + i * 0.1, to(f, 0.8)));
  }
  c.text(40, 146, 'Writing objects: 100%', { size: 17, fill: th.sub, an: c.an('fade', 6.4, 11.9) });
  c.text(40, 178, 'Everything up-to-date', { size: 22, weight: 700, fill: th.sq[3], an: c.an('fade', 7.2, 11.9) });
  return c;
}

// ---------- README + preview ----------
const alts = {
  header: `${cfg.name}: portrait and name drawn with contribution squares`,
  about: 'About me, shown as a git log graph',
  stack: 'Tech stack: ' + cfg.stack.map(s => s.name).join(', '),
  stats: 'GitHub stats as towers of blocks',
  languages: 'Most used languages as 100 squares',
  streak: 'Contribution graph and longest streak',
  'projects-title': 'Projects',
  footer: 'git push origin main. Everything up-to-date.',
};
function layout(mode, base, resolve) {
  const pic = (file, alt, width, href) => {
    const src = t => resolve(`${base}/${file}-${t}.svg`);
    const body = mode === 'picture'
      ? `<picture><source media="(prefers-color-scheme: dark)" srcset="${src('dark')}"><source media="(prefers-color-scheme: light)" srcset="${src('light')}"><img src="${src('light')}" alt="${esc(alt)}" width="${width}"></picture>`
      : `<img src="${src(mode)}" alt="${esc(alt)}" width="${width}">`;
    return href ? `<a href="${esc(href)}">${body}</a>` : body;
  };
  const block = (...imgs) => `<p align="center">\n${imgs.join('\n')}\n</p>\n`;
  const projs = cfg.projects.map((p, i) => pic(`project-${i + 1}`, `${p.name}: ${p.description}`, '49%', p.url));
  const links = cfg.links.filter(l => l.url).map(l => pic(`link-${l.label.toLowerCase()}`, `${l.label} link`, '23%', l.url));
  let out = block(pic('header', alts.header, '100%')) + block(pic('about', alts.about, '100%')) + block(pic('stack', alts.stack, '100%'))
    + block(pic('stats', alts.stats, '49%'), pic('languages', alts.languages, '49%')) + block(pic('streak', alts.streak, '100%'))
    + block(pic('projects-title', alts['projects-title'], '100%'));
  for (let i = 0; i < projs.length; i += 2) out += block(...projs.slice(i, i + 2));
  if (links.length) out += block(...links);
  return out + block(pic('footer', alts.footer, '100%'));
}

// ---------- run ----------
fs.mkdirSync(cardsDir, { recursive: true });
const data = loadData();
const make = {
  header: t => headerCard(t), about: t => aboutCard(t), stack: t => stackCard(t), stats: t => statsCard(t, data), languages: t => languagesCard(t, data),
  streak: t => streakCard(t, data), 'projects-title': t => projectsTitleCard(t), footer: t => footerCard(t),
};
cfg.projects.forEach((p, i) => { make[`project-${i + 1}`] = t => projectCard(t, p, i); });
cfg.links.filter(l => l.url).forEach((l, i) => { make[`link-${l.label.toLowerCase()}`] = t => linkCard(t, l, i); });

for (const f of fs.readdirSync(cardsDir)) if (f.endsWith('.svg')) fs.unlinkSync(path.join(cardsDir, f));
let total = 0;
for (const [name, fn] of Object.entries(make)) for (const theme of ['light', 'dark']) {
  const svg = await (await fn(theme)).svg();
  fs.writeFileSync(path.join(cardsDir, `${name}-${theme}.svg`), svg);
  total += svg.length;
}
fs.writeFileSync(path.join(root, 'README.md'), `<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->\n${layout('picture', 'profile/cards', s => s)}`);

const page = (resolve) => `<!doctype html><meta charset="utf-8"><title>Profile preview</title><style>body{margin:0;font:14px system-ui}.gh{width:888px;margin:0 auto;padding:24px}.gh p{text-align:center;margin:0 0 16px}.gh img{vertical-align:middle;max-width:100%}h2{margin:0;padding:12px 24px;font-weight:600}</style>
<div style="background:#0d1117;color:#e6edf3"><h2>Dark</h2><div class="gh">${layout('dark', 'cards', resolve)}</div></div>
<div style="background:#fff;color:#1f2328"><h2>Light</h2><div class="gh">${layout('light', 'cards', resolve)}</div></div>`;
fs.writeFileSync(path.join(here, 'preview.html'), page(s => s));
const inline = process.argv.find(a => a.startsWith('--inline-out='));
if (inline) fs.writeFileSync(inline.split('=')[1], page(s => `data:image/svg+xml;base64,${fs.readFileSync(path.join(here, s)).toString('base64')}`));
console.log(`Rendered ${Object.keys(make).length * 2} cards (${Math.round(total / 1024)} KB) with ${data.sample ? 'SAMPLE' : 'real'} data.`);
