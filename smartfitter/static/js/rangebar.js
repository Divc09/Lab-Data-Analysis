// The part of the data that is fitted, marked on the plot: two handles that can be pulled, the rest veiled.
// The range is stored in the units of the file; the plot may show others.
import { h, fmt } from './util.js';
import { commit, emit, plotFile } from './state.js';
import { xDisplay, prettyUnit } from './unitdisplay.js';
import { comparisonFiles } from './seriescontrol.js';
import { finiteExtent } from './numeric.js';

let layer = null, veil = [], grips = [];
const grip = (side) => h('button', { type: 'button', class: 'grip', 'data-side': side, 'aria-label': side ? 'End of the fit range' : 'Start of the fit range', title: 'Pull to fit only a part. Double-click: all points again.' }, h('i'), h('span'));
function build() { layer = h('div', { class: 'ranges' }); veil = [h('i', { class: 'veil' }), h('i', { class: 'veil' })]; grips = [grip(0), grip(1)]; layer.append(...veil, ...grips); grips.forEach(listen); }
let now = null, held = null;
const KEYS = ['range_min', 'range_max'];

const trace = (f) => f.info.type === 'TimeTrace';
function scale(f) {
  if (trace(f)) { const k = f.tt.unit === 'min' ? 60 : 1; return { to: (v) => v / k, from: (v) => v * k, unit: f.tt.unit }; }
  const d = xDisplay(f, comparisonFiles(f).map(plotFile)); return { to: (v) => d.transform([v])[0], from: d.inverse, unit: prettyUnit(d.unit) };
}
// Called after every draw; without a file the marks go away.
export function placeRange(f, el, on = true) {
  const L = el?._fullLayout, x = f && (f.data[f.detector]?.proc?.x || []).filter(Number.isFinite);
  const able = on && x?.length > 3 && L?.xaxis?._length && !L.xaxis5 && !(f.info.dim === 'scan2d') && (f.info.fit_allowed || f.fit[f.detector]);
  if (!able) { layer?.remove(); now = null; return; }
  if (!layer) build();
  if (layer.parentElement !== el.parentElement) el.parentElement.append(layer);
  now = { f, el, x: [...x].sort((a, b) => a - b), k: scale(f) };
  if (!held) paint();
}
function paint(live = null) {
  const { f, el, x, k } = now, L = el._fullLayout, X = L.xaxis, Y = L.yaxis || L.yaxis3, [lo, hi] = finiteExtent(x), set = live || [f.fitSpec.range_min, f.fitSpec.range_max];
  const left = el.offsetLeft + X._offset, top = el.offsetTop + Y._offset, w = X._length, H = Y._length;
  const px = (v) => X.d2p(k.to(v)), at = [set[0] ?? lo, set[1] ?? hi].map(px), flip = at[0] > at[1];
  Object.assign(layer.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${H}px` });
  const ends = [set[0] === null || set[0] <= lo ? null : at[0], set[1] === null || set[1] >= hi ? null : at[1]];
  veil.forEach((v, i) => { const cut = ends[i]; v.hidden = cut === null || !Number.isFinite(cut); if (v.hidden) return; const right = (i === 1) !== flip; Object.assign(v.style, right ? { left: `${Math.max(0, cut)}px`, right: '0', width: '' } : { left: '0', width: `${Math.min(w, cut)}px` }); });
  grips.forEach((g, i) => {
    const p = at[i], seen = Number.isFinite(p) && p >= -9 && p <= w + 9; g.hidden = !seen; g.classList.toggle('set', ends[i] !== null);
    if (seen) { g.style.left = `${p}px`; g.lastChild.textContent = `${fmt(k.to(set[i] ?? (i ? hi : lo)), 4)} ${k.unit || ''}`.trim(); }
  });
}
// Halfway between two points, so that it is clear which are in; past the last point means all of them.
function between(x, v, side) {
  if (side ? v >= x.at(-1) : v <= x[0]) return null;
  let i = x.findIndex((q) => q > v); if (i < 1) i = side ? x.length - 1 : 1;
  const a = x[i - 1], b = x[i], log = now.el._fullLayout.xaxis.type === 'log' && a > 0; return Number((log ? Math.sqrt(a * b) : (a + b) / 2).toPrecision(5));
}
const store = (f, set) => {
  if (KEYS.every((key, i) => f.fitSpec[key] === set[i])) return;
  commit('fit range'); KEYS.forEach((key, i) => { f.fitSpec[key] = set[i]; }); if (Object.keys(f.fit).length) f.fitStale = true; emit();
};
function listen(g) {
  const side = +g.dataset.side;
  g.addEventListener('pointerdown', (e) => {
    if (e.button || !now) return; e.preventDefault(); e.stopPropagation();
    const { f, el, x, k } = now; held = [f.fitSpec.range_min, f.fitSpec.range_max]; g.setPointerCapture(e.pointerId); layer.classList.add('held'); g.classList.add('held');
    const box = el.getBoundingClientRect(), X = el._fullLayout.xaxis, zoom = box.width / el.clientWidth || 1, off = (e.clientX - box.left) / zoom - X._offset - parseFloat(g.style.left);
    const move = (q) => {
      const v = k.from(X.p2d((q.clientX - box.left) / zoom - X._offset - off)), next = between(x, v, side), other = held[1 - side], count = (a, b) => x.filter((c) => (a === null || c >= a) && (b === null || c <= b)).length;
      const set = side ? [other, next] : [next, other]; if (count(...set) < 4) return; held = set; paint(held);
    };
    const up = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); layer.classList.remove('held'); g.classList.remove('held'); const set = held; held = null; store(f, set); };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  });
  g.addEventListener('dblclick', () => { if (now) store(now.f, [null, null]); });
  g.addEventListener('keydown', (e) => {
    if (!/^Arrow(Left|Right)$/.test(e.key) || !now) return; e.preventDefault(); e.stopPropagation();
    const { f, x } = now, set = [f.fitSpec.range_min, f.fitSpec.range_max], v = set[side] ?? (side ? x.at(-1) : x[0]), by = e.key === 'ArrowRight' ? 1 : -1;
    const i = side ? x.filter((c) => c <= v).length + by : x.filter((c) => c < v).length + by; // points before the handle
    if (i < 0 || i > x.length) return; set[side] = i === 0 || i === x.length ? null : Number(((x[i - 1] + x[i]) / 2).toPrecision(5)); store(f, set);
  });
}
