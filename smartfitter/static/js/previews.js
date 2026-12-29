// The small pictures beside the runs. Data come once per file; only rows that are on the screen ask for them.
import { S } from './state.js';
import { call } from './api.js';
import { rampColor } from './plotstyle.js';
import { CMAP_GRADIENT } from './plot2d.js';
import { colours, onColours } from './spring.js';

const known = new Map(), waiting = new Set(), canvases = new Map();
let asking = false;
export const previewOf = (path) => known.get(path);
export function forgetPreview(path) { known.delete(path); for (const c of canvases.values()) if (c.dataset.path === path) { c.dataset.drawn = ''; watch(c); } }

async function ask() {
  if (asking) return;
  asking = true;
  while (waiting.size) {
    const paths = [...waiting].slice(-12); paths.forEach((p) => waiting.delete(p)); // the latest asked for are what is on the screen
    try { for (const [p, pic] of Object.entries(await call('previews', { paths }, { quiet: true }))) known.set(p, pic); } catch { paths.forEach((p) => known.set(p, { kind: 'none' })); }
    for (const c of canvases.values()) if (paths.includes(c.dataset.path) && c.isConnected) draw(c);
    listeners.forEach((fn) => fn(paths));
  }
  asking = false;
}
onColours(() => { for (const c of canvases.values()) if (c.isConnected) draw(c); });
const listeners = new Set();
export const onPreviews = (fn) => listeners.add(fn);
export function wantPreview(path) { if (!known.has(path)) { waiting.add(path); ask(); } return known.get(path); }

const seen = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { seen.unobserve(e.target); if (wantPreview(e.target.dataset.path)) draw(e.target); } }), { rootMargin: '200px' });
const watch = (c) => seen?.observe(c);

const ramps = new Map();
export function ramp(name) {
  if (!ramps.has(name)) ramps.set(name, Array.from({ length: 256 }, (_, i) => { const n = parseInt(rampColor(CMAP_GRADIENT[name] || CMAP_GRADIENT.viridis, i / 255).slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }));
  return ramps.get(name);
}
// Where a map is cut to fill its frame, the part with the brightest cells stays: 0 its start, 1 its end, 0.5 the middle.
export function brightPart(sums, share) {
  const n = sums.length, w = Math.max(1, Math.round(n * share)); if (w >= n) return 0.5;
  const total = (i) => sums.slice(i, i + w).reduce((a, b) => a + b, 0), mid = Math.floor((n - w) / 2);
  let best = mid; for (let i = 0; i <= n - w; i++) if (total(i) > total(best) * 1.02 || (total(i) >= total(best) && Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  if (total(best) < 1.15 * total(mid)) return 0.5; // no part stands out
  let last = best; while (last < n - w && total(last + 1) > 0.98 * total(best)) last++; // the spot in the middle of what fits
  return (best + last) / 2 / (n - w);
}
// Axes swapped like the map itself is shown; cells keep the shape of the scan.
export function drawMap(g, pic, w, h, { swap = S.settings.swap_2d_axes !== false, cmap = S.settings.colormap || 'viridis', fill = false } = {}) {
  const bytes = pic.bytes ||= Uint8Array.from(atob(pic.cells), (c) => c.charCodeAt(0)), R = ramp(cmap);
  const nx = swap ? pic.rows : pic.cols, ny = swap ? pic.cols : pic.rows, at = (i, j) => bytes[swap ? i * pic.cols + j : j * pic.cols + i];
  const img = new ImageData(nx, ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const c = R[at(i, j)], o = 4 * ((ny - 1 - j) * nx + i); img.data.set([c[0], c[1], c[2], 255], o); }
  const small = document.createElement('canvas'); small.width = nx; small.height = ny; small.getContext('2d').putImageData(img, 0, 0);
  const [sx, sy] = swap ? [pic.span[1], pic.span[0]] : pic.span, k = (fill ? Math.max : Math.min)(w / sx, h / sy) || 1, dw = sx * k, dh = sy * k;
  let left = (w - dw) / 2, top = (h - dh) / 2;
  if (fill && Math.max(dw / w, dh / h) > 1.05) {
    const wide = dw > w * 1.01, sums = Array(wide ? nx : ny).fill(0);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) sums[wide ? i : ny - 1 - j] += at(i, j) ** 2;
    const part = brightPart(sums, wide ? w / dw : h / dh); if (wide) left = (w - dw) * part; else top = (h - dh) * part;
  }
  g.imageSmoothingEnabled = false; g.drawImage(small, left, top, dw, dh);
  return { left, top, k };
}
function draw(c) {
  const pic = known.get(c.dataset.path), w = +c.dataset.w, h = +c.dataset.h, q = Math.max(1, devicePixelRatio), C = colours(), f = S.files[c.dataset.path];
  if (!pic) return;
  const fit = f?.fit?.[f.detector]?.dense, mark = `${pic.kind}|${C.d1}${C.fit}|${fit ? f.fit[f.detector].r2 : ''}|${q}`;
  if (c.dataset.drawn === mark) return;
  c.dataset.drawn = mark; c.width = w * q; c.height = h * q;
  c.classList.toggle('nothing', pic.kind === 'none');
  if (pic.kind === 'none') return;
  const g = c.getContext('2d'); g.scale(q, q); put(g, pic, w, h, C);
  if (c.dataset.shown !== '1') { c.dataset.shown = '1'; c.animate?.([{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.25,1)' }); }
}
// The same picture on a canvas of its own, at any size; null while it is not known.
export function paint(path, w, h) {
  const pic = known.get(path); if (!pic || pic.kind === 'none') return null;
  const c = document.createElement('canvas'), q = Math.max(1, devicePixelRatio), g = c.getContext('2d'); c.width = w * q; c.height = h * q; g.scale(q, q); put(g, pic, w, h, colours(), w / 74); return c;
}
function put(g, pic, w, h, C, big = 1) {
  if (pic.kind === 'map') { drawMap(g, pic, w, h, { fill: true }); }
  else {
    const X = (v) => 5 + v / 1000 * (w - 10), Y = (v) => h - 5 - v / 1000 * (h - 10), dots = pic.kind === 'points' && pic.x.length < 60;
    g.strokeStyle = g.fillStyle = C.d1; g.lineWidth = big > 1 ? 2 : 1.3; g.lineJoin = 'round';
    if (dots) for (let i = 0; i < pic.x.length; i++) { g.beginPath(); g.arc(X(pic.x[i]), Y(pic.y[i]), big > 1 ? 3 : 1.35, 0, 7); g.fill(); }
    g.globalAlpha = dots ? 0.45 : 1; g.beginPath(); pic.x.forEach((v, i) => g.lineTo(X(v), Y(pic.y[i]))); g.stroke(); g.globalAlpha = 1;
  }
}
// One canvas per file and place; it is moved, not made again, when the list is redrawn.
export function thumb(path, w, h, place = 'lib') {
  const key = `${place}|${w}x${h}|${path}`;
  let c = canvases.get(key);
  if (!c) {
    c = document.createElement('canvas'); c.className = 'preview plots'; Object.assign(c.dataset, { path, w, h, drawn: '' }); c.style.width = `${w}px`; c.style.height = `${h}px`; c.setAttribute('aria-hidden', 'true');
    canvases.set(key, c);
    if (canvases.size > 900) canvases.delete(canvases.keys().next().value);
  }
  if (known.has(path)) draw(c); else watch(c);
  return c;
}

// The same picture at whatever size its place has: it is drawn again when the column, card or window changes.
const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => entries.forEach(({ target: c, contentRect: r }) => { const w = Math.round(r.width), h = Math.round(r.height); if (w < 12 || h < 8 || (+c.dataset.w === w && +c.dataset.h === h)) return; c.dataset.w = w; c.dataset.h = h; c.dataset.drawn = ''; if (known.has(c.dataset.path)) draw(c); }));
export function picture(path, place) {
  const key = `${place}|auto|${path}`;
  let c = canvases.get(key);
  if (!c) {
    c = document.createElement('canvas'); c.className = 'u-pic plots'; Object.assign(c.dataset, { path, w: 72, h: 46, drawn: '' }); c.setAttribute('aria-hidden', 'true'); sized?.observe(c);
    canvases.set(key, c);
    if (canvases.size > 900) canvases.delete(canvases.keys().next().value);
  }
  if (known.has(path)) draw(c); else watch(c);
  return c;
}
