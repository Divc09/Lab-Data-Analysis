// Line cuts drawn along the edges of a map, exactly above and beside the cells they come from. The cross can be
// dragged on the map; the curves follow at once. Only on the screen: exports use the plain figure.
import { S, active } from './state.js';
import { fmt, fmtCounts } from './util.js';
import { Picture, run, colours } from './spring.js';
import { displayMap, sourceFile, sourceSwap, nearest, axisExtent } from './plot2d.js';
import { cross, refreshViews } from './views.js';
import { finiteExtent } from './numeric.js';

let ROOM = 58; // pixels for a curve; less on a small plot, so that the map keeps most of the space, and none on a tiny one
const isH = (M) => M.linecut === 'h' || M.linecut === 'cross', isV = (M) => M.linecut === 'v' || M.linecut === 'cross';
export const besideCuts = (f) => (f.map.cutStyle || 'beside') === 'beside' && (isH(f.map) || isV(f.map));

// Makes room for the curves and takes the drawn cross out of the figure: here it is drawn on top, so it can move freely.
export function dressMap(fig, f, width = 900, height = 700) {
  if (!fig || !besideCuts(f)) return fig;
  const fits = Math.min(58, width / (6 * Math.max(1, fig.panels?.length || 1)), height / 6.5); ROOM = fits < 24 ? 0 : Math.round(fits);
  const M = f.map, L = fig.layout, up = isH(M) ? ROOM : 0;
  L.margin = { ...L.margin, t: L.margin.t + up }; L.meta = { ...L.meta, cutTop: up, cutRoom: isV(M) ? ROOM : 0 };
  for (const a of L.annotations) if (a.name === 'panel-title') a.yshift = (a.yshift || 0) + up;
  L.shapes = L.shapes.filter((s) => s.name !== 'cut-h' && s.name !== 'cut-v'); fig.data = fig.data.filter((t) => t.name !== 'cut-at');
  return fig;
}

let picture = null, now = null, held = null;
const spots = () => (now?.panels || []).map((p, i) => {
  const fl = now.el._fullLayout, x = fl?.[`xaxis${i ? i + 1 : ''}`], y = fl?.[`yaxis${i ? i + 1 : ''}`];
  if (p.kind !== 'map' || !x?._length || !y?._length) return null;
  const o = sourceFile(now.f, p), m = o?.data[p.det]?.map; if (!m) return null;
  return { i, d: displayMap(m, sourceSwap(now.f, p), now.f.map.cutSource && now.f.map.cutSource !== 'value' ? now.f.map.cutSource : now.f.map.source || 'value'), l: x._offset, t: y._offset, w: x._length, h: y._length, x: x.range, y: y.range,
    px: (v) => x._offset + (v - x.range[0]) / (x.range[1] - x.range[0]) * x._length, py: (v) => y._offset + (y.range[1] - v) / (y.range[1] - y.range[0]) * y._length, unit: o.info.unit };
}).filter(Boolean);

export function drawEdges(f, el, panels) {
  now = { f, el, panels };
  picture ??= Object.assign(new Picture(paint), {}); picture.host.classList.add('edges');
  const card = el.parentElement; if (card && picture.host.parentElement !== card) card.append(picture.host);
  if (now.path !== f.path) now.path = f.path;
  run(picture);
}
function paint(p, g) {
  const f = active();
  if (!now || f !== now.f || !besideCuts(f)) return;
  const M = f.map, C = colours(), at = cross(f); if (!at) return;
  const key = `${f.path}|${M.swap}`; if (p.key !== key) { p.key = key; p.springs = {}; }
  const X = p.s('x', at[0]), Y = p.s('y', at[1]);
  for (const q of spots()) {
    const { d } = q, i = nearest(d.x, at[0]), j = nearest(d.y, at[1]), [lo0, hi] = finiteExtent(d.flat), lo = Math.min(0, lo0), k = (ROOM - 14) / ((hi - lo) || 1), [ex0, ex1] = axisExtent(d.x), [ey0, ey1] = axisExtent(d.y);
    const seen = at[0] >= ex0 && at[0] <= ex1 && at[1] >= ey0 && at[1] <= ey1; if (!seen) continue;
    const curve = (n, value, place, base, along) => { // along: true for the curve above the map
      const pts = []; for (let c = 0; c < n; c++) { const v = p.s(`${along ? 'h' : 'v'}${q.i}_${c}`, value(c)); if (Number.isFinite(v)) pts.push(along ? [place(c), base - (v - lo) * k] : [base + (v - lo) * k, place(c)]); }
      if (pts.length < 2) return;
      g.beginPath(); pts.forEach((a) => g.lineTo(...a)); g.lineWidth = 1.7; g.lineJoin = 'round'; g.strokeStyle = C.d1; g.stroke();
      g.lineTo(...(along ? [pts.at(-1)[0], base] : [base, pts.at(-1)[1]])); g.lineTo(...(along ? [pts[0][0], base] : [base, pts[0][1]])); g.globalAlpha = .12; g.fillStyle = C.d1; g.fill(); g.globalAlpha = 1;
    };
    const value = d.z[j]?.[i], x = q.px(X), y = q.py(Y), inX = x >= q.l && x <= q.l + q.w, inY = y >= q.t && y <= q.t + q.h, says = q.unit && now.f.mode !== 'contrast' ? fmtCounts(value) : fmt(value, 3);
    g.save(); g.beginPath(); g.rect(q.l, q.t - ROOM, q.w, ROOM); g.clip();
    if (isH(M) && inY) curve(d.x.length, (c) => d.z[j][c], (c) => q.px(d.x[c]), q.t - 4, true);
    if (inX && isH(M)) { g.strokeStyle = C.line; const v = p.s(`dot${q.i}`, value); g.fillStyle = C.fit; g.beginPath(); g.arc(x, q.t - 4 - (v - lo) * k, 3.4, 0, 7); g.fill(); }
    g.restore();
    g.save(); g.beginPath(); g.rect(q.l + q.w, q.t, ROOM, q.h); g.clip();
    if (isV(M) && inX) curve(d.y.length, (c) => d.z[c][i], (c) => q.py(d.y[c]), q.l + q.w + 4, false);
    if (inY && isV(M)) { const v = p.s(`dot${q.i}`, value); g.fillStyle = C.fit; g.beginPath(); g.arc(q.l + q.w + 4 + (v - lo) * k, y, 3.4, 0, 7); g.fill(); }
    g.restore();
    const hot = p.s('hot', held || now.over ? 1 : 0);
    for (const [on, a, b] of [[isH(M) && inY, [q.l, y], [q.l + q.w, y]], [isV(M) && inX, [x, q.t], [x, q.t + q.h]]]) if (on) {
      g.lineWidth = 2.6; g.strokeStyle = 'rgba(0,0,0,.28)'; g.setLineDash([]); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke();
      g.lineWidth = 1.1 + hot * .7; g.strokeStyle = 'rgba(255,255,255,.92)'; g.setLineDash(hot > .5 ? [] : [4, 3]); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); g.setLineDash([]);
    }
    if (inX && inY) { g.lineWidth = 1.6; g.strokeStyle = '#fff'; g.beginPath(); g.arc(x, y, 5 + hot * 1.5, 0, 7); g.stroke();
      const room = g.measureText(says).width + 10, right = x + 10 + room < q.l + q.w, bx = right ? x + 9 : x - 9 - room, by = y - 27 > q.t ? y - 26 : y + 9; g.fillStyle = 'rgba(12,16,24,.72)'; g.beginPath(); g.roundRect(bx, by, room, 18, 5); g.fill(); g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(says, bx + 5, by + 13); }
  }
}

const grab = (el, e) => {
  const f = active(); if (!now || f !== now.f || S.view !== 'analyze' || f.info.dim !== 'scan2d' || !besideCuts(f)) return null;
  const b = el.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, at = cross(f); if (!at) return null;
  for (const q of spots()) { if (x < q.l || x > q.l + q.w || y < q.t || y > q.t + q.h) continue; const nx = isV(f.map) && Math.abs(q.px(at[0]) - x) < 7, ny = isH(f.map) && Math.abs(q.py(at[1]) - y) < 7; return nx || ny ? { q, nx, ny, f } : null; }
  return null;
};
export function bindEdges(el, done) {
  const shape = (hit) => { const was = now?.over; if (now) now.over = !!hit; el.dataset.grab = !hit ? '' : hit.nx && hit.ny ? 'move' : hit.nx ? 'ew' : 'ns'; if (was !== now?.over && picture) run(picture); };
  el.addEventListener('pointermove', (e) => {
    if (!held) { if (!e.buttons) shape(grab(el, e)); return; }
    const b = el.getBoundingClientRect(), { q, nx, ny, f } = held, x = q.x[0] + (e.clientX - b.left - q.l) / q.w * (q.x[1] - q.x[0]), y = q.y[1] - (e.clientY - b.top - q.t) / q.h * (q.y[1] - q.y[0]), old = cross(f);
    f.map.cursor = [nx ? q.d.x[nearest(q.d.x, x)] : old[0], ny ? q.d.y[nearest(q.d.y, y)] : old[1]]; run(picture); refreshViews();
  });
  el.addEventListener('pointerdown', (e) => { if (e.button || now?.f.map.linecut === 'line') return; const hit = grab(el, e); if (!hit) return; held = hit; el.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation(); }, true);
  el.addEventListener('mousedown', (e) => { if (held) { e.preventDefault(); e.stopPropagation(); } }, true);
  const drop = () => { if (!held) return; held = null; shape(null); done(); };
  el.addEventListener('pointerup', drop); el.addEventListener('pointercancel', drop);
}
