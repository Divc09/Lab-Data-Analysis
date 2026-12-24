import {canonical} from './analysisidentity.js';
import { finiteExtent } from './numeric.js';
// Stacks workspace: z-stack of 2D maps, spot trajectory through z, and drift across sequential maps.
// Maps are shown at native resolution (no interpolation, no regridding) with equal axis scaling.
import { call } from './api.js';
import { S, emit, detLabel, recordResult, acquisitionTime } from './state.js';
import { h, mount, select, field, num, fmt, fmtPm, toast, basename, dirname, tag, startPanel, fitToCard, fmtDate, fmtTime, mapSize, fileLabel } from './util.js';
import { copyText } from './export.js';

const UNITS = 'µm';
const DET_COLOR = { detector1: '#1F6FB5', detector2: '#E07B00' };
const KEY_COLOR = { x: '#1F6FB5', y: '#C0392B' };
const OBSERVABLES = [['auto', 'Auto fluorescence (raw counts)'], ['value', 'Map value (selected mode)'], ['signal', 'Signal'], ['reference', 'Reference'], ['difference', 'Reference − signal']];

// Persistent across view switches.
const STACK_DEFAULTS = {
  sel: [], det: 'detector1', source: 'auto', both: true,
  polarity: 'Auto', threshold: 3, maxJump: 3, gate: 3,
  stack: null, traj: null, drift: null, built: '', idx: 0, busy: '', peekTries: 0,
};
const ST = S.stack;
Object.assign(ST,{...STACK_DEFAULTS,...ST});
const els = {};
let nameFilter = '', filterCaret = null, listTop = 0, startOf = {}, waiting = 0;

const peekOf = (p) => S.library.peeks[p] || S.files[p]?.info || null;
const detectorCount = (info) => Array.isArray(info?.detectors) ? info.detectors.length : (info?.detectors || 1);
const is2d = (p) => peekOf(p)?.dim === 'scan2d';
const axisKeys = (info) => (info?.axes || []).map((a) => String(a).trim().toLowerCase().replace(/[^xyz]/g, ''));
// Both maps cover the same place: along each axis they share at least half of the smaller one. From the saved coordinates.
export function samePlace(a, b) {
  const ka = axisKeys(a), kb = axisKeys(b);
  if (!a?.extent || !b?.extent || ka.length !== 2 || !ka.every((k) => k && kb.includes(k))) return false;
  return ka.every((k, i) => {
    const [a0, a1] = a.extent[i], [b0, b1] = b.extent[kb.indexOf(k)];
    return Math.min(a1, b1) - Math.max(a0, b0) >= 0.5 * Math.min(a1 - a0, b1 - b0);
  });
}
const isXY = (p) => {
  const info = peekOf(p);
  if (!info) return false;
  const ax = axisKeys(info);
  return ax.length === 2 ? ax.includes('x') && ax.includes('y') : info.tag === 'XY';
};
// The folder's own files and those of the Rehone_* runs inside it, which the Library lists with it.
const listedFiles = () => { const l = S.library.listing; return [...(l?.files || []), ...(S.library.mergeRehone === false ? [] : (l?.groups || []).flatMap((g) => g.files))]; };
const startSeconds = (p, listed) => { const t = acquisitionTime({ mtime: listed?.mtime, started: peekOf(p)?.started ?? listed?.started }, p) / 1000; return Number.isFinite(t) ? t : null; };
function candidates() {
  const lib = S.library;
  const listed = Object.fromEntries(listedFiles().map((f) => [f.path, f]));
  const all = [...new Set([...Object.keys(listed), ...lib.extra, ...Object.keys(S.files)])].filter(is2d);
  // In the order they were measured.
  const at = Object.fromEntries(all.map((p) => [p, startSeconds(p, listed[p])]));
  startOf = at;
  return all.sort((a, b) => (at[a] || 0) - (at[b] || 0) || basename(a).localeCompare(basename(b), undefined, { numeric: true }));
}
const selKey = () => JSON.stringify([ST.sel, ST.det, ST.source]);
const zKind = (src) => (!src ? 'none' : src.startsWith('metadata') ? 'metadata' : src.includes('assumed') ? 'filename (assumed)' : 'filename');

function zLabel() {
  const sl = ST.stack?.slices || [];
  const kinds = [...new Set(sl.map((s) => zKind(s.third_source)))];
  const ax = ST.stack?.third_axis || 'z';
  const from = kinds.length === 1 ? kinds[0] : kinds.join(' + ');
  return from === 'metadata' ? `stage ${ax} (${UNITS})` : `${ax} (${UNITS}; from ${from}, not verified)`;
}

// ------------------------------------------------------------------ actions
const run = async (label, fn) => {
  ST.busy = label; emit();
  try {
    await fn();
    for(const result of [ST.stack,ST.traj,ST.drift])if(result?.analysis)recordResult({detector:ST.det},result);
  } catch (e) { /* toast shown by api */ } finally { ST.busy = ''; emit(); }
};
const baseOpts = () => ({ source: ST.source, polarity: ST.polarity, threshold: ST.threshold });

async function buildStack() {
  if (ST.sel.length < 1) { toast('Select at least one 2D map.'); return; }
  ST.stack = await call('stack_build', { paths: ST.sel, detector: ST.det, mode: 'contrast', opts: { source: ST.source, include_maps: true } }, { label: 'Building stack' });
  ST.built = selKey(); ST.idx = Math.min(ST.idx, Math.max(0, ST.stack.slices.length - 1)); ST.traj = null;
}

async function trackZ() {
  if (ST.sel.length < 2) { toast('Select at least two maps for a z trajectory.'); return; }
  if (!ST.stack || ST.built !== selKey()) await buildStack();
  if (ST.stack.slices && ST.stack.slices.length < 2) { ST.traj = null; return; } // the main panel explains what is missing
  const dets = [ST.det];
  const other = ST.det === 'detector1' ? 'detector2' : 'detector1';
  if (ST.both && ST.sel.every((p) => detectorCount(peekOf(p)) > 1)) dets.push(other);
  ST.traj = await call('stack_trajectory', { paths: ST.sel, detectors: dets, mode: 'contrast', opts: { ...baseOpts(), max_jump_fwhm: ST.maxJump } }, { label: 'Tracking spot through z' });
}

async function trackDrift() {
  if (ST.sel.length < 2) { toast('Select at least two maps to measure drift.'); return; }
  ST.drift = await call('track_spots', { paths: ST.sel, detector: ST.det, mode: 'contrast', opts: { ...baseOpts(), gate_fwhm: ST.gate } }, { label: 'Tracking drift' });
}

// ------------------------------------------------------------------ tables / export
// A stack whose files were all skipped reports blank plane keys; look past it.
const keysOf = () => [ST.traj, ST.stack, ST.drift].map((r) => r?.plane_keys).find((k) => k?.every(Boolean)) || ['x', 'y'];

// A line through one or two points says nothing about a walk: results need a spot in at least three maps
// (or in every map of a two-map stack).
const enough = (n) => n >= Math.min(3, ST.traj?.n_maps || ST.stack?.slices?.length || 3) && n >= 2;
const linkedCount = (r) => r.points.filter((p) => p.linked).length;
const followed = () => Object.values(ST.traj?.detectors || {}).some((r) => enough(linkedCount(r)));
function walkRows() {
  const out = [];
  for (const [d, r] of Object.entries(ST.traj?.detectors || {})) {
    for (const k of keysOf()) {
      const w = r.walk?.[k];
      if (w && enough(w.n)) out.push({ det: d, key: k, n: w.n, slope: w.slope, se: w.slope_se, r2: w.r_squared, units: `${k} per ${ST.traj.third_axis} (${UNITS})` });
    }
  }
  return out;
}
function offsetRows() {
  const o = ST.traj?.offset;
  if (!o) return [];
  return keysOf().map((k) => ({ key: k, ...(o.fit_vs_z?.[k] || {}) })).filter((r) => r.n > 0);
}
// The offset itself, not its extrapolation to z = 0 (the stage sits near z = 10 000 µm, so that number means nothing).
function meanOffset(key) {
  const v = (ST.traj?.offset?.rows || []).map((r) => r.offset[key]).filter(Number.isFinite), n = v.length;
  if (!n) return '–';
  const m = v.reduce((a, b) => a + b, 0) / n;
  return n > 1 ? fmtPm(m, Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1) / n)) : fmt(m, 3);
}
function driftRows() {
  return keysOf().map((k) => ({ key: k, ...(ST.drift?.drift_rate?.[k] || {}) })).filter((r) => r.n > 1); // one point is the zero of the scale, not a rate
}
function sliceRows() {
  const out = [];
  for (const [d, r] of Object.entries(ST.traj?.detectors || {})) for (const p of r.points) out.push({ det: d, ...p });
  if (!out.length) for (const s of ST.stack?.slices || []) out.push({ det: s.detector, z: s.third_value, z_source: s.third_source, file_name: s.file_name, linked: null });
  return out;
}
const stackRequest = (kind) => ({
  paths: ST.sel,
  ...(kind === 'stack_trajectory'
    ? {
        detectors:
          ST.both && ST.sel.every((p) => detectorCount(peekOf(p)) > 1)
            ? [ST.det, ST.det === 'detector1' ? 'detector2' : 'detector1']
            : [ST.det],
      }
    : { detector: ST.det }),
  mode: 'contrast',
  opts:
    kind === 'stack_build'
      ? { source: ST.source, include_maps: true }
      : kind === 'stack_trajectory'
        ? { ...baseOpts(), max_jump_fwhm: ST.maxJump }
        : { ...baseOpts(), gate_fwhm: ST.gate },
});
const sourceChecks = new Map();
function historicalWarnings() {
  const out = [];
  for (const [label, r] of [
    ['Stack', ST.stack],
    ['Trajectory', ST.traj],
    ['Drift', ST.drift],
  ]) {
    if (!r) continue;
    const env = r.analysis,
      check = env && sourceChecks.get(env.signature);
    if (!env || env.unverified) out.push(`${label}: unverified saved result; rebuild to verify.`);
    else if (canonical(env.settings) !== canonical(stackRequest(env.kind)))
      out.push(`${label}: historical result; selected sources or options changed.`);
    else if (check && !check.fresh) out.push(`${label}: historical result; ${check.reason}.`);
    else if (!check) out.push(`${label}: checking source revisions…`);
  }
  return out;
}
function checkSources() {
  for (const r of [ST.stack, ST.traj, ST.drift]) {
    const env = r?.analysis;
    if (!env || env.unverified) continue;
    const old = sourceChecks.get(env.signature);
    if (old?.pending || (old && Date.now() - old.checked < 2000)) continue;
    sourceChecks.set(env.signature, { ...old, pending: true });
    call('validate_analysis', { analysis: env }, { quiet: true })
      .then((check) => {
        sourceChecks.set(env.signature, { ...check, checked: Date.now() });
        emit();
      })
      .catch(() => {
        sourceChecks.set(env.signature, { fresh: false, reason: 'Source verification unavailable', checked: Date.now() });
        emit();
      });
  }
}
function warnings() {
  const skipped = (ST.stack?.skipped || []).map((s) => basename(s.path)); // already listed, with the reason, under Skipped
  return [
    ...new Set([...historicalWarnings(), ...(ST.stack?.warnings || []).filter((w) => !(/excluded\.$/.test(w) && skipped.some((n) => w.startsWith(`${n}:`)))), ...(ST.traj?.warnings || []), ...(ST.drift?.warnings || [])]),
  ];
}

function csvText(sep = '\t') {
  const q = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return sep === ',' && /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const row = (a) => a.map(q).join(sep);
  const out = [`# SmartFitter stack results; positions in ${UNITS}; z provenance per slice below`,...['stack','traj','drift'].filter(k=>ST[k]).map(k=>'# '+k+' analysis '+JSON.stringify(ST[k].analysis || {unverified:true}))];
  const walk = walkRows();
  if (walk.length) {
    out.push('', '# Walk slope vs z (OLS; SE from scatter about the line)', row(['detector', 'axis', 'n', 'slope', 'slope_SE', 'R2', 'units']));
    walk.forEach((r) => out.push(row([r.det, r.key, r.n, r.slope, r.se, r.r2, r.units])));
  }
  const off = offsetRows();
  if (off.length) {
    out.push('', `# Detector offset vs z (${ST.traj.offset.definition})`, row(['axis', 'n', 'slope_per_z', 'slope_SE', 'intercept', 'R2']));
    off.forEach((r) => out.push(row([r.key, r.n, r.slope, r.slope_se, r.intercept, r.r_squared])));
  }
  const sl = sliceRows();
  if (sl.length) {
    out.push('', '# Per-slice results', row(['detector', 'file', 'z', 'z_source', 'linked', 'x', 'x_err', 'y', 'y_err', 'FWHM', 'amplitude', 'SNR', 'err_source']));
    const [k0, k1] = keysOf();
    sl.forEach((p) => out.push(row([p.det, p.file_name, p.z, p.z_source, p.linked, p.pos?.[k0], p.err?.[k0], p.pos?.[k1], p.err?.[k1], p.fwhm, p.amplitude, p.snr, p.err_source])));
  }
  const dr = driftRows();
  if (dr.length) {
    out.push('', '# Drift rate (OLS of cumulative common-mode displacement vs time)', row(['axis', 'n', 'rate_per_min', 'rate_SE', 'intercept', 'R2', 'units']));
    dr.forEach((r) => out.push(row([r.key, r.n, r.slope, r.slope_se, r.intercept, r.r_squared, r.units])));
    const rest = Object.entries(ST.drift.drift_rate_rest || {});
    if (rest.length) out.push('', '# Drift rate after taking off the displacement expected from the stage read-back', row(['axis', 'n', 'rate_per_min', 'rate_SE', 'intercept', 'R2', 'units']), ...rest.map(([k, r]) => row([k, r.n, r.slope, r.slope_se, r.intercept, r.r_squared, `${k} µm per minute`])));
    out.push('', '# Drift vs time', row(['file', 't_min', 'n_detected', 'n_matched', ...keysOf().flatMap((k) => [`drift_${k}`, `expected_from_stage_${k}`])]));
    (ST.drift.drift || []).forEach((d) => out.push(row([d.file_name, d.t_min, d.n_detected, d.n_matched, ...keysOf().flatMap((k) => [d.drift?.[k], d.stage?.[k]])])));
  }
  const w = warnings();
  if (w.length) { out.push('', '# Warnings'); w.forEach((x) => out.push(q(x))); }
  return out.join('\n');
}

async function saveCsv() {
  const p = await call('dialog', { kind: 'save', title: 'Save stack results', filename: 'stack_results.csv', directory: S.library.folder || '' });
  if (!p) return;
  await call('write_text', { path: p.endsWith('.csv') ? p : `${p}.csv`, text: csvText(',') });
  toast('Saved stack results', 'ok');
}

export const hasStackResults = () => !!(walkRows().length || driftRows().length || sliceRows().length);
export const saveStackResults = () => saveCsv();
export const copyStackResults = () => copyText(csvText('\t'), 'Stack results copied');

// ------------------------------------------------------------------ plots
const AX = { automargin: true, showline: true, mirror: true, ticks: 'outside', showgrid: true, gridcolor: '#ECEEF2', zeroline: false, exponentformat: 'none' };
const LAYOUT = (extra = {}) => ({ separators: '.', margin: { l: 72, r: 16, t: 14, b: 52 }, font: { family: 'Arial', size: 12, color: '#1D2330' }, showlegend: true, legend: { orientation: 'h', y: 1.02, yanchor: 'bottom', x: 0 }, paper_bgcolor: '#fff', plot_bgcolor: '#fff', ...extra });
const CFG = { responsive: true, displayModeBar: false };
const plot = (name) => (els[name] = els[name] || fitToCard(h('div', { class: 'plot' })));

// The stage axis an axis label names: "y", "Stage Y (µm)" -> y
const keyOf = (a) => (String(a).toLowerCase().match(/(?:^|[^a-z])([xyz])(?:[^a-z]|$)/) || [])[1] || '';
function drawSlice() {
  const sl = ST.stack?.slices?.[ST.idx];
  if (!sl || !sl.values) return;
  // Stage x across and stage y up, as in Analyze and AutoFind, whichever of them the file stored first.
  const turn = keyOf(sl.axes[1]) === 'x' || (keyOf(sl.axes[0]) === 'z' && keyOf(sl.axes[1]) === 'y');
  const [xs, ys, dx, dy] = turn ? [sl.y, sl.x, sl.y_step, sl.x_step] : [sl.x, sl.y, sl.x_step, sl.y_step];
  const [ax0, ax1] = turn ? [sl.axes[1], sl.axes[0]] : sl.axes;
  const values = turn ? ys.map((_, j) => xs.map((_, i) => sl.values[i]?.[j] ?? null)) : sl.values;
  const traces = [{ type: 'heatmap', x: xs, y: ys, z: values, colorscale: 'Viridis', zsmooth: false, hoverongaps: false,
    colorbar: { thickness: 12, len: 0.9, title: { standoff: 10, text: sl.value_unit || 'map value', side: 'top' } }, hovertemplate: `${ax0} %{x:.6g}<br>${ax1} %{y:.6g}<br>%{z:.6g}<extra></extra>` }];
  const pt = ST.traj?.detectors?.[ST.det]?.points?.find((p) => p.file_name === sl.file_name);
  const keys = ST.stack.plane_keys;
  if (pt?.linked) {
    const kx = [ax0, ax1].map((a) => keyOf(a) || a);
    traces.push({ type: 'scatter', mode: 'markers', x: [pt.pos[kx[0]] ?? pt.pos[keys[turn ? 1 : 0]]], y: [pt.pos[kx[1]] ?? pt.pos[keys[turn ? 0 : 1]]], marker: { symbol: 'cross-thin', size: 18, line: { color: '#FFFFFF', width: 2.5 } },
      name: 'tracked spot', hovertemplate: `FWHM ${fmt(pt.fwhm, 3)}<extra>tracked spot</extra>`, showlegend: false });
  }
  const hx = (Number.isFinite(dx) ? dx : 1) / 2, hy = (Number.isFinite(dy) ? dy : 1) / 2; // half a pixel: the axis frames whole pixels
  const layout = LAYOUT({ margin: { l: 72, r: 16, t: 14, b: 52 }, showlegend: false,
    xaxis: { ...AX, showgrid: false, title: { standoff: 10, text: `${ax0} (${UNITS})` }, constrain: 'domain', autorange: false, range: [finiteExtent(xs)[0] - hx, finiteExtent(xs)[1] + hx] },
    yaxis: { ...AX, showgrid: false, title: { standoff: 10, text: `${ax1} (${UNITS})` }, scaleanchor: 'x', scaleratio: 1, constrain: 'domain', autorange: false, range: [finiteExtent(ys)[0] - hy, finiteExtent(ys)[1] + hy] } });
  Plotly.react(plot('slice'), traces, layout, CFG);
  if (els.sliceInfo) {
    els.sliceInfo.textContent = `Slice ${ST.idx + 1}/${ST.stack.slices.length} · ${sl.file_name} · ${ST.stack.third_axis} = ${fmt(sl.third_value, 7)} µm${zKind(sl.third_source) === 'metadata' ? '' : ` [${zKind(sl.third_source)}]`} · ${sl.shape[1]} × ${sl.shape[0]} px · step ${fmt(dx, 4)} × ${fmt(dy, 4)} ${UNITS}`;
    els.sliceInfo.style.color = zKind(sl.third_source) === 'metadata' ? '' : 'var(--warn)';
  }
}

function drawTraj() {
  const T = ST.traj;
  if (!T) return;
  const [k0, k1] = keysOf();
  const traces = [];
  for (const [d, r] of Object.entries(T.detectors)) {
    const pts = r.points.filter((p) => p.linked);
    const c = DET_COLOR[d] || '#444';
    const name = detLabel({ labels: {} }, d);
    [k0, k1].forEach((k, i) => {
      const ya = i === 0 ? 'y' : 'y2';
      traces.push({ type: 'scatter', mode: 'markers', x: pts.map((p) => p.z), y: pts.map((p) => p.pos[k]), xaxis: 'x', yaxis: ya, name: `${name}`, legendgroup: d, showlegend: i === 0,
        marker: { color: c, size: 8 }, error_y: { type: 'data', array: pts.map((p) => p.err[k]), visible: true, color: c, thickness: 1.2, width: 4 },
        text: pts.map((p) => `${p.file_name}<br>z source: ${p.z_source}<br>err: ${p.err_source}`), hovertemplate: `${k} %{y:.6g} ± %{error_y.array:.2g}<br>z %{x:.6g}<br>%{text}<extra>${name}</extra>` });
      const w = r.walk?.[k];
      if (w && w.slope !== null && enough(pts.length)) {
        const zs = pts.map((p) => p.z), [lo, hi] = finiteExtent(zs);
        traces.push({ type: 'scatter', mode: 'lines', x: [lo, hi], y: [w.intercept + w.slope * lo, w.intercept + w.slope * hi], xaxis: 'x', yaxis: ya, line: { color: c, dash: 'dash', width: 1.4 }, legendgroup: d, showlegend: false, hoverinfo: 'skip' });
      }
    });
  }
  const layout = LAYOUT({ xaxis: { ...AX, title: { standoff: 10, text: zLabel() }, anchor: 'y2' },
    yaxis: { ...AX, domain: [0.56, 1], title: { standoff: 10, text: `${k0} centre (${UNITS})` } }, yaxis2: { ...AX, domain: [0, 0.44], anchor: 'x', title: { standoff: 10, text: `${k1} centre (${UNITS})` } } });
  Plotly.react(plot('traj'), traces, layout, CFG);
}

// Median and brightest pixels of each map: finds the sample plane even when no single spot can be followed.
export function brightness(slices) {
  return slices.map((s) => {
    const v = (s.values || []).flat().filter((q) => q !== null && Number.isFinite(q)).sort((a, b) => a - b);
    const at = (q) => v[Math.min(v.length - 1, Math.floor(q * v.length))];
    return v.length ? { z: s.third_value, median: at(0.5), high: at(0.99), name: s.file_name } : null;
  }).filter(Boolean);
}
function drawBright() {
  const rows = brightness(ST.stack?.slices || []);
  if (rows.length < 2) return;
  const c = DET_COLOR[ST.stack.detector] || '#444', unit = ST.stack.slices[0].value_unit || 'map units';
  const line = (key, name, dash, color) => ({ type: 'scatter', mode: 'lines+markers', x: rows.map((r) => r.z), y: rows.map((r) => r[key]), name, line: { color, width: 1.4, dash }, marker: { color, size: 7 },
    text: rows.map((r) => r.name), hovertemplate: `%{y:.4g} ${unit}<br>z %{x:.6g} µm<br>%{text}<extra>${name}</extra>` });
  Plotly.react(plot('bright'), [line('high', 'Brightest 1 % (threshold)', 'solid', c), line('median', 'Median', 'dot', '#6B7280')],
    LAYOUT({ xaxis: { ...AX, title: { standoff: 10, text: zLabel() } }, yaxis: { ...AX, tickformat: '~s', title: { standoff: 10, text: `pixel value (${unit})` } } }), CFG);
}

function drawShape() {
  const T = ST.traj;
  if (!T) return;
  const traces = [];
  for (const [d, r] of Object.entries(T.detectors)) {
    const pts = r.points.filter((p) => p.linked);
    const c = DET_COLOR[d] || '#444';
    const name = detLabel({ labels: {} }, d);
    traces.push({ type: 'scatter', mode: 'lines+markers', x: pts.map((p) => p.z), y: pts.map((p) => p.fwhm), yaxis: 'y', name, legendgroup: d, line: { color: c, width: 1.3 }, marker: { color: c, size: 7 } });
    traces.push({ type: 'scatter', mode: 'lines+markers', x: pts.map((p) => p.z), y: pts.map((p) => p.amplitude), yaxis: 'y2', name, legendgroup: d, showlegend: false, line: { color: c, width: 1.3 }, marker: { color: c, size: 7 } });
  }
  const layout = LAYOUT({ xaxis: { ...AX, title: { standoff: 10, text: zLabel() }, anchor: 'y2' },
    yaxis: { ...AX, domain: [0.56, 1], title: { standoff: 10, text: `FWHM (major, ${UNITS})` } }, yaxis2: { ...AX, domain: [0, 0.44], anchor: 'x', title: { standoff: 10, text: `amplitude (${ST.stack?.slices?.[0]?.value_unit || 'map units'})` }, tickformat: '~s' } });
  Plotly.react(plot('shape'), traces, layout, CFG);
}

function drawOffset() {
  const o = ST.traj?.offset;
  if (!o) return;
  const traces = [];
  for (const k of keysOf()) {
    const rows = o.rows;
    const c = KEY_COLOR[k] || '#444';
    traces.push({ type: 'scatter', mode: 'markers', x: rows.map((r) => r.z), y: rows.map((r) => r.offset[k]), name: `${k} offset`, marker: { color: c, size: 8 },
      error_y: { type: 'data', array: rows.map((r) => r.err[k]), visible: true, color: c, thickness: 1.2, width: 4 } });
    const f = o.fit_vs_z?.[k];
    if (f && f.slope !== null && rows.length >= 2) {
      const zs = rows.map((r) => r.z), [lo, hi] = finiteExtent(zs);
      traces.push({ type: 'scatter', mode: 'lines', x: [lo, hi], y: [f.intercept + f.slope * lo, f.intercept + f.slope * hi], line: { color: c, dash: 'dash', width: 1.4 }, showlegend: false, hoverinfo: 'skip' });
    }
  }
  Plotly.react(plot('offset'), traces, LAYOUT({ xaxis: { ...AX, title: { standoff: 10, text: zLabel() } }, yaxis: { ...AX, title: { standoff: 10, text: `offset ${o.definition}` } } }), CFG);
}

// Drift is nanometres per minute; in µm the numbers are all zeros.
const nmText = (f) => fmtPm(f.slope * 1000, f.slope_se === null ? null : f.slope_se * 1000);
const perMinute = (f) => `${nmText(f)} nm/min`;

function drawDrift() {
  const D = ST.drift;
  if (!D) return;
  const good = (D.drift || []).filter((d) => d.drift);
  if (good.length < 2) {
    // The first map is the zero of the drift scale, so one point is no measurement: say why instead of drawing empty axes.
    const el = plot('drift'); Plotly.purge(el);
    el.replaceChildren(h('div', { class: 'empty', style: 'padding:24px' }, (D.drift || []).length
      ? 'No drift to show: no spot in the first map was found again in the next one. Check that the maps cover the same region, or widen the drift gate.'
      : 'Run "Drift across maps" with two or more 2D maps of the same region.'));
    return;
  }
  const traces = [];
  for (const k of keysOf()) {
    const c = KEY_COLOR[k] || '#444';
    traces.push({ type: 'scatter', mode: 'lines+markers', x: good.map((d) => d.t_min), y: good.map((d) => d.drift[k]), name: `${k} drift`, line: { color: c, width: 1 }, marker: { color: c, size: 8 },
      text: good.map((d) => `${d.file_name}<br>matched ${d.n_matched}/${d.n_detected}`), hovertemplate: `%{y:.6g}<br>t %{x:.3g} min<br>%{text}<extra>${k}</extra>` });
    const f = D.drift_rate?.[k];
    if (f && f.slope !== null && good.length >= 2) {
      const ts = good.map((d) => d.t_min), [lo, hi] = finiteExtent(ts);
      traces.push({ type: 'scatter', mode: 'lines', x: [lo, hi], y: [f.intercept + f.slope * lo, f.intercept + f.slope * hi], line: { color: c, dash: 'dash', width: 1.4 }, name: `${k} fit: ${perMinute(f)}`, hoverinfo: 'skip' });
    }
    if (D.drift_rate_rest?.[k]) traces.push({ type: 'scatter', mode: 'lines+markers', x: good.map((d) => d.t_min), y: good.map((d) => d.stage[k]), name: `${k} from the stage`,
      line: { color: c, dash: 'dot', width: 1 }, marker: { color: '#FFFFFF', size: 8, line: { color: c, width: 1.5 } }, hovertemplate: `%{y:.4g} µm expected in ${k} because the stage was not where it was sent<extra></extra>` });
  }
  // Named only when it is not the start each file recorded.
  const sources = [...new Set((D.files || []).map((q) => q.time_source))].filter((q) => !/recorded in the file/.test(q)).map((q) => q.replace(/ \(.*/, ''));
  plot('drift').querySelector(':scope > .empty')?.remove();
  Plotly.react(plot('drift'), traces, LAYOUT({ xaxis: { ...AX, title: { standoff: 10, text: `time since first map (min${sources.length ? `; from ${sources.join(' and ')}` : ''})` } }, yaxis: { ...AX, title: { standoff: 10, text: `cumulative displacement (${UNITS})` } } }), CFG);
}

// ------------------------------------------------------------------ view
const card = (title, sub, el, min = 300) => h('section', { style: 'display:flex;flex-direction:column;gap:4px;min-width:0' },
  h('div', { class: 'row' }, h('h2', { style: 'margin:0;font-size:14px;font-weight:600' }, title), h('span', { class: 'note' }, sub)),
  h('div', { class: 'plotcard', style: `flex:none;height:${min}px;min-height:${min}px` }, el));

export function renderStack(root) {
  Object.assign(ST,{...STACK_DEFAULTS,...ST});
  checkSources();
  const cands = candidates();
  const sel = ST.sel.filter((p) => cands.includes(p) || is2d(p));
  ST.sel = sel;
  // File peeks arrive asynchronously after a folder opens; re-check a few times while some are missing.
  const missing = listedFiles().filter((f) => !S.library.peeks[f.path]).length;
  if (missing !== waiting) { waiting = missing; ST.peekTries = 0; }
  if (missing && ST.peekTries < 12) { ST.peekTries++; setTimeout(() => { if (S.view === 'stack') emit(); }, 900); } else if (!missing) ST.peekTries = 0;

  const stale = ST.stack && ST.built !== selKey();
  const nDet = Math.max(1, ...sel.map((p) => detectorCount(peekOf(p))));
  const busy = !!ST.busy;

  const words = nameFilter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = cands.filter((p) => words.every((w) => `${basename(p)} ${startOf[p] ? fmtDate(startOf[p]) : ''}`.toLowerCase().includes(w)));
  const place = sel.length ? cands.filter((p) => samePlace(peekOf(sel[0]), peekOf(p))) : [];
  const toggle = (p, on) => { ST.sel = on ? [...new Set([...ST.sel, p])] : ST.sel.filter((q) => q !== p); emit(); };
  let list;
  const left = h('aside', { class: 'library side' },
    h('div', { class: 'row' }, h('span', { class: 'lbl' }, `2D maps · ${sel.length} selected`), h('span', { class: 'sp' }), h('button', { class: 'btn sm', onclick: () => { ST.sel = []; emit(); } }, 'Clear')),
    h('div', { class: 'row wrap', style: 'gap:6px' },
      h('button', { class: 'btn sm', title: words.length ? 'Select every XY map listed below' : 'Select every XY map in the library folder', onclick: () => { ST.sel = shown.filter(isXY); emit(); } }, words.length ? 'All XY listed' : 'Select all XY in folder'),
      h('button', { class: 'btn sm', title: words.length ? 'Select every 2D map listed below' : 'Select every 2D map in the library folder', onclick: () => { ST.sel = [...shown]; emit(); } }, 'All 2D'),
      h('button', { class: 'btn sm', disabled: place.length < 2, title: sel.length ? `Select the maps that cover the same place as ${basename(sel[0])}, from the coordinates saved in each file` : 'Tick one map first; this then finds the others of the same place', onclick: () => { ST.sel = place; emit(); } }, place.length > 1 ? `Same place (${place.length})` : 'Same place')),
    cands.length > 8 || words.length ? h('input', { class: 'field', style: 'flex:none', id: 'stack-filter', value: nameFilter, oninput: (e) => { nameFilter = e.target.value; filterCaret = e.target.selectionStart; listTop = 0; emit(); }, type: 'search', placeholder: `Filter ${cands.length} maps by name or date`, 'aria-label': 'Filter maps by name or date' }) : null,
    missing ? h('div', { class: 'note' }, `Reading ${missing} more file${missing === 1 ? '' : 's'}…`) : null,
    list = h('div', { style: `flex:0 1 auto;min-height:${Math.min(190, Math.max(1, shown.length) * 48)}px;overflow:auto;display:flex;flex-direction:column;gap:2px`, onscroll: () => { listTop = list.scrollTop; } }, cands.length && !shown.length ? h('div', { class: 'note' }, 'No map matches.') : cands.length ? shown.map((p) => {
      const info = peekOf(p) || {};
      return h('label', { class: 'frow', style: 'cursor:default', title: p },
        h('input', { type: 'checkbox', checked: ST.sel.includes(p), onchange: (e) => toggle(p, e.target.checked) }), tag(info.tag),
        h('div', { style: 'min-width:0;flex:1' }, fileLabel(basename(p)),
          h('div', { class: 'sub ellip' }, [startOf[p] ? `${fmtDate(startOf[p])} ${fmtTime(startOf[p])}` : '', mapSize(info), isXY(p) ? '' : (info.axes || []).join('–'), detectorCount(info) > 1 ? '2 detectors' : ''].filter(Boolean).join(' · '))));
    }) : h('div', { class: 'note' }, S.library.listing ? 'No 2D maps found in the current library folder (file scan may still be running).' : 'Choose a data folder in Analyze first.')),
    h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
      field('Detector', select(Array.from({ length: Math.max(2, nDet) }, (_, i) => [`detector${i + 1}`, `Detector ${i + 1}`]), ST.det, (v) => { ST.det = v; emit(); })),
      field('Observable', select(OBSERVABLES, ST.source, (v) => { ST.source = v; emit(); })),
      h('div', { class: 'g2' },
        field('Polarity', select(['Auto', 'Bright', 'Dark', 'Bright and dark'], ST.polarity, (v) => { ST.polarity = v; })),
        field('Threshold (σ)', h('input', { class: 'field', value: ST.threshold, onchange: (e) => { ST.threshold = num(e.target.value) ?? 3; } }))),
      h('div', { class: 'g2' },
        field('Max jump (FWHM)', h('input', { class: 'field', value: ST.maxJump, title: 'z trajectory: a spot may move at most this many FWHM between adjacent slices', onchange: (e) => { ST.maxJump = num(e.target.value) ?? 3; } })),
        field('Drift gate (FWHM)', h('input', { class: 'field', value: ST.gate, title: 'drift: match spots between consecutive maps within this many FWHM', onchange: (e) => { ST.gate = num(e.target.value) ?? 3; } }))),
      h('label', { class: 'ck', title: 'Track the same feature on both detectors (needs two-detector files) and report the offset' },
        h('input', { type: 'checkbox', checked: ST.both, onchange: (e) => { ST.both = e.target.checked; } }), 'Both detectors (offset vs z)')),
    h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
      h('button', { class: 'btn block', disabled: busy || !sel.length, onclick: () => run('Building stack', buildStack) }, 'Build stack'),
      h('button', { class: 'btn primary block', disabled: busy || sel.length < 2, onclick: () => run('Tracking', trackZ) }, 'Track spot through z'),
      h('button', { class: 'btn block', disabled: busy || sel.length < 2, onclick: () => run('Drift', trackDrift) }, 'Drift across maps'),
      busy ? h('div', { class: 'row busy' }, h('span', { class: 'spinner' }), ST.busy) : null),
    h('div', { class: 'note' }, `Maps stay at native resolution. Positions, FWHM and offsets are stage coordinates in ${UNITS}.`));

  const nSl = ST.stack?.slices?.length || 0;
  ST.idx = Math.min(ST.idx, Math.max(0, nSl - 1));
  els.sliceInfo = h('div', { class: 'note', style: 'min-height:16px;flex:none' });
  const slider = h('input', { type: 'range', min: 0, max: Math.max(0, nSl - 1), step: 1, value: ST.idx, disabled: nSl < 2, style: 'flex:1', 'aria-label': 'z slice',
    oninput: (e) => { ST.idx = Number(e.target.value); drawSlice(); } });

  const lost = !!ST.traj && !followed(), showTraj = !!ST.traj && !lost, showOff = showTraj && offsetRows().length > 0, showDrift = !!ST.drift, showBright = nSl > 1;
  const noZ = !nSl && !!ST.stack?.skipped?.length && ST.stack.skipped.every((s) => /no z|z-axis|z value/i.test(s.reason));
  const nXY = cands.filter(isXY).length;
  const start = () => startPanel('Follow a spot through a set of 2D maps',
    'Stack XY maps taken at different heights to see how a spot moves and spreads with z, or take repeat maps of one region and measure its drift over time.',
    ['Tick the maps on the left. Two or more are needed for tracking; one is enough to look at.',
      'Build stack lets you step through the slices. They are ordered by z, the stage position saved in each file. Files from before October 8, 2026 have none; their z comes from the file name and is flagged.',
      'Track spot through z gives position, FWHM and amplitude against z, plus the offset between detectors. Drift across maps gives displacement against time.'],
    ...(sel.length ? [h('button', { class: 'btn primary', disabled: busy, onclick: () => run('Building stack', buildStack) }, `Build stack from ${sel.length} map${sel.length === 1 ? '' : 's'}`)]
      : nXY > 40 ? [h('div', { class: 'note' }, `This folder has ${nXY} XY maps. Tick one, then press Same place: it finds the others that cover the same spot, from the coordinates saved in each file.`)]
      : nXY ? [h('button', { class: 'btn primary', onclick: () => { ST.sel = cands.filter(isXY); emit(); } }, `Select the ${nXY} XY map${nXY === 1 ? '' : 's'} in this folder`)]
        : [h('div', { class: 'note' }, S.library.listing ? 'This library folder has no XY maps. Open another folder in Analyze.' : 'Open a data folder in Analyze first.')]));
  const main = h('main', { class: 'main' },
    nSl || showTraj || showDrift ? h('div', { class: 'row wrap' }, h('h1', { style: 'margin-right:auto' }, nSl ? 'Stack slice' : 'Stack results'),
      stale ? h('span', { class: 'pill WARN' }, 'Selection changed since build') : null) : null,
    nSl ? h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'z slice'), slider) : null,
    nSl ? els.sliceInfo : null,
    nSl ? h('section', { class: 'plotcard', style: 'flex:none;height:420px;min-height:420px' }, plot('slice'))
      : noZ ? h('section', { class: 'card start-panel', style: 'margin:0 auto;flex:none' }, h('h2', {}, 'These maps have no z value'),
        h('p', {}, `None of the ${ST.stack.skipped.length} selected maps records its z position, in the file metadata or in the file name, so they cannot be ordered into a stack. Drift across maps still works, because it uses the time each map was taken.`),
        h('p', {}, 'To stack maps taken at different heights, put the height in the file name, for example XY_Z10130.mat.'),
        showDrift ? null : h('div', { class: 'row' }, h('button', { class: 'btn primary', disabled: busy || sel.length < 2, onclick: () => run('Drift', trackDrift) }, 'Drift across maps')))
      : showTraj || showDrift ? null : start(),
    lost ? h('div', { class: 'card pad', style: 'flex:none' }, h('div', { style: 'font-weight:600' }, 'No spot could be followed through these maps'),
      h('div', { class: 'note', style: 'margin-top:4px' }, `${Object.entries(ST.traj.detectors).map(([d, r]) => `${detLabel({ labels: {} }, d)}: a spot linked in ${linkedCount(r)} of ${r.points.length} maps`).join('; ')}. A trajectory needs at least three. If you can see the spot, lower Threshold (σ) or raise Max jump, then track again.`)) : null,
    showTraj || showDrift || showBright ? h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr));gap:14px' },
      showTraj ? card('Spot centre vs z', 'bars: position uncertainty; dashed: linear fit', plot('traj'), 420) : null,
      showTraj ? card('FWHM and amplitude vs z', 'major-axis FWHM', plot('shape'), 420) : null,
      showOff ? card('Detector offset vs z', ST.traj.offset.definition, plot('offset'), 340) : null,
      showBright ? card('Brightness vs z', 'brightest 1 % and median of each map', plot('bright'), 300) : null,
      showDrift ? card('Drift across maps', 'common-mode displacement vs time; dashed: fitted rate', plot('drift'), 340) : null) : null);

  const walk = walkRows(), off = offsetRows(), dr = driftRows(), sl = sliceRows(), warn = warnings();
  const any = walk.length || dr.length || sl.length, rest = ST.drift?.drift_rate_rest || {}, staged = Object.keys(rest).length > 0;
  const tbl = (head, rows) => h('table', { class: 'tbl', style: 'margin-top:6px' }, h('tr', {}, head.map((t) => h('th', {}, t))), rows);
  const zNon = (ST.stack?.slices || []).some((s) => zKind(s.third_source) !== 'metadata');
  const right = h('aside', { class: 'inspector' }, h('div', { class: 'insp-body' },
    h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Results'), h('span', { class: 'sp' }),
      h('button', { class: 'btn sm', disabled: !any, onclick: () => copyText(csvText('\t'), 'Stack results copied') }, 'Copy'),
      h('button', { class: 'btn sm', disabled: !any, onclick: () => saveCsv().catch(() => {}) }, 'Save CSV')),
    zNon ? h('div', { class: 'card pad note', style: 'color:var(--warn)' }, 'Some files do not record the stage position, so their z comes from the file name. Those values are marked and not verified.') : null,
    walk.length ? h('div', { class: 'card pad' }, h('div', { style: 'font-weight:600' }, 'Walk slope vs z'),
      tbl(['Det', 'Axis', 'Slope ± SE', 'n'], walk.map((r) => h('tr', { title: r.units }, h('td', { class: 'txt' }, r.det.replace('detector', 'D')), h('td', { class: 'txt' }, r.key), h('td', {}, fmtPm(r.slope, r.se)), h('td', {}, r.n)))),
      h('div', { class: 'note' }, `Slope: µm moved in ${keysOf().join(' or ')} per µm of ${ST.traj.third_axis}. SE from the scatter about the fitted line.`)) : null,
    off.length ? h('div', { class: 'card pad' }, h('div', { style: 'font-weight:600' }, 'Detector offset slope vs z'),
      tbl(['Axis', 'Slope ± SE', 'Mean offset (µm)', 'n'], off.map((r) => h('tr', {}, h('td', { class: 'txt' }, r.key), h('td', {}, fmtPm(r.slope, r.slope_se)), h('td', {}, meanOffset(r.key)), h('td', {}, r.n)))),
      h('div', { class: 'note' }, `${ST.traj.offset.definition}`)) : null,
    dr.length ? h('div', { class: 'card pad' }, h('div', { style: 'font-weight:600' }, 'Drift rate'),
      tbl(['Axis', 'Rate (nm/min)', ...(staged ? ['Less stage'] : []), 'n'], dr.map((r) => h('tr', {}, h('td', { class: 'txt' }, r.key), h('td', {}, nmText(r)), staged ? h('td', {}, rest[r.key] ? nmText(rest[r.key]) : '–') : null, h('td', {}, r.n)))),
      staged ? h('div', { class: 'note', title: 'Checked against December 2026 maps in x, where the image moved by 1.10 ± 0.06 times the change in the reading. y has not varied enough to check.' }, 'Less stage: without the shift expected because the stage did not stand exactly where it was sent (dotted). It is the encoder reading saved with each map; it moves the picture, not the sample.') : null,
      h('div', { class: 'note' }, ST.drift.time_note || '')) : null,
    sl.length ? h('div', { class: 'card pad' }, h('div', { style: 'font-weight:600' }, 'Slices'),
      tbl(['File', 'z (µm)', ...(zNon ? ['z source'] : []), ...(ST.traj ? ['Linked'] : [])], sl.filter((r) => !ST.traj || r.det === ST.det).map((r) => {
        const kind = zKind(r.z_source);
        return h('tr', { class: 'click', onclick: () => { const i = (ST.stack?.slices || []).findIndex((s) => s.file_name === r.file_name); if (i >= 0) { ST.idx = i; emit(); } } },
          h('td', { class: 'txt ellip', style: 'max-width:110px', title: r.file_name }, r.file_name.replace(/\.mat$/i, '')), h('td', {}, fmt(r.z, 7)),
          zNon ? h('td', { class: 'txt', style: kind === 'metadata' ? '' : 'color:var(--warn)', title: r.z_source }, kind === 'metadata' ? 'stage' : kind) : null, ST.traj ? h('td', {}, r.linked ? 'yes' : 'no') : null);
      }))) : null,
    ST.stack?.skipped?.length ? h('div', { class: 'card pad' }, h('div', { style: 'font-weight:600' }, `Skipped (${ST.stack.skipped.length})`),
      [...new Set(ST.stack.skipped.map((s) => s.reason))].map((reason) => h('div', { style: 'margin-top:4px' }, h('div', { class: 'muted', style: 'font-size:12px' }, reason.charAt(0).toUpperCase() + reason.slice(1)),
        ST.stack.skipped.filter((s) => s.reason === reason).map((s) => h('div', { class: 'note ellip', title: s.path }, basename(s.path)))))) : null,
    warn.length ? h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:4px' }, h('div', { style: 'font-weight:600' }, `Warnings (${warn.length})`),
      warn.map((w) => h('div', { class: 'note', style: 'color:var(--warn)' }, w))) : null,
    any || warn.length ? null : h('div', { class: 'note' }, 'Slopes, offsets and drift rates appear here after Track spot through z or Drift across maps.')));

  mount(root, left, main, right);
  list.scrollTop = listTop;
  if (filterCaret !== null) { const el = document.getElementById('stack-filter'); el?.focus({ preventScroll: true }); el?.setSelectionRange(filterCaret, filterCaret); filterCaret = null; }
  drawSlice(); if (!lost) { drawTraj(); drawShape(); drawOffset(); } drawBright(); drawDrift();
}
