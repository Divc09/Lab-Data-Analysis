// The pictures of the Batch page: every fit small, and the chosen one in full.
import { fmt } from './util.js';
import { finiteExtent } from './numeric.js';
import { displayUnit, prettyUnit } from './unitdisplay.js';
import { colours, onColours } from './spring.js';
import { B, curves, idOf, onCurves, wantCurve } from './batchset.js';

// ---- small: one canvas per row, moved and not made again when the list is redrawn
const kept = new Map(), COLOR = { bad: '--risk', care: '--care' };
const seen = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((all) => all.forEach((e) => { if (e.isIntersecting && e.target.row) { seen.unobserve(e.target); if (wantCurve(e.target.row)) draw(e.target); } }), { rootMargin: '250px' });
const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((all) => all.forEach(({ target: c, contentRect: r }) => { c.w = Math.round(r.width); c.h = Math.round(r.height); draw(c); }));
onCurves((ids) => { for (const id of ids) for (const c of kept.get(id)?.values() || []) if (c.isConnected) draw(c); });
onColours(() => { for (const m of kept.values()) for (const c of m.values()) if (c.isConnected) draw(c); });
export function fitPicture(row, state, place) {
  const id = idOf(row); if (!kept.has(id)) kept.set(id, new Map()); const own = kept.get(id);
  let c = own.get(place); if (!c) { c = document.createElement('canvas'); c.className = 'u-pic'; c.setAttribute('aria-hidden', 'true'); own.set(place, c); sized?.observe(c); if (kept.size > 1200) kept.delete(kept.keys().next().value); }
  c.row = row; c.state = state; if (curves.has(id)) draw(c); else seen?.observe(c);
  return c;
}
function draw(c) {
  const pic = curves.get(idOf(c.row)), { w, h: tall } = c; if (!pic || !(w > 12)) return;
  const q = Math.max(1, devicePixelRatio), C = colours(), g = c.getContext('2d'), X = (v) => 6 + (v / 1000) * (w - 12), Y = (v) => tall - 6 - (v / 1000) * (tall - 12), css = getComputedStyle(c);
  c.width = w * q; c.height = tall * q; g.scale(q, q); g.lineJoin = 'round'; g.fillStyle = g.strokeStyle = C.d1;
  const few = pic.x.length < 110; g.globalAlpha = pic.fit ? 0.75 : 1;
  const points = () => { g.globalAlpha = few && pic.fit ? .9 : g.globalAlpha; if (few) pic.x.forEach((v, i) => { g.beginPath(); g.arc(X(v), Y(pic.y[i]), w > 90 ? 1.7 : 1.1, 0, 7); g.fill(); }); else { g.lineWidth = 1; g.globalAlpha = pic.fit ? 0.55 : 1; g.beginPath(); pic.x.forEach((v, i) => g.lineTo(X(v), Y(pic.y[i]))); g.stroke(); } };
  if (!few) points();
  if (pic.fit) { g.globalAlpha = 1; g.lineWidth = w > 90 ? 1.8 : 1.3; g.strokeStyle = COLOR[c.state] ? css.getPropertyValue(COLOR[c.state]) || C.fit : C.fit; g.beginPath(); pic.x.forEach((v, i) => g.lineTo(X(v), Y(pic.fit[i]))); g.stroke(); }
  if (few) { g.fillStyle = C.d1; points(); }
}

// ---- in full, as it is saved: white, framed, with units
const AX = { automargin: true, showline: true, mirror: true, ticks: 'outside', showgrid: true, gridcolor: '#ECEEF2', zeroline: false, exponentformat: 'none' };
export function fitFigure(item) {
  const d = Object.values(item.data)[0], { x, y, sem } = d.proc, big = Math.max(...finiteExtent(x, [0, 0]).map(Math.abs)), own = d.info.x_unit || '', to = displayUnit(big, own), k = to.scale, unit = prettyUnit(to.unit || ''), at = (v) => v.map((q) => (q === null ? null : q * k)), { dense } = item.fit, u = d.mode === 'contrast' ? '' : d.info.unit;
  const data = [{ type: 'scatter', mode: 'lines+markers', x: at(x), y, name: 'Measured', meta: { role: 'data' }, line: { color: '#1F5FBF', width: 1 }, marker: { color: '#1F5FBF', size: 6 }, hovertemplate: `%{x:.5g} ${unit}<br>%{y:.4g}<extra></extra>`, ...(sem?.some((v) => v > 0) && x.length < 200 ? { error_y: { type: 'data', array: sem, color: '#1F5FBF', thickness: 1, width: 0 } } : {}) }];
  if (dense?.x?.length) data.push({ type: 'scatter', mode: 'lines', x: at(dense.x), y: dense.y, name: 'Fit', meta: { role: 'fit' }, line: { color: '#C0392B', width: 2 }, hoverinfo: 'skip' });
  const label = `${d.info.x_label || 'x'}${unit ? ` [${unit}]` : ''}`, what = { contrast: 'Contrast', signal: 'Signal', reference: 'Reference', difference: 'Reference − signal' }[item.mode] || item.mode;
  return { data, layout: { separators: '.', showlegend: false, font: { family: 'Arial', size: 13, color: '#1D2330' }, paper_bgcolor: '#fff', plot_bgcolor: '#fff', margin: { l: 80, r: 20, t: 20, b: 60 }, hovermode: 'closest', xaxis: { ...AX, title: { text: label } }, yaxis: { ...AX, title: { text: `${what}${u ? ` [${u}]` : ''}` } } } };
}
export const goodness = (r) => (r.r2 === '' || r.r2 == null ? '' : fmt(Number(r.r2), 3));
export const theFolder = () => B().ranInput || B().opts?.input_dir || '';
