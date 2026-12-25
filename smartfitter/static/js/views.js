// Live pictures of the open file. Each shows what is measured or already calculated; none of them fits anything.
import { S, active, emit, currentResult, detLabel, errorBars, openFile } from './state.js';
import { h, fmt, fmtCounts, fmtTime, fmtDate, basename, toast } from './util.js';
import { Picture, run, colours, onColours } from './spring.js';
import { resultLines, friendlyAxis } from './plotstyle.js';
import { displayMap, peakCell, nearest } from './plot2d.js';
import { displayUnit, displayValue, prettyUnit } from './unitdisplay.js';
import { finiteExtent } from './numeric.js';
import { restoreFit, kindOf } from './fitting.js';
import { modelName } from './modelinfo.js';
import { ramp, wantPreview, drawMap, onPreviews } from './previews.js';

export const VIEWS = {};
const pictures = {};
let actions = {}; // given by analyze.js: runs a processing change, highlights an iteration on the plot
export const connect = (a) => { actions = a; };
export function viewHost(id) {
  if (VIEWS[id].dom) return VIEWS[id].dom(active());
  let p = pictures[id];
  if (!p) {
    p = pictures[id] = new Picture((self, g, w, height) => { const f = active(); if (f && S.view === 'analyze') VIEWS[id].paint(self, g, w, height, f); });
    const at = (e) => { const b = p.host.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    p.host.addEventListener('pointermove', (e) => { VIEWS[id].move?.(p, ...at(e), active()); run(p); });
    p.host.addEventListener('pointerleave', () => { VIEWS[id].move?.(p, -99, -99, active()); run(p); });
    p.host.addEventListener('pointerdown', (e) => { if (VIEWS[id].drag) { p.down = true; p.host.setPointerCapture(e.pointerId); VIEWS[id].drag(p, ...at(e), active()); } });
    p.host.addEventListener('pointermove', (e) => { if (p.down) VIEWS[id].drag(p, ...at(e), active()); });
    p.host.addEventListener('pointerup', () => { p.down = false; });
    p.host.addEventListener('click', (e) => VIEWS[id].click?.(p, ...at(e), active()));
  }
  return p.host;
}
export function refreshViews() { for (const p of Object.values(pictures)) if (p.host.isConnected) run(p); }
onPreviews(() => refreshViews()); onColours(() => refreshViews());

// ---- drawing helpers
const text = (g, s, x, y, align = 'left', color = colours().mut) => { g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y); };
// The first wording that fits.
const cap = (g, words, x, y, room, color) => text(g, words.find((s) => g.measureText(s).width <= room) ?? '', x, y, 'center', color);
const lin = (a, b, p, q) => (v) => p + (v - a) / ((b - a) || 1) * (q - p);
export function ticks(lo, hi, n) {
  const raw = (hi - lo) / Math.max(1, n) || 1, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw), out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : +v.toPrecision(10));
  return out;
}
// Three digits, or as many as neighbouring lines on an axis need to read differently.
const short = (v, step = 0) => { const n = Math.min(6, Math.max(3, step && v ? Math.floor(Math.log10(Math.abs(v))) - Math.floor(Math.log10(step) + 1e-9) + 2 : 3)), a = Math.abs(v); return (a >= 1e6 ? `${+(v / 1e6).toPrecision(n)}M` : a >= 1e4 ? `${+(v / 1e3).toPrecision(n)}k` : `${+(+v).toPrecision(n)}`).replace('-', '−'); };
const line = (g, ys, X, Y, color, width = 1.8) => { g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.beginPath(); let on = false; ys.forEach((v, i) => { if (!Number.isFinite(v)) { on = false; return; } on ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)); on = true; }); g.stroke(); };
// Both ends of an axis, with as many digits as it takes to tell them apart (a stage z of 10480 to 10492 µm).
const ends = (a, b) => { const digits = Math.max(4, Math.min(8, Math.ceil(Math.log10(Math.max(Math.abs(a), Math.abs(b)) / (Math.abs(b - a) || 1))) + 3)); return Math.max(Math.abs(a), Math.abs(b)) > 20 * Math.abs(b - a) ? [a, b].map((v) => fmt(v, digits).replace('-', '−')) : [short(a), short(b)]; };
const say = (g, w, height, words) => { const C = colours(); g.fillStyle = C.mut; g.textAlign = 'left'; let y = 20, row = ''; for (const word of words.split(' ')) { if (g.measureText(`${row} ${word}`).width > w - 24 && row) { g.fillText(row, 12, y); row = word; y += 17; } else row = row ? `${row} ${word}` : word; } g.fillText(row, 12, y); };
function grid(g, w, height, lo, hi, left, bottom, n = 3, top = 8) {
  const Y = lin(lo, hi, height - bottom, top), C = colours(), at = ticks(lo, hi, Math.max(1, Math.min(n, Math.floor((height - bottom - top) / 24)))), step = at.length > 1 ? at[1] - at[0] : 0;
  g.lineWidth = 1;
  for (const v of at) { g.strokeStyle = C.grid; g.beginPath(); g.moveTo(left, Y(v)); g.lineTo(w - 10, Y(v)); g.stroke(); text(g, short(v, step), left - 6, Y(v) + 4, 'right'); }
  return Y;
}
const mean = (a) => { const v = a.filter(Number.isFinite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN; };
const sdOf = (a) => { const v = a.filter(Number.isFinite), m = mean(v); return v.length > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)) : NaN; };

// The parameter that sums up a fit, and the same one of another file's fit.
const headline = (fit, info) => (fit ? resultLines(fit, info).find((l) => !l.defaultOff && l.key !== 'r2') : null);

// ---- iterations: one row each, coloured by value; beside it the fitted value or the mean of the iteration
VIEWS.iters = { name: 'Iterations', kinds: ['1d'], weight: 1.35, hint: 'Click a row to leave an iteration out',
  can: (f) => f.data[f.detector]?.iterations?.count > 1,
  rows(f) {
    const it = f.data[f.detector].iterations, own = !f.iterationFitsStale && f.iterationFits?.[f.detector], main = headline(currentResult(f), f.info), name = main?.key?.replace(/^p:/, '');
    const fits = own && name ? new Map(own.rows.map((r) => [r.iteration, r.fit?.params?.find((p) => p.name === name)])) : null, some = fits && [...fits.values()].filter(Boolean).length > 1;
    return { it, name: some ? main.label : 'mean', points: it.values.map((r, i) => { const p = some ? fits.get(i + 1) ?? fits.get(i) : null; return some ? (p ? [p.value, p.error] : [NaN, 0]) : [mean(r), sdOf(r) / Math.sqrt(r.length)]; }), whole: some ? [main.value, main.err] : null, unit: some ? main.unit : '' };
  },
  move(p, x, y, f) { const n = f?.data[f.detector]?.iterations?.count || 0, i = Math.floor((y - 4) / (p.rh || 1)), hot = x > 0 && i >= 0 && i < n ? i : null; if (hot !== p.hot) { p.hot = hot; p.host.style.cursor = hot === null ? '' : 'pointer'; actions.highlight?.(f, hot); } },
  click(p, x, y, f) {
    const it = f.data[f.detector]?.iterations; if (!it || p.hot == null) return;
    const on = new Set(it.selected); on.has(p.hot) ? on.delete(p.hot) : on.add(p.hot);
    if (!on.size) { toast('At least one iteration is needed.'); return; }
    actions.iterations(f, on.size === it.count ? null : [...on].sort((a, b) => a - b));
  },
  paint(p, g, w, H, f) {
    if (!this.can(f)) return say(g, w, H, 'This file holds no separate iterations.');
    const C = colours(), { it, points, whole, name, unit } = this.rows(f), n = it.count, rh = p.rh = (H - 26) / n, wide = Math.max(60, w * .44), R = ramp('viridis');
    const flat = it.values.flat().filter(Number.isFinite).sort((a, b) => a - b), lo = flat[Math.floor(flat.length * .02)], hi = flat[Math.floor(flat.length * .98)], m = it.values[0].length, cell = (wide - 26) / m;
    const u = displayUnit(finiteExtent(points.map((q) => Math.abs(q[0])))[1], unit || ''), k = unit ? u.scale : 1, vals = points.filter((q) => Number.isFinite(q[0]));
    const [a, b] = [Math.min(...vals.map((q) => q[0] - (q[1] || 0))), Math.max(...vals.map((q) => q[0] + (q[1] || 0)))].map((v) => v * k), pad = (b - a) * .05 || 1, X = lin(a - pad, b + pad, wide + 14, w - 12);
    for (const v of ticks(a - pad, b + pad, Math.max(2, Math.floor((w - wide) / 60)))) { g.strokeStyle = C.grid; g.beginPath(); g.moveTo(X(v), 4); g.lineTo(X(v), H - 22); g.stroke(); text(g, short(v), X(v), H - 8, 'center'); }
    if (whole) { const c = p.s('m', whole[0] * k), e = p.s('e', (whole[1] || 0) * k); g.fillStyle = C.fit; g.globalAlpha = .13; g.fillRect(X(c - e), 4, X(c + e) - X(c - e), H - 26); g.globalAlpha = 1; g.strokeStyle = C.fit; g.beginPath(); g.moveTo(X(c), 4); g.lineTo(X(c), H - 22); g.stroke(); }
    const on = new Set(it.selected), every = Math.ceil(13 / rh);
    points.forEach((q, i) => {
      const y = 4 + i * rh, alpha = p.s(`on${i}`, on.has(i) ? 1 : .14), hot = p.s(`hot${i}`, p.hot === i ? 1 : 0);
      if (hot > .02) { g.globalAlpha = hot; g.fillStyle = C.soft; g.beginPath(); g.roundRect(2, y, w - 6, rh, Math.min(5, rh / 2)); g.fill(); }
      g.globalAlpha = 1; if (i % every === 0) text(g, i + 1, 20, y + rh / 2 + 4, 'right');
      g.globalAlpha = Math.max(0, alpha);
      it.values[i].forEach((v, j) => { if (!Number.isFinite(v)) return; const c = R[Math.max(0, Math.min(255, (v - lo) / ((hi - lo) || 1) * 255 | 0))]; g.fillStyle = `rgb(${c})`; g.fillRect(26 + j * cell, y + (rh > 6 ? 1 : 0), cell + .6, rh - (rh > 6 ? 2 : 0)); });
      if (Number.isFinite(q[0])) { const v = p.s(`v${i}`, q[0] * k), e = p.s(`w${i}`, (q[1] || 0) * k), yy = y + rh / 2; g.strokeStyle = g.fillStyle = C.d1; g.lineWidth = 1.3; g.beginPath(); g.moveTo(X(v - e), yy); g.lineTo(X(v + e), yy); g.stroke(); g.beginPath(); g.arc(X(v), yy, Math.min(3.2, rh / 2.4) + hot * 1.5, 0, 7); g.fill(); }
    });
    g.globalAlpha = 1; text(g, whole ? `${name}${u.unit ? `, ${prettyUnit(u.unit)}` : ''}` : 'mean', wide - 2, H - 8, 'right');
  } };

// ---- the headline value of every open file of this type
const siblings = (f) => Object.values(S.files).filter((o) => o.info.type === f.info.type && o.info.dim === f.info.dim).map((o) => ({ o, l: headline(currentResult(o, o.info.detectors.includes(f.detector) ? f.detector : o.detector), o.info) })).filter((x) => x.l)
  .sort((a, b) => (a.o.info.started ?? a.o.info.mtime) - (b.o.info.started ?? b.o.info.mtime));
VIEWS.runs = { name: 'Across runs', kinds: ['1d', 'tt'], hint: 'The main fitted value of every open run of this type',
  can: (f) => siblings(f).length > 1,
  at(p, x) { return p.xs?.reduce((best, v, i) => (Math.abs(v - x) < Math.abs((p.xs[best] ?? 1e9) - x) ? i : best), 0); },
  move(p, x) { const i = x > 0 && p.xs?.length ? this.at(p, x) : null; if (i !== p.hot) { p.hot = i; p.host.style.cursor = i === null ? '' : 'pointer'; } },
  click(p, x, y, f) { const s = siblings(f)[this.at(p, x)]; if (s && s.o !== f) openFile(s.o.path).then(() => emit()); },
  paint(p, g, w, H, f) {
    const C = colours(), mine = headline(currentResult(f), f.info), rows = siblings(f).filter((r) => !mine || r.l.key === mine.key); p.xs = [];
    if (!rows.length) return say(g, w, H, 'Fit this run, and open others of the same type, to see their values side by side.');
    const u = displayUnit(Math.max(...rows.map((r) => Math.abs(r.l.value))), rows[0].l.unit === '-' ? '' : rows[0].l.unit), v = rows.map((r) => [r.l.value * u.scale, Number.isFinite(r.l.err) ? Math.min(r.l.err, Math.abs(r.l.value) * 3) * u.scale : 0]);
    const lo = Math.min(0, ...v.map(([a, e]) => a - e)), hi = Math.max(...v.map(([a, e]) => a + e)), Y = grid(g, w, H, lo, hi * 1.05, 46, 34), y0 = H - 34, X = (i) => (rows.length === 1 ? (w + 36) / 2 : 70 + i * (w - 104) / (rows.length - 1)), room = rows.length > 1 ? (w - 104) / (rows.length - 1) : w;
    const when = (r) => r.o.info.started ?? r.o.info.mtime, days = new Set(rows.map((r) => fmtDate(when(r)))).size > 1;
    p.xs = rows.map((_, i) => X(i));
    rows.forEach((r, i) => {
      const id = r.o.path, on = r.o === f, val = p.s(`v${id}`, v[i][0], 0), e = p.s(`e${id}`, v[i][1], 0), x = p.s(`x${id}`, X(i)), size = p.s(`r${id}`, on ? 5.5 : p.hot === i ? 5 : 3.6), c = on ? C.fit : C.d1, len = Math.abs(Y(0) - Y(e));
      g.strokeStyle = g.fillStyle = c; g.lineWidth = 1.4; g.beginPath(); g.moveTo(x, Math.max(6, Y(val) - len)); g.lineTo(x, Math.min(y0, Y(val) + len)); g.stroke(); g.beginPath(); g.arc(x, Y(val), size, 0, 7); g.fill();
      if (room > 44 || i % Math.ceil(44 / room) === 0) text(g, days ? fmtDate(when(r)) : fmtTime(when(r)).slice(0, 5), x, H - 18, 'center', on ? C.ink : C.mut);
    });
    const h2 = p.hot != null && rows[p.hot];
    text(g, h2 ? `${basename(h2.o.path).replace(/\.mat$/i, '').slice(0, Math.floor(w / 7))}` : `${rows[0].l.label}${u.unit ? `, ${prettyUnit(u.unit)}` : ''}`, w / 2 + 18, H - 3, 'center', h2 ? C.ink : C.mut);
  } };

// ---- residuals of the fit against pure noise
// With room to spare: the same distances along the scan, and the bars turned to stand beside them on the same scale.
function alongX(p, g, w, H, f, { off, xs, bin, step, count, unit }) {
  const C = colours(), side = Math.min(190, w * .27), end = w - side - 14, Y = lin(-4, 4, H - 24, 6), log = !!f.style.x?.log && xs.every((v) => v > 0), tx = (v) => (log ? Math.log10(v) : v), [lo, hi] = finiteExtent(xs.map(tx)), X = lin(lo, hi, 46, end - 6), in4 = (v) => Math.max(-4, Math.min(4, v));
  g.fillStyle = C.d1; g.globalAlpha = .07; g.fillRect(36, Y(2), end - 36, Y(-2) - Y(2)); g.globalAlpha = 1;
  for (const v of [-2, 0, 2]) { g.strokeStyle = v ? C.grid : C.mut; g.lineWidth = 1; g.beginPath(); g.moveTo(36, Y(v)); g.lineTo(end, Y(v)); g.stroke(); text(g, short(v), 30, Y(v) + 4, 'right'); }
  off.forEach((v, i) => { if (!Number.isFinite(v)) return; const y = Y(in4(p.s(`o${i}`, v, 0))); g.strokeStyle = g.fillStyle = Math.abs(v) > 2.5 ? C.note : C.d1; g.globalAlpha = .35; g.beginPath(); g.moveTo(X(tx(xs[i])), Y(0)); g.lineTo(X(tx(xs[i])), y); g.stroke(); g.globalAlpha = 1; g.beginPath(); g.arc(X(tx(xs[i])), y, off.length > 150 ? 1.8 : 2.8, 0, 7); g.fill(); });
  const ideal = (v) => count * step * Math.exp(-v * v / 2) / Math.sqrt(2 * Math.PI), top = Math.max(ideal(0), ...bin) * 1.08, B = lin(0, top, end + 12, w - 10);
  bin.forEach((c, i) => { const v = p.s(`h${i}`, c, 0), y = -4 + i * step; g.fillStyle = Math.abs(y + step / 2) > 2.5 ? C.note : C.d1; g.globalAlpha = .78; g.beginPath(); g.roundRect(B(0), Y(y + step) + 1, Math.max(0, B(v) - B(0)), Y(y) - Y(y + step) - 2, 3); g.fill(); });
  g.globalAlpha = 1; g.strokeStyle = C.mut; g.lineWidth = 1.4; g.beginPath(); for (let i = 0; i < 70; i++) { const v = -4 + i * 8 / 69; g.lineTo(B(ideal(v)), Y(v)); } g.stroke();
  const u = displayUnit(Math.max(...xs.map(Math.abs)), f.info.x_unit || ''); const [first, last] = ends(xs[0] * u.scale, xs.at(-1) * u.scale); text(g, first, 46, H - 5); text(g, `${last} ${prettyUnit(u.unit)}`, end - 6, H - 5, 'right');
  cap(g, [`distance from the fit (${unit})`, `off the fit (${unit})`], (46 + end) / 2, H - 5, end - 170); text(g, 'how many', (end + 12 + w - 10) / 2, H - 5, 'center');
}
VIEWS.resid = { name: 'Residuals', kinds: ['1d', 'tt'], hint: 'How far the points are from the fit; the line is what pure noise would give',
  paint(p, g, w, H, f) {
    const C = colours(), fit = currentResult(f), r = fit?.residuals;
    if (!r?.length) return say(g, w, H, 'Run a fit to see how its residuals are spread.');
    const bars = errorBars(f.data[f.detector], f.errorSource), fits = bars && bars.values.length === r.length && bars.values.every((e, i) => r[i] === null || e > 0), rms = Math.sqrt(mean(r.filter(Number.isFinite).map((v) => v * v)));
    // In units of the error bars, unless the points miss the curve by so much more that all of them would lie at the edge.
    const scaled = fits && r.filter((v, i) => Math.abs(v) > 4 * bars.values[i]).length < .3 * r.length;
    const off = r.map((v, i) => (Number.isFinite(v) ? v / (scaled ? bars.values[i] : rms) : NaN)), t = off.filter(Number.isFinite), n = 14, step = 8 / n, bin = Array(n).fill(0);
    t.forEach((v) => bin[Math.max(0, Math.min(n - 1, Math.floor((v + 4) / step)))]++);
    const xs = f.data[f.detector]?.proc?.x;
    if (w > 480 && xs?.length === off.length) return alongX(p, g, w, H, f, { off, xs, bin, step, count: t.length, unit: scaled ? bars.name : 'rms' });
    const X = lin(-4, 4, 12, w - 12), ideal = (x) => t.length * step * Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI), top = Math.max(ideal(0), ...bin) * 1.12, Y = lin(0, top, H - 32, 8);
    bin.forEach((c, i) => { const v = p.s(`b${i}`, c, 0), x = -4 + i * step; g.fillStyle = Math.abs(x + step / 2) > 2.5 ? C.note : C.d1; g.globalAlpha = .78; g.beginPath(); g.roundRect(X(x) + 1, Y(v), X(step) - X(0) - 2, Math.max(0, Y(0) - Y(v)), 3); g.fill(); });
    g.globalAlpha = 1; line(g, Array.from({ length: 70 }, (_, i) => ideal(-4 + i * 8 / 69)), (i) => X(-4 + i * 8 / 69), Y, C.mut, 1.4);
    for (const v of [-2, 0, 2]) text(g, short(v), X(v), H - 18, 'center');
    cap(g, [`distance from the fit (${scaled ? bars.name : 'rms'})`, `off the fit (${scaled ? bars.name : 'rms'})`, 'off the fit'], w / 2, H - 3, w - 8);
  } };

// ---- raw counts behind the contrast
VIEWS.counts = { name: 'Signal and reference', kinds: ['1d'], hint: 'The counts the contrast is made of',
  can: (f) => !!f.data[f.detector]?.raw?.signal?.some((v) => v > 0),
  paint(p, g, w, H, f) {
    const C = colours(), r = f.data[f.detector]?.raw, s = r?.signal, ref = r?.reference;
    if (!s && !ref) return say(g, w, H, 'No separate signal and reference were saved.');
    const all = [...(s || []), ...(ref || [])].filter(Number.isFinite), [lo, hi] = finiteExtent(all), pad = (hi - lo) * .08 || 1, high = w < 330 ? 11 : H - 5, Y = grid(g, w, H, lo - pad, hi + pad, 50, 22, 4, w < 330 ? 20 : 8), x = r.x, log = !!f.style.x?.log && x.every((v) => v > 0), tx = (v) => (log ? Math.log10(v) : v), X0 = lin(tx(x[0]), tx(x.at(-1)), 50, w - 12), X = (i) => X0(tx(x[i]));
    if (ref) line(g, ref.map((v, i) => p.s(`r${i}`, v ?? NaN)), X, Y, C.mut); if (s) line(g, s.map((v, i) => p.s(`s${i}`, v ?? NaN)), X, Y, C.d1, 2);
    const u = displayUnit(Math.abs(x.at(-1)), f.info.x_unit || ''); const [first, last] = ends(x[0] * u.scale, x.at(-1) * u.scale); text(g, first, 50, H - 5); text(g, `${last} ${prettyUnit(u.unit)}`, w - 12, H - 5, 'right');
    g.fillStyle = C.d1; g.fillRect(w / 2 - 62, high - 5, 10, 3); text(g, 'signal', w / 2 - 48, high); g.fillStyle = C.mut; g.fillRect(w / 2 + 2, high - 5, 10, 3); text(g, 'reference', w / 2 + 16, high);
  } };

// ---- the spot of this run on the map it was picked from
const AXES = (i) => (i.axes || []).map((a) => /(?:^|stage )([xyz])\b/i.exec(friendlyAxis(a))?.[1]?.toLowerCase());
export function mapOf(f, infos = S.library.peeks) {
  const at = f.info.stage, t = f.info.started; if (!at) return null;
  let best = null;
  for (const [path, i] of Object.entries(infos)) {
    if (i.dim !== 'scan2d' || !i.extent) continue;
    const ax = AXES(i); if (ax.length < 2 || ax.some((a) => !a || !Number.isFinite(at[a]))) continue;
    if (!i.extent.every(([lo, hi], k) => at[ax[k]] >= lo && at[ax[k]] <= hi)) continue;
    const age = Number.isFinite(t) && Number.isFinite(i.started) ? t - i.started : 0;
    if (age < 0) continue; // taken after this run
    const size = (i.extent[0][1] - i.extent[0][0]) * (i.extent[1][1] - i.extent[1][0]);
    if (!best || age < best.age - 60 || (Math.abs(age - best.age) <= 60 && size < best.size)) best = { path, info: i, ax, age, size };
  }
  return best;
}
VIEWS.where = { name: 'On the map', kinds: ['1d', 'tt'], hint: 'The latest earlier map of this folder that covers the stage position. Click to open it',
  can: (f) => !!f.info.stage,
  move(p, x) { p.host.style.cursor = x > 0 && p.map ? 'pointer' : ''; },
  click(p) { if (p.map) openFile(p.map).then(() => emit()); },
  paint(p, g, w, H, f) {
    const m = mapOf(f), C = colours(); p.map = m?.path;
    if (!m) return say(g, w, H, f.info.stage ? 'No earlier map of this folder covers the stage position of this run.' : 'No stage position was saved with this run.');
    const pic = wantPreview(m.path); if (pic?.kind !== 'map') return;
    const swap = S.settings.swap_2d_axes !== false, d = drawMap(g, pic, w - 20, H - 32, { swap }); g.imageSmoothingEnabled = true;
    const frac = m.ax.map((a, k) => { const [lo, hi] = m.info.extent[k], n = m.info.grid?.[k ? 0 : 1] || 20, half = (hi - lo) / Math.max(1, n - 1) / 2; return (f.info.stage[a] - lo + half) / (hi - lo + 2 * half); });
    const [sx, sy] = swap ? [pic.span[1], pic.span[0]] : pic.span, [u, v] = swap ? [frac[1], frac[0]] : frac;
    const x = p.s('x', d.left + u * sx * d.k), y = p.s('y', d.top + (1 - v) * sy * d.k), r = p.s('r', 8, 40);
    g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
    const place = `${[...m.ax].sort().map((a) => `${a} ${f.info.stage[a].toFixed(2)}`).join(', ')} µm`.replaceAll('-', '−'), when = fmtTime(m.info.started ?? m.info.mtime).slice(0, 5);
    cap(g, [`${place} on the ${when} map`, `${place} · ${when}`, place], w / 2, H - 6, w - 8);
  } };

// ---- every fit made on this file
VIEWS.history = { name: 'Fit history', kinds: ['1d', 'tt'], hint: 'Click a fit to go back to it',
  dom: (f) => h('div', { class: 'fits' }, f.fitHistory.length ? f.fitHistory.map((e) => { const l = headline(e.res, f.info), on = f.fit[e.det] === e.res; return h('button', { class: on ? 'on' : '', title: 'Restore this fit and its settings (Ctrl+Z goes back)', onclick: () => restoreFit(f, e) },
    h('span', {}, `${e.at.slice(0, 5)} ${modelName(e.res.model, e.res.params)}${f.info.detectors.length > 1 ? `, ${detLabel(f, e.det).replace('Detector ', 'D')}` : ''}`), h('b', {}, l ? displayValue(l.value, l.err, l.unit === '-' ? '' : l.unit).withUnit : `R² ${fmt(e.res.r2, 3)}`)); }) : h('p', { class: 'u-note' }, 'Every fit you make is kept here.')) };

// ---- maps: cuts through one cross that can be dragged here or on the map
export const cross = (f) => f.map.cursor || (f.map.cursorAuto ||= peakCell(f, f.detector));
const shown = (f, det = f.detector) => (f.data[det]?.map ? displayMap(f.data[det].map, f.map.swap, f.map.source || 'value') : null);
const unitOf = (label) => (/\[(.*)\]/.exec(friendlyAxis(label)) || [])[1] || '', nameOf = (label) => friendlyAxis(label).split(' [')[0];
const cut = (along) => ({ kinds: ['2d'], hint: 'Drag to move the cut',
  spec(f) { const d = shown(f), c = cross(f); if (!d || !c) return null; const i = nearest(d.x, c[0]), j = nearest(d.y, c[1]); return along === 'x' ? { v: d.z[j], at: d.x, k: i, l: d.xl, other: `${nameOf(d.yl)} ${fmt(d.y[j], 5).replace('-', '−')}` } : { v: d.z.map((r) => r[i]), at: d.y, k: j, l: d.yl, other: `${nameOf(d.xl)} ${fmt(d.x[i], 5).replace('-', '−')}` }; },
  move(p, x) { p.host.style.cursor = x > 0 ? 'ew-resize' : ''; },
  drag(p, x, y, f) { const c = this.spec(f); if (!c) return; const i = Math.max(0, Math.min(c.at.length - 1, Math.round((x - 50) / Math.max(1, p.w - 62) * (c.at.length - 1)))), old = [...cross(f)]; old[along === 'x' ? 0 : 1] = c.at[i]; actions.cross(f, old); },
  paint(p, g, w, H, f) {
    const c = this.spec(f), C = colours(); if (!c) return;
    const all = shown(f), [lo, hi] = finiteExtent(all.flat), Y = grid(g, w, H, Math.min(lo, 0), hi * 1.05, 50, 22), n = c.v.length, X = (i) => 50 + i / Math.max(1, n - 1) * (w - 62), ys = c.v.map((v, i) => p.s(`v${i}`, v));
    g.globalAlpha = .13; g.fillStyle = C.d1; g.beginPath(); g.moveTo(X(0), Y(Math.min(lo, 0))); ys.forEach((v, i) => Number.isFinite(v) && g.lineTo(X(i), Y(v))); g.lineTo(X(n - 1), Y(Math.min(lo, 0))); g.fill(); g.globalAlpha = 1; line(g, ys, X, Y, C.d1, 2);
    const x = p.s('at', X(c.k)); g.strokeStyle = C.mut; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, 6); g.lineTo(x, H - 22); g.stroke(); g.setLineDash([]);
    const [first, last] = ends(c.at[0], c.at.at(-1)); text(g, first, 50, H - 5); text(g, `${last} ${prettyUnit(unitOf(c.l))}`, w - 12, H - 5, 'right'); cap(g, [`${nameOf(c.l)} ${fmt(c.at[c.k], 5)}, at ${c.other}`, `at ${c.other}`, c.other.replace(/^Stage /, '')], (w + 40) / 2, H - 5, w - 160, C.ink);
  } });
VIEWS.cutx = { name: 'Cut across', ...cut('x') };
VIEWS.cuty = { name: 'Cut up', ...cut('y') };
function mapPicture(p, g, w, H, d, name, c) {
  if (p.of !== d || p.cmap !== S.files[S.primary]?.map.cmap) { // the cells are painted once and then only placed
    p.of = d; p.cmap = S.files[S.primary]?.map.cmap; const f = [...d.flat].filter(Number.isFinite).sort((a, b) => a - b), lo = f[Math.floor(f.length * .01)], hi = f[Math.min(f.length - 1, Math.floor(f.length * .995))], R = ramp(p.cmap || 'viridis'), nx = d.x.length, ny = d.y.length, img = new ImageData(nx, ny);
    d.z.forEach((r, j) => r.forEach((v, i) => { const q = R[Math.max(0, Math.min(255, ((v - lo) / ((hi - lo) || 1)) * 255 | 0))], o = 4 * ((d.y[0] < d.y.at(-1) ? ny - 1 - j : j) * nx + (d.x[0] < d.x.at(-1) ? i : nx - 1 - i)); img.data.set(Number.isFinite(v) ? [q[0], q[1], q[2], 255] : [0, 0, 0, 0], o); }));
    p.cells = document.createElement('canvas'); p.cells.width = nx; p.cells.height = ny; p.cells.getContext('2d').putImageData(img, 0, 0);
  }
  const span = (v) => Math.abs(v.at(-1) - v[0]) * v.length / Math.max(1, v.length - 1) || 1, sx = span(d.x), sy = span(d.y), k = Math.min((w - 20) / sx, (H - 30) / sy), l = (w - sx * k) / 2, t = 6 + Math.max(0, (H - 30 - sy * k) / 2);
  g.imageSmoothingEnabled = false; g.drawImage(p.cells, l, t, sx * k, sy * k);
  const pos = (v, at) => { const lo = Math.min(v[0], v.at(-1)); return (at - lo + span(v) / v.length / 2) * k; }, x = p.s('x', l + pos(d.x, c[0])), y = p.s('y', t + sy * k - pos(d.y, c[1]));
  g.strokeStyle = 'rgba(255,255,255,.9)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(l, y); g.lineTo(l + sx * k, y); g.moveTo(x, t); g.lineTo(x, t + sy * k); g.stroke(); g.setLineDash([]);
  text(g, name, w / 2, H - 6, 'center');
}
VIEWS.other = { name: 'Other detector', kinds: ['2d'], hint: 'The other detector with the same cross', can: (f) => f.info.detectors.length > 1,
  paint(p, g, w, H, f) { const det = f.info.detectors.find((d) => d !== f.detector), d = det && shown(f, det); if (!d) return say(g, w, H, 'This map was taken with one detector.'); mapPicture(p, g, w, H, d, `${detLabel(f, det)}, same cross`, cross(f)); } };
VIEWS.spread = { name: 'Counts', kinds: ['2d'], hint: 'How many pixels have which value (pixels on a log scale)',
  paint(p, g, w, H, f) {
    const d = shown(f); if (!d) return; const [lo, hi] = finiteExtent(d.flat), n = Math.max(12, Math.floor(w / 13)), bin = Array(n).fill(0), R = ramp(f.map.cmap);
    for (const v of d.flat) if (Number.isFinite(v)) bin[Math.min(n - 1, Math.floor((v - lo) / ((hi - lo) || 1) * n))]++;
    const Y = lin(0, Math.log(1 + Math.max(...bin)), H - 24, 8), bw = (w - 24) / n;
    bin.forEach((c, i) => { const v = p.s(`${n}b${i}`, Math.log(1 + c), 0); g.fillStyle = `rgb(${R[Math.floor(i / (n - 1) * 255)]})`; g.beginPath(); g.roundRect(12 + i * bw, Y(v), bw - 1.5, Math.max(0, Y(0) - Y(v)), 2); g.fill(); });
    text(g, fmtCounts(lo), 12, H - 6); text(g, `${fmtCounts(hi)}${f.info.unit ? ` ${f.info.unit}` : ''}`, w - 12, H - 6, 'right');
  } };

// ---- time traces
const traces = (f) => f.info.detectors.map((d) => ({ det: d, x: f.data[d]?.proc?.x, y: f.data[d]?.proc?.y })).filter((t) => t.y?.length > 1);
VIEWS.ratio = { name: 'Detector 2 / 1', kinds: ['tt'], weight: 1.6, hint: 'Ratio of the raw counts, point by point', can: (f) => f.info.detectors.length > 1,
  paint(p, g, w, H, f) {
    const [a, b] = traces(f), C = colours(); if (!a || !b || a.y.length !== b.y.length) return say(g, w, H, 'Needs both detectors.');
    const m = Math.max(1, Math.ceil(a.y.length / 260)), r = []; for (let i = 0; i < a.y.length; i += m) { const s = mean(a.y.slice(i, i + m)), t = mean(b.y.slice(i, i + m)); r.push(s > 0 ? t / s : NaN); }
    const [lo, hi] = finiteExtent(r), Y = grid(g, w, H, Math.min(0, lo), hi * 1.06, 44, 22, 4), X = (i) => 44 + i / Math.max(1, r.length - 1) * (w - 56);
    line(g, r.map((v, i) => p.s(`v${i}`, v, 0)), X, Y, C.d3); text(g, short(a.x[0]), 44, H - 5); text(g, `${short(a.x.at(-1))} s`, w - 12, H - 5, 'right');
  } };
VIEWS.levels = { name: 'Count levels', kinds: ['tt'], hint: 'How long the trace stays at each brightness',
  paint(p, g, w, H, f) {
    const list = traces(f), C = colours(); if (!list.length) return; const hi = Math.max(...list.map((t) => finiteExtent(t.y)[1])) * 1.02 || 1, n = Math.max(14, Math.floor(w / 12)), bw = (w - 24) / n;
    list.forEach((t, k) => { const bin = Array(n).fill(0); t.y.forEach((v) => { if (Number.isFinite(v)) bin[Math.max(0, Math.min(n - 1, Math.floor(v / hi * n)))]++; }); const Y = lin(0, Math.max(...bin), H - 24, 10); g.fillStyle = k ? C.d2 : C.d1; g.globalAlpha = .62; bin.forEach((c, i) => { const v = p.s(`${n}${t.det}${i}`, c, 0); g.fillRect(12 + i * bw, Y(v), bw - 1, Math.max(0, Y(0) - Y(v))); }); });
    g.globalAlpha = 1; text(g, '0', 12, H - 6); text(g, `${fmtCounts(hi)}${f.info.unit ? ` ${f.info.unit}` : ''}`, w - 12, H - 6, 'right');
  } };

const FIRST = { '1d': ['iters', 'runs', 'resid', 'where'], tt: ['ratio', 'levels', 'where'], '2d': ['cutx', 'cuty', 'spread'] };
export const viewsFor = (kind) => Object.keys(VIEWS).filter((id) => VIEWS[id].kinds.includes(kind));
// Until the pictures are chosen by hand they follow the run: the counts behind the contrast before a fit, its residuals after.
const usual = (kind) => { const f = active(); return kind !== '1d' || !f || currentResult(f)?.residuals?.length ? FIRST[kind] : FIRST[kind].map((id) => (id === 'resid' && VIEWS.counts.can(f) ? 'counts' : id)); };
// The map of the spot takes room only when there is one.
const worth = (list) => { const f = active(); return f && list.includes('where') && !mapOf(f) ? [...new Set(list.map((id) => (id !== 'where' ? id : VIEWS.counts.kinds.includes(kindOf(f)) && VIEWS.counts.can(f) ? 'counts' : null)).filter(Boolean))] : list; };
export const shownViews = (kind, ui) => (ui.views[kind] || worth(usual(kind))).filter((id) => VIEWS[id]?.kinds.includes(kind));
