// How the same points look with another curve: small pictures for the choice of a model. Tried quietly, one after the
// other, only where a fit is quick; nothing here changes the accepted result.
import { call } from './api.js';
import { S, active, emit } from './state.js';
import { ink } from './screenlook.js';
import { prepareFitSpec } from './fitting.js';

const known = new Map(); // what was asked -> the fit, or null when it failed
const queue = [];
let at = null;
async function next() {
  if (at || !queue.length) return;
  at = queue.shift();
  const { key, f, args } = at;
  try { known.set(key, active() === f && !f.fitting ? await call('fit', args, { quiet: true }) : undefined); } catch { known.set(key, null); }
  if (known.get(key) === undefined) known.delete(key);
  if (known.size > 240) known.delete(known.keys().next().value);
  at = null;
  if (active() === f) emit('insp');
  next();
}
// All curves of this run may be tried, however long they take. Said by the user, for this run only.
const patient = new WeakSet();
export const tryAll = (f) => { patient.add(f); emit('insp'); };
export const triesAll = (f) => patient.has(f);
// The fit these settings give: at once when it is the shown one or was tried before, else undefined until it is ready.
export function trial(f, patch, { quick = 0.7 } = {}) {
  const shown = f.fit?.[f.detector], spec = { ...prepareFitSpec(f), ...patch, robust: false };
  const key = JSON.stringify([f.path, f.sourceRevision || 0, f.detector, f.mode, f.proc, spec]);
  if (known.has(key)) return known.get(key);
  if (!shown || f.fitStale || !(shown.elapsed_s < quick || patient.has(f)) || f.fitting || S.view !== 'analyze') return undefined;
  if (at?.key !== key && !queue.some((q) => q.key === key)) { queue.push({ key, f, args: { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc, spec } }); setTimeout(next, 60); }
  return undefined;
}

// Points and curve of a fit in a small box.
export function fitPicture(fit, { w = 104, h = 62, faint = false, points = null } = {}) {
  const c = document.createElement('canvas'), q = Math.max(1.5, devicePixelRatio), g = c.getContext('2d');
  c.className = 'u-pic u-curve plots'; c.width = w * q; c.height = h * q; c.setAttribute('aria-hidden', 'true'); g.scale(q, q);
  const line = fit?.dense || (fit && { x: fit.x, y: fit.y_fit });
  if (!line?.x?.length) { if (!points?.x?.length) { c.classList.add('nothing'); return c; } return fitPicture.points(c, g, points, w, h); }
  const px = fit.x || [], py = fit.y_fit?.map((v, i) => v + (fit.residuals?.[i] ?? NaN)) || [], ok = (v) => Number.isFinite(v);
  const xs = [...line.x, ...px].filter(ok), ys = [...line.y, ...py].filter(ok), low = (a) => a.reduce((m, v) => Math.min(m, v), Infinity), high = (a) => a.reduce((m, v) => Math.max(m, v), -Infinity);
  const x0 = low(xs), x1 = high(xs), y0 = low(ys), y1 = high(ys), X = (v) => 6 + (v - x0) / (x1 - x0 || 1) * (w - 12), Y = (v) => h - 6 - (v - y0) / (y1 - y0 || 1) * (h - 12);
  g.globalAlpha = faint ? 0.5 : 1; g.fillStyle = ink('--d1'); const r = px.length > 90 ? 0.9 : 1.5;
  px.forEach((v, i) => { if (ok(py[i])) { g.beginPath(); g.arc(X(v), Y(py[i]), r, 0, 7); g.fill(); } });
  g.strokeStyle = ink('--dfit'); g.lineWidth = 1.7; g.lineJoin = 'round'; g.beginPath(); line.x.forEach((v, i) => { if (ok(line.y[i])) g.lineTo(X(v), Y(line.y[i])); }); g.stroke();
  return c;
}
// Only the measured points, for a curve that was not tried yet.
fitPicture.points = (c, g, { x, y }, w, h) => {
  const ok = x.map((v, i) => [v, y[i]]).filter((q) => q.every(Number.isFinite)); if (!ok.length) return c;
  const ends = (i) => ok.reduce(([a, b], q) => [Math.min(a, q[i]), Math.max(b, q[i])], [Infinity, -Infinity]), [x0, x1] = ends(0), [y0, y1] = ends(1), r = ok.length > 90 ? 0.8 : 1.3;
  g.globalAlpha = 0.35; g.fillStyle = ink('--d1');
  for (const [a, b] of ok) { g.beginPath(); g.arc(6 + (a - x0) / (x1 - x0 || 1) * (w - 12), h - 6 - (b - y0) / (y1 - y0 || 1) * (h - 12), r, 0, 7); g.fill(); }
  return c;
};
