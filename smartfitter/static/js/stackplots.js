// The plots of the Stacks page, as they are saved: white, framed, with units. On the screen they are dressed by drawPlot.
import { finiteExtent } from './numeric.js';
import { S } from './state.js';
import { fmt } from './util.js';
import { CMAP_GRADIENT } from './plot2d.js';
import { ST, keysOf, enough, zLabel, nmText } from './stackset.js';

export const DET_COLOR = { detector1: '#1F5FBF', detector2: '#E07B00' };
export const KEY_COLOR = { x: '#1F5FBF', y: '#C0392B', z: '#2E9E4F' };
const AX = { automargin: true, showline: true, mirror: true, ticks: 'outside', showgrid: true, gridcolor: '#ECEEF2', zeroline: false, exponentformat: 'none' };
const layoutOf = (extra) => ({ separators: '.', margin: { l: 72, r: 16, t: 14, b: 52 }, font: { family: 'Arial', size: 12, color: '#1D2330' }, showlegend: true, legend: { orientation: 'h', y: 1.02, yanchor: 'bottom', x: 0 }, paper_bgcolor: '#fff', plot_bgcolor: '#fff', ...extra });
const title = (text) => ({ standoff: 10, text });
const detName = (d) => d.replace('detector', 'Detector ');

// The stage axis an axis label names: "y", "Stage Y (µm)" -> y
export const keyOf = (a) => (String(a).toLowerCase().match(/(?:^|[^a-z])([xyz])(?:[^a-z]|$)/) || [])[1] || '';
// Stage x across and stage y up, as in Analyze and AutoFind, whichever of them the file stored first.
export function upright(sl) {
  const turn = keyOf(sl.axes[1]) === 'x' || (keyOf(sl.axes[0]) === 'z' && keyOf(sl.axes[1]) === 'y');
  return { turn, xs: turn ? sl.y : sl.x, ys: turn ? sl.x : sl.y, dx: turn ? sl.y_step : sl.x_step, dy: turn ? sl.x_step : sl.y_step, ax: turn ? [sl.axes[1], sl.axes[0]] : sl.axes,
    values: turn ? sl.x.map((_, j) => sl.y.map((__, i) => sl.values[i]?.[j] ?? null)) : sl.values };
}
export const rangeOf = (slices) => { let lo = Infinity, hi = -Infinity; for (const s of slices) for (const row of s.values || []) for (const v of row) if (v !== null && Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } return lo < hi ? [lo, hi] : null; };

export function mapFigure(sl, { same = false } = {}) {
  const { turn, xs, ys, dx, dy, ax: [ax0, ax1], values } = upright(sl), scale = same ? rangeOf(ST.stack.slices) : null, stops = (CMAP_GRADIENT[S.settings.colormap] || CMAP_GRADIENT.viridis).split(',');
  const name = (a) => (keyOf(a) ? `Stage ${keyOf(a).toUpperCase()} [µm]` : `${a} [µm]`);
  const data = [{ type: 'heatmap', x: xs, y: ys, z: values, colorscale: stops.map((c, i) => [i / (stops.length - 1), c.trim()]), ...(scale ? { zmin: scale[0], zmax: scale[1] } : {}), zsmooth: false, hoverongaps: false,
    colorbar: { thickness: 12, len: 0.9, title: { standoff: 10, text: sl.value_unit || 'map value', side: 'top' } }, hovertemplate: `${ax0} %{x:.6g} µm<br>${ax1} %{y:.6g} µm<br>%{z:.6g}<extra></extra>` }];
  const pt = ST.traj?.detectors?.[ST.det]?.points?.find((p) => p.file_name === sl.file_name), keys = ST.stack.plane_keys;
  if (pt?.linked) {
    const [kx, ky] = [ax0, ax1].map((a) => keyOf(a) || a);
    data.push({ type: 'scatter', mode: 'markers', x: [pt.pos[kx] ?? pt.pos[keys[turn ? 1 : 0]]], y: [pt.pos[ky] ?? pt.pos[keys[turn ? 0 : 1]]], marker: { symbol: 'circle-open', size: 26, color: '#FFFFFF', line: { color: '#FFFFFF', width: 2.2 } }, name: 'followed spot', hovertemplate: `FWHM ${fmt(pt.fwhm, 3)} µm<extra>followed spot</extra>`, showlegend: false });
  }
  const hx = (Number.isFinite(dx) ? dx : 1) / 2, hy = (Number.isFinite(dy) ? dy : 1) / 2, [x0, x1] = finiteExtent(xs), [y0, y1] = finiteExtent(ys); // half a pixel: the axes end with whole pixels
  return { data, layout: layoutOf({ showlegend: false, xaxis: { ...AX, showgrid: false, title: title(name(ax0)), constrain: 'domain', range: [x0 - hx, x1 + hx] }, yaxis: { ...AX, showgrid: false, title: title(name(ax1)), scaleanchor: 'x', scaleratio: 1, constrain: 'domain', range: [y0 - hy, y1 + hy] } }) };
}

const bars = (array, color) => ({ type: 'data', array, visible: true, color, thickness: 1.2, width: 4 });
const straight = (f, xs, color, more = {}) => { const [lo, hi] = finiteExtent(xs); return { type: 'scatter', mode: 'lines', x: [lo, hi], y: [f.intercept + f.slope * lo, f.intercept + f.slope * hi], line: { color, dash: 'dash', width: 1.4 }, showlegend: false, hoverinfo: 'skip', ...more }; };
// Two plots side by side over the same height axis.
const pair = (left, right) => layoutOf({ xaxis: { ...AX, domain: [0, 0.46], title: title(zLabel()) }, yaxis: { ...AX, title: title(left) }, xaxis2: { ...AX, domain: [0.56, 1], anchor: 'y2', matches: 'x', title: title(zLabel()) }, yaxis2: { ...AX, anchor: 'x2', title: title(right) } });

export function positionFigure() {
  const data = [];
  for (const [d, r] of Object.entries(ST.traj.detectors)) {
    const pts = r.points.filter((p) => p.linked), c = DET_COLOR[d] || '#444', x = pts.map((p) => p.z);
    keysOf().forEach((k, i) => {
      const at = i ? { xaxis: 'x2', yaxis: 'y2' } : {}, w = r.walk?.[k];
      data.push({ type: 'scatter', mode: 'markers', x, y: pts.map((p) => p.pos[k]), ...at, name: detName(d), legendgroup: d, showlegend: !i, marker: { color: c, size: 8 }, error_y: bars(pts.map((p) => p.err[k]), c), customdata: pts.map((p) => p.file_name),
        text: pts.map((p) => `${p.file_name.replace(/\.mat$/i, '')}<br>error: ${p.err_source}`), hovertemplate: `${k} %{y:.6g} ± %{error_y.array:.2g} µm<br>%{text}<extra>${detName(d)}</extra>` });
      if (w && w.slope !== null && enough(pts.length)) data.push(straight(w, x, c, { ...at, legendgroup: d }));
    });
  }
  const [a, b] = keysOf(); return { data, layout: pair(`${a} of the spot [µm]`, `${b} of the spot [µm]`) };
}
export function sizeFigure() {
  const data = [], unit = ST.stack?.slices?.[0]?.value_unit || 'map units';
  for (const [d, r] of Object.entries(ST.traj.detectors)) {
    const pts = r.points.filter((p) => p.linked), c = DET_COLOR[d] || '#444', both = { type: 'scatter', mode: 'lines+markers', x: pts.map((p) => p.z), customdata: pts.map((p) => p.file_name), name: detName(d), legendgroup: d, line: { color: c, width: 1.3 }, marker: { color: c, size: 7 } };
    data.push({ ...both, y: pts.map((p) => p.fwhm), hovertemplate: `%{y:.3g} µm<extra>${detName(d)}</extra>` }, { ...both, y: pts.map((p) => p.amplitude), xaxis: 'x2', yaxis: 'y2', showlegend: false, hovertemplate: `%{y:.4~s} ${unit}<extra>${detName(d)}</extra>` });
  }
  const layout = pair('FWHM, long axis [µm]', `Height of the spot [${unit}]`); layout.yaxis2.tickformat = '~s'; return { data, layout };
}
export function offsetFigure() {
  const o = ST.traj.offset, x = o.rows.map((r) => r.z), data = [];
  for (const k of keysOf()) {
    const c = KEY_COLOR[k] || '#444', f = o.fit_vs_z?.[k];
    data.push({ type: 'scatter', mode: 'markers', x, y: o.rows.map((r) => r.offset[k]), name: k, marker: { color: c, size: 8 }, error_y: bars(o.rows.map((r) => r.err[k]), c), hovertemplate: `${k} %{y:.4g} ± %{error_y.array:.2g} µm<extra></extra>` });
    if (f && f.slope !== null && x.length > 1) data.push(straight(f, x, c));
  }
  return { data, layout: layoutOf({ xaxis: { ...AX, title: title(zLabel()) }, yaxis: { ...AX, title: title(`${o.definition} [µm]`) } }) };
}
// Median and brightest pixels of each map: finds the sample plane even when no single spot can be followed.
export function brightness(slices) {
  return slices.map((s) => {
    const v = (s.values || []).flat().filter((q) => q !== null && Number.isFinite(q)).sort((a, b) => a - b), at = (q) => v[Math.min(v.length - 1, Math.floor(q * v.length))];
    return v.length ? { z: s.third_value, t: s.time, median: at(0.5), high: at(0.99), name: s.file_name } : null;
  }).filter(Boolean);
}
export const BRIGHT = [['high', 'Brightest 1 %', '#1F5FBF'], ['median', 'Median', '#6B7280']];
export function brightFigure() {
  // Maps taken again at the same heights are a series in time.
  const all = brightness(ST.stack.slices), again = all.length > 2 && all.every((r) => Number.isFinite(r.t)) && new Set(all.map((r) => Math.round(r.z * 100))).size <= all.length / 2, from = Math.min(...all.map((r) => r.t)), rows = again ? all.toSorted((a, b) => a.t - b.t).map((r) => ({ ...r, z: (r.t - from) / 60 })) : all, unit = ST.stack.slices[0].value_unit || 'map units';
  return { data: BRIGHT.map(([key, name, color]) => ({ type: 'scatter', mode: 'lines+markers', x: rows.map((r) => r.z), y: rows.map((r) => r[key]), customdata: rows.map((r) => r.name), name, line: { color, width: 1.4 }, marker: { color, size: 7 }, text: rows.map((r) => r.name.replace(/\.mat$/i, '')), hovertemplate: `%{y:.4g} ${unit}<br>%{text}<extra>${name}</extra>` })),
    layout: layoutOf({ xaxis: { ...AX, title: title(again ? 'Time since the first map [min]' : zLabel()) }, yaxis: { ...AX, tickformat: '~s', title: title(`Pixels [${unit}]`) } }) };
}
export function driftFigure() {
  const D = ST.drift, good = (D.drift || []).filter((d) => d.drift), t = good.map((d) => d.t_min), data = [];
  for (const k of keysOf()) {
    const c = KEY_COLOR[k] || '#444', f = D.drift_rate?.[k];
    data.push({ type: 'scatter', mode: 'lines+markers', x: t, y: good.map((d) => d.drift[k]), name: k, line: { color: c, width: 1 }, marker: { color: c, size: 8 }, customdata: good.map((d) => d.file_name), text: good.map((d) => `${d.file_name.replace(/\.mat$/i, '')}<br>${d.n_matched} of ${d.n_detected} spots found again`), hovertemplate: `${k} %{y:.4g} µm<br>%{text}<extra></extra>` });
    if (f && f.slope !== null) data.push(straight(f, t, c, { showlegend: true, name: `${k}: ${nmText(f)} nm/min` }));
    if (D.drift_rate_rest?.[k]) data.push({ type: 'scatter', mode: 'lines+markers', x: t, y: good.map((d) => d.stage[k]), name: `${k} from the stage`, line: { color: c, dash: 'dot', width: 1 }, marker: { symbol: 'circle-open', color: c, size: 8, line: { color: c, width: 1.5 } }, hovertemplate: `%{y:.4g} µm expected in ${k}, because the stage was not where it was sent<extra></extra>` });
  }
  // Named only when it is not the start each file recorded.
  const sources = [...new Set((D.files || []).map((q) => q.time_source))].filter((q) => !/recorded in the file/.test(q)).map((q) => q.replace(/ \(.*/, ''));
  return { data, layout: layoutOf({ xaxis: { ...AX, title: title(`Time since the first map${sources.length ? `, from the ${sources.join(' and ')}` : ''} [min]`) }, yaxis: { ...AX, title: title('Moved [µm]') } }) };
}
