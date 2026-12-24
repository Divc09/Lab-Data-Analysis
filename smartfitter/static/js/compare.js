import { finiteExtent, maxAbs } from './numeric.js';
// Compare workspace: overlay several files and track fitted values across them.
import { call } from './api.js';
import { S, emit, sampleSelection, openFile, detLabel, compareFile, addCompareItem, refreshCompareItems, resultFreshness, recordResult, envelopeFor, reloadCompareItem, active, commit, removeOverlay, addOverlay, currentResult, acquisitionTime } from './state.js';
import { comparisonFiles, seriesDetector, filePresentation, fitAllSeries } from './seriescontrol.js';
import { openOverlayPicker } from './overlaypicker.js';
import { modelName, modelEquation } from './modelinfo.js';
import { h, mount, seg, select, input, field, fmt, toast, modal, basename, tag, num, trendStats, fmtTime, fmtDate, fmtStamp, clone, throughZero, shortNames, typeName, fitToCard, runKey, fileLabel } from './util.js';
import { PALETTES, cycleColor, baseStyle, friendlyAxis, MODE_LABEL } from './plotstyle.js';
import { copyText, renderImage, copyImage } from './export.js';
import { varyingSettings, settingValue, settingName, settingTitle, rfFields, isRfField } from './trendsettings.js';
import { doseSettings } from './lightdose.js';
import { alignBy, lightEdges } from './ttlight.js';
import { rolling } from './plot1d.js';
import { resultLines, lopsided, unevenError, openRange } from './plotstyle.js';
import { isNormalizedT1, t1Normalization, toOriginal } from './fitdisplay.js';
import { displayUnit, unitScale, displayValue, parameterUnit, prettyUnit } from './unitdisplay.js';

let overlayEl, trendEl, alignNoteEl;
export const hasCompareTrend = () => !!trendEl?.isConnected && !!trendEl._points?.length;
export const hasCompareOverlay = () => !!overlayEl?.isConnected && !!overlayEl.data?.length;
export const saveCompareTrend = () => saveCsv(trendEl?._points || []);
export const copyCompareOverlay = () => renderImage({ data: overlayEl.data, layout: overlayEl.layout }, { width_in: 8.5, height_in: 5, dpi: 300 }).then(copyImage);
const C = () => S.compare;
const itemPath = (id) => compareFile(id)?.path || id;
const itemLabel = (id) => {
  const f = compareFile(id);
  if (!f) return basename(id);
  const duplicates =
    C().set.filter((key) => {
      const o = compareFile(key);
      return o?.path === f.path && o.detector === f.detector && o.mode === f.mode;
    }).length > 1;
  const p = f.proc || {},
    detail = duplicates
      ? ` [bin ${p.bin || 1}, smooth ${p.smooth || 1}${p.excluded?.length ? `, ${p.excluded.length} excluded` : ''}${p.baseline?.path ? ', baseline' : ''}${p.steps?.length ? `, ${p.steps.length} steps` : ''}]`
      : '';
  return `${basename(f.path).replace(/\.mat$/i, '')} · ${detLabel(f, f.detector)} · ${MODE_LABEL[f.mode] || f.mode}${detail}`;
};
// Legend names: the file, plus only what differs within the set (detector, observable, processing).
const overlayLabels = (ids, max) => {
  const files = ids.map(compareFile);
  const names = shortNames(files.map((f, i) => basename(f?.path || ids[i]).replace(/\.mat$/i, '')), max);
  const differ = (key) => new Set(files.map((f) => f?.[key])).size > 1;
  const detectors = differ('detector'), modes = differ('mode');
  return new Map(ids.map((id, i) => {
    const f = files[i];
    if (!f) return [id, names[i]];
    const variant = files.filter((o) => o?.path === f.path && o.detector === f.detector && o.mode === f.mode).length > 1;
    return [id, [names[i], detectors && detLabel(f, f.detector).replace(/^Detector /, 'D'), modes && (MODE_LABEL[f.mode] || f.mode),
      variant && `b${f.proc?.bin || 1}/s${f.proc?.smooth || 1}`].filter(Boolean).join(' · ')];
  }));
};

const compareSpec = (f) =>
  C().spec?.model === 'useOwn'
    ? clone(f.fitSpec)
    : {
        ...clone(f.fitSpec),
        model: C().spec?.model || 'Auto',
        peaks: C().spec?.peaks || 1,
        range_min: C().spec?.range_min ?? null,
        range_max: C().spec?.range_max ?? null,
      };
// Compare has two sources. "analyze" (default): exactly the files on the Analyze plot (main + compared), with their
// Analyze detector, processing, order, colours and fits. "custom": a hand-built set (batch imports, processing variants).
const following = () => C().source !== 'custom';
const isPlot = (f) => f && f.info.dim !== 'scan2d';
const isTrace = (f) => f?.info.type === 'TimeTrace';
function syncFromAnalyze() {
  const c = C(), f = active();
  if (!f || f.info.dim === 'scan2d') { c.set = []; return; }
  const files = isPlot(f) ? comparisonFiles(f) : [f];
  const ids = files.map((o) => addCompareItem(o, { detector: o === f ? f.detector : seriesDetector(f, o) }));
  c.set = ids;
  for (const k of Object.keys(c.items || {})) if (!ids.includes(k)) { delete c.items[k]; delete c.results[k]; }
}
const colorOf = (id, i) => {
  const f = active(), o = S.files[itemPath(id)];
  return following() && f && o && isPlot(f) ? filePresentation(f, o).color : colorFor(i);
};
const freshResult = (id) => {
  if (following()) { const f = compareFile(id), o = f && S.files[f.path]; return o ? currentResult(o, f.detector) : null; }
  const f = compareFile(id),
    r = C().results[id];
  return f && resultFreshness(f, r, f.detector, { ...compareSpec(f), robust: !!r?.analysis?.settings?.robust }).fresh ? r : null;
};
const compareSignature = (id) => {
  const f = compareFile(id);
  return f ? envelopeFor(f, f.detector, compareSpec(f)).signature : '';
};
const gfSignature = () => JSON.stringify(visibleSet().map((id) => compareSignature(id)));


const GF_MODELS = {
  SpinEcho: ['y0', 'A', 'T2', 'n'], T1Exp: ['y0', 'A', 'T1'], T1Stretch: ['y0', 'A', 'T1', 'n'], T1NormExp: ['y0', 'A', 'T1'], T1NormStretch: ['y0', 'A', 'T1', 'n'],
  RamseySimple: ['y0', 'A', 'f', 'phi', 'tau', 'n'], RabiCosine: ['c', 'a', 'T', 'beta', 'f', 'phi'], ODMR: ['y0', 'C', 'w', 'x0'],
  GaussianPeaks: ['background', 'amplitude', 'center', 'sigma'], TimeTraceDecay: ['background', 'amplitude', 'tau_s'],
};
const GF_DEFAULT_SHARED = { SpinEcho: 'T2', T1Exp: 'T1', T1Stretch: 'T1', T1NormExp: 'T1', T1NormStretch: 'T1', RamseySimple: 'f', RabiCosine: 'f', ODMR: 'x0', GaussianPeaks: 'center', TimeTraceDecay: 'tau_s' };
// The global fit takes the measured data as they are, so the "1 − data" models are plain decays here.
const GF_TYPE = { SpinEcho: 'Echo', RamseySimple: 'Ramsey', RabiCosine: 'Rabi', ODMR: 'ODMR', GaussianPeaks: 'Line scan', TimeTraceDecay: 'Time trace' };
const gfModel = (m) => m.replace('T1Norm', 'T1Decay');
const gfLabel = (m) => `${GF_TYPE[m] || 'T1'}: ${modelName(gfModel(m)).toLowerCase().replace('lorentzian', 'Lorentzian').replace('gaussian peaks', 'Gaussian peak')}`;
const visibleSet = () => C().set.filter((p) => compareFile(p) && !C().hidden.includes(p));
const gfKey = () => visibleSet().join('|');

function colorFor(i) { return cycleColor(PALETTES.lab, i); }

const normTitle = (how) => (how === 'start' ? '% of the level at the start' : `Normalized (${how})`);
// Offset/scale so that (y - off) / scale is the normalized curve; the same transform is applied to fits.
function normParams(x, y, how) {
  const fin = y.filter(Number.isFinite);
  if (!fin.length || how === 'none' || how === 'start') return { off: 0, scale: 1 };
  if (how === 'max') return { off: 0, scale: maxAbs(fin) || 1 };
  if (how === 'minmax') { const [lo, hi] = finiteExtent(fin); return { off: lo, scale: (hi - lo) || 1 }; }
  let a = 0;
  for (let i = 1; i < x.length; i++) if (Number.isFinite(y[i]) && Number.isFinite(y[i - 1])) a += Math.abs(0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]));
  return { off: 0, scale: a || 1 };
}

// x-offset (added to x) that aligns file `p`; null when the chosen alignment is unavailable for it.
function alignShift(p) {
  const c = C(), how = c.align || 'none';
  if (how === 'none') return following() && isTrace(active()) && S.files[itemPath(p)] ? alignBy(active(), S.files[itemPath(p)]) : 0; // as on the Analyze plot
  if (how === 'peak') {
    const d = compareFile(p)?.data[compareFile(p).detector];
    if (!d?.proc) return null;
    let best = -Infinity, bx = null;
    d.proc.y.forEach((v, i) => { const a = v === null || !Number.isFinite(v) ? NaN : (c.norm === 'max' ? Math.abs(v) : v); if (a > best && Number.isFinite(d.proc.x[i])) { best = a; bx = d.proc.x[i]; } });
    return bx === null ? null : -bx;
  }
  const r = freshResult(p);
  if (!r) return null;
  const par = (r.params || []).find((q) => ['center_1', 'x0', 'x0_1'].includes(q.name) && Number.isFinite(q.value));
  const v = par ? par.value : r.metrics?.center_freq_units;
  return Number.isFinite(v) ? -v : null;
}

// The mean over the scan needs no fit: it is what a pulse check (one or a few points per file) measures.
const LEVEL = 'mean_level';
// Time traces need no fit either: their level at the start and the end, and the change between them.
const TRACE_VALUES = { tt_net: 'Change above the 488-off level', tt_change: 'Change, start to end', tt_start: 'Level at the start', tt_end: 'Level at the end' };
const fitFree = (key) => key === LEVEL || key in TRACE_VALUES;
const levelsRead = new Map(); // a trace, its samples and the window length -> its levels, or null while they are being read
const windowLength = () => (C().traceWindow > 0 ? C().traceWindow : null);
const levelsKey = (f) => JSON.stringify([f.path, f.info.source_revision, f.detector, f.mode, sampleSelection(f), windowLength()]);
const levelsOf = (id) => { const f = compareFile(id); return (isTrace(f) && levelsRead.get(levelsKey(f))) || null; };
function readLevels(set) {
  const missing = new Map(set.map(compareFile).filter(isTrace).map((f) => [levelsKey(f), f]).filter(([k]) => !levelsRead.has(k)));
  if (!missing.size) return;
  const keys = [...missing.keys()], items = [...missing.values()].map((f) => ({ path: f.path, detector: f.detector, mode: f.mode, proc: sampleSelection(f) }));
  keys.forEach((k) => levelsRead.set(k, null));
  call('trace_levels', { items, seconds: windowLength() }, { label: 'Comparing time traces' })
    .then((rows) => { rows.forEach((r, i) => levelsRead.set(keys[i], r)); emit(); })
    .catch(() => keys.forEach((k) => levelsRead.delete(k)));
}
function trendValues(path) {
  const r = freshResult(path), out = {}, f = compareFile(path), level = isTrace(f) ? null : f?.data[f.detector]?.level, trace = levelsOf(path);
  if (Number.isFinite(level?.mean)) out[LEVEL] = { v: level.mean, e: level.sem ?? null };
  if (trace?.net_change) out.tt_net = { v: trace.net_change.value, e: trace.net_change.error };
  if (trace?.change) out.tt_change = { v: trace.change.value, e: trace.change.error };
  for (const end of ['start', 'end']) if (trace?.[end]) out[`tt_${end}`] = { v: trace[end].mean, e: trace[end].sem };
  if (!r) return out;
  for (const p of r.params) { out[p.name] = { v: p.value, e: p.error, r: r.intervals?.[p.name]?.levels?.[0] }; if (p.name.startsWith('sigma_')) out[`FWHM${p.name.slice(5)}`] = { v: p.value * 2.354820045, e: p.error ? p.error * 2.354820045 : null }; }
  for (const [k, v] of Object.entries(r.metrics || {})) if (typeof v === 'number' && !k.endsWith('_err')) out[k] = { v, e: r.metrics[`${k}_err`] ?? null };
  // The error and 68 % range of a fitted parameter also hold for the metric derived from it (T1_ns, rabi_freq_MHz), in that metric's scale.
  for (const l of f ? resultLines(r, f.info) : []) {
    const m = out[l.key], range = l.ranges?.[0], k = m && l.value ? m.v / l.value : null;
    if (k && !Number.isFinite(m.e) && l.err > 0) m.e = l.err * Math.abs(k);
    if (range && k && !m.r) m.r = { low: range.low == null ? null : range.low * k, high: range.high == null ? null : range.high * k };
  }
  out.r2 = { v: r.r2, e: null };
  return out;
}

// Settings of the compared files that a trend can run along. The numbers of the acquisition's params are read once
// per file, the first time a trend needs them.
const settingsRead = new Map(); // file path -> {name: number}, or null while it is being read
const lightRead = new Map(); // file path -> the 488 light its place had received before
const settingsOf = (p) => { const own = settingsRead.get(itemPath(p)); return { metadata: compareFile(p)?.info.metadata, settings: { ...own, ...rfFields(own), ...lightRead.get(itemPath(p)) } }; };
// A Rabi frequency against √power is a line through zero.
const isRabiRate = () => /^(rabi_freq_MHz|f|f0)$/.test(C().param || '') && C().against === 'meta' && isRfField(C().metaKey) && C().set.some((p) => freshResult(p)?.metrics?.rabi_freq_MHz);
function trendSettings(set) {
  const missing = [...new Set(set.map(itemPath))].filter((p) => !settingsRead.has(p));
  if (missing.length) {
    missing.forEach((p) => settingsRead.set(p, null));
    call('numeric_settings', { paths: missing }, { label: 'Reading run settings' })
      .then((found) => { missing.forEach((p) => settingsRead.set(p, found[p] || {})); emit(); })
      .catch(() => missing.forEach((p) => settingsRead.delete(p)));
    // Slower: this one needs the other files of the folder too.
    call('light_dose', { paths: missing }, { quiet: true }).then((found) => {
      missing.forEach((p) => lightRead.set(p, doseSettings(found[p])));
      if (Object.values(found).some((d) => d.exposures.length)) emit();
    }).catch(() => {});
  }
  return varyingSettings(set.map(settingsOf));
}
const xTitle = (pts) => {
  const c = C();
  return { time: timeAxisTitle(pts.map((q) => q.p)), order: 'File order', name: `Value in file name${c.namePrefix ? ` (${c.namePrefix})` : ''}`, meta: c.metaKey ? settingTitle(c.metaKey) : 'Saved setting' }[c.against];
};

function xValue(path, i) {
  const c = C();
  const info = S.library.peeks[itemPath(path)] || compareFile(path)?.info || {};
  if (c.against === 'order') return i + 1;
  if (c.against === 'name') {
    const pref = c.namePrefix || '';
    const re = pref ? new RegExp(`${pref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(-?\\d+(?:[._]\\d+)?)`) : /(-?\d+(?:[._]\d+)?)(?!.*\d)/;
    const m = basename(itemPath(path)).replace(/\.mat$/i, '').match(re);
    return m ? Number(m[1].replace('_', '.')) : NaN;
  }
  if (c.against === 'meta') return settingValue(settingsOf(path), c.metaKey);
  return fileTime(path).ms;
}

// Prefer the run start recorded in the file, then the YYYYMMDD_HHMMSS stamp in the file name (local time the run was
// named), else the file modification (save) time, which copies and checkpoints change.
// A missing time stays NaN (the point is left out) instead of becoming the 1970 epoch.
export function fileTime(path) {
  const info = S.library.peeks[itemPath(path)] || compareFile(path)?.info || {};
  if (Number.isFinite(info.started)) return { ms: info.started * 1000, source: 'recorded' };
  const m = basename(itemPath(path)).match(/(?:^|[^\d])(20\d{2})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})(\d{2})(?!\d)/);
  if (m) {
    const [y, mo, d, hh, mi, ss] = m.slice(1).map(Number);
    const t = new Date(y, mo - 1, d, hh, mi, ss);
    if (t.getMonth() === mo - 1 && t.getDate() === d && hh < 24 && mi < 60 && ss < 60) return { ms: t.getTime(), source: 'name' };
  }
  // Short acquisition names (MMDD_HHMM...) use the same rule as the rest of the app (year from the save time).
  const saved = Number.isFinite(info.mtime) && info.mtime > 0 ? info.mtime * 1000 : NaN;
  const t = acquisitionTime({ mtime: info.mtime, name: basename(itemPath(path)) }, itemPath(path));
  if (Number.isFinite(t) && t !== saved) return { ms: t, source: 'name' };
  return Number.isFinite(saved) ? { ms: saved, source: 'mtime' } : { ms: NaN, source: 'missing' };
}

function timeAxisTitle(paths) {
  const sources = new Set(paths.map((p) => fileTime(p).source).filter((s) => s !== 'missing'));
  if (sources.size === 1 && sources.has('recorded')) return 'Run start (local)';
  if (sources.size === 1 && sources.has('name')) return 'Time from file name (local)';
  if (!sources.has('mtime') && sources.size) return 'Run start (recorded or from file name; local)';
  if (sources.size === 1) return 'File save time (modification time, local)';
  return 'Time (run start where known, else save time; local)';
}

// Switch source. Detaching keeps the current files and their fits as a custom set (fits re-checked against each
// file's own Fit settings); following again replaces the set with Analyze's comparison.
function setSource(source) {
  const c = C();
  if (source === 'custom' && following()) {
    const kept = c.set.map((id) => [id, freshResult(id)]);
    c.source = 'custom'; c.spec = { model: 'useOwn' };
    for (const [id, r] of kept) if (r) c.results[id] = r;
  } else if (source === 'analyze') { c.source = 'analyze'; c.global = null; }
  emit();
}

const labelled = (text, control) => h('span', { class: 'row labelled' }, h('span', { class: 'lbl' }, text), control);

// Time unit in which a drift over `ms` milliseconds reads naturally.
const slopeTimeUnit = (ms) => (ms > 3 * 86400000 ? ['day', 86400000] : ms > 3 * 3600000 ? ['hour', 3600000] : ['min', 60000]);

function trendCard(stats, sel, failed, zero) {
  const c = C(), isTime = c.against === 'time', xs = sel.map((q) => q.x);
  const [per, scale] = isTime ? slopeTimeUnit(Math.max(...xs) - Math.min(...xs)) : [(c.against === 'meta' && settingName(c.metaKey || '')[1]) || 'step', 1];
  const unit = c.trendUnit && c.trendUnit !== 'dimensionless' ? c.trendUnit : '';
  const pm = (v, e) => displayValue(v, e, '').text;
  const line = (label, text, note) => h('div', { class: 'trend-stat' }, h('span', { class: 'note' }, label), h('span', { class: 'mono' }, text), note ? h('span', { class: 'note' }, note) : null);
  const sigma = stats.slope_err > 0 ? Math.abs(stats.slope) / stats.slope_err : null;
  const chi = (v) => (Number.isFinite(v) ? `χ²ᵣ ${fmt(v, 3)}` : '');
  return h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:8px' },
    h('div', { class: 'row' }, h('span', { style: 'font-weight:600' }, `${valueName(c.param)} across ${stats.n} files`)),
    failed ? h('div', { class: 'note', style: 'color:var(--warn)' }, `${failed} failed fit${failed === 1 ? ' is' : 's are'} left out (hollow). Click ${failed === 1 ? 'it' : 'one'} to count it.`) : null,
    line(stats.weighted ? 'Weighted mean' : 'Mean', `${pm(stats.mean, stats.mean_err)} ${unit}`, chi(stats.mean_chi2r)),
    stats.spread > 0 && stats.mean_chi2r > 2 ? line('Spread between files', `${fmt(stats.spread, 2)} ${unit}`, 'beyond error bars') : null,
    stats.slope === null ? null : line('Linear change', `${pm(stats.slope * scale, stats.slope_err === null ? null : stats.slope_err * scale)} ${unit} per ${per}`, chi(stats.chi2r)),
    zero ? line('Proportional to √power', `${pm(zero.slope, zero.err)} ${unit} per √mW`, chi(zero.chi2r)) : null,
    zero ? h('div', { class: 'note' }, 'On resonance the Rabi frequency is proportional to √power (dotted line). Points below it at high power mean the amplifier saturates; points above it at low power mean the drive is off resonance.') : null,
    sigma === null || zero ? null : h('div', { class: 'note' }, sigma < 2 ? `The change is ${fmt(sigma, 2)}σ: no clear straight-line trend${stats.mean_chi2r > 2 ? ', although the files differ by more than their error bars' : ' in these files'}.` : `The change is ${fmt(sigma, 2)}σ from zero.`),
    h('label', { class: 'ck' }, h('input', { type: 'checkbox', checked: c.trendWeighted !== false, onchange: (e) => { c.trendWeighted = e.target.checked; emit(); } }), 'Weight points by their error bars'),
    h('div', { class: 'note' }, stats.weighted ? 'Weights are 1/(error² + spread²), with an uneven error taken on the side of the line; the spread is the scatter between files that their error bars do not explain.'
      : c.trendWeighted === false ? 'Every point counts equally; errors come from the scatter.' : 'Some points have no error bar, so every point counts equally; errors come from the scatter.'),
    h('div', { class: 'note' }, 'Click rows or points to choose which files count.'));
}

export function renderCompare(root) {
  if (following()) syncFromAnalyze();
  refreshCompareItems();
  const c = C();
  c.hidden = c.hidden || [];
  c.spec = c.spec || { model: 'Auto', peaks: 1 };
  c.sel = c.sel || null;
  c.align = c.align || 'none';
  alignNoteEl = h('div', { class: 'note' });
  const set = c.set.filter((p) => compareFile(p));
  for(const id of set) if(c.items[id]?.linked===false && !compareFile(id)?.data[compareFile(id).detector] && !c.items[id].loading) reloadCompareItem(id).then(()=>emit()).catch(()=>{});
  if (c.global && (c.global.key !== gfKey() || c.global.signature !== gfSignature())) c.global = null; // the set (or visibility) changed
  // Global-fit model follows the set's experiment type until the user picks one (was always RabiCosine).
  const GF_FOR_TYPE = { T1: 'T1Exp', SpinEcho: 'SpinEcho', DynamicDecoupling: 'SpinEcho', DEERDecay: 'SpinEcho', Ramsey: 'RamseySimple', Rabi: 'RabiCosine', DEERDuration: 'RabiCosine',
    ODMR: 'ODMR', DEERFrequency: 'ODMR', LineScan: 'GaussianPeaks', TimeTrace: 'TimeTraceDecay' };
  const setType = c.set.map((p) => compareFile(p)?.info?.type).find(Boolean);
  if (!c.gf || (!c.gf.userSet && GF_FOR_TYPE[setType] && c.gf.model !== GF_FOR_TYPE[setType])) {
    const model = GF_FOR_TYPE[setType] || 'RabiCosine';
    c.gf = { model, shared: [GF_DEFAULT_SHARED[model]] };
  }
  readLevels(set);
  overlayEl = overlayEl || fitToCard(h('div', { class: 'plot' }));
  trendEl = trendEl || fitToCard(h('div', { class: 'plot' }));
  const fitted = set.filter((p) => Object.keys(trendValues(p)).length);
  const found = new Set(fitted.flatMap((p) => Object.keys(trendValues(p))));
  // Fitted values first; for time traces the change comes first, because it needs no model.
  const keys = [...found].sort((a, b) => (isTrace(compareFile(set[0])) ? fitFree(b) - fitFree(a) : fitFree(a) - fitFree(b)));
  // prefer fitted parameters (they carry errors) over derived metrics such as T1_ns
  const traces = isTrace(compareFile(set[0]));
  // One bright sample would set the scale of a trace: compare those as a share of their starting level.
  if (traces ? !c.normPicked && c.norm === 'max' : c.norm === 'start') c.norm = traces ? 'start' : 'max';
  if (!c.param || !keys.includes(c.param) || (traces && !c.paramPicked)) c.param = keys.find((k) => k in TRACE_VALUES) || keys.find((k) => /^(T1|T2|T2_star|tau|x0|center_1|tau_s)$/.test(k)) || keys.find((k) => /center_1|pi_time_ns$|T2_ns|T1_ns|T2_star_ns|center_freq|tau_s/.test(k)) || keys[0] || '';
  const follow = following(), mainFile = active(), canAdd = follow ? isPlot(mainFile) : true;
  // Files already open that belong on this plot: same experiment type, not yet compared.
  const waiting = follow && canAdd ? Object.keys(S.files).filter((p) => p !== mainFile.path && !S.overlays.includes(p) && isPlot(S.files[p]) && S.files[p].info.type === mainFile.info.type) : [];
  const addWaiting = async () => {
    commit('add open files');
    for (const p of waiting) { try { await addOverlay(p, mainFile); } catch (e) { toast(`Cannot compare ${basename(p)}: ${e.message}`, 'err'); } }
  };
  const left = h('aside', { class: 'library side', 'data-drop': 'compareset' },
    seg([['analyze', 'Files in Analyze', 'Show exactly what you are comparing on the Analyze plot'], ['custom', 'Custom set', 'A separate hand-built list (batch imports, extra detectors, captured processing variants)']], follow ? 'analyze' : 'custom', setSource),
    h('div', { class: 'row' }, h('span', { class: 'lbl' }, follow ? `${set.length} file${set.length === 1 ? '' : 's'} from Analyze` : `Custom set · ${set.length} analyses`), h('span', { class: 'sp' }),
      canAdd ? h('button', { class: 'btn sm', title: follow ? 'Add files to the Analyze comparison' : 'Add files to this custom set', onclick: () => (follow ? openOverlayPicker(mainFile) : addFromLibrary()) }, 'Add files…') : null,
      follow && set.length > 1 ? h('button', { class: 'btn sm', title: 'Remove all compared files; keep only the main file (Ctrl+Z restores)', onclick: () => { commit('clear comparison'); S.overlays = []; emit(); } }, 'Main only') : null),
    waiting.length ? h('button', { class: `btn block ${set.length < 2 ? 'primary' : ''}`, title: waiting.map(basename).join('\n'), onclick: addWaiting }, waiting.length === 1 ? `Add the other open ${typeName(mainFile.info.type)} file` : `Add ${waiting.length} other open ${typeName(mainFile.info.type)} files`) : null,
    h('div', { class: 'note' }, follow
      ? 'Same files, order, colours, detector, processing and fits as the Analyze plot. Add or remove files here or in Analyze; the unchecked box only hides a file on this page.'
      : 'Each row has its own detector and processing, independent of Analyze. Historical fits are excluded from curves and trends until refitted.'),
    h('div', { style: 'flex:1;overflow:auto;display:flex;flex-direction:column;gap:2px' }, set.map((p, i) => {
      const f = compareFile(p), r = freshResult(p);
      const tv = trendValues(p)[c.param];
      const sh = c.align === 'none' ? null : alignShift(p);
      const named = tv && (openRange({ label: valueName(c.param), value: tv.v, ranges: tv.r && [tv.r], unit: trendNativeUnit([p], c.param) })?.replace(' = ', ': ') || `${valueName(c.param)}: ${displayValue(tv.v, tv.e, trendNativeUnit([p], c.param)).withUnit}`);
      const shTxt = sh === null ? '' : ` · shift ${sh < 0 ? '−' : '+'}${fmt(Math.abs(sh), 6)}`;
      return h('div', { class: `compare-analysis-row ${follow ? 'inline' : ''}` },h('label', { class: 'row compare-analysis-title' },
        h('input', { type: 'checkbox', checked: !c.hidden.includes(p), onchange: (e) => { c.hidden = e.target.checked ? c.hidden.filter((q) => q !== p) : [...c.hidden, p]; emit(); } }),
        h('span', { style: `width:12px;height:12px;border-radius:3px;flex:none;background:${c.hidden.includes(p) ? '#3A4250' : colorOf(p, i)}` }),
        h('div', { style: 'min-width:0;flex:1' }, fileLabel(basename(itemPath(p)), { title: itemPath(p) }), h('div', { class: 'sub ellip' }, itemLabel(p).split(' · ').slice(1).join(' · ')),
          h('div', { class: 'sub ellip' }, r ? `${named || `${valueName(c.param)}: –`} · R² ${fmt(r.r2, 3)}${r.status !== 'PASS' ? ' · ' + r.status : ''}${shTxt}` : `${c.results[p] ? 'Out of date: refit' : 'Not fitted'}${tv ? ` · ${named}` : ''}${shTxt}`))),
        follow ? h('div', { class: 'compare-analysis-actions' },
          f.path === mainFile?.path ? h('span', { class: 'pill', title: 'Main file on the Analyze plot' }, 'Main')
            : h('button', { class: 'ibtn', title: 'Remove from the comparison (also from the Analyze plot)', onclick: (e) => { e.preventDefault(); commit('remove comparison'); removeOverlay(f.path); } }, '×'))
        : h('div',{class:'row wrap compare-analysis-actions'},h('button', { class: 'btn sm', disabled: f.info.detectors.length < 2, title: 'Add the other detector independently', onclick: (e) => { e.preventDefault(); const other=f.info.detectors.find(d=>d!==f.detector); if(other)addCompareItem(S.files[f.path],{detector:other}); emit(); } }, '+ detector'),
        h('button', { class: 'btn sm', title: 'Keep this processing variant independently of Analyze', onclick: async(e)=>{e.preventDefault(); const item=c.items[p];item.linked=false;item.proc=clone(f.proc);item.spec=clone(f.fitSpec);item.mode=f.mode; item.data={}; const result=await call('load',{path:f.path,detector:f.detector,mode:f.mode,proc:f.proc}); item.data[f.detector]=result; emit();} }, c.items[p]?.linked === false ? 'Captured' : 'Capture'),
        h('button', { class: 'ibtn', title: 'Remove', onclick: (e) => { e.preventDefault(); c.set = c.set.filter((q) => q !== p); emit(); } }, '×')));
    })),
    set.length ? null : follow ? h('div', { class: 'note' }, mainFile?.info.dim === 'scan2d'
      ? 'The Analyze file is a map; maps compare in Analyze → Compare tab (RGB overlay).'
      : 'Open a file in Analyze, then add files with “+ Compare” in the Library. They appear here automatically.') : (() => {
      // One click from what is already open in Analyze (1D files only; maps compare in Analyze's RGB overlay).
      const open = Object.keys(S.files).filter((p) => compareFile(p)?.info?.dim !== 'scan2d');
      return h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
        open.length ? h('button', { class: 'btn primary', onclick: () => { open.forEach(p=>addCompareItem(S.files[p])); emit(); } }, `Add the ${open.length} open file${open.length === 1 ? '' : 's'}`) : null,
        h('div', { class: 'note' }, 'Or use Add files, right-click files in the Library ("Add to Compare set"), or send Batch results here.'));
    })());

  const settings = c.against === 'meta' ? trendSettings(set) : [];
  if (c.against === 'meta' && (!c.metaPicked || !settings.includes(c.metaKey))) { c.metaKey = (/^(rabi_freq_MHz|f|f0)$/.test(c.param) && settings.find(isRfField)) || settings[0] || ''; c.metaPicked = false; }

  // View: both figures (Split) or one of them using the whole area. Hidden figures stay mounted and redraw on show.
  const view = c.view || 'split', showOverlay = view !== 'trend', showTrend = view !== 'overlay';
  const shown = (on) => (on ? '' : 'display:none');
  const main = h('main', { class: 'main' },
    h('div', { class: 'row wrap' }, h('h1', { style: 'margin:0;font-size:17px;font-weight:600;margin-right:auto' }, showOverlay ? 'Overlay' : 'Trend across files'),
      labelled('Show', seg([['split', 'Both'], ['overlay', 'Overlay'], ['trend', 'Trend']], view, (v) => { c.view = v; emit(); }))),
    h('div', { class: 'row wrap', style: shown(showOverlay) },
      labelled('Normalize', seg([['none', 'None'], ['max', 'To max'], ['minmax', 'Min–max'], ['area', 'Area'], ...(traces ? [['start', '% of start']] : [])], c.norm, (v) => { c.norm = v; c.normPicked = true; emit(); })),
      labelled('Align', seg([['none', 'None'], ['peak', 'Peak'], ['fit', 'Fit center']], c.align, (v) => { c.align = v; emit(); })),
      follow && traces ? h('button', { class: `chip ${mainFile.tt.showRolling ? 'on' : ''}`, 'aria-pressed': String(!!mainFile.tt.showRolling), title: 'Draws the rolling mean over the pale raw traces, here and on the Analyze plot', onclick: () => { mainFile.tt.showRolling = !mainFile.tt.showRolling; emit(); } }, `Rolling mean ${mainFile.tt.rolling} s`) : null,
      labelled('Layout', seg([['overlaid', 'Overlaid'], ['waterfall', 'Waterfall'], ['grid', 'Grid']], c.layout, (v) => { c.layout = v; emit(); })),
      h('button', { class: 'btn', onclick: () => renderImage({ data: overlayEl.data, layout: overlayEl.layout }, { width_in: 8.5, height_in: 5, dpi: 300 }).then(copyImage) }, 'Copy')),
    h('section', { class: 'plotcard', style: `flex:1.2 0 auto;min-height:${c.layout === 'grid' ? Math.max(300, 90 + 165 * Math.ceil(visibleSet().length / (Math.ceil(Math.sqrt(visibleSet().length)) || 1))) : 300}px;${shown(showOverlay)}` }, overlayEl),
    alignNoteEl, // also carries trend-unit warnings, so it stays visible in every view
    h('div', { class: 'row wrap', style: shown(showTrend) }, h('h2', { style: 'margin:0;font-size:15px;font-weight:600;margin-right:auto' }, showOverlay ? 'Trend across files' : ''),
      labelled('Plot', select(keys.length ? valueOptions(keys) : [['', 'Fit files first']], c.param, (v) => { c.param = v; c.paramPicked = true; c.sel = null; emit(); }, { style: `width:${traces ? 225 : 170}px`, 'aria-label': 'Value to plot' })),
      labelled('Against', select([['time', 'Run start'], ['meta', 'Saved setting'], ['order', 'File order'], ['name', 'Number in file name']], c.against, (v) => { c.against = v; emit(); }, { style: 'width:150px', 'aria-label': 'Trend x axis' })),
      traces ? labelled('Window', input(c.traceWindow || '', (v) => { c.traceWindow = Math.max(0, num(v) || 0) || null; emit(); }, { numeric: true, placeholder: 'auto', style: 'width:60px', title: 'Seconds averaged at the start and at the end of each trace, while the 488 was on. Auto: a quarter of that time, at most 60 s.' })) : null,
      c.against === 'name' ? input(c.namePrefix || '', (v) => { c.namePrefix = v; emit(); }, { placeholder: 'prefix, e.g. Z', style: 'width:110px' }) : null,
      c.against === 'meta' ? select(settings.length ? settings.map((k) => [k, settingTitle(k)]) : [['', set.length > 1 ? 'None differ between these files' : 'Add more files']], c.metaKey, (v) => { c.metaKey = v; c.metaPicked = true; emit(); }, { style: 'width:170px', title: 'Numbers saved in the files that differ between them', 'aria-label': 'Saved setting' }) : null,
      h('button', { class: 'btn', onclick: () => renderImage({ data: trendEl.data, layout: trendEl.layout }, { width_in: 6, height_in: 3.6, dpi: 300 }).then(copyImage) }, 'Copy')),
    h('section', { class: 'plotcard', style: `flex:1;min-height:240px;${shown(showTrend)}` }, trendEl));

  // Trend values in display units (e.g. T1 in µs/ms, not raw ns); plot, table, regression and CSV all use them.
  const trendUnit = trendNativeUnit(fitted,c.param);
  const incompatibleTrend=[];
  const rawPts = fitted.map(p=>{const q=trendValues(p)[c.param] || {}, scale=unitScale(trendNativeUnit([p],c.param),trendUnit); if(scale===null){incompatibleTrend.push(itemLabel(p));return null;} return {p,x:xValue(p,set.indexOf(p)),v:q.v*scale,e:Number.isFinite(q.e)?q.e*Math.abs(scale):q.e,r:scaleRange(q.r,scale)};}).filter(q=>q && Number.isFinite(q.x) && Number.isFinite(q.v));

  const tdu = displayUnit(maxAbs(rawPts.map((q) => q.v)), trendNativeUnit(fitted, c.param));
  c.trendUnit = prettyUnit(tdu.unit);
  const pts = rawPts.map((q) => ({ ...q, v: q.v * tdu.scale, e: Number.isFinite(q.e) ? q.e * tdu.scale : q.e, r: scaleRange(q.r, tdu.scale) }));
  const sel = countedPoints(pts, c.sel, trendStatus);
  const stats = sel.length >= 2 ? trendStats(sel.map((q) => q.x), sel.map((q) => q.v), sel.map(statBars), c.trendWeighted !== false) : null;
  const zero = stats && isRabiRate() ? throughZero(sel.map((q) => q.x), sel.map((q) => q.v), sel.map(statBars)) : null;
  const reg = stats && stats.slope !== null ? stats : null;
  const multiDay = c.against === 'time' && new Set(pts.map((q) => new Date(q.x).toDateString())).size > 1;
  const right = h('aside', { class: 'inspector' }, h('div', { class: 'insp-body' },
    h('span', { class: 'lbl' }, 'Fitting the set'),
    follow ? h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:8px' },
      h('div', { class: 'note' }, 'Fits are the same as in Analyze. Each file uses the main file’s Fit tab settings unless set to its own in the Series panel.'),
      h('button', { class: 'btn primary block', disabled: !set.length || mainFile?.compareFitting, onclick: () => fitAllSeries(mainFile) }, mainFile?.compareFitting ? 'Fitting…' : `Fit / refit ${set.length} file${set.length === 1 ? '' : 's'}`),
      h('button', { class: 'btn sm', onclick: () => { S.view = 'analyze'; emit(); } }, 'Change fit settings in Analyze'))
    : h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:8px' },
      field('Model', select([['Auto', 'Auto (each file\'s type)'], ['GaussianPeaks', 'Gaussian peaks'], ['useOwn', 'Each file\'s own Fit settings']], c.spec.model, (v) => { c.spec.model = v; emit(); })),
      c.spec.model === 'GaussianPeaks' ? field('Peaks', select([1, 2, 3, 4], c.spec.peaks, (v) => { c.spec.peaks = Number(v); emit(); })) : null,
      h('div', { class: 'g2' }, field('Range from', input(c.spec.range_min ?? '', (v) => { c.spec.range_min = num(v); }, { numeric: true, placeholder: 'all' })), field('to', input(c.spec.range_max ?? '', (v) => { c.spec.range_max = num(v); }, { numeric: true, placeholder: 'all' }))),
      h('div', { class: 'note' }, c.spec.model==='useOwn' ? 'Each analysis keeps its captured or current Fit settings and processing.' : 'Model and range apply to the set; each analysis keeps its own detector and processing.'),
      h('button', { class: 'btn primary block', disabled: !set.length || c.fitting, onclick: fitAll }, c.fitting ? `Fitting ${c.fitting}` : `Fit / refit ${set.length} analyses`)),
    globalCard(),
    h('div', { class: 'card pad' }, h('div', { class: 'row' }, h('span', { style: 'font-weight:600' }, 'Trend table'), h('span', { class: 'sp' }), h('button', { class: 'btn sm', disabled: !pts.length, onclick: () => copyText(trendTable(pts), 'Trend table copied') }, 'Copy'), h('button', { class: 'btn sm', disabled: !pts.length, onclick: () => saveCsv(pts) }, 'Save CSV')),
      pts.length ? h('table', { class: 'tbl', style: 'margin-top:6px' }, h('tr', {}, h('th', {}, 'File'), h('th', {}, trendLabel()), h('th', {}, '±')),
        pts.map((q) => h('tr', { class: `click ${c.sel?.includes(q.p) ? 'sel' : ''}`, onclick: () => toggleSel(q.p, pts) }, h('td', { class: 'txt ellip', style: 'max-width:96px', title: q.p }, c.against === 'time' ? `${multiDay ? `${fmtDate(q.x / 1000)} ` : ''}${fmtTime(q.x / 1000)}` : itemLabel(q.p)), ...errorCells(q))))
        : h('div', { class: 'note' }, 'Add files or fit them to fill the table.'),
      c.param in TRACE_VALUES ? h('div', { class: 'note', style: 'margin-top:6px' }, windowNote(pts)) : null),
    stats ? trendCard(stats, sel, c.sel ? 0 : pts.length - sel.length, zero) : null));
  mount(root, left, main, right);
  drawOverlay(set);
  drawTrend(pts, reg, zero);
  if(incompatibleTrend.length) alignNoteEl.textContent += ` · Trend units incompatible: ${incompatibleTrend.join(', ')}`;
  // A checkpoint holds its final run's first iterations: both in one trend would count that run twice.
  const family = (p) => runKey(itemPath(p), S.files[itemPath(p)]?.info);
  const sameRun = pts.filter((q, i) => pts.some((o, j) => j !== i && family(o.p) === family(q.p) && itemPath(o.p) !== itemPath(q.p)));
  if (sameRun.length) alignNoteEl.textContent += ` · Same run twice (checkpoint and final): ${[...new Set(sameRun.map((q) => basename(itemPath(q.p))))].join(', ')}`;
}

// What "start" and "end" mean for the traces in the trend.
export function describeWindows(rows) {
  const width = (r, k) => (r.windows ? r.windows[k][1] - r.windows[k][0] : NaN), all = rows.flatMap((r) => [width(r, 'a'), width(r, 'b')]).filter(Number.isFinite);
  if (!all.length) return '';
  const [lo, hi] = finiteExtent(all), lit = rows.some((r) => r.off), span = finiteExtent(rows.filter((r) => r.windows).map((r) => r.windows.b[1] - r.windows.a[0]));
  return [`Start and end are the means of the first and last ${hi - lo > 0.05 * hi ? `${fmt(lo, 3)}–${fmt(hi, 3)}` : fmt(hi, 3)} s${lit ? ' with the 488 on' : ''}.`,
    span[1] - span[0] > 0.1 * span[1] ? `The traces last ${fmt(span[0], 3)} to ${fmt(span[1], 3)} s, so their changes are not over the same time.` : '',
    rows.some((r) => r.dark) ? `${rows.filter((r) => r.dark).length} of them do not rise above the level with the 488 off, so they have no change of light.` : '',
    rows.some((r) => r.off?.moved) ? 'Where the level with the 488 off differed before and after the light, each end has its own subtracted.' : '',
    'Errors come from the scatter within each window; a change of focus is not in them.'].filter(Boolean).join(' ');
}
const windowNote = (pts) => describeWindows(pts.map((q) => levelsOf(q.p)).filter(Boolean));

function globalCard() {
  const c = C(), g = c.gf, names = GF_MODELS[g.model], res = c.global?.res;
  const nvis = visibleSet().length;
  const disagree = res?.sharing_p != null && res.sharing_p < 0.05, fileNames = res ? briefNames(c.global.ids) : [];
  const keyParams = () => res.param_names.filter((n) => !res.shared_names.includes(n)).slice(0, 3);
  return h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:8px' },
    h('span', { style: 'font-weight:600' }, 'Global fit'),
    field('Model', select(Object.keys(GF_MODELS).map((m) => [m, gfLabel(m)]), g.model, (v) => { g.model = v; g.userSet = true; g.shared = [GF_DEFAULT_SHARED[v]]; c.global = null; emit(); })),
    h('div', { class: 'note mono' }, modelEquation(gfModel(g.model)).replace(/^background \+ Σ\((.*)\)$/, 'background + $1').replaceAll('_i', '')),
    h('div', { class: 'lbl' }, 'Shared parameters'),
    h('div', { class: 'row wrap', style: 'gap:10px' }, names.map((n) => h('label', { class: 'row', style: 'gap:4px;cursor:pointer' },
      h('input', { type: 'checkbox', checked: g.shared.includes(n), onchange: (e) => { g.shared = e.target.checked ? [...g.shared, n] : g.shared.filter((q) => q !== n); } }), h('span', { class: 'mono' }, n)))),
    h('div', { class: 'note' }, 'Fits all visible files at once; shared parameters take one common value. Points are weighted by the SEM of 5 or more iterations, else by the photon counts of the contrast; without either, files with clearly different noise are weighted by their own scatter.'),
    h('button', { class: 'btn primary block', disabled: nvis < 2 || c.gfBusy, onclick: runGlobal }, c.gfBusy ? 'Fitting…' : `Run global fit on ${nvis} file${nvis === 1 ? '' : 's'}`),
    res ? h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
      res.shared_names.length ? h('table', { class: 'tbl' }, h('tr', {}, h('th', {}, 'Shared'), h('th', {}, 'Value')),
        res.shared_names.map((n) => h('tr', {}, h('td', { class: 'txt' }, n), h('td', {}, gfText(res, n, res.shared[n].value, res.shared[n].error))))) : null,
      h('div', { class: 'note', style: disagree || /not supported/.test(res.verdict) ? 'color:var(--warn)' : '', title: 'Δ = shared − separate fits; negative favours sharing. p is the extra-sum-of-squares F test: how often files that truly share these values would disagree at least this much.' },
        `${res.verdict}${disagree ? ' The files disagree more than their noise explains, so one common value is misleading.' : ''}`),
      h('div', { class: 'mono', style: 'font-size:12px' }, `ΔAIC ${fmt(res.delta_aic, 4)} · ΔBIC ${fmt(res.delta_bic, 4)}${res.sharing_p == null ? '' : ` · p ${pText(res.sharing_p)}`}${['sem', 'shot'].includes(res.weighting) ? ` · χ²ᵣ ${fmt(res.reduced_chi2, 4)}` : ''}`),
      h('table', { class: 'tbl' }, h('tr', {}, h('th', {}, 'File'), keyParams().map((n) => h('th', {}, n)), h('th', {}, 'R²')),
        res.datasets.map((d, i) => h('tr', {}, h('td', { class: 'txt ellip', style: 'max-width:110px', title: d.path }, fileNames[i]),
          keyParams().map((n) => h('td', {}, gfCell(res, n, d.params[n], d.errors[n]))), h('td', {}, fmt(d.r2, 3))))),
      res.shared_names.length ? h('details', {}, h('summary', { class: 'note', style: 'cursor:pointer' }, 'Fitted separately, for comparison'),
        h('table', { class: 'tbl' }, h('tr', {}, h('th', {}, 'File'), res.shared_names.map((n) => h('th', {}, n))),
          res.independent.datasets.map((d, i) => h('tr', {}, h('td', { class: 'txt ellip', style: 'max-width:110px', title: res.datasets[i].path }, fileNames[i]),
            res.shared_names.map((n) => h('td', {}, gfText(res, n, d.params[n], d.errors[n]))))))) : null,
      h('div', { class: 'note' }, { sem: 'Weighted by the SEM of each point.', shot: 'Weighted by the shot noise of each point, from the saved photon counts (some files have too few iterations for a good SEM).', scatter: `Files weighted by their own scatter (${(res.scatter || []).map((v) => fmt(v, 2)).join(', ')}), because their noise differs.`, equal: 'All points weighted equally.' }[res.weighting]),
      h('div', { class: 'note' }, 'In the plot: dashed is the global fit, dotted each file’s own fit.'),
      res.at_bound?.length ? h('div', { class: 'note', style: 'color:var(--warn)' }, `At its fit limit: ${res.at_bound.join(', ')}. That value and its error are not reliable.`) : null,
      res.success ? null : h('div', { class: 'note' }, 'Optimizer did not report convergence.'),
      h('button', { class: 'btn sm', title: `x in ${res.calculation_units?.x || 'native units'}, y in ${res.calculation_units?.y || 'native units'}`, onclick: () => copyText(globalTable(res), 'Global fit results copied') }, 'Copy results')) : null);
}

// Files of a set in a narrow column: their run start when those differ, as in the trend table, else a short name.
function briefNames(ids) {
  const times = ids.map(fileTime), days = new Set(times.map((t) => new Date(t.ms).toDateString()));
  const names = times.map(({ ms }) => `${days.size > 1 ? `${fmtDate(ms / 1000)} ` : ''}${fmtTime(ms / 1000)}`);
  return times.every((t) => ['recorded', 'name'].includes(t.source)) && new Set(names).size === ids.length ? names : shortNames(ids.map(itemLabel), 18);
}
// The same value over two lines, for a narrow column.
function gfCell(res, name, value, error) {
  const [v, e] = gfText(res, name, value, error).split(' ± ');
  return e ? [v, h('div', { style: 'color:var(--text3);font-size:11px;white-space:nowrap' }, `± ${e}`)] : v;
}
// A global-fit value in readable units (327.7 µs, not 327726 ns). Copied tables keep the calculation unit.
function gfText(res, name, value, error) {
  const x = res.calculation_units?.x || '';
  const unit = ['T1', 'T2', 'T', 'tau', 'tau_s', 'w', 'x0', 'center', 'sigma'].includes(name) ? x : name === 'f' && x === 'ns' ? 'GHz' : '';
  return displayValue(value, error, unit).withUnit;
}

const pText = (p) => (p < 0.001 ? '< 0.001' : `= ${p.toFixed(p < 0.1 ? 3 : 2)}`);

function globalTable(res) {
  const rows = [['Model', gfLabel(res.model), res.model], ['Equation', modelEquation(gfModel(res.model))], ['Shared', res.shared_names.join(', ') || 'none'],['Calculation x unit',res.calculation_units?.x],['Calculation y unit',res.calculation_units?.y], ['reduced chi2', res.reduced_chi2], ['dAIC', res.delta_aic], ['dBIC', res.delta_bic], ['F-test p (sharing)', res.sharing_p ?? ''], ['Weighting', res.weighting], ['At fit limit', (res.at_bound || []).join(', ') || 'none'], ['Verdict', res.verdict], [],
    ...res.shared_names.map((n) => [`shared ${n}`, res.shared[n].value, res.shared[n].error]), [],
    ['Separate fits', ...res.shared_names.flatMap((n) => [n, `${n} error`])],
    ...res.independent.datasets.map((d, i) => [basename(res.datasets[i].path), ...res.shared_names.flatMap((n) => [d.params[n], d.errors[n]])]), [],
    ['File', ...res.param_names.flatMap((n) => [n, `${n} error`]), 'R2']];
  res.datasets.forEach((d) => rows.push([basename(d.path), ...res.param_names.flatMap((n) => [d.params[n], d.errors[n]]), d.r2]));
  return rows.map((r) => r.join('\t')).join('\n');
}

async function runGlobal() {
  const c = C(), vis = visibleSet();
  const signature = gfSignature();
  const items = vis.map((p) => ({ path: itemPath(p), detector: compareFile(p).detector, mode: compareFile(p).mode, proc: compareFile(p).proc }));
  c.gfBusy = true; emit();
  try {
    const res = await call('global_fit', { items, model: c.gf.model, shared: c.gf.shared, spec: {} }, { label: 'Global fit' });
    if(signature === gfSignature()) {c.global = {key:vis.join('|'),ids:vis,signature,res};recordResult({},res);}
  } catch (e) { /* toast shown */ }
  c.gfBusy = false;
  emit();
}

function toggleSel(p, pts) {
  const c = C();
  const cur = new Set(countedPoints(pts, c.sel, trendStatus).map((q) => q.p));
  cur.has(p) ? cur.delete(p) : cur.add(p);
  c.sel = [...cur];
  emit();
}

// Native unit of a trend key: a fit parameter's unit, or a metric's suffix (T1_ns -> ns, center_freq_GHz -> GHz).
function trendNativeUnit(paths, key) {
  if (key === 'tt_net' || key === 'tt_change') return '%';
  if (fitFree(key)) { const f = paths.map(compareFile).find(Boolean); return f && f.mode !== 'contrast' ? f.info.unit || '' : ''; }
  for (const p of paths) {
    const q = freshResult(p)?.params?.find((x) => x.name === key);
    if (q && compareFile(p)) return parameterUnit(q, compareFile(p).info);
  }
  return (/_(ns|us|ms|s|GHz|MHz|kHz|Hz)$/.exec(key) || [])[1] || '';
}
// The name the results box uses for a fitted value ("π" for pi_time_ns); names it does not know lose their unit suffix.
function valueName(key) {
  if (TRACE_VALUES[key]) return TRACE_VALUES[key];
  if (key === LEVEL) return `Mean ${compareFile(C().set[0])?.mode || 'contrast'}`;
  for (const p of C().set) {
    const r = freshResult(p), line = r && compareFile(p) && resultLines(r, compareFile(p).info).find((l) => l.key === key || l.key === `p:${key}`);
    if (line) return line.label;
  }
  return key.replace(/_(ns|us|ms|s|GHz|MHz|kHz|Hz|ghz|mhz)$/, '');
}
// Two values can share a name (T1 as parameter and as metric): those keep their key beside it.
function valueOptions(keys) {
  const names = keys.map(valueName);
  return keys.map((k, i) => [k, names.filter((n) => n === names[i]).length > 1 && names[i] !== k ? `${names[i]} (${k})` : names[i]]);
}
const statusOf = (p) => (following() ? freshResult(p) : C().results[p])?.status;
const trendStatus = (p) => (fitFree(C().param) ? undefined : statusOf(p)); // a failed fit says nothing about the mean
// Points that count in the mean and the line: the ones picked by hand, else every fit that did not fail.
export function countedPoints(pts, picked, status) {
  if (picked) return pts.filter((q) => picked.includes(q.p));
  const good = pts.filter((q) => status(q.p) !== 'FAIL');
  return good.length ? good : pts;
}
const trendLabel = () => `${C().param ? valueName(C().param) : ''}${C().trendUnit ? ` [${C().trendUnit}]` : ''}`;

const scaleRange = (r, k) => r && { low: r.low == null ? null : r.low * k, high: r.high == null ? null : r.high * k };
// [down, up] error bars: the 68 % range where it is uneven, else ±; null for a side the data leave open.
export function trendBars(q) {
  const inside = q.r && (q.r.low == null || q.r.low < q.v) && (q.r.high == null || q.r.high > q.v);
  if (!inside || !lopsided(q.r, q.v)) return [q.e || 0, q.e || 0];
  return [q.r.low == null ? null : q.v - q.r.low, q.r.high == null ? null : q.r.high - q.v];
}
// The same bars for the statistics: a side the data leave open counts as very long, so it hardly pulls on the mean.
function statBars(q) {
  const [down, up] = trendBars(q), long = 1000 * (down || up || Math.abs(q.v));
  return [down ?? long, up ?? long];
}
function errorCells(q) {
  const [down, up] = trendBars(q), uneven = down !== up && unevenError({ value: q.v, ranges: [q.r] });
  const [v, e] = uneven ? [uneven.value, `+${uneven.up}/−${uneven.down}`] : displayValue(q.v, down === up ? q.e : null, '').text.split(' ± ');
  const open = down === null && up === null ? 'open' : up === null ? `> ${fmt(q.r.low, 3)}` : down === null ? `< ${fmt(q.r.high, 3)}` : null;
  return [h('td', {}, v), h('td', { title: open ? 'The data limit this value on one side only (68 %)' : '' }, open ?? e ?? '–')];
}
function trendTable(pts, sep = '\t') {
  const c = C();
  const esc = (v) => (sep === ',' && /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
  return [['File','Analysis ID','Detector','Observable', c.against === 'time' ? 'Time' : c.against === 'meta' && c.metaKey ? settingTitle(c.metaKey) : 'x', trendLabel(), 'error', 'low 68 %', 'high 68 %'].join(sep), ...pts.map((q) => [itemLabel(q.p),q.p,compareFile(q.p)?.detector,compareFile(q.p)?.mode, c.against === 'time' ? fmtStamp(q.x / 1000) : q.x, q.v, q.e ?? '', q.r?.low ?? '', q.r?.high ?? ''].map(esc).join(sep))].join('\n');
}

async function saveCsv(pts) {
  const p = await call('dialog', { kind: 'save', title: 'Save trend table', filename: 'trend.csv' });
  if (!p) return;
  await call('write_text', { path: p.endsWith('.csv') ? p : p + '.csv', text: trendTable(pts, ',') });
  toast('Saved trend table', 'ok');
}

function drawOverlay(set) {
  const c = C();
  const vis = set.filter((p) => !c.hidden.includes(p));
  const data = [];
  const layout = { separators: '.', margin: { l: 64, r: 16, t: 44, b: 50 }, font: { family: 'Arial', size: 12, color: '#1D2330' }, showlegend: true, legend: { orientation:'h',x:0,xanchor:'left',y:1.02,yanchor:'bottom',font:{size:10},bgcolor:'rgba(255,255,255,.9)' }, hovermode: 'closest' };
  let xLabel = '';
  const incompatible = [], unaligned = [], unmapped = [], yLabels = new Set();
  const n = vis.length;
  const cols = Math.ceil(Math.sqrt(n)) || 1, rows = Math.ceil(n / cols) || 1;
  const labels = overlayLabels(vis, c.layout === 'grid' ? Math.max(18, Math.round(80 / cols)) : 34);
  // One shared display unit for x (auto ns -> µs -> ms like Analyze); each file converts from its own native unit.
  const first = vis.map((p) => compareFile(p)).find((f) => f?.data[f.detector]?.proc);
  const nativeU = first?.info.x_unit || '';
  const toNative = (f) => unitScale(f.info.x_unit || '', nativeU);
  let mag = 0;
  for (const p of vis) { const f = compareFile(p), xs = f?.data[f.detector]?.proc?.x || []; for (const v of xs) if (Number.isFinite(v)) mag = Math.max(mag, Math.abs(v * toNative(f))); }
  const du = displayUnit(mag, nativeU);
  const X = (f, arr, sh) => arr.map((v) => (v === null ? NaN : (v + sh) * toNative(f) * du.scale));
  const smoothed = following() && active()?.tt?.showRolling && isTrace(active()) ? active().tt.rolling : 0; // as on the Analyze plot
  vis.forEach((p) => {
    const i = set.indexOf(p);
    const f = compareFile(p);
    const d = f.data[f.detector];
    if (!d?.proc) return;
    const yu=f.mode==='contrast'?'dimensionless':f.info.unit || 'a.u.',firstYu=first?.mode==='contrast'?'dimensionless':first?.info.unit || 'a.u.';
    const yscale=unitScale(yu,firstYu);
    if(toNative(f)===null || (first && (f.mode!==first.mode || (f.info.type==='TimeTrace')!==(first.info.type==='TimeTrace') || yscale===null))) {incompatible.push(itemLabel(p));return;}
    const yLabel = f.mode === 'contrast' ? 'Contrast [dimensionless]' : `${MODE_LABEL[f.mode] || f.mode || 'Signal'}${first?.info.unit ? ` [${first.info.unit}]` : ''}`; // values are converted to the first file's unit
    yLabels.add(yLabel);
    const xBase = friendlyAxis(f.info.x_label, du.unit, f.info.type);
    xLabel = c.align === 'peak' ? `Δ${xBase} from peak` : c.align === 'fit' ? `Δ${xBase} from fit center` : xBase;
    let sh = alignShift(p);
    if (sh === null) { unaligned.push(itemLabel(p)); sh = 0; }
    const x = X(f, d.proc.x, sh);
    const yRaw = d.proc.y.map((v) => (v === null ? NaN : v*(c.norm==='none'?yscale:1)));
    const start = c.norm === 'start' && levelsOf(p)?.start?.mean;
    const np_ = start ? { off: 0, scale: start / 100 } : normParams(d.proc.x.map((v) => (v === null ? NaN : v + sh)), yRaw, c.norm); // native x: area normalization must not depend on the display unit
    let y = yRaw.map((v) => (v - np_.off) / np_.scale);
    const k = vis.indexOf(p);
    if (c.layout === 'waterfall') y = y.map((v) => v + k * (c.norm === 'none' ? 0 : 1.1));
    const ax = c.layout === 'grid' && k ? String(k + 1) : '';
    data.push({ type: 'scatter', mode: isTrace(f) && x.length * n > 500 ? 'lines' : 'lines+markers', x, y, name: labels.get(p), line: { color: colorOf(p, i), width: 1.4 }, marker: { size: 4, color: colorOf(p, i) }, xaxis: `x${ax}`, yaxis: `y${ax}`, ...(smoothed ? { opacity: 0.3, showlegend: false } : {}) });
    if (smoothed) data.push({ type: 'scatter', mode: 'lines', x, y: rolling(d.proc.x.map((v) => (v === null ? NaN : v)), y, smoothed, lightEdges(f)), name: labels.get(p), line: { color: colorOf(p, i), width: 2 }, xaxis: `x${ax}`, yaxis: `y${ax}` });
    const r = freshResult(p);
    const inverse = t1Normalization(r);
    if (isNormalizedT1(r) && !inverse) unmapped.push(itemLabel(p));
    if (r && (r.dense || r.y_fit) && (!isNormalizedT1(r) || inverse)) {
      let fy = (r.dense?.y || r.y_fit).map((v) => (v === null ? NaN : v));
      if (inverse) fy = toOriginal(fy, inverse);
      if(c.norm==='none')fy=fy.map(v=>v*yscale);
      fy = fy.map((v) => (v - np_.off) / np_.scale);
      if (c.layout === 'waterfall') fy = fy.map((v) => v + k * (c.norm === 'none' ? 0 : 1.1));
      data.push({ type: 'scatter', mode: 'lines', x: X(f, r.dense?.x || r.x, sh), y: fy, name: 'fit', showlegend: false, line: { color: colorOf(p, i), width: 2, dash: 'dot' }, xaxis: `x${ax}`, yaxis: `y${ax}` });
    }
    const gd = c.global?.res.datasets.find((q) => q.path === f.path && q.detector === f.detector);
    if (gd?.curve) {
      let gy = gd.curve.y.map((v) => (v === null ? NaN : (v*(c.norm==='none' ? (unitScale(c.global.res.calculation_units?.y || firstYu,firstYu) ?? NaN) : 1) - np_.off) / np_.scale));
      if (c.layout === 'waterfall') gy = gy.map((v) => v + k * (c.norm === 'none' ? 0 : 1.1));
      data.push({ type: 'scatter', mode: 'lines', x: X(f, gd.curve.x.map(v=>v*(unitScale(c.global.res.calculation_units?.x || f.info.x_unit,f.info.x_unit) ?? NaN)), sh), y: gy, name: 'global fit', showlegend: false, line: { color: colorOf(p, i), width: 2, dash: 'dash' }, xaxis: `x${ax}`, yaxis: `y${ax}` });
    }
    if (c.layout === 'grid') {
      const col = k % cols, row = Math.floor(k / cols);
      // Gaps leave room for tick labels and each panel's file name; titles only where nothing sits beside or below.
      const gx = cols > 1 ? 0.07 : 0, gy = rows > 1 ? Math.min(0.17, 0.5 / rows) : 0;
      const w = (1 - gx * (cols - 1)) / cols, hgt = (1 - gy * (rows - 1)) / rows, left = col * (w + gx), top = 1 - row * (hgt + gy);
      const axis = { showline: true, mirror: true, ticks: 'outside', showgrid: true, gridcolor: '#ECEEF2', zeroline: false };
      layout[`xaxis${ax}`] = { ...axis, domain: [left, left + w], anchor: `y${ax}`, exponentformat: 'none', title: { text: k + cols >= n ? xLabel : '' } };
      layout[`yaxis${ax}`] = { ...axis, domain: [Math.max(0, top - hgt), top], anchor: `x${ax}`, exponentformat: 'SI', title: { text: col ? '' : c.norm === 'none' ? yLabel : normTitle(c.norm) } };
      (layout.annotations ||= []).push({ text: labels.get(p), x: left, y: top, xref: 'paper', yref: 'paper', xanchor: 'left', yanchor: 'bottom', showarrow: false, font: { size: 11, color: colorOf(p, i) } });
    }
  });
  if (c.layout !== 'grid') {
    layout.xaxis = { title: { text: xLabel }, exponentformat: 'none', showline: true, mirror: true, ticks: 'outside', showgrid: true, gridcolor: '#ECEEF2', zeroline: false };
    layout.yaxis = { title: { text: c.norm === 'none' ? ([...yLabels].join(' / ') || 'Signal') : `${normTitle(c.norm)}${c.layout === 'waterfall' ? ', offset' : ''}` }, showline: true, mirror: true, ticks: 'outside', showgrid: true, gridcolor: '#ECEEF2', zeroline: false, exponentformat: 'SI' };
  } else layout.showlegend = false;
  alignNoteEl.textContent = [incompatible.length ? `Incompatible units/observable; hidden: ${incompatible.join(', ')}` : '', unaligned.length ? `not aligned: ${unaligned.join(', ')}` : '',
    unmapped.length ? `Normalized fit hidden (no inverse metadata); refit for original units: ${unmapped.join(', ')}` : ''].filter(Boolean).join(' · ');
  Plotly.react(overlayEl, data, layout, { responsive: true, displayModeBar: false, scrollZoom: true, edits: { axisTitleText: true, legendPosition: true } });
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
function drawTrend(pts, reg, zero) {
  const c = C();
  const isTime = c.against === 'time';
  const xs = pts.map((q) => (isTime ? new Date(q.x) : q.x));
  const sel = countedPoints(pts, c.sel, trendStatus).map((q) => q.p);
  const data = [{ type: 'scatter', mode: 'markers', x: xs, y: pts.map((q) => q.v), error_y: { type: 'data', symmetric: false, array: pts.map((q) => trendBars(q)[1] || 0), arrayminus: pts.map((q) => trendBars(q)[0] || 0), visible: true, color: '#1D2330', thickness: 1.2, width: 4 },
    marker: { size: 10, color: pts.map((q) => (sel.includes(q.p) ? '#7A4FD6' : '#FFFFFF')), line: { color: pts.map((q) => ({ FAIL: '#C0392B', WARN: '#C98A12' }[trendStatus(q.p)] || '#1D2330')), width: pts.map((q) => (['FAIL', 'WARN'].includes(trendStatus(q.p)) ? 2 : 1)) } }, text: pts.map((q) => `${itemLabel(q.p)} · ${(following() ? freshResult(q.p) : C().results[q.p])?.status ?? 'no status'}`), hovertemplate: '%{text}<br>%{y:.6g}<extra></extra>', customdata: pts.map((q) => q.p), name: c.param }];
  if (reg) {
    const sx = pts.filter((q) => sel.includes(q.p)).map((q) => q.x);
    const [lo, hi] = finiteExtent(sx);
    data.push({ type: 'scatter', mode: 'lines', x: isTime ? [new Date(lo), new Date(hi)] : [lo, hi], y: [reg.intercept + reg.slope * lo, reg.intercept + reg.slope * hi], line: { color: '#7A4FD6', dash: 'dash', width: 1.4 }, name: 'linear trend', hoverinfo: 'skip' });
  }
  if (zero) { const top = Math.max(...pts.map((q) => q.x)); data.push({ type: 'scatter', mode: 'lines', x: [0, top], y: [0, zero.slope * top], line: { color: '#6B7380', dash: 'dot', width: 1.6 }, name: 'proportional to √power', hoverinfo: 'skip' }); }
  const layout = { separators: '.', margin: { l: 70, r: 16, t: 10, b: 50 }, font: { family: 'Arial', size: 12 }, showlegend: false,
    xaxis: { title: { text: xTitle(pts) }, zeroline: false, showline: true, mirror: true, ticks: 'outside', showgrid: true, gridcolor: '#ECEEF2', type: isTime ? 'date' : 'linear', exponentformat: 'none' },
    yaxis: { title: { text: trendLabel() }, showline: true, mirror: true, ticks: 'outside', showgrid: true, gridcolor: '#ECEEF2', exponentformat: 'none' } };
  // A side without a limit gets an arrow instead of a bar.
  layout.annotations = pts.flatMap((q, i) => trendBars(q).map((bar, up) => (bar === null ? { x: xs[i], y: q.v, text: '', showarrow: true, arrowhead: 2, arrowwidth: 1.2, arrowcolor: '#1D2330', ax: 0, ay: up ? 34 : -34, yshift: up ? 36 : -36 } : null)).filter(Boolean));
  // A left-out point far from the others does not set the scale: it is named at the edge instead.
  const yr = countedRange(pts, sel);
  if (yr) {
    if (zero) yr[0] = Math.min(0, yr[0]);
    layout.yaxis.range = yr;
    pts.forEach((q, i) => { const up = q.v > yr[1]; if (up || q.v < yr[0]) layout.annotations.push({ x: xs[i], y: up ? 1 : 0, yref: 'paper', yanchor: up ? 'top' : 'bottom', text: `${up ? '▲' : '▼'} ${fmt(q.v, 3)}`, showarrow: false, font: { size: 11, color: '#C0392B' }, hovertext: `${itemLabel(q.p)}: left out, off this scale` }); });
  }
  // Files that share one time would be stretched over a millisecond: show half an hour either side.
  if (isTime && pts.length) { const [lo, hi] = finiteExtent(pts.map((q) => q.x)); if (hi - lo < 1000) layout.xaxis.range = [new Date(lo - 18e5), new Date(hi + 18e5)]; }
  if (!pts.length) {
    const why = c.set.some((p) => freshResult(p)) ? 'No number to plot against here. Choose another “Against”.' : 'Fit the files to see how a fitted value changes across them.';
    Object.assign(layout, { xaxis: { visible: false }, yaxis: { visible: false },
      annotations: [{ text: why, x: 0.5, y: 0.5, xref: 'paper', yref: 'paper', showarrow: false, font: { size: 13, color: '#6B7380' } }] });
  }
  Plotly.react(trendEl, data, layout, { responsive: true, displayModeBar: false, edits: { axisTitleText: true } });
  trendEl._points = pts;
  if (!trendEl._bound) {
    trendEl._bound = true;
    trendEl.on('plotly_click', (ev) => { const p = ev.points?.[0]?.customdata; if (p) toggleSel(p, trendEl._points || []); });
  }
}

async function fitAll() {
  const c = C();
  const set = c.set.filter((p) => compareFile(p));
  for (const [i, p] of set.entries()) {
    const f = compareFile(p);
    c.fitting = `${i + 1}/${set.length}`; emit();
    const spec = c.spec.model === 'useOwn' ? clone(f.fitSpec) : { ...clone(f.fitSpec), model: c.spec.model, peaks: c.spec.peaks, range_min: c.spec.range_min ?? null, range_max: c.spec.range_max ?? null };

    try { const result = await call('fit', { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc, spec }, { label: `Fitting ${itemLabel(p)}` }); recordResult(f,result,{det:f.detector,settings:spec}); c.results[p]=result; }
    catch (e) { /* toast shown */ }
  }
  c.fitting = null;
  emit();
}

async function addFromLibrary() {
  const lib = S.library;
  const all = [...new Set([...Object.keys(S.files), ...lib.extra, ...(lib.listing?.files || []).map((f) => f.path)])].filter((p) => (lib.peeks[p] || compareFile(p)?.info || {}).dim !== 'scan2d');
  const chosen = new Set();
  const list = h('div', { style: 'overflow:auto;max-height:52vh;padding:6px' }, all.map((p) => {
    const info = lib.peeks[p] || compareFile(p)?.info || {};
    return h('label', { class: 'frow' }, h('input', { type: 'checkbox', checked: C().set.some(id=>itemPath(id)===p), onchange: (e) => (e.target.checked ? chosen.add(p) : chosen.delete(p)) }), tag(info.tag), h('span', { class: 'ellip' }, basename(p)));
  }));
  const m = modal(h('div', { style: 'display:flex;flex-direction:column' }, h('div', { style: 'padding:12px 14px;font-weight:600' }, 'Add files to the Compare set'), list,
    h('div', { class: 'row', style: 'padding:10px 14px;border-top:1px solid var(--line)' }, h('span', { class: 'note' }, '1D files from the Library and open files.'), h('span', { class: 'sp' }),
      h('button', { class: 'btn primary', onclick: async () => { m.close(); for (const p of chosen) { const f=await openFile(p,{primary:false}); addCompareItem(f); } emit(); } }, 'Add'))));
}
