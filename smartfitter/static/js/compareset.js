// What the Compare page knows: which runs are in the set, what each gave, what the values are plotted against, their mean
// and trend, and one fit through all of them. Nothing here draws.
import { call } from './api.js';
import { S, emit, commit, sampleSelection, detLabel, compareFile, addCompareItem, refreshCompareItems, resultFreshness, recordResult, envelopeFor, reloadCompareItem, active, currentResult, acquisitionTime } from './state.js';
import { comparisonFiles, seriesDetector, filePresentation, fewPoints } from './seriescontrol.js';
import { crowdsAtStart, finiteExtent, maxAbs } from './numeric.js';
import { modelName, modelEquation } from './modelinfo.js';
import { fmt, toast, basename, trendStats, fmtTime, fmtDate, fmtStamp, clone, throughZero, shortNames, isCheckpoint, runKey } from './util.js';
import { PALETTES, cycleColor, MODE_LABEL, resultLines, lopsided, unevenError } from './plotstyle.js';
import { varyingSettings, sweptSetting, settingValue, settingTitle, isRfField, rfFields } from './trendsettings.js';
import { doseSettings } from './lightdose.js';
import { alignBy } from './ttlight.js';
import { displayUnit, unitScale, displayValue, parameterUnit, prettyUnit } from './unitdisplay.js';
import { runName, distinguishRunLabels } from './names.js';
import { fitSaturation, fitPeak } from './trendcurves.js';
import { isOut } from './marks.js';

export const C = () => S.compare;
export const itemPath = (id) => compareFile(id)?.path || id;
export const itemLabel = (id) => {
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
export const overlayLabels = (ids, max) => {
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

export const compareSpec = (f) =>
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
export const following = () => C().source !== 'custom';
export const isPlot = (f) => f && f.info.dim !== 'scan2d';
export const isTrace = (f) => f?.info.type === 'TimeTrace';
export function syncFromAnalyze() {
  const c = C(), f = active();
  if (!f || f.info.dim === 'scan2d') { c.set = []; return; }
  const files = isPlot(f) ? comparisonFiles(f) : [f];
  const ids = files.map((o) => addCompareItem(o, { detector: o === f ? f.detector : seriesDetector(f, o) }));
  c.set = ids;
  for (const k of Object.keys(c.items || {})) if (!ids.includes(k)) { delete c.items[k]; delete c.results[k]; }
}
export const colorOf = (id, i) => {
  const own = C().items?.[id]?.color; if (own) return own;
  const f = active(), o = S.files[itemPath(id)];
  return following() && f && o && isPlot(f) ? filePresentation(f, o).color : colorFor(i);
};
export const freshResult = (id) => {
  if (following()) { const f = compareFile(id), o = f && S.files[f.path]; return o ? currentResult(o, f.detector) : null; }
  const f = compareFile(id),
    r = C().results[id];
  return f && resultFreshness(f, r, f.detector, { ...compareSpec(f), robust: !!r?.analysis?.settings?.robust }).fresh ? r : null;
};
export const compareSignature = (id) => {
  const f = compareFile(id);
  return f ? envelopeFor(f, f.detector, compareSpec(f)).signature : '';
};
export const gfSignature = () => JSON.stringify(fitSet().map((id) => compareSignature(id)));


export const GF_MODELS = {
  SpinEcho: ['y0', 'A', 'T2', 'n'], T1Exp: ['y0', 'A', 'T1'], T1Stretch: ['y0', 'A', 'T1', 'n'], T1NormExp: ['y0', 'A', 'T1'], T1NormStretch: ['y0', 'A', 'T1', 'n'],
  RamseySimple: ['y0', 'A', 'f', 'phi', 'tau', 'n'], RabiCosine: ['c', 'a', 'T', 'beta', 'f', 'phi'], ODMR: ['y0', 'C', 'w', 'x0'],
  GaussianPeaks: ['background', 'amplitude', 'center', 'sigma'], TimeTraceDecay: ['background', 'amplitude', 'tau_s'],
};
export const GF_DEFAULT_SHARED = { SpinEcho: 'T2', T1Exp: 'T1', T1Stretch: 'T1', T1NormExp: 'T1', T1NormStretch: 'T1', RamseySimple: 'f', RabiCosine: 'f', ODMR: 'x0', GaussianPeaks: 'center', TimeTraceDecay: 'tau_s' };
// The global fit takes the measured data as they are, so the "1 − data" models are plain decays here.
export const GF_TYPE = { SpinEcho: 'Echo', RamseySimple: 'Ramsey', RabiCosine: 'Rabi', ODMR: 'ODMR', GaussianPeaks: 'Line scan', TimeTraceDecay: 'Time trace' };
export const gfModel = (m) => m.replace('T1Norm', 'T1Decay');
export const gfLabel = (m) => `${GF_TYPE[m] || 'T1'}: ${modelName(gfModel(m)).toLowerCase().replace('lorentzian', 'Lorentzian').replace('gaussian peaks', 'Gaussian peak')}`;
export const visibleSet = () => C().set.filter((p) => compareFile(p) && !C().hidden.includes(p));
// A checkpoint holds the first iterations of its run: where the finished file is there too, that run would count twice.
export function repeated(ids) {
  const run = (p) => runKey(itemPath(p), S.files[itemPath(p)]?.info), done = new Set(ids.filter((p) => !isCheckpoint(itemPath(p))).map(run));
  return ids.filter((p) => isCheckpoint(itemPath(p)) && done.has(run(p)));
}
// Never silently restore runs left out by hand, even if none remain to fit.
export const fitSet = () => { const all = visibleSet(), again = repeated(all); return all.filter((p) => !again.includes(p) && !isOut(itemPath(p))); };
export const gfKey = () => fitSet().join('|');

export function colorFor(i) { return cycleColor(PALETTES.lab, i); }

export const NORMS = [['none', 'as measured'], ['max', 'highest = 1'], ['minmax', 'from 0 to 1'], ['curve', 'fitted curve 0 to 1'], ['area', 'same area']];
export const normTitle = (how) => (how === 'start' ? '% of the level at the start' : how === 'curve' ? 'Normalized (each fitted curve from 0 to 1)' : `Normalized (${how})`);
// Offset/scale so that (y - off) / scale is the normalized curve; the same transform is applied to fits.
export function normParams(x, y, how) {
  const fin = y.filter(Number.isFinite);
  if (!fin.length || how === 'none' || how === 'start') return { off: 0, scale: 1 };
  if (how === 'max') return { off: 0, scale: maxAbs(fin) || 1 };
  if (how === 'minmax' || how === 'curve') { const [lo, hi] = finiteExtent(fin); return { off: lo, scale: (hi - lo) || 1 }; }
  let a = 0;
  for (let i = 1; i < x.length; i++) if (Number.isFinite(y[i]) && Number.isFinite(y[i - 1])) a += Math.abs(0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]));
  return { off: 0, scale: a || 1 };
}

// x-offset (added to x) that aligns file `p`; null when the chosen alignment is unavailable for it.
export function alignShift(p) {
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
export const LEVEL = 'mean_level';
// Time traces need no fit either: their level at the start and the end, and the change between them.
export const TRACE_VALUES = { tt_net: 'Change above the 488-off level', tt_change: 'Change, start to end', tt_level: 'Mean level with the 488 on', tt_start: 'Level at the start', tt_end: 'Level at the end' };
export const fitFree = (key) => key === LEVEL || key in TRACE_VALUES;
export const levelsRead = new Map(); // a trace, its samples and the window length -> its levels, or null while they are being read
export const windowLength = () => (C().traceWindow > 0 ? C().traceWindow : null);
export const levelsKey = (f) => JSON.stringify([f.path, f.info.source_revision, f.detector, f.mode, sampleSelection(f), windowLength()]);
export const levelsOf = (id) => { const f = compareFile(id); return (isTrace(f) && levelsRead.get(levelsKey(f))) || null; };
export function readLevels(set) {
  const missing = new Map(set.map(compareFile).filter(isTrace).map((f) => [levelsKey(f), f]).filter(([k]) => !levelsRead.has(k)));
  if (!missing.size) return;
  const keys = [...missing.keys()], items = [...missing.values()].map((f) => ({ path: f.path, detector: f.detector, mode: f.mode, proc: sampleSelection(f) }));
  keys.forEach((k) => levelsRead.set(k, null));
  call('trace_levels', { items, seconds: windowLength() }, { label: 'Comparing time traces' })
    .then((rows) => { rows.forEach((r, i) => levelsRead.set(keys[i], r)); emit(); })
    .catch(() => keys.forEach((k) => levelsRead.delete(k)));
}
export function trendValues(path) {
  const r = freshResult(path), out = {}, f = compareFile(path), level = isTrace(f) ? null : f?.data[f.detector]?.level, trace = levelsOf(path);
  if (Number.isFinite(level?.mean)) out[LEVEL] = { v: level.mean, e: level.sem ?? null };
  if (trace?.net_change) out.tt_net = { v: trace.net_change.value, e: trace.net_change.error };
  if (trace?.change) out.tt_change = { v: trace.change.value, e: trace.change.error };
  if (trace?.whole) out.tt_level = { v: trace.whole.mean, e: trace.whole.sem };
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
export const settingsRead = new Map(); // file path -> {name: number}, or null while it is being read
export const lightRead = new Map(); // file path -> the 488 light its place had received before
export const settingsOf = (p) => { const own = settingsRead.get(itemPath(p)); return { metadata: compareFile(p)?.info.metadata, settings: { ...own, ...rfFields(own), ...lightRead.get(itemPath(p)) } }; };
// A Rabi frequency against √power is a line through zero.
export const isRabiRate = () => /^(rabi_freq_MHz|f|f0)$/.test(C().param || '') && C().against === 'meta' && isRfField(C().metaKey) && C().set.some((p) => freshResult(p)?.metrics?.rabi_freq_MHz);
// The trend against one setting of the acquisition; the same number under a known name counts as that one.
export async function trendAgainst(set, key) {
  const missing = [...new Set(set.map(itemPath))].filter((p) => !settingsRead.get(p));
  if (missing.length) { const found = await call('numeric_settings', { paths: missing }, { quiet: true }).catch(() => ({})); missing.forEach((p) => settingsRead.set(p, found[p] || {})); }
  const files = set.map(settingsOf), at = (k) => JSON.stringify(files.map((f) => settingValue(f, k))), pick = varyingSettings(files).find((k) => at(k) === at(key));
  if (pick) { Object.assign(C(), { against: 'meta', metaKey: pick, metaPicked: true }); emit(); }
}
export function trendSettings(set) {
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
export const xTitle = (pts) => {
  const c = C();
  return { time: timeAxisTitle(pts.map((q) => q.p)), order: 'File order', name: `Value in file name${c.namePrefix ? ` (${c.namePrefix})` : ''}`, meta: c.metaKey ? settingTitle(c.metaKey) : 'Saved setting' }[c.against];
};

export function xValue(path, i) {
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

export function timeAxisTitle(paths) {
  const sources = new Set(paths.map((p) => fileTime(p).source).filter((s) => s !== 'missing'));
  if (sources.size === 1 && sources.has('recorded')) return 'Run start (local)';
  if (sources.size === 1 && sources.has('name')) return 'Time from file name (local)';
  if (!sources.has('mtime') && sources.size) return 'Run start (recorded or from file name; local)';
  if (sources.size === 1) return 'File save time (modification time, local)';
  return 'Time (run start where known, else save time; local)';
}

// Switch source. Detaching keeps the current files and their fits as a custom set (fits re-checked against each
// file's own Fit settings); following again replaces the set with Analyze's comparison.
export function setSource(source) {
  const c = C();
  if (source === 'custom' && following()) {
    const kept = c.set.map((id) => [id, freshResult(id)]);
    c.source = 'custom'; c.spec = { model: 'useOwn' };
    for (const [id, r] of kept) if (r) c.results[id] = r;
  } else if (source === 'analyze') { c.source = 'analyze'; c.global = null; }
  emit();
}

// Time unit in which a drift over `ms` milliseconds reads naturally.
export const slopeTimeUnit = (ms) => (ms > 3 * 86400000 ? ['day', 86400000] : ms > 3 * 3600000 ? ['hour', 3600000] : ['min', 60000]);

// What "start" and "end" mean for the traces in the trend.
export function describeWindows(rows) {
  const width = (r, k) => (r.windows ? r.windows[k][1] - r.windows[k][0] : NaN), all = rows.flatMap((r) => [width(r, 'a'), width(r, 'b')]).filter(Number.isFinite);
  if (!all.length) return '';
  const [lo, hi] = finiteExtent(all), lit = rows.some((r) => r.off), span = finiteExtent(rows.filter((r) => r.windows).map((r) => r.windows.b[1] - r.windows.a[0]));
  return [`Start and end are the means of the first and last ${hi - lo > 0.05 * hi ? `${fmt(lo, 3)}–${fmt(hi, 3)}` : fmt(hi, 3)} s${lit ? ' with the 488 on' : ''}.`,
    span[1] - span[0] > 0.1 * span[1] ? `The traces last ${fmt(span[0], 3)} to ${fmt(span[1], 3)} s, so their changes are not over the same time.` : '',
    rows.some((r) => r.dark) ? `${rows.filter((r) => r.dark).length} of them do not rise above the level with the 488 off, so they have no change of light.` : '',
    rows.some((r) => r.off?.moved) ? 'Where the level with the 488 off differed before and after the light, each end has its own subtracted.' : '',
    lit ? 'The mean level is over the whole time in between, above the level with the 488 off.' : 'The mean level is over the whole time in between.',
    'Errors come from the scatter within each window; a change of focus is not in them.'].filter(Boolean).join(' ');
}
export const windowNote = (pts) => describeWindows(pts.map((q) => levelsOf(q.p)).filter(Boolean));

// Files of a set in a narrow column: their run start when those differ, as in the trend table, else a short name.
export function briefNames(ids) {
  const times = ids.map(fileTime), days = new Set(times.map((t) => new Date(t.ms).toDateString()));
  const names = times.map(({ ms }) => `${days.size > 1 ? `${fmtDate(ms / 1000)} ` : ''}${fmtTime(ms / 1000)}`);
  return times.every((t) => ['recorded', 'name'].includes(t.source)) && new Set(names).size === ids.length ? names : shortNames(ids.map(itemLabel), 18);
}
// A global-fit value in readable units (327.7 µs, not 327726 ns). Copied tables keep the calculation unit.
export function gfText(res, name, value, error) {
  const x = res.calculation_units?.x || '';
  const unit = ['T1', 'T2', 'T', 'tau', 'tau_s', 'w', 'x0', 'center', 'sigma'].includes(name) ? x : name === 'f' && x === 'ns' ? 'GHz' : '';
  return displayValue(value, error, unit).withUnit;
}

export const pText = (p) => (p < 0.001 ? '< 0.001' : `= ${p.toFixed(p < 0.1 ? 3 : 2)}`);

export function globalTable(res) {
  const rows = [['Model', gfLabel(res.model), res.model], ['Equation', modelEquation(gfModel(res.model))], ['Shared', res.shared_names.join(', ') || 'none'],['Calculation x unit',res.calculation_units?.x],['Calculation y unit',res.calculation_units?.y], ['reduced chi2', res.reduced_chi2], ['dAIC', res.delta_aic], ['dBIC', res.delta_bic], ['F-test p (sharing)', res.sharing_p ?? ''], ['Weighting', res.weighting], ['At fit limit', (res.at_bound || []).join(', ') || 'none'], ['Verdict', res.verdict], [],
    ...res.shared_names.map((n) => [`shared ${n}`, res.shared[n].value, res.shared[n].error]), [],
    ['Separate fits', ...res.shared_names.flatMap((n) => [n, `${n} error`])],
    ...res.independent.datasets.map((d, i) => [basename(res.datasets[i].path), ...res.shared_names.flatMap((n) => [d.params[n], d.errors[n]])]), [],
    ['File', ...res.param_names.flatMap((n) => [n, `${n} error`]), 'R2']];
  res.datasets.forEach((d) => rows.push([basename(d.path), ...res.param_names.flatMap((n) => [d.params[n], d.errors[n]]), d.r2]));
  return rows.map((r) => r.join('\t')).join('\n');
}

export async function runGlobal() {
  const c = C(), vis = fitSet();
  if (vis.length < 2) { c.global = null; toast('Include at least two runs to fit them together.', 'err'); emit(); return; }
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

export function toggleSel(p, pts) {
  if (pts.some((q) => q.p === p && q.out)) { toast('Count this run again from its run menu first.'); return; }
  const c = C();
  const cur = new Set(countedPoints(pts, c.sel, trendStatus).map((q) => q.p));
  cur.has(p) ? cur.delete(p) : cur.add(p);
  c.sel = [...cur];
  emit();
}

// Native unit of a trend key: a fit parameter's unit, or a metric's suffix (T1_ns -> ns, center_freq_GHz -> GHz).
export function trendNativeUnit(paths, key) {
  if (key === 'tt_net' || key === 'tt_change') return '%';
  if (fitFree(key)) { const f = paths.map(compareFile).find(Boolean); return f && f.mode !== 'contrast' ? f.info.unit || '' : ''; }
  for (const p of paths) {
    const q = freshResult(p)?.params?.find((x) => x.name === key);
    if (q && compareFile(p)) return parameterUnit(q, compareFile(p).info);
  }
  return (/_(ns|us|ms|s|GHz|MHz|kHz|Hz)$/.exec(key) || [])[1] || '';
}
// The name the results box uses for a fitted value ("π" for pi_time_ns); names it does not know lose their unit suffix.
export function valueName(key) {
  if (TRACE_VALUES[key]) return TRACE_VALUES[key];
  if (key === LEVEL) return `Mean ${compareFile(C().set[0])?.mode || 'contrast'}`;
  for (const p of C().set) {
    const r = freshResult(p), line = r && compareFile(p) && resultLines(r, compareFile(p).info).find((l) => l.key === key || l.key === `p:${key}`);
    if (line) return line.label;
  }
  return key.replace(/_(ns|us|ms|s|GHz|MHz|kHz|Hz|ghz|mhz)$/, '');
}
// Two values can share a name (T1 as parameter and as metric): those keep their key beside it.
export function valueOptions(keys) {
  const names = keys.map(valueName);
  return keys.map((k, i) => [k, names.filter((n) => n === names[i]).length > 1 && names[i] !== k ? `${names[i]} (${k})` : names[i]]);
}
export const statusOf = (p) => (following() ? freshResult(p) : C().results[p])?.status;
export const trendStatus = (p) => (fitFree(C().param) ? undefined : statusOf(p)); // a failed fit says nothing about the mean
// Points that count in the mean and the line: the ones picked by hand, else every fit that did not fail.
export function countedPoints(pts, picked, status) {
  if (picked) return pts.filter((q) => picked.includes(q.p) && !q.out);
  const once = pts.filter((q) => !q.again && !q.out), good = once.filter((q) => status(q.p) !== 'FAIL');
  return good.length ? good : once;
}
export const trendLabel = () => `${C().param ? valueName(C().param) : ''}${C().trendUnit ? ` [${C().trendUnit}]` : ''}`;

export const scaleRange = (r, k) => r && { low: r.low == null ? null : r.low * k, high: r.high == null ? null : r.high * k };
// [down, up] error bars: the 68 % range where it is uneven, else ±; null for a side the data leave open.
export function trendBars(q) {
  const inside = q.r && (q.r.low == null || q.r.low < q.v) && (q.r.high == null || q.r.high > q.v);
  if (!inside || !lopsided(q.r, q.v)) return [q.e || 0, q.e || 0];
  return [q.r.low == null ? null : q.v - q.r.low, q.r.high == null ? null : q.r.high - q.v];
}
// The same bars for the statistics: a side the data leave open counts as very long, so it hardly pulls on the mean.
export function statBars(q) {
  const [down, up] = trendBars(q), long = 1000 * (down || up || Math.abs(q.v));
  return [down ?? long, up ?? long];
}
// A value and its error for a table: [value, error, what the error means where it is not a plain one].
export function valueAndError(q) {
  const [down, up] = trendBars(q), uneven = down !== up && unevenError({ value: q.v, ranges: [q.r] });
  const [v, e] = uneven ? [uneven.value, `+${uneven.up}/−${uneven.down}`] : displayValue(q.v, down === up ? q.e : null, '').text.split(' ± ');
  const open = down === null && up === null ? 'open' : up === null ? `> ${fmt(q.r.low, 3)}` : down === null ? `< ${fmt(q.r.high, 3)}` : null;
  return [v, open ?? e ?? '', open ? 'The data limit this value on one side only (68 %)' : ''];
}
// CSV/clipboard use exactly the points counted by the displayed mean and trend.
export function trendExportRows(pts, picked, status, { audit = false, ids = [], hidden = [], excluded = [] } = {}) {
  const counted = new Set(countedPoints(pts, picked, status).map((q) => q.p));
  const rows = (audit ? pts : pts.filter((q) => counted.has(q.p))).map((q) => {
    const included = counted.has(q.p);
    const reason = included ? '' : q.out ? 'Left out by hand' : picked ? 'Not selected for trend' :
      q.again ? 'Checkpoint of a finished run' : status(q.p) === 'FAIL' ? 'Failed fit' : 'Not counted';
    return { ...q, included, reason };
  });
  if (audit) for (const p of ids) if (!pts.some((q) => q.p === p))
    rows.push({ p, included: false, reason: [excluded.includes(p) ? 'Left out by hand' : '', hidden.includes(p) ? 'Hidden in comparison' :
      'No plottable value (missing fit/value, x or compatible unit)'].filter(Boolean).join('; ') });
  return rows;
}
export function countedTrendPoints(pts) { return countedPoints(pts, C().sel, trendStatus); }
export function trendTable(pts, sep = '\t', { audit = false } = {}) {
  const c = C();
  const esc = (v) => { const str = String(v ?? ''); return sep === ',' && /[",\r\n]/.test(str) ?
    `"${str.replace(/"/g, '""')}"` : sep === '\t' ? str.replace(/[\t\r\n]+/g, ' ') : str; };
  const rows = trendExportRows(pts, c.sel, trendStatus, { audit, ids: c.set, hidden: c.hidden, excluded: c.set.filter((p) => isOut(itemPath(p))) });
  return [
    ['File','Source path','Analysis ID','Detector','Observable', c.against === 'time' ? 'Time' : c.against === 'meta' && c.metaKey ? settingTitle(c.metaKey) : 'x',
      trendLabel(), 'error', 'low 68 %', 'high 68 %', 'Included', 'Fit status', 'Exclusion reason'],
    ...rows.map((q) => [itemLabel(q.p), itemPath(q.p), q.p, compareFile(q.p)?.detector, compareFile(q.p)?.mode,
      q.x == null ? '' : c.against === 'time' ? fmtStamp(q.x / 1000) : q.x, q.v, q.e, q.r?.low, q.r?.high,
      q.included ? 'yes' : 'no', statusOf(q.p) || (fitFree(c.param) ? 'Not required' : 'Unavailable'), q.reason]),
  ].map((row) => row.map(esc).join(sep)).join('\n');
}

export async function saveCsv(pts, { audit = false } = {}) {
  if (!audit && !countedTrendPoints(pts).length) {
    toast('No runs included. Count a run again, or use the audit CSV for excluded runs.');
    return;
  }
  // Capture the display state before the save dialog: do not silently change selection during export.
  const text = trendTable(pts, ',', { audit });
  const p = await call('dialog', { kind: 'save', title: audit ? 'Save audit of all comparison runs' : 'Save counted trend table',
    filename: audit ? 'trend-audit.csv' : 'trend.csv' });
  if (!p) return;
  await call('write_text', { path: p.endsWith('.csv') ? p : p + '.csv', text });
  toast(audit ? 'Saved trend audit, including exclusion reasons' : 'Saved counted trend table', 'ok');
}

// left: only the runs without a fit that still holds
export const unfitted = (set) => set.filter((p) => !freshResult(p) && !fewPoints(compareFile(p)));
export async function fitAll({ left = false } = {}) {
  const c = C(), all = c.set.filter((p) => compareFile(p)), set = left ? unfitted(all) : all;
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


// ---- the page's state, brought up to date before it is drawn
const GF_FOR_TYPE = { T1: 'T1Exp', SpinEcho: 'SpinEcho', DynamicDecoupling: 'SpinEcho', DEERDecay: 'SpinEcho', Ramsey: 'RamseySimple', Rabi: 'RabiCosine', DEERDuration: 'RabiCosine', ODMR: 'ODMR', DEERFrequency: 'ODMR', LineScan: 'GaussianPeaks', TimeTrace: 'TimeTraceDecay' };
export const fitName = (key) => /^(rabi_freq_MHz|f|f0)$/.test(key || '');
export function prepare() {
  if (following()) syncFromAnalyze();
  refreshCompareItems();
  const c = C();
  c.hidden ||= []; c.spec ||= { model: 'Auto', peaks: 1 }; c.sel ||= null; c.align ||= 'none'; c.show ||= { data: true, fit: true, together: true };
  const set = c.set.filter((p) => compareFile(p)), traces = isTrace(compareFile(set[0]));
  for (const id of set) if (c.items[id]?.linked === false && !compareFile(id)?.data[compareFile(id).detector] && !c.items[id].loading) reloadCompareItem(id).then(() => emit()).catch(() => {});
  if (c.global && (c.global.key !== gfKey() || c.global.signature !== gfSignature())) c.global = null; // the runs, or what is shown of them, changed
  const type = c.set.map((p) => compareFile(p)?.info?.type).find(Boolean); // the common fit follows the kind of run until a curve is chosen by hand
  if (!c.gf || (!c.gf.userSet && GF_FOR_TYPE[type] && c.gf.model !== GF_FOR_TYPE[type])) { const model = GF_FOR_TYPE[type] || 'RabiCosine'; c.gf = { model, shared: [GF_DEFAULT_SHARED[model]] }; }
  // One bright sample would set the scale of a trace: compare those as a share of their starting level.
  if (traces ? !c.normPicked && c.norm === 'max' : c.norm === 'start') c.norm = traces ? 'start' : 'max';
  // Once most T1 runs have a good curve, the curves set the heights: they compare how fast, whatever the contrast and the noise.
  else if (!traces && !c.normPicked && type === 'T1' && c.norm !== 'none') { const shown = set.filter((p) => !c.hidden.includes(p)), good = shown.filter((p) => freshResult(p) && statusOf(p) !== 'FAIL').length; c.norm = good > 1 && good >= 0.6 * shown.length ? 'curve' : 'max'; }
  readLevels(set);
  return { c, set, traces };
}
// Waiting times on a log grid crowd at the short end of an even axis; a log axis is offered for them.
const shownX = (set) => set.filter((p) => !C().hidden?.includes(p)).map((p) => { const f = compareFile(p); return f?.data[f.detector]?.proc?.x || []; });
export const logFits = (set) => C().align === 'none' && shownX(set).every((x) => x.every((v) => v === null || v > 0));
export const logHelps = (set) => logFits(set) && shownX(set).some(crowdsAtStart);
// Runs in the order of the setting they were swept over, coloured along one scale when there are more than a few.
export function orderBySetting(f, key) {
  const files = comparisonFiles(f), at = (o) => settingValue(settingsOf(o.path), key);
  commit('order by setting'); f.style.fileOrder = files.toSorted((a, b) => at(a) - at(b)).map((o) => o.path); delete f.style.seriesOrder;
  if (files.length > 4 && (f.style.palette || 'lab') === 'lab') f.style.palette = 'viridis';
}
// The runs a summary names have just been opened: the trend goes against what was swept.
export async function laySweep(f) {
  const c = C(), paths = comparisonFiles(f).map((o) => o.path), found = await call('numeric_settings', { paths }, { quiet: true });
  paths.forEach((p) => settingsRead.set(p, found[p] || {}));
  const key = sweptSetting(paths.map(settingsOf)); Object.assign(c, { against: 'meta', metaKey: key, metaPicked: false });
  if (key) orderBySetting(f, key);
  // How bright it gets is the question for a laser power. Of runs with a point or two the trend is the result, not their curves.
  const few = comparisonFiles(f).every(fewPoints);
  if (few || /^laser\w*[Pp]ower/.test(key)) Object.assign(c, { norm: 'none', normPicked: false });
  Object.assign(c, { view: few ? 'trend' : 'split', viewFor: few ? [...paths].sort().join('|') : null, trendCurve: '' });
  return key ? settingTitle(key) : '';
}
// One value of every run and what it is plotted against, in the unit it reads best in.
export function trendNow(set) {
  const c = C(), traces = isTrace(compareFile(set[0])), values = new Map(set.map((p) => [p, trendValues(p)])), fitted = set.filter((p) => Object.keys(values.get(p)).length);
  // Fitted values first; for time traces the change comes first, because it needs no curve. Fitted parameters carry errors, so they go before what is derived from them.
  const settings = c.against === 'meta' ? trendSettings(set) : [];
  const keys = [...new Set(fitted.flatMap((p) => Object.keys(values.get(p))))].sort((a, b) => (traces ? fitFree(b) - fitFree(a) : fitFree(a) - fitFree(b)));
  if (!c.paramPicked || !keys.includes(c.param)) c.param = keys.find((k) => k in TRACE_VALUES) || keys.find((k) => /^(T1|T2|T2_star|tau|x0|center_1|tau_s)$/.test(k)) || keys.find((k) => /center_1|pi_time_ns$|T2_ns|T1_ns|T2_star_ns|center_freq|tau_s/.test(k)) || keys[0] || '';
  if (c.against === 'meta' && (!c.metaPicked || !settings.includes(c.metaKey))) { c.metaKey = (fitName(c.param) && settings.find(isRfField)) || sweptSetting(set.map(settingsOf), settings) || ''; c.metaPicked = false; }
  // Over a sweep of the laser power the question is how bright it gets, not how much each trace changes.
  if (traces && !c.paramPicked && keys.includes('tt_level') && /^laser\w*[Pp]ower/.test(c.against === 'meta' ? c.metaKey : '')) c.param = 'tt_level';
  const native = trendNativeUnit(fitted, c.param), otherUnit = [];
  const raw = fitted.map((p) => { const q = values.get(p)[c.param]; if (!q) return null; const k = unitScale(trendNativeUnit([p], c.param), native); if (k === null) { otherUnit.push(p); return null; }
    return { p, x: xValue(p, set.indexOf(p)), v: q.v * k, e: Number.isFinite(q.e) ? q.e * Math.abs(k) : q.e, r: scaleRange(q.r, k) }; }).filter((q) => q && Number.isFinite(q.x) && Number.isFinite(q.v));
  const du = displayUnit(maxAbs(raw.map((q) => q.v)), native);
  c.trendUnit = prettyUnit(du.unit);
  const again = repeated(raw.map((q) => q.p));
  const pts = raw.map((q) => ({ ...q, again: again.includes(q.p), out: isOut(itemPath(q.p)), v: q.v * du.scale, e: Number.isFinite(q.e) ? q.e * du.scale : q.e, r: scaleRange(q.r, du.scale) }));
  const sel = countedPoints(pts, c.sel, trendStatus), bars = sel.map(statBars), xs = sel.map((q) => q.x), vs = sel.map((q) => q.v);
  const stats = sel.length > 1 ? trendStats(xs, vs, bars, c.trendWeighted !== false) : null, zero = stats && isRabiRate() ? throughZero(xs, vs, bars) : null;
  // The level above the 488-off level starts from zero, so against the laser power it can be read as a saturation curve.
  const curved = c.param === 'tt_level' && c.against === 'meta' && /^laser\w*[Pp]ower/.test(c.metaKey || '') && sel.length > 3, sat = curved && c.trendCurve !== 'line' ? fitSaturation(xs, vs) : null;
  const peak = stats && !zero && !sat && !curved && c.against !== 'time' && c.trendCurve !== 'line' ? fitPeak(xs, vs, c.trendWeighted !== false ? bars : []) : null;
  return { keys, settings, pts, sel, stats, zero, curved, sat, peak, reg: stats && stats.slope !== null && !sat?.saturates && !peak?.found ? stats : null, otherUnit, twice: c.sel ? 0 : pts.filter((q) => q.again && !sel.includes(q)).length, out: pts.filter((q) => q.out && !q.again && !sel.includes(q)).length, left: c.sel ? 0 : pts.filter((q) => !q.again && !q.out && !sel.includes(q)).length };
}
// Names for the window: what the run is, and its start or detector where two would read the same.
export function namesOf(ids) {
  const files = ids.map(compareFile), one = files.map((f, i) => (!f || S.ui.fileNames === 'file' ? itemLabel(ids[i]).split(' · ')[0] : runName(f.path, f.info)));
  const twice = (list, i) => list.filter((v) => v === list[i]).length > 1;
  const two = distinguishRunLabels(files.map((f, i) => ({ path: f?.path || ids[i], info: f?.info, label: one[i] })));
  const three = two.map((n, i) => twice(two, i) && files[i] ? n + ', ' + detLabel(files[i], files[i].detector) : n);
  const four = three.map((n, i) => twice(three, i) && files[i] ? n + ', ' + (MODE_LABEL[files[i].mode] || files[i].mode) : n);
  // Multiple kept analyses can intentionally reference the same file, detector and observable.
  return new Map(ids.map((id, i) => [id, twice(four, i) ? four[i] + ', analysis ' + (i + 1) : four[i]]));
}
