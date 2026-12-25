// The plots of the AutoFind page, as they are saved: white, framed, with units. On the screen they are dressed by drawPlot.
import { finiteExtent } from './numeric.js';
import { S } from './state.js';
import { fmt } from './util.js';
import { CMAP_GRADIENT } from './plot2d.js';
import { ST, spotsOf, stepName, timeScale, WORDS } from './searchset.js';

export const KIND_COLOR = { coarse: '#8A9099', confirm: '#B07CC6', refine: '#EB6834', z: '#2A78D6', fine: '#1BAF7A', patch: '#7FB800', repeat: '#0E8F8F', other: '#B9B7AE' };
export const KIND_NAME = { coarse: 'Search', confirm: 'Check', refine: 'Closer look', z: 'Focus', fine: 'Fine map', patch: 'Fine patch', repeat: 'Repeat', other: 'Other scans', unassigned: 'Moving and deciding' };
export const PIN = { sure: ['star', 17, '#22A552'], maybe: ['diamond', 11, '#F2A81D'], range: ['circle', 8, '#E8762C'], no: ['x', 9, '#D23B3B'], none: ['circle', 7, '#8A9099'] };
export const RUN_COLOR = ['#1F5FBF', '#E07B00', '#1B9E77'];
const AX = { showline: true, mirror: true, ticks: 'outside', showgrid: false, zeroline: false, exponentformat: 'none', tickformat: '.6~g', automargin: true };
const layoutOf = (extra) => ({ separators: '.', margin: { l: 72, r: 16, t: 14, b: 52 }, font: { family: 'Arial', size: 12, color: '#1D2330' }, showlegend: true, legend: { orientation: 'h', y: 1.02, yanchor: 'bottom', x: 0 }, paper_bgcolor: '#fff', plot_bgcolor: '#fff', hovermode: 'closest', ...extra });
const title = (text) => ({ standoff: 10, text }), stage = (a) => title(`Stage ${String(a || '').toUpperCase()} [µm]`);
const square = (x, y, ax = ['x', 'y']) => ({ xaxis: { ...AX, title: stage(ax[0]), constrain: 'domain', range: x }, yaxis: { ...AX, title: stage(ax[1]), scaleanchor: 'x', scaleratio: 1, constrain: 'domain', range: y } });

// Quantity and unit of a map, e.g. "det1 (counts/s)".
export const quantity = (m) => { const [, name, unit] = /^(?:Reconstructed )?(?:AutoFind |Raw )?(.+?) \(([^;)]+)/.exec(m?.metric_label || '') || []; return name ? { name: name.replace(/^det(?=\d)/, 'Detector '), unit } : { name: 'Value', unit: '' }; };
export const scaleTitle = (m, br = '<br>') => { const { name, unit } = quantity(m); return `${ST.scale === 'linear' ? name : ST.scale === 'log' ? `log10 ${name}` : `log10 max(${name}, 1)`}${unit && unit !== 'dimensionless' ? `${br}(${unit})` : ''}`; };
export const scaled = (m) => (ST.scale === 'linear' ? m.values : m.values.map((row) => row.map((v) => (v === null || !Number.isFinite(v) ? null : ST.scale === 'log' ? (v > 0 ? Math.log10(v) : null) : Math.log10(Math.max(v, 1))))));
const stops = () => { const c = (CMAP_GRADIENT[S.settings.colormap] || CMAP_GRADIENT.viridis).split(','); return c.map((q, i) => [i / (c.length - 1), q.trim()]); };
// Colours from the 2nd to the 99.8th of the values in 100, so a single hot pixel does not hide the rest.
export function range(maps) {
  const v = maps.flatMap((m) => scaled(m).flat().filter((q) => q !== null && Number.isFinite(q))).sort((a, b) => a - b), at = (q) => v[Math.min(v.length - 1, Math.max(0, Math.round(q * v.length) - 1))];
  if (!v.length) return { cmin: 0, cmax: 1 }; const lo = at(0.02); return { cmin: lo, cmax: Math.max(at(0.998), lo + 1e-6) };
}
const kept = new WeakMap(); // the coloured values of a map in one scale, so a replay does not count them again
const zOf = (m) => { const k = kept.get(m); if (k?.scale === ST.scale) return k.z; const z = scaled(m); kept.set(m, { scale: ST.scale, z }); return z; };
const heat = (m, more = {}) => ({ type: 'heatmap', x: m.x, y: m.y, z: zOf(m), zsmooth: false, hoverongaps: false, coloraxis: 'coloraxis', name: stepName(m.scan), meta: { scan: m.scan.id }, hovertemplate: `x %{x:.6g}, y %{y:.6g} µm<br>%{z:.4g}<extra>${stepName(m.scan)}</extra>`, ...more });
const colorbar = (m) => ({ thickness: 12, len: 0.9, title: { text: scaleTitle(m), side: 'top' } });
const LEVELS = [['weakRatio', 1], ['strongRatio', 2.2]];
const contours = (m, run) => (ST.contours && ST.mode === 'ratio' && m.x.length > 1 && m.y.length > 1 ? LEVELS.filter(([k]) => typeof run.params[k] === 'number').map(([k, width]) => ({ type: 'contour', x: m.x, y: m.y, z: m.values, contours: { start: run.params[k], end: run.params[k], size: 1, coloring: 'none', showlabels: true }, showscale: false, line: { color: '#FFFFFF', width }, hoverinfo: 'skip', name: `${run.params[k]} × background`, showlegend: false })) : []);

// Everything in one place: the extent of a search, from its planned tiles and all it visited.
export function extentOf(run, maps) {
  const xs = maps.flatMap((m) => m.x_edges), ys = maps.flatMap((m) => m.y_edges);
  for (const s of run.scans) if (s.xLim && s.yLim) { xs.push(...s.xLim); ys.push(...s.yLim); }
  for (const p of spotsOf(run)) if (p.at) { xs.push(p.at[0]); ys.push(p.at[1]); }
  const wide = ([a, b]) => { const pad = 0.03 * (b - a || 1); return [a - pad, b + pad]; };
  return [wide(finiteExtent(xs, [0, 1])), wide(finiteExtent(ys, [0, 1]))];
}
const box = (s) => { const [x0, x1] = finiteExtent(s.xLim), [y0, y1] = finiteExtent(s.yLim); return [[x0, x1, x1, x0, x0, null], [y0, y0, y1, y1, y0, null]]; };
const dots = (name, at, marker, more = {}) => ({ type: 'scatter', mode: 'markers', name, x: at.map((p) => p[0]), y: at.map((p) => p[1]), marker, hovertemplate: `%{x:.6g}, %{y:.6g} µm<extra>${name}</extra>`, ...more });
// until: only what the search had seen by then, in seconds; null for all of it.
export function mapFigure(run, maps, { until = null, spot = '', hide = {} } = {}) {
  const seen = (t) => until === null || !(t > until), data = [], [rx, ry] = extentOf(run, maps), all = spotsOf(run);
  for (const m of maps) data.push(heat(m, { visible: seen(m.scan.end_t) }), ...contours(m, run).map((c) => ({ ...c, visible: seen(m.scan.end_t) })));
  if (!hide.outlines) for (const [kind, color] of Object.entries(KIND_COLOR)) {
    const mine = run.scans.filter((s) => s.kind === kind && s.xLim && s.yLim && seen(s.start_t)); if (!run.scans.some((s) => s.kind === kind && s.xLim)) continue;
    const parts = mine.map(box);
    data.push({ type: 'scatter', mode: 'lines', x: parts.flatMap((p) => p[0]), y: parts.flatMap((p) => p[1]), line: { color, width: 1, dash: kind === 'coarse' ? 'solid' : 'dot' }, name: kind === 'coarse' ? 'Planned tile' : KIND_NAME[kind], hoverinfo: 'skip', meta: { layer: 'outlines' } });
  }
  if (!hide.path) { const v = run.visits.filter((q) => seen(q.t)); data.push({ type: 'scatter', mode: 'lines+markers', x: v.map((q) => q.x), y: v.map((q) => q.y), line: { color: '#6B7280', width: 1 }, marker: { color: '#6B7280', size: 4 }, name: 'Way from tile to tile', text: v.map((q, i) => `Stop ${i + 1}${q.tile == null ? '' : `, tile ${q.tile}`}`), hovertemplate: '%{text}<extra></extra>' }); }
  if (!hide.finds) { const c = maps.filter((m) => seen(m.scan.end_t)).flatMap((m) => m.candidates || []); data.push(dots('Stands out', c.map((q) => [q.pos1, q.pos2]), { symbol: 'circle-open', size: 11, color: '#1F5FBF', line: { width: 1.6 } }, { text: c.map((q) => `${fmt(q.ratio, 3)} × background`), hovertemplate: '%{text}<extra>Stands out, found again here</extra>' })); }
  for (const [state, [symbol, size, color]] of Object.entries(PIN).reverse()) {
    const mine = all.filter((p) => p.state === state && p.at); if (!mine.length || hide[state]) continue; const now = mine.filter((p) => seen(p.from));
    data.push(dots(WORDS[state], now.map((p) => p.at), { symbol, size, color, line: { color: '#FFFFFF', width: 1.4 } }, { customdata: now.map((p) => p.id), text: now.map((p) => `${p.id}${p.counts === null ? '' : `<br>${Math.round(p.counts).toLocaleString('en-US')} counts/s above background`}${Number.isFinite(p.ratio) ? `<br>${fmt(p.ratio, 3)} × background` : ''}`), hovertemplate: `%{text}<extra>${WORDS[state]}</extra>`, meta: { pins: true } }));
  }
  if (!hide.ends) for (const [field, name, symbol] of [['start', 'Start', 'square-open'], ['final_position', run.final_position_source === 'L.finalPosition' ? 'End' : 'Last saved position', 'cross-thin-open']]) {
    const p = run[field]; if (p?.length >= 2 && p.slice(0, 2).every(Number.isFinite) && (field === 'start' || until === null)) data.push(dots(name, [p], { symbol, size: field === 'start' ? 15 : 20, color: '#1D2330', line: { color: '#1D2330', width: 1.8 } }));
  }
  const on = all.find((p) => p.id === spot && p.at && seen(p.from));
  if (on) data.push(dots('Chosen', [on.at], { symbol: 'circle-open', size: 27, color: '#1D2330', line: { color: '#1D2330', width: 4 } }, { hoverinfo: 'skip', hovertemplate: undefined, showlegend: false, meta: { ring: true } }), dots('Chosen', [on.at], { symbol: 'circle-open', size: 27, color: '#FFFFFF', line: { color: '#FFFFFF', width: 2 } }, { hoverinfo: 'skip', hovertemplate: undefined, showlegend: false, meta: { ring: true } }));
  return { data, layout: layoutOf({ ...square(rx, ry, maps[0]?.axes), coloraxis: { ...range(maps), colorscale: stops(), showscale: !!maps.length, colorbar: colorbar(maps[0]) } }) };
}
// One scan of a spot, with the position the search wrote down for it.
export function nearFigure(m, pos, run) {
  const data = [heat(m), ...contours(m, run)], half = (e) => [e[0], e.at(-1)];
  if (pos?.length >= 2) data.push(dots('Position in the log', [pos], { symbol: 'circle-open', size: 20, color: '#FFFFFF', line: { color: '#FFFFFF', width: 2 } }, { showlegend: false }));
  return { data, layout: layoutOf({ showlegend: false, ...square(finiteExtent(half(m.x_edges)), finiteExtent(half(m.y_edges)), m.axes), coloraxis: { ...range([m]), colorscale: stops(), colorbar: colorbar(m) } }) };
}
export function focusFigure(zs, at) {
  const { name, unit } = quantity(zs[0]);
  return { data: zs.map((m) => { const back = /_rev/.test(m.scan.label), c = back ? '#E07B00' : '#1F5FBF'; return { type: 'scatter', mode: 'lines+markers', x: m.z, y: m.values, name: stepName(m.scan), meta: { role: 'data', scan: m.scan.id }, line: { color: c, width: 1.5, dash: back ? 'dash' : 'solid' }, marker: { color: c, size: 6 }, hovertemplate: `z %{x:.7g} µm<br>%{y:.4g} ${unit}<extra>${stepName(m.scan)}</extra>` }; }),
    layout: layoutOf({ showlegend: zs.length > 1, xaxis: { ...AX, title: title('Stage Z (smaller is higher) [µm]') }, yaxis: { ...AX, tickformat: '~s', showgrid: true, gridcolor: '#ECEEF2', title: title(`${name}${unit && unit !== 'dimensionless' ? ` [${unit}]` : ''}`) }, shapes: Number.isFinite(at) ? [{ type: 'line', x0: at, x1: at, yref: 'paper', y0: 0, y1: 1, line: { color: '#C0392B', width: 1.4, dash: 'dot' } }] : [] }) };
}
// How far a spot stood out each time it was scanned.
export function ratioFigure(g) {
  const [k, u] = timeScale(g.ratios.at(-1).t), bleached = g.bleaching_events || [];
  return { data: [{ type: 'scatter', mode: 'lines+markers', x: g.ratios.map((r) => r.t / k), y: g.ratios.map((r) => r.ratio), name: 'Above background', meta: { role: 'data' }, line: { color: '#1F5FBF', width: 1.5 }, marker: { color: '#1F5FBF', size: 8 }, text: g.ratios.map((r) => (/^rounded/.test(r.source) ? 'rounded, from the message in the log' : 'from the log')), hovertemplate: '%{y:.4g} × background<br>%{text}<extra></extra>' }],
    layout: layoutOf({ showlegend: false, xaxis: { ...AX, title: title(`Time in the search [${u}]`) }, yaxis: { ...AX, rangemode: 'tozero', showgrid: true, gridcolor: '#ECEEF2', title: title('Peak / background') }, shapes: bleached.map((e) => ({ type: 'line', x0: e.t / k, x1: e.t / k, yref: 'paper', y0: 0, y1: 1, line: { color: '#E07B00', width: 1.4, dash: 'dot' } })) }) };
}
// Several searches in the same stage coordinates, each with its own colour range: nothing is moved to fit.
export function togetherFigure(runs, mapsFor) {
  const data = [], axes = {}, xs = [], ys = [];
  runs.forEach((r, i) => {
    const maps = mapsFor(r.source), axis = `coloraxis${i ? i + 1 : ''}`, c = RUN_COLOR[i], [x, y] = extentOf(r, maps); xs.push(...x); ys.push(...y);
    axes[axis] = { ...range(maps), colorscale: [[0, 'rgba(255,255,255,0)'], [1, c]], showscale: false };
    data.push(...maps.map((m) => heat(m, { coloraxis: axis, opacity: 0.75, hoverinfo: 'skip', hovertemplate: undefined })));
    const parts = r.scans.filter((s) => s.kind === 'coarse' && s.xLim && s.yLim).map(box), name = r.run_id;
    data.push({ type: 'scatter', mode: 'lines', x: parts.flatMap((p) => p[0]), y: parts.flatMap((p) => p[1]), line: { color: c, width: 1.2, dash: ['solid', 'dash', 'dot'][i] }, marker: { color: c }, name, meta: { run: r.source }, hoverinfo: 'skip' });
    const kept = spotsOf(r).filter((p) => p.particle && p.at); if (kept.length) data.push(dots(`${name}: particles`, kept.map((p) => p.at), { symbol: 'star', size: 15, color: c, line: { color: '#FFFFFF', width: 1.4 } }, { showlegend: false, meta: { run: r.source } }));
  });
  return { data, layout: layoutOf({ ...square(finiteExtent(xs, [0, 1]), finiteExtent(ys, [0, 1])), ...axes }) };
}
