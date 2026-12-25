// Application state, file loading and undo/redo history.
import { call } from './api.js';
import { clone, toast, reportError, errorSettled } from './util.js';
import { unitScale } from './unitdisplay.js';
import { runName } from './names.js';
import { canonical, scientificRevision, sourcePath, analysisDescriptor, analysisId, resultEnvelope, remapReferences, persistentValue, fitSettings } from './analysisidentity.js';

export const S = {
  version: '', desktop: false, settings: {},
  view: 'home',
  ui: null, // the arrangement of the window (layout.js)
  libCollapsed: null, // null: folded away by itself while a small window shows a plot; true/false: as the user chose
  library: { folder: null, listing: null, peeks: {}, filter: '', chip: 'all', extra: [], seen: {}, newSince: {} },
  files: {},
  results: {}, stack: {},
  primary: null,
  overlays: [], overlaySlots: {},
  compare: { set: [], norm: 'max', layout: 'overlaid', param: '', against: 'time', results: {}, trendSel: null },
  figure: { panels: [], size: 'slide', labels: 'a', preset: 'presentation', font: 'Arial', base: 14, dpi: 300, w: 13.33, h: 7.5, cols: 0, sharey: false },
  batch: { opts: null, job: null, status: null, rows: [], filter: 'all', text: '' },
  editor: { open: false, tab: 'series' },
};

const listeners = new Set();
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export function emit(what = 'all') { listeners.forEach((fn) => fn(what)); }

export const DEFAULT_LAYERS = {
  data: true, fit: true, band: false, res: false, smooth: false, iter: false, iterFits: false, meanSd: false, envelope: false,
  conf: false, sigref: false, fft: false, legend: true, results: false, peaks: true,
};
// Layer switches saved by Edit plot → "Use as default for new files" (presentation choices, not analysis layers).
export const DEFAULT_LAYER_KEYS = ['results', 'legend', 'res', 'band', 'peaks'];

export function defaultFitSpec(info) {
  return {
    model: 'Auto', experiment: '', range_min: null, range_max: null, multistart: 12, robust: false,
    rabi_mode: 'Auto compare', sem_weights: true, pi_lock: false, pi_ns: 200, pi2_ns: 100, dead_time_ns: 0,
    odmr_polarity: 'Auto', odmr_multi: false, odmr_peaks: 2, odmr_auto_peaks: true, odmr_ranges: [],
    t1_prep: 'Auto', t1_family: 'Regular exponential', ramsey_model: 'Auto', peaks: 1,
    custom_expr: 'y0 + A*exp(-x/tau)', custom_params: [], fit_smoothed: false, quality_gate: true, params: {},
    apply_both: false,
  };
}

function newFileState(path, info, settings) {
  const st = settings || {};
  // A stage map is opened to find spots: show the counts. Its contrast is one click away and is mostly noise per cell.
  const stageMap = ['XY', 'XZ', 'YZ'].includes(info.tag) && info.observables.includes('reference');
  const mode = info.reference_only || stageMap ? 'reference' : (info.observables.includes('contrast') ? 'contrast' : info.observables[0] || 'contrast');
  return {
    path, info, mode,
    detector: info.detectors[0] || 'detector1',
    labels: { ...(st.detector_labels || {}), ...info.detector_labels },
    proc: { bin: 1, smooth: 5, iterations: null, roi_min: null, roi_max: null, excluded: [], exclusion_ranges: [], steps: [] },
    data: {}, fit: {}, fitHistory: [], iterationFits: {}, iterationSensitivity: {}, iterationView: {}, combinedRecipe: info.combined_recipe || null,
    display: { invert: false, xscale: 1, xoffset: 0, t1: 'original', overlayFits: true }, sample: {}, reportKeys: null,
    fitSpec: defaultFitSpec(info),
    layers: { ...DEFAULT_LAYERS, ...(info.type === 'TimeTrace' ? { res: false, legend: true }
      : Object.fromEntries(DEFAULT_LAYER_KEYS.filter((k) => typeof st.plot_layers?.[k] === 'boolean').map((k) => [k, st.plot_layers[k]]))) },
    styleMode: 'both', errorMode: 'band',
    compareDetectors: false,
    pins: [], tab: info.dim === 'scan2d' ? 'spots' : (info.type === 'TimeTrace' ? 'stats' : 'fit'),
    // Older saved defaults carried per-plot content (compared-file series, order, title); new files take only the look.
    // A box position dragged on some earlier plot is per-plot content too (it landed on top of other files' data).
    style: (({ series, comparison, fileOrder, seriesOrder, title, shapes, legendFix, ...look }) => {
      for (const k of ['legend', 'results']) if (look[k]) for (const p of ['x', 'y', 'xanchor', 'yanchor']) delete look[k][p];
      return look;
    })(clone(st.plot_style || {}) || {}),
    xrange: null, yrange: null,
    map: { cmap: st.colormap || 'viridis', reverse: false, log: false, limits: 'robust', plo: 1, phi: 99.5, manual: {}, scale: 'independent',
      geometry: st.pixel_geometry || 'physical', swap: st.swap_2d_axes !== false, layout: info.detectors.length > 1 ? 'side' : 'single',
      linecut: 'cross', cutSource: 'value', cursor: null, bounds: null, compareWith: null, palette: 'Pink / teal', overlayScale: 'independent', background: 10,
      showShapes: true, showCenters: true, showNumbers: false, showSource: false, showMeasured: false },
    spotOpts: { source: 'auto', polarity: 'Auto', threshold: 3, min_pixels: 4, bg_window: 0, scope: 'both' },
    spots: {}, spotRemoved: {}, spotSel: [],
    tt: { layout: 'stacked', unit: 's', rolling: 10, showRolling: false, windows: { a: null, b: null }, showWindows: true, showRetries: true, showEvents: true, norm: 'none', stats: null, pgram: null },
  };
}

// Acquisition time (ms) for chronological ordering: the run start recorded in the file (info.started), else the
// timestamp in the file name, otherwise the save time. Short "MMDD_HHMM" names take the year from the save time. NaN when neither is known.
export function acquisitionTime(info = {}, path = '') {
  if (Number.isFinite(info.started)) return info.started * 1000;
  const modified = Number.isFinite(info.mtime) ? info.mtime * 1000 : NaN;
  const name = info.name || String(path).split(/[\\/]/).pop() || '';
  const full = name.match(/(?:^|[^\d])(20\d{2})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})(\d{2})(?!\d)/);
  const short = name.match(/^(\d{2})(\d{2})_(\d{2})(\d{2})(?!\d)/);
  if (full || short) {
    const [year, month, day, hour, minute, second] = full ? full.slice(1).map(Number)
      : [new Date(Number.isFinite(modified) ? modified : Date.now()).getFullYear(), ...short.slice(1).map(Number), 0];
    const date = new Date(year, month - 1, day, hour, minute, second);
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
      && date.getHours() === hour && date.getMinutes() === minute && date.getSeconds() === second) return date.getTime();
  }
  return modified;
}
// Oldest first; unknown times last, then natural file-name order.
export function byAcquisition(items, infoOf = (p) => S.files[p]?.info || S.library.peeks[p] || {}, pathOf = (x) => x) {
  const key = new Map(items.map((x) => [x, acquisitionTime(infoOf(pathOf(x)), pathOf(x))]));
  const name = (x) => String(pathOf(x)).split(/[\\/]/).pop();
  return [...items].sort((a, b) => {
    const ta = key.get(a), tb = key.get(b), ka = Number.isFinite(ta), kb = Number.isFinite(tb);
    if (ka !== kb) return ka ? -1 : 1;
    if (ka && ta !== tb) return ta - tb;
    return name(a).localeCompare(name(b), undefined, { numeric: true });
  });
}

export async function openFile(path, { primary = true, keepComparison = false } = {}) {
  // Each primary file keeps its own comparison set: switching to another file parks the current set on the old
  // primary and brings back the new file's own set (empty for a file that was never compared).
  const prev = primary && !keepComparison && S.primary && S.primary !== path ? S.files[S.primary] : null;
  if (prev) { prev.compareSet = S.overlays.filter((p) => p !== prev.path); S.overlays = (S.files[path]?.compareSet || []).filter((p) => p !== path && S.files[p]); }
  let f = S.files[path];
  if (!f) {
    // Header only; loadData then fetches the plot data once per detector.
    const peek = await call('load_info', { path, mode: 'contrast' }, { label: `Loading ${path.split(/[\\/]/).pop()}`, retry: () => openFile(path, { primary }) });
    f = newFileState(path, peek.info, S.settings);
    S.files[path] = f;
    await loadData(f);
    if (!path.startsWith('combined:')) call('remember', { kind: 'recent_files', path }, { quiet: true }).catch(() => {});
  }
  if (primary) { S.primary = path; S.view = 'analyze'; await syncOverlays(f); }
  emit();
  return f;
}

// Fetch (or refetch) the processed data for every detector this view needs.
// Keep request ownership outside serializable/undoable file state.
const loadRevisions = new WeakMap();
const called = (o) => runName(o.path, o.info || {});
// retry: what "Try again" does when more than the reading has to be repeated
export async function loadData(f, { all = true, retry = null } = {}) {
  const revision = (loadRevisions.get(f) || 0) + 1;
  loadRevisions.set(f, revision);
  const path = f.path, mode = f.mode, proc = clone(f.proc);
  const dets = [...(all ? f.info.detectors : [f.detector])];
  const current = () => loadRevisions.get(f) === revision && S.files[path] === f && f.path === path
    && f.mode === mode && JSON.stringify(f.proc) === JSON.stringify(proc);
  let results;
  try {
    results = await Promise.all(dets.map((d) => call('load', { path, detector: d, mode, proc }, { quiet: true, label: 'Loading' })));
  } catch (e) {
    if (!current()) return false;
    reportError({ title: `Loading ${called(f)}`, message: e.message, trace: e.trace || '', context: { path, mode, detectors: dets },
      retry: retry || (() => loadData(f, { all }).then(() => emit())) });
    throw e;
  }
  if (!current()) return false;
  errorSettled(`Loading ${called(f)}`);
  dets.forEach((d, i) => { f.data[d] = results[i]; });
  f.info = results[0].info;
  return true;
}

export async function reloadFile(f) {
  f.sourceRevision = (f.sourceRevision || 0) + 1;
  for (const result of Object.values(f.iterationSensitivity || {})) result.source_changed = true;
  await loadData(f);
  emit();
}

// MATLAB deletes "X_checkpoint.mat" once the completed run is saved as "X.mat". When an open checkpoint has
// vanished and its final file exists, rebind the open file to the final one (keeping its settings) and reload.
// Returns the final path, or null when the file is not a vanished checkpoint with a final file beside it.
export async function followFinalFile(f) {
  const old = f.path;
  if (!/__?checkpoint\d*\.mat$/i.test(old)) return null;
  const final = old.replace(/__?checkpoint\d*\.mat$/i, '.mat');
  const st = await call('stat', { paths: [old, final] }, { quiet: true });
  if (st[old] || !st[final]) return null;
  const finalOpen = S.files[final] && S.files[final] !== f; // the final file is already open on its own
  delete S.files[old];
  if (S.primary === old) S.primary = final;
  const swap = (p) => (p === old ? final : p);
  S.overlays = [...new Set(S.overlays.map(swap))];
  if (old in S.overlaySlots) { if (!(final in S.overlaySlots)) S.overlaySlots[final] = S.overlaySlots[old]; delete S.overlaySlots[old]; }
  S.library.extra = [...new Set(S.library.extra.map(swap))];
  if (!finalOpen) {
    f.path = final; f.mtime = st[final]; S.files[final] = f;
    if (Object.keys(f.fit || {}).length) f.fitStale = true; // shown fit describes the checkpoint's iterations
    await reloadFile(f);
  }
  toast(`${old.split(/[\\/]/).pop()} was replaced by the completed run; now showing ${final.split(/[\\/]/).pop()}.`);
  emit();
  return final;
}

// Files that can share one plot: scans with scans and time traces with time traces; maps compare in their own tab.
export const comparable = (a, b) => !!a?.dim && !!b?.dim && a.dim !== 'scan2d' && b.dim !== 'scan2d' && (a.type === 'TimeTrace') === (b.type === 'TimeTrace');

// Runs that can be taken off another point by point: along the same quantity, with the same kind of value.
const along = (i) => (i.type === 'TimeTrace' ? 'elapsed' : i.dim === 'time' ? 'time' : (i.axes || []).map((a) => String(a).trim().toLowerCase()).sort().join());
export const subtractable = (o, f) => comparable(o.info, f.info) && along(o.info) === along(f.info) && o.info.observables.includes(f.mode) && !!o.info.reference_only === !!f.info.reference_only && unitScale(o.info.x_unit || '', f.info.x_unit || '') !== null;

export async function syncOverlay(o, f) {
  if (o.info.dim === 'scan2d') throw new Error('Maps are compared in the Compare tab of a map, not on this plot.');
  if (!comparable(o.info, f.info)) throw new Error('A time trace can only be compared with other time traces.');
  if (!o.info.observables.includes(f.mode)) throw new Error(`${called(o)} has no ${f.mode}, which this plot shows.`);
  if (unitScale(o.info.x_unit || '', f.info.x_unit || '') === null) throw new Error(`${called(o)} runs along ${o.info.x_unit || 'plain numbers'}, this plot along ${f.info.x_unit || 'plain numbers'}.`);
  if (o.mode !== f.mode) {
    o.fitByMode = o.fitByMode || {};
    o.fitByMode[o.mode] = o.fit;
    o.mode = f.mode; o.fit = o.fitByMode[f.mode] || {};
    await loadData(o);
  }
  return o;
}
export async function addOverlay(path, f = active()) {
  if (!f || path === f.path) return;
  const o = await openFile(path, { primary: false });
  await syncOverlay(o, f);
  if (!S.overlays.includes(path)) S.overlays.push(path);
  if (S.overlaySlots[path] === undefined) S.overlaySlots[path] = Object.keys(S.overlaySlots).length;
  if (!S.library.extra.includes(path)) S.library.extra.push(path);
  emit();
  return o;
}
export function removeOverlay(path) { S.overlays = S.overlays.filter((p) => p !== path); emit(); }
export async function syncOverlays(f) {
  for (const p of S.overlays.filter((p) => p !== f.path && S.files[p])) {
    try { await syncOverlay(S.files[p], f); } catch (e) { toast(`Not compared: ${e.message}`, 'err'); }
  }
}

export const active = () => (S.primary ? S.files[S.primary] : null);
export const detLabel = (f, d) => (f.labels && f.labels[d]) || (d === 'detector2' ? 'Detector 2' : 'Detector 1');

// The part of the processing that chooses samples. The time-trace tools use this and nothing else:
// binning, smoothing and transforms would change the noise they measure. Empty when every sample is used.
export function sampleSelection(f) {
  const { excluded, exclusion_ranges, roi_min, roi_max } = f.proc || {};
  return clone({ ...(excluded?.length ? { excluded } : {}), ...(exclusion_ranges?.length ? { exclusion_ranges } : {}),
    ...(roi_min != null ? { roi_min } : {}), ...(roi_max != null ? { roi_max } : {}) });
}

// For the time-trace tools: also leaves out what was measured with the 488 off, when the file has its switch log.
export const litOnly = (f) => f.fitSpec?.lit_only !== false && Object.values(f.data || {}).some((d) => d?.time?.light?.spans?.length);
export const traceSelection = (f) => ({ ...sampleSelection(f), ...(litOnly(f) ? { lit_only: true } : {}) });

export function envelopeFor(f, det = f.detector, settings = f.fitSpec || {}, kind = 'fit', hints = {}) {
  const dependencies = { ...hints, ...(f.data?.[det]?.analysis?.dependencies || {}) };
  for (const dep of Object.keys(dependencies)) {
    const owner = Object.values(S.files).find((o) => sourcePath(o.path) === sourcePath(dep));
    if (owner?.info?.source_revision) dependencies[dep] = owner.info.source_revision;
  }
  const baseline = f.proc?.baseline?.path;
  if (baseline) {
    const owner = Object.values(S.files).find((o) => sourcePath(o.path) === sourcePath(baseline));
    if (owner?.info?.source_revision) dependencies[sourcePath(baseline)] = owner.info.source_revision;
  }
  const cleanSettings = kind === 'fit' ? fitSettings(settings) : settings;
  return resultEnvelope(
    analysisDescriptor(f.path, det, f.mode, clone(f.proc || {})),
    f.info?.source_revision || null,
    clone(cleanSettings),
    clone(dependencies),
    kind
  );
}

export function recordResult(f, result, { det = f.detector, settings = f.fitSpec, kind = 'fit' } = {}) {
  if (!result) return result;
  result.analysis ||= envelopeFor(f, det, settings, kind);
  S.results[`${result.analysis.kind}:${result.analysis.signature}`] = { analysis: result.analysis, payload: result };
  return result;
}

export function resultFreshness(f, result, det = f.detector, settings = null) {
  if (!result?.analysis || result.unverified || result.analysis.unverified)
    return { fresh: false, reason: 'Unverified saved result; refit' };
  const env = result.analysis;
  if (!f.info?.source_revision) return { fresh: false, reason: 'Source revision unavailable' };
  const expected = settings || (env.kind === 'fit' ? { ...(f.fitSpec || {}), robust: !!env.settings.robust } : env.settings);
  const context = env.kind === 'deer_ratio' ? { ...f, proc: env.descriptor.processing }
    : ['tt_steps', 'tt_drift', 'tt_ratio'].includes(env.kind) ? { ...f, proc: traceSelection(f), data: {} } : f;
  const now = envelopeFor(context, det, expected, env.kind, env.dependencies);
  return {
    fresh: now.signature === env.signature,
    reason: now.signature === env.signature ? '' : 'Source, detector, observable, processing or settings changed',
  };
}
export const currentResult = (f, det = f.detector) => (resultFreshness(f, f.fit?.[det], det).fresh ? f.fit[det] : null);
export const plotFile = (f) => ({
  ...f,
  fit: Object.fromEntries(Object.entries(f.fit || {}).filter(([det, r]) => resultFreshness(f, r, det).fresh)),
});

// A Compare item fixes detector identity and optionally captures independent processing.
export function compareFile(id) {
  const item = S.compare.items?.[id];
  if (!item) return S.files[id]; // migrated at the next Compare render/session save
  const f = S.files[item.path];
  if (!f) return null;
  const cached = item.data?.[item.detector];
  const data =
    item.linked === false
      ? cached && canonical(scientificRevision(cached.info.source_revision)) === canonical(scientificRevision(f.info?.source_revision))
        ? item.data
        : {}
      : f.data;
  return {
    ...f,
    path: item.path,
    detector: item.detector,
    mode: item.linked === false ? item.mode : f.mode,
    proc: item.linked === false ? item.proc : f.proc,
    fitSpec: item.linked === false ? item.spec : f.fitSpec,
    info: { ...(cached?.info || f.info), source_revision: f.info?.source_revision },
    data,
  };
}
export async function reloadCompareItem(id) {
  const item = S.compare.items?.[id],
    f = compareFile(id);
  if (!item || !f || item.loading) return;
  item.loading = true;
  try {
    const payload = await call(
      'load',
      { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc },
      { label: 'Loading Compare variant' }
    );
    if (S.compare.items[id] !== item) return;
    item.data = { [f.detector]: payload };
    if (S.files[f.path]) S.files[f.path].info.source_revision = payload.info.source_revision;
  } finally {
    item.loading = false;
  }
}
export function addCompareItem(
  f,
  { detector = f.detector, mode = f.mode, proc = f.proc, spec = f.fitSpec, result = null, linked = true, data = null } = {}
) {
  S.compare.items ||= {};
  const descriptor = analysisDescriptor(f.path, detector, mode, clone(proc || {})),
    id = analysisId(descriptor);
  S.compare.items[id] = { path: f.path, detector, mode, proc: clone(proc || {}), spec: clone(spec || {}), linked, data };
  if (!S.compare.set.includes(id)) S.compare.set = byAcquisition([...S.compare.set, id], (p) => S.files[p]?.info || {}, (x) => S.compare.items[x]?.path || x);
  if (result) {
    if (!result.analysis) result.unverified = true;
    S.compare.results[id] = recordResult({ ...f, mode, proc, fitSpec: spec }, result, { det: detector, settings: spec });
  }
  return id;
}
// Explicit additions to the Compare page (batch imports, "Add to custom set") use a custom set, started empty
// when the page was following Analyze.
export function useCustomCompare() {
  const c = S.compare;
  if (c.source !== 'custom') { c.source = 'custom'; c.set = []; c.items = {}; c.results = {}; c.hidden = []; c.global = null; }
}
export function refreshCompareItems() {
  const c = S.compare;
  c.items ||= {};
  c.results ||= {};
  for (const old of [...c.set]) {
    if (!c.items[old]) {
      const f = S.files[old];
      if (!f) continue;
      const result = c.results[old];
      c.set = c.set.filter((id) => id !== old);
      const id = addCompareItem(f, { result });
      delete c.results[old];
      for (const key of ['hidden', 'sel', 'trendSel']) if (Array.isArray(c[key])) c[key] = c[key].map((v) => (v === old ? id : v));
      continue;
    }
    const f = compareFile(old),
      item = c.items[old];
    if (!f || item.linked === false) continue;
    const id = analysisId(analysisDescriptor(f.path, item.detector, f.mode, f.proc));
    if (id === old) continue;
    c.items[id] = { ...item, mode: f.mode, proc: clone(f.proc), spec: clone(f.fitSpec) };
    c.set = [...new Set(c.set.map((v) => (v === old ? id : v)))];
    if (c.results[old]) c.results[id] = c.results[old];
    for (const key of ['hidden', 'sel', 'trendSel']) if (Array.isArray(c[key])) c[key] = c[key].map((v) => (v === old ? id : v));
    delete c.items[old];
    delete c.results[old];
  }
}

// ---- undo / redo: snapshots of the analysis-relevant parts of the active file ----
const undoStack = [], redoStack = [];
// Error bars of one detector's plotted points: the scatter between iterations, or the shot noise of the saved photon
// counts. `source` is 'sem' or 'shot' when chosen by hand; by itself the counts speak while there are fewer than five
// iterations, whose scatter says little about each point. The other one is used when a file has only that.
export function errorBars(d, source) {
  const p = d?.proc, few = d?.iterations?.selected?.length < 5, kind = (source === 'shot' || (source !== 'sem' && few) ? ['shot', 'sem'] : ['sem', 'shot']).find((k) => p?.[k]);
  return kind ? { kind, values: p[kind], name: kind === 'shot' ? 'shot noise' : 'SEM' } : null;
}

const SNAP_KEYS = ['mode', 'detector', 'proc', 'fitSpec', 'fit', 'fitByMode', 'fitStale', 'layers', 'layersTouched', 'styleMode', 'errorMode', 'errorSource', 'style', 'map', 'spots', 'spotRemoved', 'tt', 'compareDetectors', 'pins', 'measure', 'display', 'xrange', 'yrange', 'sample', 'reportKeys', 'iterationFits', 'iterationSensitivity', 'iterationView', 'iterationFitsStale', 'compareSet'];
const fileSnap = (f) => clone(Object.fromEntries(SNAP_KEYS.map((k) => [k, f[k]])));
const snap = (f) => ({ path: f.path, state: fileSnap(f), states: Object.fromEntries(Object.values(S.files).map((o) => [o.path, fileSnap(o)])), overlays: [...S.overlays], overlaySlots: { ...S.overlaySlots } });

// Unsaved work: any undoable edit or new fit since the last session save/open. Not part of the session itself.
let dirty = false;
export const isDirty = () => dirty;
export function markDirty() { if (!dirty) { dirty = true; emit('dirty'); } }
export function markClean() { if (dirty) { dirty = false; emit('dirty'); } }

export function commit(label = '') {
  const f = active();
  if (!f) return;
  markDirty();
  undoStack.push({ label, ...snap(f) });
  if (undoStack.length > 80) undoStack.shift();
  redoStack.length = 0;
}

// The Figure page has no active file to snapshot: its undo step is the panel list and layout. Call before the change.
const figureSnap = () => ({ ...S.figure, panels: S.figure.panels.map((p) => ({ ...p })) });
export function commitFigure(label) {
  markDirty();
  undoStack.push({ label, figure: figureSnap() });
  if (undoStack.length > 80) undoStack.shift();
  redoStack.length = 0;
}

async function restore(entry, into) {
  if (entry.figure) {
    into.push({ label: entry.label, figure: figureSnap() });
    S.figure = entry.figure;
    emit();
    return;
  }
  const f = S.files[entry.path];
  if (!f) return;
  into.push({ label: entry.label, ...snap(f) });
  for (const [path, state] of Object.entries(entry.states || { [entry.path]: entry.state })) {
    const o = S.files[path]; if (!o) continue;
    const needReload = state.mode !== o.mode || JSON.stringify(state.proc) !== JSON.stringify(o.proc);
    Object.assign(o, clone(state));
    if (needReload) await loadData(o);
  }
  if (entry.overlays) S.overlays = [...entry.overlays];
  if (entry.overlaySlots) S.overlaySlots = { ...entry.overlaySlots };
  S.primary = entry.path;
  await syncOverlays(f);
  emit();
}
export async function undo() { const e = undoStack.pop(); if (e) { await restore(e, redoStack); toast(`Undid ${e.label || 'change'}`, 'ok'); } }
export async function redo() { const e = redoStack.pop(); if (e) { await restore(e, undoStack); toast(`Redid ${e.label || 'change'}`, 'ok'); } }
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
// A replaced workspace starts a new history: undo must never restore another session's state.
export function clearHistory() { undoStack.length = 0; redoStack.length = 0; }
// The tour works beside your own work: it takes the history away and puts it back afterwards.
export function swapHistory(kept = { undo: [], redo: [], dirty: false }) {
  const was = { undo: [...undoStack], redo: [...redoStack], dirty };
  undoStack.splice(0, Infinity, ...kept.undo); redoStack.splice(0, Infinity, ...kept.redo); dirty = kept.dirty;
  return was;
}

// ---- session documents ----
export function sessionDoc() {
  refreshCompareItems();
  const files = Object.values(S.files).map((f) => ({
    path: f.path,
    mode: f.mode,
    detector: f.detector,
    labels: f.labels,
    proc: f.proc,
    fitSpec: f.fitSpec,
    fit: Object.fromEntries(Object.entries(f.fit).map(([d, r]) => [d, { ...r, raw: undefined }])),
    layers: f.layers,
    styleMode: f.styleMode,
    errorMode: f.errorMode,
    errorSource: f.errorSource,
    style: f.style,
    map: f.map,
    spotOpts: f.spotOpts,
    spots: f.spots,
    spotRemoved: f.spotRemoved,
    tt: { ...f.tt, pgram: null },
    compareDetectors: f.compareDetectors,
    pins: f.pins,
    measure: f.measure,
    xrange: f.xrange,
    yrange: f.yrange,
    tab: f.tab,
    display: f.display,
    sample: f.sample,
    reportKeys: f.reportKeys,
    fitByMode: f.fitByMode,
    fitStale: f.fitStale,
    layersTouched: f.layersTouched,
    exp: f.exp,
    expStem: f.expStem,
    expDir: f.expDir,
    iterationFits: f.iterationFits,
    iterationSensitivity: f.iterationSensitivity,
    iterationView: f.iterationView,
    iterationFitsStale: f.iterationFitsStale,
    compareSet: f.compareSet,
    combinedRecipe: f.combinedRecipe,
    boot: persistentValue(f.boot),
    peakPick: persistentValue(f.peakPick),
    peakPickOpts: f.peakPickOpts,
    deerRatio: persistentValue(f.deerRatio),
    _sci: persistentValue(f._sci),
    fitHistory: persistentValue(f.fitHistory),
  }));
  // Compare fits may have been produced in its own workspace and need not exist in f.fit.
  // Keep the curves/metrics needed for the overlay and trend, omitting only the large raw fitter payload.
  const compareResults = Object.fromEntries(
    Object.entries(S.compare.results || {})
      .filter(([id]) => compareFile(id) && S.compare.set.includes(id))
      .map(([path, result]) => [path, { ...result, raw: undefined }])
  );
  return {
    schema_version: 2,
    results: persistentValue(S.results),
    stack: persistentValue(S.stack),
    files: files.map((x) => x.path),
    state: files,
    primary: S.primary,
    overlays: S.overlays,
    overlaySlots: S.overlaySlots,
    compare: { ...S.compare, items: persistentValue(S.compare.items), results: compareResults },
    figure: S.figure,
    library: { folder: S.library.folder, extra: S.library.extra },
  };
}

export async function applySession(doc) {
  const moved = doc.moved || {};
  doc = remapReferences(clone(doc), moved);
  doc.changed = (doc.changed || []).map((p) => moved[p] || p);
  clearHistory();
  dirty = false;
  S.files = {};
  S.results = Object.fromEntries(Object.values(doc.results || {}).map((r) => [`${r.analysis.kind}:${r.analysis.signature}`, r]));
  Object.keys(S.stack).forEach((k) => delete S.stack[k]);
  Object.assign(S.stack, clone(doc.stack || {}));
  const remapSources = (value) => {
    if (!value || typeof value !== 'object') return;
    if (typeof value.path === 'string') value.path = moved[value.path] || value.path;
    Object.values(value).forEach(remapSources);
  };
  for (let saved of doc.state || []) {
    const changed =
      (doc.changed || []).includes(saved.path) || (saved.combinedRecipe?.runs || []).some((r) => (doc.changed || []).includes(r.path));
    saved = clone(saved);
    remapSources(saved);
    const path = moved[saved.path] || saved.path;
    try {
      if (saved.combinedRecipe) {
        const recipe = clone(saved.combinedRecipe);
        recipe.runs = recipe.runs.map((r) => ({ ...r, path: moved[r.path] || r.path }));
        saved = { ...saved, combinedRecipe: recipe };
        await call('combine_iterations', { ...recipe, mode: saved.mode }, { label: 'Rebuilding combined iterations' });
      }
      const f = await openFile(path, { primary: false });
      Object.assign(f, clone({ ...saved, path }));
      for (const result of Object.values(f.fit || {})) if (!result.analysis) result.unverified = true;
      if (changed) {
        f.fitStale = true;
        f.iterationFitsStale = true;
        for (const result of Object.values(f.iterationSensitivity || {})) result.source_changed = true;
      }
      f.style ||= {};
      if (f.style.fileOrder) f.style.fileOrder = f.style.fileOrder.map((p) => moved[p] || p);
      if (f.style.comparison)
        f.style.comparison = Object.fromEntries(Object.entries(f.style.comparison).map(([p, cfg]) => [moved[p] || p, cfg]));
      const remapKey = (k) => k.replace(/^(ovfit:|ov:)(.*)$/, (_, prefix, p) => prefix + (moved[p] || p));
      if (f.style.series) f.style.series = Object.fromEntries(Object.entries(f.style.series).map(([k, cfg]) => [remapKey(k), cfg]));
      if (f.style.seriesOrder) f.style.seriesOrder = f.style.seriesOrder.map(remapKey);
      f.data = {};
      await loadData(f);
    } catch (e) {
      toast(`Could not reopen ${saved.path}: ${e.message}`, 'err');
    }
  }
  S.primary =
    doc.primary && S.files[moved[doc.primary] || doc.primary] ? moved[doc.primary] || doc.primary : Object.keys(S.files)[0] || null;
  S.overlays = (doc.overlays || []).map((p) => moved[p] || p).filter((p) => !!S.files[p]);
  S.overlaySlots = Object.fromEntries(Object.entries(doc.overlaySlots || {}).map(([p, slot]) => [moved[p] || p, slot]));
  if (active()) await syncOverlays(active());
  const savedCompare = doc.compare || {};
  S.compare = { set: [], norm: 'max', layout: 'overlaid', param: '', against: 'time', results: {}, trendSel: null, ...clone(savedCompare) };
  // Sessions from before Compare followed Analyze: a saved hand-built set stays a custom set.
  if (!savedCompare.source && savedCompare.set?.length) S.compare.source = 'custom';
  for (const key of ['set', 'hidden', 'sel', 'trendSel'])
    if (Array.isArray(S.compare[key])) S.compare[key] = S.compare[key].map((p) => moved[p] || p);
  const changed = new Set(doc.changed || []);
  if (S.compare.items) {
    const replacements = {};
    S.compare.items = Object.fromEntries(
      Object.entries(S.compare.items).map(([old, item]) => {
        const id = analysisId(analysisDescriptor(item.path, item.detector, item.mode, item.proc));
        replacements[old] = id;
        return [id, item];
      })
    );
    for (const key of ['set', 'hidden', 'sel', 'trendSel'])
      if (Array.isArray(S.compare[key])) S.compare[key] = S.compare[key].map((id) => replacements[id] || id);
    S.compare.results = Object.fromEntries(
      Object.entries(savedCompare.results || {}).map(([id, result]) => [replacements[id] || id, result])
    );
  } else S.compare.results = Object.fromEntries(Object.entries(savedCompare.results || {}).map(([p, r]) => [moved[p] || p, r]));
  for (const result of Object.values(S.compare.results)) if (!result.analysis) result.unverified = true;
  refreshCompareItems();
  for (const id of S.compare.set)
    if (S.compare.items?.[id]?.linked === false) {
      if (compareFile(id)?.data[S.compare.items[id].detector]?.proc) continue;
      S.compare.items[id].data = {};
      try {
        await reloadCompareItem(id);
      } catch (e) {
        toast(`Could not reload captured analysis: ${e.message}`, 'err');
      }
    }
  // A pooled fit refers to the original source paths too; discard it when any input changed.
  if (
    S.compare.global?.res?.datasets?.some(
      (d) => changed.has(d.path) || changed.has(moved[d.path] || d.path) || !S.files[moved[d.path] || d.path]
    )
  )
    S.compare.global = null;
  else if (S.compare.global?.res?.datasets) {
    S.compare.global.res.datasets.forEach((d) => {
      d.path = moved[d.path] || d.path;
    });
    S.compare.global.key = S.compare.global.key
      ?.split('|')
      .map((p) => moved[p] || p)
      .join('|');
  }
  Object.assign(S.figure, clone(doc.figure || {}));
  S.figure.panels = S.figure.panels.map((p) => ({
    ...p,
    path: moved[p.path] || p.path,
    ...(p.overlays ? { overlays: p.overlays.map((path) => moved[path] || path) } : {}),
  }));
  if (doc.library?.folder) S.library.folder = doc.library.folder;
  S.library.extra = (doc.library?.extra || []).map((p) => moved[p] || p);
  S.view = S.primary ? 'analyze' : 'home';
  if ((doc.changed || []).length) toast(`${doc.changed.length === 1 ? 'One file' : `${doc.changed.length} files`} changed since the session was saved; showing current data.`);
  emit();
}
