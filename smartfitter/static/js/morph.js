// The plot glides from what it showed to what it shows next: points and curves run to their new places on a canvas laid
// over the plot while Plotly's own marks are hidden, then the plot takes over. Nothing here changes a figure.
import { S } from './state.js';
import { motionOff } from './layout.js';

const MOST = 6000; // drawn points beyond which the plot just changes
const DASH = { dash: [9, 5], dot: [2, 3], dashdot: [9, 4, 2, 4], longdash: [14, 6] };
let canvas = null, running = 0, ghost = null;

// Where every scatter trace is on the screen right now.
export function snapshot(el) {
  const L = el?._fullLayout, D = el?._fullData; if (!L || !D || !el.isConnected) return null;
  const out = { w: el.clientWidth, h: el.clientHeight, traces: new Map(), n: 0 };
  D.forEach((t, i) => {
    if (t.visible !== true || t.type !== 'scatter' && t.type !== 'scattergl' || !t.x?.length) return;
    const xa = L[`xaxis${(t.xaxis || 'x').slice(1)}`], ya = L[`yaxis${(t.yaxis || 'y').slice(1)}`]; if (!xa?._length || !ya?._length) return;
    const n = t.x.length, p = new Float32Array(2 * n); for (let k = 0; k < n; k++) { p[2 * k] = xa._offset + xa.d2p(t.x[k]); p[2 * k + 1] = t.y[k] == null ? NaN : ya._offset + ya.d2p(t.y[k]); }
    const lines = /lines/.test(t.mode || ''), dots = /markers/.test(t.mode || ''), base = t.meta?.key || t.name || `t${i}`; let key = base; while (out.traces.has(key)) key += '+';
    out.traces.set(key, { p, n, box: [xa._offset, ya._offset, xa._length, ya._length], fill: t.fill && t.fill !== 'none', line: lines && t.line?.width ? { c: t.line.color, w: t.line.width, d: t.line.dash } : null, dot: dots ? { c: Array.isArray(t.marker.color) ? t.marker.color[0] : t.marker.color, r: (Array.isArray(t.marker.size) ? t.marker.size[0] : t.marker.size || 6) / 2, open: /open/.test(t.marker.symbol || '') } : null, a: t.opacity ?? 1 });
    out.n += n;
  });
  return out;
}
const same = (a, b) => { if (a.traces.size !== b.traces.size) return false; for (const [k, t] of b.traces) { const o = a.traces.get(k); if (!o || o.n !== t.n) return false; for (let i = 0; i < t.p.length; i++) if (Math.abs(t.p[i] - o.p[i]) > .6) return false; } return true; };
const ease = (t) => 1 - (1 - t) ** 4;

function overlay(el) {
  canvas ??= Object.assign(document.createElement('canvas'), { className: 'glide' });
  if (canvas.parentElement !== el.parentElement) el.parentElement?.append(canvas);
  const q = devicePixelRatio, w = el.clientWidth, h = el.clientHeight; if (canvas.width !== Math.round(w * q) || canvas.height !== Math.round(h * q)) { canvas.width = Math.round(w * q); canvas.height = Math.round(h * q); }
  Object.assign(canvas.style, { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, width: `${w}px`, height: `${h}px` });
  const g = canvas.getContext('2d'); g.setTransform(q, 0, 0, q, 0, 0); g.clearRect(0, 0, w, h); return g;
}
const hide = (el, on) => el.classList.toggle('gliding', on);
function stroke(g, t, at, alpha, part = 1) {
  g.save(); g.beginPath(); g.rect(t.box[0], t.box[1], t.box[2] * part, t.box[3]); g.clip(); g.globalAlpha = alpha * t.a;
  if (t.line) { g.strokeStyle = t.line.c; g.lineWidth = t.line.w; g.lineJoin = 'round'; g.setLineDash(DASH[t.line.d] || []); g.beginPath(); let on = false; for (let k = 0; k < t.n; k++) { const [x, y] = at(k); if (!(y === y && x === x)) { on = false; continue; } on ? g.lineTo(x, y) : g.moveTo(x, y); on = true; } g.stroke(); g.setLineDash([]); }
  if (t.dot) { g.fillStyle = g.strokeStyle = t.dot.c; g.lineWidth = 1.5; for (let k = 0; k < t.n; k++) { const [x, y] = at(k); if (!(y === y)) continue; g.beginPath(); g.arc(x, y, t.dot.r, 0, 7); t.dot.open ? g.stroke() : g.fill(); } }
  g.restore();
}
export function stopGlide(el) { running++; if (canvas) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height); if (el) hide(el, false); }

// Call right after the plot was drawn, with the snapshot taken just before.
export function glide(el, from) {
  running++;
  const to = snapshot(el);
  if (!from || !to || motionOff() || from.n + to.n > MOST || from.w !== to.w || from.h !== to.h || document.hidden || same(from, to)) { stopGlide(el); return; }
  const id = running, time = S.ui.motion === 'calm' ? 200 : 430, start = performance.now(), pairs = [];
  for (const [k, t] of to.traces) if (!t.fill) {
    const o = from.traces.get(k); let old = null;
    if (o && !o.fill) { // different numbers of points: every new point starts at the same fraction along the old curve
      old = new Float32Array(2 * t.n);
      for (let i = 0; i < t.n; i++) { const f = t.n > 1 ? i / (t.n - 1) * (o.n - 1) : 0, a = Math.floor(f), b = Math.min(o.n - 1, a + 1), r = f - a; for (const c of [0, 1]) old[2 * i + c] = o.p[2 * a + c] * (1 - r) + o.p[2 * b + c] * r; if (old[2 * i + 1] !== old[2 * i + 1]) old[2 * i + 1] = t.p[2 * i + 1]; }
    }
    pairs.push([t, old]);
  }
  const gone = [...from.traces].filter(([k, t]) => !to.traces.has(k) && !t.fill).map(([, t]) => t);
  hide(el, true);
  const frame = (now) => {
    if (id !== running) return;
    const raw = Math.min(1, (now - start) / time), e = ease(raw), g = overlay(el);
    if (!el.isConnected || el.clientWidth !== to.w || el.clientHeight !== to.h) { stopGlide(el); return; }
    for (const t of gone) if (raw < .5) stroke(g, t, (k) => [t.p[2 * k], t.p[2 * k + 1]], 1 - 2 * raw);
    for (const [t, old] of pairs) old ? stroke(g, t, (k) => [old[2 * k] + (t.p[2 * k] - old[2 * k]) * e, old[2 * k + 1] + (t.p[2 * k + 1] - old[2 * k + 1]) * e], 1) : stroke(g, t, (k) => [t.p[2 * k], t.p[2 * k + 1]], 1, e); // new curves are drawn from left to right
    if (raw < 1) requestAnimationFrame(frame); else { hide(el, false); requestAnimationFrame(() => { if (id === running) { overlay(el); drawGhost(el); } }); }
  };
  frame(start);
}

// One more curve laid over the plot for as long as something is pointed at (an iteration, a run).
export function showGhost(el, curve) { ghost = curve; if (el?.isConnected && !el.classList.contains('gliding')) { overlay(el); drawGhost(el); } }
function drawGhost(el) {
  const L = el._fullLayout; if (!ghost || !L?.xaxis?._length) return;
  const { x, y, color } = ghost, xa = L.xaxis, ya = L.yaxis, g = canvas.getContext('2d'), t = { n: x.length, a: 1, box: [xa._offset, ya._offset, xa._length, ya._length], line: { c: color, w: 2 }, dot: { c: color, r: 2.6 } };
  stroke(g, t, (k) => [xa._offset + xa.d2p(x[k]), y[k] == null ? NaN : ya._offset + ya.d2p(y[k])], .95);
}

// Digits that changed roll in; the rest stands still.
export function roll(el, before) {
  const text = el.textContent; if (motionOff() || before == null || before === text || text.length > 60) return;
  el.replaceChildren(...[...text].map((c, i) => { const s = document.createElement('span'); s.textContent = c; if (c !== before[i]) { s.className = 'digit'; s.style.animationDelay = `${Math.min(i * 14, 160)}ms`; } return s; }));
}
