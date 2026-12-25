// The two pictures of the Compare page: all runs in one plot, and one value of each run against time or a setting.
// Both are built as they are saved (white paper, frame, units in brackets); compare.js dresses them for the window.
import { compareFile, active } from './state.js';
import { finiteExtent, logTicks } from './numeric.js';
import { fmt } from './util.js';
import { friendlyAxis, MODE_LABEL } from './plotstyle.js';
import { displayUnit, unitScale } from './unitdisplay.js';
import { isNormalizedT1, t1Normalization, toOriginal } from './fitdisplay.js';
import { rolling } from './plot1d.js';
import { lightEdges } from './ttlight.js';
import { C, alignShift, colorOf, countedPoints, following, freshResult, isTrace, itemLabel, levelsOf, logFits, normParams, normTitle, overlayLabels, statusOf, trendBars, trendLabel, trendStatus, xTitle } from './compareset.js';

const FRAME = { showline: true, mirror: true, ticks: 'outside', showgrid: true, gridcolor: '#ECEEF2', zeroline: false };
const real = (arr) => arr.map((v) => (v === null ? NaN : v));

// Every run that is not hidden, scaled and lined up as chosen. notes: what could not be drawn, and why.
export function overlayFigure(set, called = null) { // called: the names the page gives the runs, for what is said about them
  const c = C(), vis = set.filter((p) => !(c.hidden || []).includes(p)), show = c.show || {}, data = [], notes = [], n = vis.length, grid = c.layout === 'grid';
  const cols = Math.ceil(Math.sqrt(n)) || 1, rows = Math.ceil(n / cols) || 1, labels = overlayLabels(vis, grid ? Math.max(18, Math.round(80 / cols)) : 34);
  const layout = { separators: '.', margin: { l: 64, r: 16, t: grid ? 26 : 44, b: 50 }, font: { family: 'Arial', size: 12, color: '#1D2330' }, showlegend: !grid, legend: { orientation: 'h', x: 0, xanchor: 'left', y: 1.02, yanchor: 'bottom', font: { size: 10 }, bgcolor: 'rgba(255,255,255,.9)' }, hovermode: 'closest' };
  // One unit for x, as in Analyze (ns, µs, ms by size); each run is converted from its own.
  const first = vis.map((p) => compareFile(p)).find((f) => f?.data[f.detector]?.proc), nativeU = first?.info.x_unit || '', toNative = (f) => unitScale(f.info.x_unit || '', nativeU);
  let mag = 0;
  for (const p of vis) { const f = compareFile(p); for (const v of f?.data[f.detector]?.proc?.x || []) if (Number.isFinite(v)) mag = Math.max(mag, Math.abs(v * toNative(f))); }
  const du = displayUnit(mag, nativeU), X = (f, arr, sh) => arr.map((v) => (v === null ? NaN : (v + sh) * toNative(f) * du.scale));
  const smoothed = following() && active()?.tt?.showRolling && isTrace(active()) ? active().tt.rolling : 0; // as on the Analyze plot
  const unitOf = (f) => (f?.mode === 'contrast' ? 'dimensionless' : f?.info.unit || 'a.u.'), firstU = unitOf(first), other = [], uncurved = [], unaligned = [], unmapped = [], yLabels = new Set();
  let xLabel = '', raise = 0;
  // Every run on its scale first: stacked runs stand apart by the largest of their heights.
  const scaled = new Map(vis.map((p) => {
    const f = compareFile(p), d = f.data[f.detector]?.proc; if (!d) return [p, null];
    const as = c.norm === 'none' ? unitScale(unitOf(f), firstU) ?? 1 : 1, sh = alignShift(p), yRaw = real(d.y).map((v) => v * as), start = c.norm === 'start' && levelsOf(p)?.start?.mean;
    // The fitted curve sets the scale: one noisy point does not, and curves of different contrast show their shape.
    const r = c.norm === 'curve' && freshResult(p), way = r && t1Normalization(r), curve = r && r.status !== 'FAIL' && (!isNormalizedT1(r) || way) && real(r.dense?.y || r.y_fit || []), [lo, hi] = curve?.length ? finiteExtent(way ? toOriginal(curve, way) : curve) : [];
    if (c.norm === 'curve' && !(hi > lo)) uncurved.push(p);
    const by = hi > lo ? { off: lo * as, scale: (hi - lo) * as } : start ? { off: 0, scale: start / 100 } : normParams(real(d.x).map((v) => v + (sh ?? 0)), yRaw, c.norm); // x in its own unit: an area must not depend on the unit shown
    if (c.layout === 'waterfall') { const [lo, hi] = finiteExtent(yRaw.map((v) => (v - by.off) / by.scale)); if (hi > lo) raise = Math.max(raise, 1.1 * (hi - lo)); }
    return [p, { as, sh, yRaw, by }];
  }));
  vis.forEach((p, k) => {
    const f = compareFile(p), d = f.data[f.detector]; if (!d?.proc) return;
    const yscale = unitScale(unitOf(f), firstU);
    if (toNative(f) === null || (first && (f.mode !== first.mode || isTrace(f) !== isTrace(first) || yscale === null))) { other.push(p); return; }
    const yLabel = f.mode === 'contrast' ? 'Contrast [dimensionless]' : `${MODE_LABEL[f.mode] || f.mode || 'Signal'}${first?.info.unit ? ` [${first.info.unit}]` : ''}`; // values are converted to the first run's unit
    yLabels.add(yLabel);
    const xBase = friendlyAxis(f.info.x_label, du.unit, f.info.type);
    xLabel = c.align === 'peak' ? `Δ${xBase} from peak` : c.align === 'fit' ? `Δ${xBase} from fit center` : xBase;
    const { as, yRaw, by } = scaled.get(p); let { sh } = scaled.get(p); if (sh === null) { unaligned.push(p); sh = 0; }
    const x = X(f, d.proc.x, sh);
    const Y = (list, scale = 1) => real(list).map((v) => (v * scale - by.off) / by.scale + k * raise);
    const color = colorOf(p, set.indexOf(p)), ax = grid && k ? String(k + 1) : '', on = { xaxis: `x${ax}`, yaxis: `y${ax}` }, add = (role, t) => data.push({ type: 'scatter', ...on, ...t, meta: { run: p, role } }), y = Y(yRaw);
    if (show.data !== false) {
      add('data', { mode: isTrace(f) && x.length * n > 500 ? 'lines' : 'lines+markers', x, y, name: labels.get(p), line: { color, width: 1.4 }, marker: { size: 4, color }, ...(smoothed ? { opacity: 0.3, showlegend: false } : {}) });
      if (smoothed) add('smooth', { mode: 'lines', x, y: rolling(real(d.proc.x), y, smoothed, lightEdges(f)), name: labels.get(p), line: { color, width: 2 } });
    }
    const r = freshResult(p), inverse = t1Normalization(r);
    if (isNormalizedT1(r) && !inverse) unmapped.push(p);
    if (show.fit !== false && r && (r.dense || r.y_fit) && (!isNormalizedT1(r) || inverse)) {
      const fy = real(r.dense?.y || r.y_fit);
      add('fit', { mode: 'lines', x: X(f, r.dense?.x || r.x, sh), y: Y(inverse ? toOriginal(fy, inverse) : fy, as), name: 'fit', showlegend: false, line: { color, width: 2, dash: 'dot' } });
    }
    if (r?.status === 'FAIL' && n > 1) for (const t of data.filter((q) => q.meta.run === p)) t.opacity = 0.4; // still there, but not an equal
    const units = c.global?.res.calculation_units, gd = show.together !== false && c.global?.res.datasets.find((q) => q.path === f.path && q.detector === f.detector);
    if (gd?.curve) add('together', { mode: 'lines', x: X(f, gd.curve.x.map((v) => v * (unitScale(units?.x || f.info.x_unit, f.info.x_unit) ?? NaN)), sh), y: Y(gd.curve.y, c.norm === 'none' ? unitScale(units?.y || firstU, firstU) ?? NaN : 1), name: 'global fit', showlegend: false, line: { color, width: 2, dash: 'dash' } });
    if (grid) { // gaps leave room for tick labels and each panel's name; titles only where nothing stands beside or below
      const col = k % cols, row = Math.floor(k / cols), gx = cols > 1 ? 0.07 : 0, gy = rows > 1 ? Math.min(0.17, 0.5 / rows) : 0, w = (1 - gx * (cols - 1)) / cols, tall = (1 - gy * (rows - 1)) / rows, left = col * (w + gx), top = 1 - row * (tall + gy);
      layout[`xaxis${ax}`] = { ...FRAME, domain: [left, left + w], anchor: `y${ax}`, exponentformat: 'none', title: { text: k + cols >= n ? xLabel : '' } };
      layout[`yaxis${ax}`] = { ...FRAME, domain: [Math.max(0, top - tall), top], anchor: `x${ax}`, exponentformat: 'SI', title: { text: col ? '' : c.norm === 'none' ? yLabel : normTitle(c.norm) } };
      (layout.annotations ||= []).push({ text: labels.get(p), name: p, x: left, y: top, xref: 'paper', yref: 'paper', xanchor: 'left', yanchor: 'bottom', showarrow: false, font: { size: 11, color } });
    }
  });
  if (!grid) {
    layout.xaxis = { ...FRAME, title: { text: xLabel }, exponentformat: 'none' };
    layout.yaxis = { ...FRAME, title: { text: c.norm === 'none' ? [...yLabels].join(' / ') || 'Signal' : `${normTitle(c.norm)}${c.layout === 'waterfall' ? ', offset' : ''}` }, exponentformat: 'SI' };
  }
  const say = (list) => list.map((p) => called?.get(p) || labels.get(p) || itemLabel(p)).join(', ');
  if (c.logx && logFits(vis)) for (const k of Object.keys(layout)) if (/^xaxis/.test(k)) Object.assign(layout[k], { type: 'log' }, logTicks(data.flatMap((t) => t.x)));
  if (!grid && !raise) { // a run whose fit failed does not set the height of the others
    const bad = vis.filter((p) => statusOf(p) === 'FAIL'), ends = (list) => finiteExtent(data.filter((t) => list.includes(t.meta.run)).flatMap((t) => t.y)), [lo, hi] = ends(vis.filter((p) => !bad.includes(p))), [low, high] = ends(vis);
    if (bad.length && bad.length < n / 2 && hi > lo && high - low > 1.5 * (hi - lo)) { const pad = 0.06 * (hi - lo); layout.yaxis.range = [lo - pad, hi + pad]; notes.push(`Goes beyond the plot, its fit failed: ${say(bad)}`); }
  }
  if (other.length) notes.push(`Another unit or quantity, not drawn: ${say(other)}`);
  if (uncurved.length) notes.push(`No good fit, so scaled by its own points: ${say(uncurved)}`);
  if (unaligned.length) notes.push(`Not lined up, because there is no peak or fit: ${say(unaligned)}`);
  if (unmapped.length) notes.push(`Curve not drawn, because it was fitted to normalized data without saying how. Fit again: ${say(unmapped)}`);
  return { data, layout, notes };
}

// y range of the counted points and their bars, when points that do not count would more than double it; else null.
export function countedRange(pts, counted) {
  const span = (list) => finiteExtent(list.flatMap((q) => { const [down, up] = trendBars(q); return [q.v - (down || 0), q.v + (up || 0)]; }));
  const inside = pts.filter((q) => counted.includes(q.p));
  if (inside.length < 2 || inside.length === pts.length) return null;
  const [lo, hi] = span(inside), [low, high] = finiteExtent(pts.map((q) => q.v));
  if (!(hi > lo) || Math.max(high, hi) - Math.min(low, lo) <= 2 * (hi - lo)) return null;
  // Left-out points close by stay in view.
  const [a, b] = finiteExtent([lo, hi, ...pts.map((q) => q.v).filter((v) => v > 2 * lo - hi && v < 2 * hi - lo)]), pad = 0.15 * (b - a);
  return [a >= 0 ? Math.max(0, a - pad) : a - pad, b + pad];
}
export function trendFigure(pts, lines, names = null) {
  const { reg = null, zero = null, sat = null, peak = null } = lines || {};
  const c = C(), isTime = c.against === 'time', at = (v) => (isTime ? new Date(v) : v), xs = pts.map((q) => at(q.x)), sel = countedPoints(pts, c.sel, trendStatus).map((q) => q.p), bars = pts.map(trendBars);
  const data = [{ type: 'scatter', mode: 'markers', x: xs, y: pts.map((q) => q.v), error_y: { type: 'data', symmetric: false, array: bars.map((b) => b[1] || 0), arrayminus: bars.map((b) => b[0] || 0), visible: true, color: '#1D2330', thickness: 1.2, width: 4 }, meta: { role: 'points', own: pts.map((q) => colorOf(q.p, c.set.indexOf(q.p))) },
    marker: { size: 10, color: pts.map((q) => (sel.includes(q.p) ? colorOf(q.p, c.set.indexOf(q.p)) : '#FFFFFF')), line: { color: pts.map((q) => ({ FAIL: '#C0392B', WARN: '#C98A12' }[trendStatus(q.p)] || '#1D2330')), width: pts.map((q) => (['FAIL', 'WARN'].includes(trendStatus(q.p)) ? 2 : 1)) } },
    text: pts.map((q) => `${names?.get(q.p) || itemLabel(q.p)}${{ FAIL: ', failed fit', WARN: ', look at this fit' }[statusOf(q.p)] || ''}`), hovertemplate: '%{text}<br>%{y:.6g}<extra></extra>', customdata: pts.map((q) => q.p), name: c.param }];
  if (reg) { const [lo, hi] = finiteExtent(pts.filter((q) => sel.includes(q.p)).map((q) => q.x)); data.push({ type: 'scatter', mode: 'lines', x: [at(lo), at(hi)], y: [lo, hi].map((x) => reg.intercept + reg.slope * x), line: { color: '#3B4252', dash: 'dash', width: 1.4 }, name: 'linear trend', hoverinfo: 'skip', meta: { role: 'line' } }); }
  if (zero) { const top = Math.max(...pts.map((q) => q.x)); data.push({ type: 'scatter', mode: 'lines', x: [0, top], y: [0, zero.slope * top], line: { color: '#6B7380', dash: 'dot', width: 1.6 }, name: 'proportional to √power', hoverinfo: 'skip', meta: { role: 'zero' } }); }
  if (peak?.found) { const [lo, hi] = finiteExtent(pts.filter((q) => sel.includes(q.p)).map((q) => q.x)), x = Array.from({ length: 121 }, (_, i) => lo + (hi - lo) * i / 120); data.push({ type: 'scatter', mode: 'lines', x, y: x.map(peak.y), line: { color: '#3B4252', width: 1.8 }, name: 'parabola', hoverinfo: 'skip', meta: { role: 'line' } }); }
  if (sat?.saturates) { const top = Math.max(...pts.map((q) => q.x)), x = Array.from({ length: 121 }, (_, i) => top * i / 120); data.push({ type: 'scatter', mode: 'lines', x, y: x.map(sat.y), line: { color: '#3B4252', width: 1.8 }, name: 'saturation', hoverinfo: 'skip', meta: { role: 'line' } }); }
  const layout = { separators: '.', margin: { l: 70, r: 16, t: 10, b: 50 }, font: { family: 'Arial', size: 12 }, showlegend: false,
    xaxis: { ...FRAME, title: { text: xTitle(pts) }, type: isTime ? 'date' : 'linear', exponentformat: 'none' }, yaxis: { ...FRAME, title: { text: trendLabel() }, exponentformat: 'none' } };
  // A side the data leave open gets an arrow instead of a bar.
  layout.annotations = pts.flatMap((q, i) => bars[i].map((bar, up) => (bar === null ? { x: xs[i], y: q.v, text: '', showarrow: true, arrowhead: 2, arrowwidth: 1.2, arrowcolor: '#1D2330', ax: 0, ay: up ? 34 : -34, yshift: up ? 36 : -36 } : null)).filter(Boolean));
  // A left-out point far from the others does not set the scale: it is named at the edge instead.
  const yr = countedRange(pts, sel);
  if (yr) {
    if (zero || sat?.saturates) yr[0] = Math.min(0, yr[0]);
    layout.yaxis.range = yr;
    pts.forEach((q, i) => { const up = q.v > yr[1]; if (up || q.v < yr[0]) layout.annotations.push({ x: xs[i], y: up ? 1 : 0, yref: 'paper', yanchor: up ? 'top' : 'bottom', text: `${up ? '▲' : '▼'} ${fmt(q.v, 3)}`, showarrow: false, font: { size: 11, color: '#C0392B' }, hovertext: `${itemLabel(q.p)}: left out, off this scale` }); });
  }
  // One value, or several that are the same, without errors: Plotly would show one unit either side.
  else if (!zero && !reg && pts.length && bars.every((b) => !b[0] && !b[1])) { const [lo, hi] = finiteExtent(pts.map((q) => q.v)); if (lo === hi && lo) layout.yaxis.range = [lo - .3 * Math.abs(lo), lo + .3 * Math.abs(lo)]; }
  // Runs that share one time would be stretched over a millisecond: show half an hour either side.
  if (isTime && pts.length) { const [lo, hi] = finiteExtent(pts.map((q) => q.x)); if (hi - lo < 1000) layout.xaxis.range = [new Date(lo - 18e5), new Date(hi + 18e5)]; }
  if (!pts.length) Object.assign(layout, { xaxis: { visible: false }, yaxis: { visible: false }, annotations: [{ text: c.set.some((p) => freshResult(p)) ? 'No number to plot against here. Choose something else after “against”.' : 'Fit the runs to see how a value changes between them.', x: 0.5, y: 0.5, xref: 'paper', yref: 'paper', showarrow: false, font: { size: 13, color: '#6B7380' } }] });
  return { data, layout };
}
