// Running fits and changing what is fitted: the observable, the processing, the settings. No drawing here.
import { call } from './api.js';
import { S, emit, active, commit, markDirty, loadData, detLabel, syncOverlays, recordResult, followFinalFile } from './state.js';
import { runName } from './names.js';
import { comparisonFiles, fitAllSeries, fitFamily } from './seriescontrol.js';
import { modelName } from './modelinfo.js';
import { prettyUnit, unitScale, xDisplay } from './unitdisplay.js';
import { clone, fmt, toast } from './util.js';

export const kindOf = (f) => (f.info.dim === 'scan2d' ? '2d' : f.info.type === 'TimeTrace' ? 'tt' : '1d');
export const family = (f) => fitFamily(f);

// Positions along x are typed and shown in the unit of the plot and kept in the unit of the file.
export function xField(f) {
  if (kindOf(f) === 'tt') return { unit: 's', show: (v) => v ?? '', read: (v) => v };
  const d = xDisplay(f, comparisonFiles(f)), plain = d.calibrated; // a stretched or shifted axis is only how it is drawn
  return plain ? { unit: prettyUnit(f.info.x_unit), show: (v) => v ?? '', read: (v) => v } : { unit: prettyUnit(d.unit), show: (v) => (v == null || v === '' ? '' : Number((v * d.scale).toPrecision(10))), read: (v) => (v === null ? null : Number((v / d.scale).toPrecision(12))) };
}

export async function setMode(f, mode) {
  if (mode === f.mode) return;
  commit('observable');
  f.fitByMode = f.fitByMode || {};
  const was = { mode: f.mode, fit: f.fit, yrange: f.yrange };
  f.fitByMode[f.mode] = f.fit;
  f.mode = mode;
  f.fit = f.fitByMode[mode] || {};
  f.yrange = null;
  try { await loadData(f, { retry: () => setMode(f, mode) }); } catch (e) { if (f.mode === mode) Object.assign(f, was); emit(); throw e; } // what is on the screen stays true
  await syncOverlays(f);
  emit();
}

export async function setProc(f, patch, label = 'processing') {
  commit(label);
  const was = f.proc, now = f.proc = { ...clone(was), ...patch };
  if (Object.keys(f.fit).length) f.fitStale = true;
  f.iterationFitsStale = true;
  // A setting the data cannot be read with is taken back, or every later reading would fail with it.
  try { await loadData(f, { retry: () => setProc(f, patch, label) }); } catch (e) { if (f.proc === now) f.proc = was; emit(); throw e; }
  emit();
}

// One-time copy of the main file's processing to compared files; nothing stays linked. Iterations, exclusions and
// baselines are inherent to each data set and never copied. A data range is native x, so it skips files in other units.
export async function applyProcToCompared(f, keys, label) {
  const others = comparisonFiles(f).filter((o) => o !== f);
  if (!others.length) return;
  commit(`${label} to compared files`);
  const skipped = [];
  for (const o of others) {
    const ks = keys.filter((k) => !k.startsWith('roi_') || unitScale(f.info.x_unit || '', o.info.x_unit || '') === 1);
    if (ks.length < keys.length) skipped.push(o.info.name);
    Object.assign(o.proc, Object.fromEntries(ks.map((k) => [k, clone(f.proc[k] ?? null)])));
    if (Object.keys(o.fit).length) o.fitStale = true;
    o.iterationFitsStale = true;
    try { await loadData(o); } catch (e) { toast(`${runName(o.path, o.info)}: ${e.message}`, 'err'); }
  }
  emit();
  toast(`Applied ${label} to ${others.length} compared file${others.length > 1 ? 's' : ''}${skipped.length ? `; data range skipped for ${skipped.join(', ')} (different x units)` : ''}.`);
}

export async function runFit(f, { robust = false, recordUndo = true, quiet = false } = {}) {
  if (!f.info.fit_allowed && !f.fitSpec.experiment && kindOf(f) === '1d' && f.fitSpec.model !== 'GaussianPeaks' && f.fitSpec.model !== 'CustomModel') {
    toast('This scan type is plot-only. Choose Gaussian peaks or a custom model in the Fit tab to fit it.');
    return;
  }
  const points = f.info.dim === 'time' ? f.data[f.detector]?.raw?.x?.length ?? 9 : 9;
  if (points < 5) { toast(`${points === 1 ? 'One point is' : `${points} points are`} too few for a curve; a fit needs at least five.`); return; }
  if (recordUndo) commit('fit');
  if (f.data[f.detector]?.iterations?.selected?.length === 0) { toast('Select at least one iteration before fitting.', 'err'); return; }
  if (f.fitting || f.iterationFitting || f.sensitivityFitting) return;
  // A finished run deletes its checkpoint file: fit the final file instead of failing on the missing one.
  if (/__?checkpoint\d*\.mat$/i.test(f.path)) {
    const final = await followFinalFile(f);
    if (final && S.files[final] !== f) return runFit(S.files[final], { robust, recordUndo: false });
  }
  const spec = prepareFitSpec(f), proc = clone(f.proc), mode = f.mode;
  const signature = JSON.stringify([mode, proc, spec]);
  spec.robust = robust;
  const dets = spec.apply_both || kindOf(f) === 'tt' ? [...f.info.detectors] : [f.detector];
  f.fitting = true; emit('insp');
  try {
    for (const det of dets) {
      const res = await call('fit', { path: f.path, detector: det, mode, proc, spec }, { label: `Fitting ${runName(f.path, f.info)} · ${detLabel(f, det)}`, retry: () => runFit(f, { robust, recordUndo: false }), quiet });
      recordResult(f,res,{det,settings:spec});
      if (f.mode === mode) f.fit[det] = res;
      else { f.fitByMode ||= {}; (f.fitByMode[mode] ||= {})[det] = res; }
      f.fitHistory.unshift({ at: new Date().toLocaleTimeString('en-GB'), det, mode, spec, proc, res });
      f.fitHistory = f.fitHistory.slice(0, 12);
    }
    markDirty();
    f.fitStale = signature !== JSON.stringify([f.mode, f.proc, prepareFitSpec(f)]);
    if (!f.layersTouched) { f.layers.fit = true; f.layers.results = kindOf(f) === '1d'; }
    const r = f.fit[f.detector];
    // The card says how it went; only when it is out of sight does a message.
    if (r && !quiet && !(S.view === 'analyze' && active() === f && document.querySelector('.rc'))) toast(`${runName(f.path, f.info)}: ${r.nothing_found ? `no ${r.nothing_found} found` : { FAIL: 'fitted, but do not use it', WARN: 'fitted, look at it again' }[r.status] || 'fitted'}`, r.status === 'PASS' ? 'ok' : '');
  } finally { f.fitting = false; emit(); }
}

// A quick fit follows the settings by itself. Only a result this window has seen up to date is replaced, so results
// that came with a session stay until they are fitted again on purpose; slow and robust fits wait for the button.
const seenFresh = new WeakSet(), tried = new WeakMap();
let refitTimer = null;
export function refitSoon(f) {
  const r = f.fit?.[f.detector]; if (!r || kindOf(f) === '2d') return;
  if (!f.fitStale) { seenFresh.add(r); return; }
  const key = JSON.stringify([f.detector, f.mode, f.proc, f.fitSpec]);
  if (S.ui.refit === 'hand' || !seenFresh.has(r) || tried.get(f) === key || f.fitting || f.iterationFitting || f.sensitivityFitting || r.analysis?.settings?.robust || !(r.elapsed_s < 1.5) || f.fitSpec.model === 'CustomModel') return;
  clearTimeout(refitTimer);
  refitTimer = setTimeout(() => { if (active() !== f || !f.fitStale || f.fitting) return; tried.set(f, key); runFit(f, { recordUndo: false, quiet: true }).catch(() => {}); }, 140);
}

// Run fit / Ctrl+F: with compared series on the plot, fits all of them unless the Fit tab scope says "This file only".
export const fitScopeAll = (f) => kindOf(f) !== '2d' && comparisonFiles(f).length > 1 && f.display.fitScope !== 'primary';
export function runFitScoped(f, opts = {}) { return fitScopeAll(f) ? fitAllSeries(f, opts) : runFit(f, opts); }

export function prepareFitSpec(f) {
  const spec = clone(f.fitSpec);
  if (spec.model === 'CustomModel') spec.custom_spec = customSpec(spec);
  return spec;
}

function customSpec(spec) {
  const names = spec.custom_params.map((p) => p.name);
  return { name: 'CustomModel', expression: spec.custom_expr, param_names: names,
    lower: spec.custom_params.map((p) => p.min ?? -1e300), upper: spec.custom_params.map((p) => p.max ?? 1e300), seed: spec.custom_params.map((p) => p.seed ?? 1) };
}

const RESERVED = new Set(['x', 't', 'abs', 'sin', 'cos', 'tan', 'exp', 'log', 'sqrt', 'clip', 'pi', 'e', 'np']);
export function exprParams(expr, prev = []) {
  // x and t both name the independent variable; the lookbehind skips exponents such as 1e3 and attributes such as np.exp
  const names = [...new Set((expr.match(/(?<![\w.])[A-Za-z_]\w*/g) || []).filter((n) => !RESERVED.has(n)))];
  return names.map((n) => prev.find((p) => p.name === n) || { name: n, seed: 1, min: null, max: null });
}

// Changes the settings of the fit. The shown result is then out of date; a quick fit catches up by itself.
export function setSpec(f, patch, label = 'fit settings') {
  commit(label); Object.assign(f.fitSpec, patch);
  f.fitStale = !!Object.keys(f.fit).length; f.iterationFitsStale = true; emit('insp');
}
// The settings a shown result was made with, for tools that fit again around it.
export function fittedSpec(f, fit) {
  const e = f.fitHistory.find((q) => q.res === fit), spec = clone(e ? e.spec : f.fitSpec); spec.robust = false;
  if (spec.model === 'CustomModel') spec.custom_spec = customSpec(spec);
  return spec;
}
// Back to an earlier fit, with the settings and the processing it was made with.
export async function restoreFit(f, e) {
  commit('earlier fit');
  if (e.mode && e.mode !== f.mode) await setMode(f, e.mode);
  if (e.proc && JSON.stringify(e.proc) !== JSON.stringify(f.proc)) { f.proc = clone(e.proc); await loadData(f); }
  if (e.det !== f.detector && f.info.detectors.includes(e.det)) f.detector = e.det;
  f.fit[e.det] = e.res; f.fitSpec = { ...clone(e.spec), robust: false }; delete f.fitSpec.custom_spec; f.fitStale = false; emit();
}
