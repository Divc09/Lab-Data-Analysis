// Stacks: which maps are taken together, the slices built from them in order of height, one spot followed from slice to
// slice, and how far the picture drifted from map to map. Maps keep their own pixels: nothing is resampled. The page is in
// stack.js, its plots in stackplots.js.
import { canonical } from './analysisidentity.js';
import { call } from './api.js';
import { S, emit, recordResult, acquisitionTime } from './state.js';
import { fmt, fmtPm, toast, basename } from './util.js';
import { copyText } from './export.js';

const UNITS = 'µm';
export const OBSERVABLES = [['auto', 'Fluorescence, raw counts'], ['value', 'As shown in Analyze'], ['signal', 'Signal'], ['reference', 'Reference'], ['difference', 'Reference − signal']];

// Persistent across view switches.
const STACK_DEFAULTS = {
  sel: [], det: 'detector1', source: 'auto', both: true,
  polarity: 'Auto', threshold: 3, maxJump: 3, gate: 3,
  stack: null, traj: null, drift: null, built: '', idx: 0, busy: '', chart: '', look: 'one', same: false,
};
export const ST = S.stack;
Object.assign(ST,{...STACK_DEFAULTS,...ST});
let failed = ''; // the choice that could not be built, so that it is not tried over and over
export const started = {}; // path -> start of the map in seconds

export const peekOf = (p) => S.library.peeks[p] || S.files[p]?.info || null;
export const detectorCount = (info) => Array.isArray(info?.detectors) ? info.detectors.length : (info?.detectors || 1);
export const is2d = (p) => peekOf(p)?.dim === 'scan2d';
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
// The maps sorted by place. Maps of about the same size that overlap belong together, whatever their height; the place is
// followed from map to map, because re-centring moves the stage with the particle. maps: [{path, info}] in order of time.
export function placesOf(maps) {
  const places = [], mid = ([a, b]) => (a + b) / 2, size = (e) => Math.max(...e.map(([a, b]) => b - a));
  for (const { path, info } of maps) {
    if (!info?.extent) continue;
    let best = null, near = Infinity;
    for (const p of places) {
      const r = size(info.extent) / p.size; if (r > 3 || r < 1 / 3 || !samePlace(p.last, info)) continue;
      const kb = axisKeys(info), d = Math.hypot(...axisKeys(p.last).map((k, i) => mid(p.last.extent[i]) - mid(info.extent[kb.indexOf(k)]))); if (d < near) { near = d; best = p; }
    }
    if (!best) places.push(best = { paths: [], first: info });
    best.paths.push(path); best.last = info; best.size = size(info.extent);
  }
  return places;
}
export const middleOf = (info) => Object.fromEntries(axisKeys(info).map((k, i) => [k, (info.extent[i][0] + info.extent[i][1]) / 2]));
export const isXY = (p) => {
  const info = peekOf(p);
  if (!info) return false;
  const ax = axisKeys(info);
  return ax.length === 2 ? ax.includes('x') && ax.includes('y') : info.tag === 'XY';
};
// The folder's own files and those of the Rehone_* runs inside it, which the Library lists with it.
export const listedFiles = () => { const l = S.library.listing; return [...(l?.files || []), ...(S.library.mergeRehone === false ? [] : (l?.groups || []).flatMap((g) => g.files))]; };
const startSeconds = (p, listed) => { const t = acquisitionTime({ mtime: listed?.mtime, started: peekOf(p)?.started ?? listed?.started }, p) / 1000; return Number.isFinite(t) ? t : null; };
export function candidates() {
  const lib = S.library;
  const listed = Object.fromEntries(listedFiles().map((f) => [f.path, f]));
  const all = [...new Set([...Object.keys(listed), ...lib.extra, ...Object.keys(S.files)])].filter(is2d);
  // In the order they were measured.
  const at = Object.fromEntries(all.map((p) => [p, startSeconds(p, listed[p])]));
  Object.assign(started, at);
  return all.sort((a, b) => (at[a] || 0) - (at[b] || 0) || basename(a).localeCompare(basename(b), undefined, { numeric: true }));
}
export const selKey = () => JSON.stringify([ST.sel, ST.det, ST.source]);
export const zKind = (src) => (!src ? 'none' : src.startsWith('metadata') ? 'metadata' : src.includes('assumed') ? 'filename (assumed)' : 'filename');

export function zLabel() {
  const sl = ST.stack?.slices || [];
  const kinds = [...new Set(sl.map((s) => zKind(s.third_source)))];
  const ax = ST.stack?.third_axis || 'z';
  const from = kinds.length === 1 ? kinds[0] : kinds.join(' + ');
  return from === 'metadata' ? `stage ${ax} (${UNITS})` : `${ax} (${UNITS}; from ${from}, not verified)`;
}

// ------------------------------------------------------------------ actions
const run = async (label, fn) => {
  ST.busy = label; emit();
  try { await fn(); for (const result of [ST.stack, ST.traj, ST.drift]) if (result?.analysis) recordResult({ detector: ST.det }, result); return true; }
  catch { return false; /* said by the call */ } finally { ST.busy = ''; emit(); }
};
export const AT_ONCE = 60; // up to this many maps are built as soon as they are chosen
export const stale = () => !!ST.sel.length && ST.built !== selKey();
export async function build() { const key = selKey(); failed = (await run('Reading the maps', buildStack)) ? '' : key; }
export function buildSoon() { if (stale() && !ST.busy && failed !== selKey() && ST.sel.length <= AT_ONCE) queueMicrotask(() => { if (stale() && !ST.busy) build(); }); }
export const follow = () => run('Following the spot', trackZ).then(() => { if (followed()) { ST.chart = 'position'; emit(); } });
export const measureDrift = () => run('Measuring the drift', trackDrift).then(() => { if (ST.drift) { ST.chart = 'drift'; emit(); } });
export const choose = (paths) => { ST.sel = [...new Set(paths)]; failed = ''; emit(); };
const baseOpts = () => ({ source: ST.source, polarity: ST.polarity, threshold: ST.threshold });

async function buildStack() {
  if (ST.sel.length < 1) { toast('Choose at least one map.'); return; }
  ST.stack = await call('stack_build', { paths: ST.sel, detector: ST.det, mode: 'contrast', opts: { source: ST.source, include_maps: true } }, { label: 'Building stack' });
  ST.built = selKey(); ST.idx = Math.min(ST.idx, Math.max(0, ST.stack.slices.length - 1)); ST.traj = null; ST.drift = null;
}

async function trackZ() {
  if (ST.sel.length < 2) { toast('Two maps or more are needed to follow a spot.'); return; }
  if (!ST.stack || ST.built !== selKey()) await buildStack();
  if (ST.stack.slices && ST.stack.slices.length < 2) { ST.traj = null; return; } // the page says what is missing
  const dets = [ST.det];
  const other = ST.det === 'detector1' ? 'detector2' : 'detector1';
  if (ST.both && ST.sel.every((p) => detectorCount(peekOf(p)) > 1)) dets.push(other);
  ST.traj = await call('stack_trajectory', { paths: ST.sel, detectors: dets, mode: 'contrast', opts: { ...baseOpts(), max_jump_fwhm: ST.maxJump } }, { label: 'Tracking spot through z' });
}

async function trackDrift() {
  if (ST.sel.length < 2) { toast('Two maps or more are needed to measure drift.'); return; }
  ST.drift = await call('track_spots', { paths: ST.sel, detector: ST.det, mode: 'contrast', opts: { ...baseOpts(), gate_fwhm: ST.gate } }, { label: 'Tracking drift' });
}

// ------------------------------------------------------------------ tables / export
// A stack whose files were all skipped reports blank plane keys; look past it.
export const keysOf = () => [ST.traj, ST.stack, ST.drift].map((r) => r?.plane_keys).find((k) => k?.every(Boolean))?.toSorted() || ['x', 'y'];

// A line through one or two points says nothing about a walk: results need a spot in at least three maps
// (or in every map of a two-map stack).
export const enough = (n) => n >= Math.min(3, ST.traj?.n_maps || ST.stack?.slices?.length || 3) && n >= 2;
export const linkedCount = (r) => r.points.filter((p) => p.linked).length;
export const followed = () => Object.values(ST.traj?.detectors || {}).some((r) => enough(linkedCount(r)));
export function walkRows() {
  const out = [];
  for (const [d, r] of Object.entries(ST.traj?.detectors || {})) {
    for (const k of keysOf()) {
      const w = r.walk?.[k];
      if (w && enough(w.n)) out.push({ det: d, key: k, n: w.n, slope: w.slope, se: w.slope_se, r2: w.r_squared, units: `${k} per ${ST.traj.third_axis} (${UNITS})` });
    }
  }
  return out;
}
export function offsetRows() {
  const o = ST.traj?.offset;
  if (!o) return [];
  return keysOf().map((k) => ({ key: k, ...(o.fit_vs_z?.[k] || {}) })).filter((r) => r.n > 0);
}
// The offset itself, not its extrapolation to z = 0 (the stage sits near z = 10 000 µm, so that number means nothing).
export function meanOffset(key) {
  const v = (ST.traj?.offset?.rows || []).map((r) => r.offset[key]).filter(Number.isFinite), n = v.length;
  if (!n) return '–';
  const m = v.reduce((a, b) => a + b, 0) / n;
  return n > 1 ? fmtPm(m, Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1) / n)) : fmt(m, 3);
}
export function driftRows() {
  return keysOf().map((k) => ({ key: k, ...(ST.drift?.drift_rate?.[k] || {}) })).filter((r) => r.n > 1); // one point is the zero of the scale, not a rate
}
export function sliceRows() {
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
    ['Spot', ST.traj],
    ['Drift', ST.drift],
  ]) {
    if (!r) continue;
    const env = r.analysis,
      check = env && sourceChecks.get(env.signature);
    if (!env || env.unverified) out.push(`${label}: from a saved session and not checked; run it again.`);
    else if (canonical(env.settings) !== canonical(stackRequest(env.kind)))
      out.push(`${label}: made with other maps or settings; run it again.`);
    else if (check?.fresh === false) out.push(`${label}: ${check.reason}; run it again.`);
    else if (check?.fresh === undefined) out.push(`${label}: checking whether the files changed…`);
  }
  return out;
}
export function checkSources() {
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
        sourceChecks.set(env.signature, { fresh: false, reason: 'the files could not be checked', checked: Date.now() });
        emit();
      });
  }
}
// What is only good to know: maps of different sizes, several at one height.
export function remarks() {
  const sizes = new Map(); for (const s of ST.stack?.slices || []) { const k = `${s.shape[1]} × ${s.shape[0]}`; sizes.set(k, (sizes.get(k) || 0) + 1); }
  const by = [...sizes].sort((a, b) => b[1] - a[1]);
  return [by.length > 1 ? `The maps differ in size: ${by.slice(0, 4).map(([k, n]) => `${n} with ${k} px`).join(', ')}${by.length > 4 ? ' and others' : ''}. Each keeps its own pixels.` : '', (ST.stack?.warnings || []).some((w) => REPEATED.test(w)) ? 'Some maps were taken at the same height.' : ''].filter(Boolean);
}
const SIZES = /map shape \(.*differs from/, REPEATED = /^Duplicate third-axis/;
// Hours over which the height went the way of the clock: then a movement with z and a drift look the same. Else 0.
export function heightAndTime(slices = ST.stack?.slices || []) {
  const p = slices.filter((s) => Number.isFinite(s.time) && Number.isFinite(s.third_value)), n = p.length; if (n < 3) return 0;
  const mt = p.reduce((a, s) => a + s.time, 0) / n, mz = p.reduce((a, s) => a + s.third_value, 0) / n, [tz, tt, zz] = p.reduce(([a, b, c], s) => [a + (s.time - mt) * (s.third_value - mz), b + (s.time - mt) ** 2, c + (s.third_value - mz) ** 2], [0, 0, 0]);
  const hours = (Math.max(...p.map((s) => s.time)) - Math.min(...p.map((s) => s.time))) / 3600;
  return hours >= 0.5 && tt && zz && tz * tz / (tt * zz) > 0.5 ? hours : 0;
}
export const hoursOf = (slices = ST.stack?.slices || []) => { const t = slices.map((s) => s.time).filter(Number.isFinite); return t.length > 1 ? (Math.max(...t) - Math.min(...t)) / 3600 : 0; };
export function warnings() {
  const skipped = (ST.stack?.skipped || []).map((s) => basename(s.path)); // already listed, with the reason, under Skipped
  return [
    ...new Set([...historicalWarnings(), ...(ST.stack?.warnings || []).filter((w) => !(/excluded\.$/.test(w) && skipped.some((n) => w.startsWith(`${n}:`)))), ...(ST.traj?.warnings || []), ...(ST.drift?.warnings || [])].filter((w) => !SIZES.test(w) && !REPEATED.test(w))),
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
    const [k0, k1] = keysOf();
    out.push('', '# Per-slice results', row(['detector', 'file', ST.stack?.third_axis || 'z', 'z_source', 'linked', k0, `${k0}_err`, k1, `${k1}_err`, 'FWHM', 'amplitude', 'SNR', 'err_source']));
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
  const w = [...warnings(), ...remarks()];
  if (w.length) { out.push('', '# Warnings'); w.forEach((x) => out.push(q(x))); }
  return out.join('\n');
}

export async function saveCsv() {
  const p = await call('dialog', { kind: 'save', title: 'Save stack results', filename: 'stack_results.csv', directory: S.library.folder || '' });
  if (!p) return;
  await call('write_text', { path: p.endsWith('.csv') ? p : `${p}.csv`, text: csvText(',') });
  toast('Saved stack results', 'ok');
}

export const hasStackResults = () => !!(walkRows().length || driftRows().length || sliceRows().length);
export const saveStackResults = () => saveCsv();
export const copyStackResults = () => copyText(csvText('\t'), 'Stack results copied');

// Drift is nanometres per minute; in µm the numbers are all zeros.
export const nmText = (f) => fmtPm(f.slope * 1000, f.slope_se === null ? null : f.slope_se * 1000);
