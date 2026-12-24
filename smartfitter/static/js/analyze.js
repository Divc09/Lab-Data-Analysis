import { finiteExtent } from './numeric.js';
// Analyze workspace: 1D experiments, time traces and 2D maps, with their inspectors.
import { call } from './api.js';
import { canonical, sourcePath } from './analysisidentity.js';
import { S, emit, active, commit, markDirty, loadData, detLabel, defaultFitSpec, syncOverlays, syncOverlay, removeOverlay, subscribe, recordResult, resultFreshness, currentResult, envelopeFor, followFinalFile, traceSelection, sampleSelection, openFile, errorBars } from './state.js';
import { openOverlayPicker, browseOverlays } from './overlaypicker.js';
import { modelName, modelEquation, equationTerms } from './modelinfo.js';
import { isNormalizedT1, isDirectT1, t1Normalization, displaySpace, displayProvenance } from './fitdisplay.js';
import { h, mount, icon, seg, select, input, check, field, fmt, fmtPm, fmtCounts, num, toast, clone, tag, typeName, basename, dirname, stem, contextMenu } from './util.js';
import { figure1D, figureTT, xTitle, yTitle, fftAvailability } from './plot1d.js';
import { figureMaps, linecuts, CMAP_GRADIENT, visibleSpots, peakCell, displayMap, mapPanels, crossFileSource, nearest, fitColorbars, lineLength, mapAxes, placePanels, forgetConstraints, setViewBound, swapStyle, reportPair, reportAngle, mapRelayoutView, rememberMapRanges, mapValueLabel } from './plot2d.js';
// Readout suffix for map values: contrast of the selected observable is dimensionless; raw sources keep their unit.
const mapUnitSuffix = (f) => ((f.map?.source || 'value') === 'value' && f.mode === 'contrast' ? '' : f.info.unit ? ` ${f.info.unit}` : '');
import { plotConfig, resultLines, baseStyle, MODE_LABEL, friendlyAxis, rangeText, lopsided, openRange, unevenError } from './plotstyle.js';
import { renderImage, copyImage, copyText } from './export.js';
import { autoPlace } from './placement.js';
import { openSeriesEditor, editorPanel, editorTabs, applyPlotlyEdit, inlinePlotEditor, styleTools as styleToolsBox } from './ploteditor.js';
import * as sci from './science.js';
import { seriesPanel, comparisonRows, comparisonCSV, comparisonFiles, filePresentation, fileKeys, setFileVisible, fitSeries, fitAllSeries, fitFamily, fitPlan, freezeFollowers } from './seriescontrol.js';
import { xDisplay, displayValue, displayUnit, unitOptions, parameterUnit, unitScale, prettyUnit } from './unitdisplay.js';
import { iterationCard, iterationFitActions, iterationProvenance, iterationCSV, openCombineDialog, fitTargetLabel, setIterationSelection } from './iterations.js';
import { planningCard } from './planning.js';
import { lightOf, lightStart, lightSummary, ensureWindows, segmentsCard } from './ttlight.js';
import { sequenceCard } from './sequence.js';
import { runCard, logCard } from './runhistory.js';
import { doseCard } from './lightdose.js';
import { colourCard, colourNote } from './colourshift.js';
import { SECTIONS, SECTION_HINT, sectionOf, toolList, reorder, sectionFor, part, sec, partsOf } from './sections.js';
import { setUi } from './layout.js';
import { connect, refreshViews } from './views.js';
import { shelf } from './dock.js';
import { motionOff } from './layout.js';
import { snapshot, glide, stopGlide, showGhost, roll } from './morph.js';
import { besideCuts, dressMap, drawEdges, bindEdges } from './mapedges.js';
import { measuredHere, kinds, tagName, sinceMap } from './mapmarks.js';

let legendTimer = null, resizeTimer = null;
let lastMapHover = null; // last heatmap cell under the mouse (for the right-click menu)
let plotEl = null, plotBound = false, cutEl = null, plotPending = false, drawToken = 0;
const roomy = (el) => el.clientWidth >= 40 && el.clientHeight >= 40;
let fftEl = null; // readout span showing the FFT dominant frequency
let readoutLive = null; // span in the readout bar that hover updates in place (null when something is pinned)
const overlayCache = {};

// The plot keeps up with its card while a panel moves: as often as drawing it allows, and at most every other frame's worth of time.
let sizing = 0, lastCost = 0;
function followSize() {
  if (sizing) return;
  sizing = requestAnimationFrame(() => {
    const go = () => { sizing = 0; const f = active(); if (!f || !plotEl.isConnected || !roomy(plotEl) || !plotEl.data) return; const t = performance.now(); if (kindOf(f) === '2d') drawPlot(f, true); else { stopGlide(plotEl); Plotly.relayout(plotEl, { width: plotEl.clientWidth, height: plotEl.clientHeight }); } lastCost = performance.now() - t; };
    lastCost > 14 ? setTimeout(go, lastCost) : go();
  });
}
export function plotDiv() {
  if (!plotEl) {
    plotEl = h('div', { class: 'plot' });
    // Plotly emits SVG attributes of -Infinity (console errors) when laid out in a near-zero box, so wait until it has room.
    new ResizeObserver(() => {
      if (!roomy(plotEl)) return;
      if (plotPending) { plotPending = false; const f = active(); if (f) drawPlot(f); }
      else if (plotEl.data) {
        followSize();
        // Once the size settles, place the legend and results box again for the new shape.
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { const f = active(); if (f && plotEl.isConnected && S.view === 'analyze') drawPlot(f); }, 180);
      }
    }).observe(plotEl);
  }
  return plotEl;
}

export const kindOf = (f) => (f.info.dim === 'scan2d' ? '2d' : f.info.type === 'TimeTrace' ? 'tt' : '1d');
const family = (f) => fitFamily(f);

// ---------------------------------------------------------------- actions
export async function setMode(f, mode) {
  if (mode === f.mode) return;
  commit('observable');
  f.fitByMode = f.fitByMode || {};
  f.fitByMode[f.mode] = f.fit;
  f.mode = mode;
  f.fit = f.fitByMode[mode] || {};
  f.yrange = null;
  await loadData(f);
  await syncOverlays(f);
  emit();
}

export async function setProc(f, patch, label = 'processing') {
  commit(label);
  Object.assign(f.proc, patch);
  if (Object.keys(f.fit).length) f.fitStale = true;
  f.iterationFitsStale = true;
  await loadData(f);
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
    try { await loadData(o); } catch (e) { toast(`${o.info.name}: ${e.message}`, 'err'); }
  }
  emit();
  toast(`Applied ${label} to ${others.length} compared file${others.length > 1 ? 's' : ''}${skipped.length ? `; data range skipped for ${skipped.join(', ')} (different x units)` : ''}.`);
}

export async function runFit(f, { robust = false, recordUndo = true, quiet = false } = {}) {
  if (!f.info.fit_allowed && !f.fitSpec.experiment && kindOf(f) === '1d' && f.fitSpec.model !== 'GaussianPeaks' && f.fitSpec.model !== 'CustomModel') {
    toast('This scan type is plot-only. Choose Gaussian peaks or a custom model in the Fit tab to fit it.');
    return;
  }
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
      const res = await call('fit', { path: f.path, detector: det, mode, proc, spec }, { label: `Fitting ${f.info.name} · ${detLabel(f, det)}`, retry: () => runFit(f, { robust, recordUndo: false }) });
      recordResult(f,res,{det,settings:spec});
      if (f.mode === mode) f.fit[det] = res;
      else { f.fitByMode ||= {}; (f.fitByMode[mode] ||= {})[det] = res; }
      f.fitHistory.unshift({ at: new Date().toLocaleTimeString('en-GB'), det, mode, spec, res });
      f.fitHistory = f.fitHistory.slice(0, 12);
    }
    markDirty();
    f.fitStale = signature !== JSON.stringify([f.mode, f.proc, prepareFitSpec(f)]);
    if (!f.layersTouched) { f.layers.fit = true; f.layers.results = kindOf(f) === '1d'; }
    const r = f.fit[f.detector];
    if (r && !quiet) toast(`${modelName(r.model, r.params)}: R² ${fmt(r.r2, 4)} · ${r.status}${r.elapsed_s ? ` · ${r.elapsed_s.toFixed(1)} s` : ''}`, r.status === 'PASS' ? 'ok' : '');
  } finally { f.fitting = false; emit(); }
}

// Run fit / Ctrl+F: with compared series on the plot, fits all of them unless the Fit tab scope says "This file only".
export const fitScopeAll = (f) => kindOf(f) !== '2d' && comparisonFiles(f).length > 1 && f.display.fitScope !== 'primary';
export function runFitScoped(f, opts = {}) { return fitScopeAll(f) ? fitAllSeries(f, opts) : runFit(f, opts); }

// ODMR "peak-pick only" (v1 parity): detected sample positions, no model fit, no uncertainties.
function peakPickCard(f) {
  const opt = (f.peakPickOpts ||= { prominence: 8, smoothed: !!f.fitSpec.fit_smoothed });
  const res = f.peakPick?.[f.detector];
  const run = async () => {
    const r = await call('odmr_pick_peaks', { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc, polarity: f.fitSpec.odmr_polarity,
      ranges: (f.fitSpec.odmr_ranges || []).filter((q) => q && (q[0] !== null || q[1] !== null)), smoothed: opt.smoothed, prominence: opt.prominence / 100 }, { label: 'Picking peaks' });
    (f.peakPick ||= {})[f.detector] = { ...r, signature: JSON.stringify([f.mode, f.proc]) };
    f.layers.picked = true; emit();
  };
  const unit = f.info.x_unit ? ` ${f.info.x_unit}` : '';
  const stale = res && res.signature !== JSON.stringify([f.mode, f.proc]);
  return h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:6px' },
    h('strong', {}, 'Peak-pick only (no fit)'),
    h('div', { class: 'g2' }, field('Min prominence (% of range)', input(opt.prominence, (v) => { opt.prominence = Math.max(0.1, Math.min(100, num(v) || 8)); }, { numeric: true })),
      h('div', { style: 'align-self:end' }, check(`Use smoothed data${f.data[f.detector]?.proc?.smoothing_window > 1 ? ` (${f.data[f.detector].proc.smoothing_window} pt)` : ''}`, opt.smoothed, (v) => { opt.smoothed = v; }))),
    h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: run }, res ? 'Pick again' : 'Pick peaks'),
      res ? h('button', { class: 'btn sm', onclick: () => copyText(res.peaks.map((p) => `${p.x}\t${p.y}`).join('\n'), 'Peak positions copied') }, 'Copy') : null,
      res ? check('Show on plot', f.layers.picked !== false, (v) => { f.layers.picked = v; emit(); }) : null),
    res ? h('div', { class: 'note' }, `${res.peaks.length} ${res.polarity === 'dip' ? 'dip' : 'peak'}${res.peaks.length === 1 ? '' : 's'} (${res.source}${stale ? ' · STALE: processing changed, pick again' : ''}): ${res.peaks.map((p) => fmt(p.x, 7) + unit).join(', ') || 'none above the prominence threshold'}`) : null,
    h('div', { class: 'note', title: 'Uses the Polarity and Centers range above (best peak per range). Positions are sample points (resolution = point spacing); raise the prominence or use smoothed data if noise is picked.' }, 'Uses Polarity + Centers range above · hover for details'));
}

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

function excludePins(f) {
  const d = f.data[f.detector];
  const idx = new Set(f.proc.excluded);
  f.pins.forEach((p) => (d.proc.groups[p.i] || []).forEach((r) => idx.add(r)));
  f.pins = [];
  setProc(f, { excluded: [...idx] }, 'exclude points');
}

export function copyFigure(f) {
  const fig = currentFigure(f);
  if (!fig) return;
  const st = baseStyle(f.style);
  return renderImage(fig, { width_in: st.width_in, height_in: st.height_in, dpi: st.dpi }).then(copyImage);
}

export function currentFigure(f) {
  if (!f) return null;
  const k = kindOf(f);
  if (k === '1d') return figure1D(f, { forExport: true });
  if (k === 'tt') return figureTT(f);
  return figureMaps(f, displayedOverlay(f));
}

export function resetView(f) {
  f.xrange = null; f.yrange = null;
  if (f.map) f.map.bounds = null; // a map is then drawn with its whole extent again
  if (kindOf(f) !== '2d') { if (plotEl?.data) Plotly.relayout(plotEl, { 'xaxis.autorange': true, 'yaxis.autorange': true }); }
  else if (f.map.link === false && plotEl?.data) { // maps zoomed each on its own: put every one back
    const full = figureMaps(f, displayedOverlay(f)).layout;
    Plotly.relayout(plotEl, Object.fromEntries(Object.keys(full).filter((k) => /^[xy]axis\d+$/.test(k) && full[k].range).map((k) => [`${k}.range`, [...full[k].range]])));
  }
  emit();
}

// What the live pictures may change: which iterations count, and where a map is cut.
let settle = null;
connect({
  iterations: (f, list) => setIterationSelection(f, list),
  // The iteration pointed at in the picture, over its mean on the plot. Only while the plot shows the values as measured.
  highlight: (f, i) => {
    const it = f?.data[f.detector]?.iterations, p = f?.proc, plain = it && kindOf(f) === '1d' && !p.steps?.length && !p.roi_min && !p.roi_max && !f.display.invert && f.fitSpec && !plotEl?._fullLayout?.yaxis2;
    showGhost(plotEl, i === null || !plain ? null : { x: (f.data[f.detector].raw.x || []).map(xDisplay(f, comparisonFiles(f)).transform), y: it.values[i], color: '#E0851B' });
  },
  cross: (f, at) => { f.map.cursor = at; refreshViews(); clearTimeout(settle); settle = setTimeout(() => emit(), 120); },
});

// ---------------------------------------------------------------- main view
export function renderAnalyze(main, insp) {
  const f = active();
  if (!f) { mount(main, h('div', { class: 'empty' }, 'Open a file from the Library, or press Ctrl+O.')); mount(insp); return; }
  const k = kindOf(f);
  f.fitStale=Object.entries(f.fit || {}).some(([det,r])=>!resultFreshness(f,r,det).fresh);
  if(k==='2d' && f.map.layout.includes('overlay') && mapRequest(f) && !displayedOverlay(f) && !f.overlayLoading && f.overlayErrorKey!==canonical(mapRequest(f))) {
    f.overlayLoading=true;
    ensureOverlay(f).finally(()=>{f.overlayLoading=false;emit();});
  }
  const bar = k === '2d' ? mapToolbar(f) : toolbar(f), above = S.ui.strip === 'above', strip = h('div', { class: `strip ${above ? 'above' : ''}` }, bar.chips, shelf(), bar.quick), line = k === '2d' ? mapReadout(f) : readout(f);
  line.append(bar.pointer);
  mount(main, h('section', { class: 'sheet' }, header(f, bar.figure), above ? strip : null,
    sci.historicalToolNote(f),
    k === '1d' && displayProvenance(f) ? h('div', { class: 'note', 'aria-label': 'Display provenance' }, displayProvenance(f)) : null,
    k === '1d' && iterationNoteUseful(f) ? h('div', { class: 'note iteration-provenance', 'aria-label': 'Iteration provenance' }, iterationProvenance(f)) : null,
    // Plot first; per-file Series controls sit below it (like a docked properties panel) so the plot never gets pushed off-screen.
    plotSection(f), line, above ? null : strip),
    k !== '2d' && comparisonFiles(f).length > 1 ? seriesPanel(f) : null);
  foldChips(strip);
  drawPlot(f);
  renderInspector(f, insp);
}

// "24 × 30 µm · 49 × 61 px · x 82 to 106, y 45 to 75": x before y, whichever of them runs along the screen.
function mapExtentText(m) {
  const minus = (v) => fmt(v, 6).replace('-', '−');
  const axes = [[m.x_label, m.x], [m.y_label, m.y]].map(([label, v]) => {
    const [name, unit = ''] = friendlyAxis(label).split(' ['), letter = /^(?:Stage )?([XYZ])$/i.exec(name)?.[1].toLowerCase(), [lo, hi] = finiteExtent(v);
    return { name: letter || name, letter, unit: unit.replace(']', ''), n: v.length, lo, hi };
  });
  const stage = axes.every((a) => a.letter && a.unit === axes[0].unit);
  if (stage) axes.sort((a, b) => (a.letter < b.letter ? -1 : 1));
  return [stage ? `${axes.map((a) => fmt(a.hi - a.lo, 3)).join(' × ')} ${axes[0].unit}` : '', `${axes.map((a) => a.n).join(' × ')} px`,
    axes.map((a) => `${a.name} ${minus(a.lo)} to ${minus(a.hi)}${stage || !a.unit ? '' : ` ${a.unit}`}`).join(', ')].filter(Boolean).join(' · ');
}

// The same choice twice: spelled out where there is room, short where there is not (the stylesheet shows one of them).
const either = (make, small = select) => h('div', { class: 'either' }, h('div', { class: 'roomy' }, make(seg, false)), h('div', { class: 'tight' }, make(small, true)));
function header(f, extra = null) {
  const i = f.info;
  const meta = i.metadata || {};
  const bits = [];
  if (i.dim === 'scan2d') {
    const m = f.data[f.detector]?.map;
    if (m) bits.push(mapExtentText(m));
  } else {
    const x = f.data[f.detector]?.raw?.x || [];
    if (x.length && i.type === 'TimeTrace') {
      bits.push(`${x.length} points · ${fmt(x[0], 5)}–${fmt(x[x.length - 1], 5)} s`);
      const light = lightSummary(f);
      if (light) bits.push(h('span', { title: 'From the switch log saved with the trace. The power is the setpoint at the laser head, before any filter.' }, light));
    }
    else if (x.length) {
      // Same unit as the plot axis, measured values (no display calibration).
      const u = displayUnit(finiteExtent(x.map((v) => (v === null ? NaN : Math.abs(v))))[1], i.x_unit || '', f.display?.xunit || 'auto');
      bits.push(`${x.length} points · ${fmt(x[0] * u.scale, 5)}–${fmt(x[x.length - 1] * u.scale, 5)}${u.unit ? ` ${prettyUnit(u.unit)}` : ''}`);
    }
  }
  if (meta.save_type === 'checkpoint' || meta.run_status === 'checkpoint') bits.push(`Checkpoint, ${meta.completed_iterations}/${meta.target_iterations} iterations`);
  else if (meta.target_iterations && !(i.type === 'TimeTrace' && meta.target_iterations === 1)) bits.push(`${meta.completed_iterations}/${meta.target_iterations} iterations`);
  if (meta.run_stopped || meta.run_status === 'aborted') bits.unshift(h('span', { style: 'color:var(--warn)', title: meta.acquisition_error_message || 'From the status and console output saved with the run' }, `Stopped early${meta.run_stopped ? `: ${meta.run_stopped}` : ''}`));
  if (i.type === 'CustomSequence' && scanNote(i)) bits.push(h('span', { title: 'Notes saved with the scan' }, scanNote(i)));
  // Where the stage stood when the run started; an axis this scan moved is left out.
  const moved = new Set((i.axes || []).map((a) => String(a).trim().toLowerCase()));
  const stage = Object.entries(i.stage || {}).filter(([a]) => !moved.has(a)).map(([a, v]) => `${a} ${v.toFixed(2)}`);
  if (stage.length) bits.push(`Stage ${stage.join(', ')} µm`);
  if (i.settings?.rf) bits.push(`RF ${i.settings.rf} GHz`);
  if (/^DEER/.test(i.type)) for (const [k, name, unit, factor, own] of [['tau_ns', 'τ', 'ns', 1, 'DEERDecay'], ['rf2_frequency_ghz', 'RF2', 'MHz', 1e3, 'DEERFrequency'], ['rf2_duration_ns', 'RF2 pulse', 'ns', 1, 'DEERDuration']])
    if (meta[k] && i.type !== own) bits.push(`${name} ${fmt(meta[k] * factor, 5)} ${unit}`); // what the scan itself sweeps is on the axis
  if (meta.laser488_exposure_s) bits.push(h('span', { title: 'Timed 488 exposure inside this run; Info > During the run has the times' }, `488 light ${fmt(meta.laser488_exposure_s, 3)} s${meta.laser488_exposure_mW ? ` at ${fmt(meta.laser488_exposure_mW, 3)} mW` : ''}`));
  if (i.irregular) bits.push(h('span', { style: 'color:var(--warn)' }, `Irregular sampling`));
  if (i.reference_only) bits.push('Reference only');
  if (i.unit) bits.push(i.unit);
  if (i.detectors.length > 1) bits.push(`${i.detectors.length} detectors`);
  const ctlr = h('div', { class: 'row wrap view-of' });
  if (i.dim !== 'scan2d') {
    ctlr.append(select([['', typeName(i.type)], ...['Ramsey', 'Rabi', 'SpinEcho', 'DynamicDecoupling', 'T1', 'ODMR', 'DEERFrequency', 'DEERDuration', 'DEERDecay', 'DEERPosition', 'LineScan', 'TimeTrace'].map((t) => [t, typeName(t)])],
      f.fitSpec.experiment, (v) => { commit('experiment'); f.fitSpec.experiment = v; emit(); }, { class: `field kind ${f.fitSpec.experiment ? 'own' : ''}`, title: 'Experiment type. The first entry is what the file says; another one changes the fit model family.', 'aria-label': 'Experiment type' }));
  }
  if (i.detectors.length > 1) {
    ctlr.append(either((pick, slim) => pick(i.detectors.map((d) => [d, slim ? detLabel(f, d).replace(/^Detector /, 'D') : detLabel(f, d), detLabel(f, d)]), f.detector, (d) => { commit('detector'); f.detector = d; emit(); }), seg));
  }
  const modes = ['contrast', 'signal', 'reference', 'difference'].filter((m) => i.observables.includes(m));
  if (modes.length > 1) ctlr.append(either((pick) => pick(modes.map((m) => [m, MODE_LABEL[m]]), f.mode, (m) => setMode(f, m))));
  // One compact bar: identity + metadata on the left (full text on hover), view controls on the right.
  const metaText = bits.map((b) => (typeof b === 'string' ? b : b.textContent)).join(' · ');
  return h('div', { class: 'filebar' },
    h('div', { class: 'filehead' }, tag(i.tag),
      h('div', { class: 'filetext' }, h('h1', { title: f.path }, i.name.replace(/\.mat$/i, '')),
        h('div', { class: 'metaline', title: metaText }, bits.map((b, n) => [n ? h('span', { class: 'dim' }, ' · ') : null, b])))),
    ctlr, extra);
}

// These chips also drive compared files whose Display layers follow the main plot; Alt-click changes the main file only.
const SHARED_LAYERS = ['band', 'smooth', 'iter'];
const sharedLayerClick = (f, e) => { if (e.altKey && S.overlays.length) { commit('layer on main file only'); freezeFollowers(f); } };
const sharedLayerTitle = (f, title) => S.overlays.length ? `${title ? `${title}\n` : ''}Applies to compared files too · Alt-click: main file only` : title;
function layerChip(f, key, label, sw, opts = {}) {
  const shared = SHARED_LAYERS.includes(key);
  return h('button', { class: `chip ${f.layers[key] ? 'on' : ''}`, disabled: opts.disabled, title: shared ? sharedLayerTitle(f, opts.title || '') : opts.title || '',
    onclick: (e) => { if (shared) sharedLayerClick(f, e); f.layers[key] = !f.layers[key]; f.layersTouched = true; emit(); } },
  sw === 'dash' ? h('span', { class: 'sw dash2', style: `--c:${filePresentation(f, f).color}` }) : sw ? h('span', { class: 'sw', style: `background:${sw};${opts.tall ? 'height:8px' : ''}` }) : null, label);
}

// The iteration provenance line is shown only when it says something: a subset, a pooled dataset, or a smoothed fit target.
function iterationNoteUseful(f) {
  const it = f.data[f.detector]?.iterations;
  if (!it || !iterationProvenance(f)) return false;
  return it.selected.length !== it.count || !!f.info.combined || f.fit[f.detector]?.provenance?.fit_target === 'smoothed';
}

// Less-used layers live in one menu so the chip row fits on one line; the button shows how many are on.
function moreLayers(f, fit) {
  const sampling = fftAvailability(f);
  const items = [
    ['meanSd', 'Iteration mean ± SD band', !f.data[f.detector]?.iterations], ['conf', 'Model mean confidence (±1σ)', !fit?.dense?.band], ['envelope', 'Rabi envelope (through the peaks)', !fit?.envelope], ['sigref', 'Signal + Ref panel', f.info.reference_only],
    ['fft', sampling.ok ? 'FFT panel' : `FFT panel — ${sampling.reason}`, !sampling.ok], ['peaks', 'Fitted peak markers', !fit?.params?.some((p) => /^(x0|center)/.test(p.name))],
    ['picked', 'Picked peaks (peak-pick only)', !f.peakPick?.[f.detector]], ...(f.info.detectors.length > 1 ? [['__both', 'Both detectors', false]] : []),
  ];
  const isOn = (k) => (k === '__both' ? !!f.compareDetectors : k === 'picked' ? f.layers.picked !== false && !!f.peakPick?.[f.detector] : !!f.layers[k]);
  const on = items.filter(([k, , off]) => !off && isOn(k)).length;
  const button = foldButton(() => items.map(([k, label, off]) => ({ disabled: off, label: `${isOn(k) && !off ? '✓ ' : '   '}${label}${off ? ' (n/a)' : ''}`,
    run: () => { if (off) return; if (k === '__both') f.compareDetectors = !f.compareDetectors; else if (k === 'picked') f.layers.picked = !isOn('picked'); else { f.layers[k] = !f.layers[k]; f.layersTouched = true; } emit(); } })));
  Object.assign(button.dataset, { items: '1', on }); button.classList.toggle('on', !!on); button.title = 'Confidence band, Rabi envelope, Signal + Ref panel, FFT, peak markers, both detectors';
  return button;
}

function toolbar(f) {
  const d = f.data[f.detector];
  const fit = f.fit[f.detector];
  const tt = kindOf(f) === 'tt', light = tt ? lightOf(f) : null;
  const chips = h('div', { class: 'grow' });
  if (tt) {
    const layouts = [['stacked', 'Stacked'], ['shared', 'Shared axis'], ['right', 'Right axis'], ['percent', '% of A'], ['single', 'Active only']].filter(([k]) => f.info.detectors.length > 1 || k === 'single' || k === 'percent');
    chips.append(either((pick) => pick(layouts, f.info.detectors.length > 1 ? f.tt.layout : (f.tt.layout === 'percent' ? 'percent' : 'single'), (v) => { f.tt.layout = v; emit(); })));
    chips.append(layerChip(f, 'fit', 'Decay fit', 'dash', { disabled: !fit }),
      h('button', { class: `chip ${f.tt.showRolling ? 'on' : ''}`, onclick: () => { f.tt.showRolling = !f.tt.showRolling; emit(); } }, h('span', { class: 'sw', style: 'background:var(--text)' }), `Rolling mean ${f.tt.rolling} s`),
      h('button', { class: `chip ${f.tt.showWindows ? 'on' : ''}`, onclick: () => { f.tt.showWindows = !f.tt.showWindows; emit(); } }, h('span', { class: 'sw', style: 'background:#9B7BEA;height:8px' }), 'Windows A / B'),
      d?.time?.retries?.length ? h('button', { class: `chip ${f.tt.showRetries ? 'on' : ''}`, onclick: () => { f.tt.showRetries = !f.tt.showRetries; emit(); } }, `Retries ${d.time.retries.length}`) : '',
      comparisonFiles(f).length > 1 && comparisonFiles(f).every((o) => lightStart(o) !== null) ? h('button', { class: `chip ${f.tt.align !== false ? 'on' : ''}`, 'aria-pressed': String(f.tt.align !== false), title: 'Moves each compared trace so that its 488 comes on when the main trace’s does (from the saved switch log). Off: every trace on its own clock.',
        onclick: () => { commit('align at 488 on'); f.tt.align = f.tt.align === false; emit(); } }, 'Align 488 on') : '',
      light?.intervals.length || light?.tracking.length ? h('button', { class: `chip ${f.tt.showEvents ? 'on' : ''}`, title: 'Shades when the 488 was on (blue) and when the stage was being re-centred (amber), from the log saved with the trace',
        onclick: () => { f.tt.showEvents = !f.tt.showEvents; emit(); } }, h('span', { class: 'sw', style: `background:${light.intervals.length ? '#2A8CFF' : '#E0A400'};height:8px` }), [light.intervals.length ? '488 on' : '', light.tracking.length ? `${light.tracking.length} re-centring${light.tracking.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')) : '',
      layerChip(f, 'legend', 'Legend'), fit && f.tt.norm === 'none' && f.tt.layout !== 'percent' ? layerChip(f, 'results', 'Results', null, { title: 'Fitted values of the drawn decays in a box on the plot. Drag it to move it.' }) : '', foldButton());
  } else {
    // Only layers this file can show: a chip that could never turn on (no fit yet, no per-point SEM, a single
    // iteration) is left out instead of sitting greyed out, which keeps the row to one line.
    const its = d?.iterations, bars = errorBars(d, f.errorSource);
    chips.append(
      layerChip(f, 'data', 'Data', filePresentation(f, f).color), fit ? layerChip(f, 'fit', 'Fit', 'dash') : null,
      bars ? layerChip(f, 'band', `± ${bars.name}${f.errorMode === 'bars' ? ' bars' : ''}`, '#3D5E8C', { tall: true, title: bars.kind === 'shot' ? 'Shot noise of the photon counts saved with every point: the least error the measurement can have. Plot tab: band or bars, and which error.' : 'Standard error of the mean across iterations. Plot tab: band or bars, and which error.' }) : null,
      fit ? layerChip(f, 'res', 'Residuals') : null, layerChip(f, 'smooth', 'Smoothed', 'var(--text2)'),
      its?.count > 1 ? h('button', { class: `chip ${f.layers.iter ? 'on' : ''}`, title: sharedLayerTitle(f, 'Show individual iterations (choose which in Process)'),
        onclick: (e) => { sharedLayerClick(f, e); f.layers.iter = !f.layers.iter; emit(); } }, 'Iterations ', h('span', { class: 'mono dim' }, its.selected.length)) : null,
      layerChip(f, 'legend', 'Legend'),
      fit ? (() => { const hidden = f.layers.results && comparisonFiles(f).length > 1 && baseStyle(f.style).results?.whenComparing !== 'show';
        return layerChip(f, 'results', hidden ? h('span', {}, 'Results ', h('span', { class: 'dim', style: 'font-size:10.5px' }, 'off')) : 'Results', null,
          { title: hidden ? 'The main file’s results box is hidden while other files are compared. To keep it: Edit plot → Text & results → While comparing files.' : 'Fitted values in a box on the plot. Drag it to move it.' }); })() : null,
      moreLayers(f, fit));
  }
  const tools = h('div', { class: 'grow' },
    (() => { const n = comparisonFiles(f).length - 1;
      return h(n ? 'div' : 'frag', n ? { class: 'joined' } : {}, h('button', { class: `btn ${n ? 'primary' : ''}`, title: 'Overlay other files on this plot (independent data/fit/style per file). Also: “+ Compare” on any Library row, or drag files onto the plot.', onclick: () => openOverlayPicker(f) }, n ? `Comparing ${n + 1}…` : 'Compare…'),
        n ? h('button', { class: 'btn primary', title: 'Main file only: remove every compared file (one Ctrl+Z brings them all back). Files stay open.', 'aria-label': 'Clear comparison', onclick: () => { commit('clear comparison'); S.overlays = []; emit(); toast(`Removed ${n} compared file${n > 1 ? 's' : ''}. Ctrl+Z to bring them back.`); } }, '✕') : null); })(),
    !tt ? h('button', { class: 'btn', title: 'Choose iterations, fit each iteration, or pool runs', onclick: (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      contextMenu(r.left, r.bottom + 4, [
        { label: 'Choose iterations for mean + fit…', run: () => { f.tab = 'proc'; emit('insp'); } },
        d?.iterations ? { label: 'Fit each selected iteration', run: () => import('./iterations.js').then((m) => m.runIterationFits(f)) } : null,
        { label: 'Combine runs (pool iterations)…', run: () => openCombineDialog(f) }]);
    } }, `Iterations${d?.iterations ? ` ${d.iterations.selected.length}/${d.iterations.count}` : ''} ▾`) : null,
    !tt && (isNormalizedT1(fit) || isDirectT1(fit)) ? t1DisplayControl(f, true) : null,
    !tt ? h('label', { class: 'row', style: 'gap:4px', title: 'X-axis display unit (display only; fits stay in native units)' }, h('span', { class: 'dim' }, 'X'),
      select(unitOptions(f.info.x_unit), f.display.xunit || 'auto', (xunit) => { commit('x display units'); f.display.xunit = xunit; emit(); }, { style: 'width:72px', 'aria-label': 'X unit' })) : null,
    tt ? seg([['both', 'Line + points'], ['pts', 'Points'], ['line', 'Line']], f.styleMode, (v) => { f.styleMode = v; emit(); })
      : select([['both', 'Line + points'], ['pts', 'Points'], ['line', 'Line']], f.styleMode, (v) => { f.styleMode = v; emit(); }, { style: 'width:112px', title: 'Data drawing style', 'aria-label': 'Data drawing style' }),
    kindOf(f) === '1d' ? logXChip(f) : null);
  // Under the plot only what is switched all the time; drawing style and axis unit are under Look, iterations have their own tool.
  const quick = h('div', { class: 'quick' }, [...tools.children].filter((el) => el.matches('.joined, .chip') || /^Compar/.test(el.textContent)));
  return { chips, figure: figureButtons(f), tools, pointer: pointerTools(f), quick };
}
function pointerTools(f) {
  const tt = kindOf(f) === 'tt', map = kindOf(f) === '2d';
  return h('div', { class: 'end' },
    tt ? h('button', { class: `btn sm ${f.ttPick === 'a' ? 'primary' : ''}`, title: 'Then drag a box on the plot to set window A', onclick: () => setWindowByDrag(f, 'a') }, 'Set A') : null,
    tt ? h('button', { class: `btn sm ${f.ttPick === 'b' ? 'primary' : ''}`, title: 'Then drag a box on the plot to set window B', onclick: () => setWindowByDrag(f, 'b') }, 'Set B') : null,
    h('button', { class: 'ibtn', title: 'Reset view (Ctrl+Home)', onclick: () => resetView(f) }, icon('home')),
    h('button', { class: `ibtn ${f.tool === 'zoom' || !f.tool ? 'on' : ''}`, title: 'Box zoom (scroll also zooms)', onclick: () => setTool(f, 'zoom') }, icon('zoom')),
    h('button', { class: `ibtn ${f.tool === 'pan' ? 'on' : ''}`, title: 'Pan', onclick: () => setTool(f, 'pan') }, icon('pan')),
    tt || map ? null : (f.tool === 'select'
      ? h('button', { class: 'btn sm primary', title: 'Drag a box around points to exclude them. Click again or press Esc to cancel.', onclick: () => setTool(f, 'zoom') }, icon('edit', 13), 'Drag to exclude · cancel')
      : h('button', { class: 'ibtn', title: 'Exclude points: drag a box around them (one-shot)', onclick: () => setTool(f, 'select') }, icon('exclude'))),
    map ? null : h('button', { class: `ibtn ${f.tool === 'measure' ? 'on' : ''}`, title: 'Measure: click two points', onclick: () => { setTool(f, f.tool === 'measure' ? 'zoom' : 'measure'); f.measure = []; } }, icon('measure')));
}
function figureButtons(f) {
  return h('div', { class: 'end' },
    h('button', { class: `ibtn ${S.editor.open ? 'on' : ''}`, title: 'Edit plot: series, legend, axes, text, style. Right-click for its pages. Double-click titles or the legend on the plot to edit in place.', 'aria-label': 'Edit plot',
      onclick: () => { S.editor.open = !S.editor.open; if (S.editor.open) setUi({ showTools: true, panelOpen: true }, { redraw: false }); emit(); },
      oncontextmenu: (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, editorTabs(f).map(([tab, label]) => ({ label, run: () => { S.editor.open = true; S.editor.tab = tab; emit(); } }))); } }, icon('edit', 16)),
    h('button', { class: 'ibtn', title: 'Copy the processed data (and fit, residual) as a tab-separated table', 'aria-label': 'Copy data', onclick: () => copyData(f) }, icon('table', 16)),
    h('button', { class: 'ibtn', title: 'Copy figure to the clipboard (Ctrl+Shift+C)', 'aria-label': 'Copy figure', onclick: () => copyFigure(f) }, icon('copy', 16)));
}
// Chips that do not fit in one row wait under "More", still one click away.
function foldButton(items = () => []) {
  return h('button', { class: 'chip fold', title: 'More layers', onclick: (e) => {
    const r = e.currentTarget.getBoundingClientRect(), hidden = [...e.currentTarget.parentElement.querySelectorAll('.folded')];
    contextMenu(r.left, r.bottom + 4, [...hidden.map((c) => (c.matches('.chip') ? { label: `${c.classList.contains('on') ? '✓ ' : '   '}${c.textContent.trim()}`, disabled: c.disabled, run: () => c.click() } : null)), ...items()]);
  } });
}
function foldChips(strip) {
  const row = strip?.querySelector('.grow'), more = row?.querySelector('.fold');
  if (!more) return;
  const fit = () => {
    if (!row.isConnected || row.clientWidth < 60) return;
    const chips = [...row.children].filter((c) => c !== more && c.matches('.chip')), own = Number(more.dataset.on || 0), always = more.dataset.items === '1';
    chips.forEach((c) => c.classList.remove('folded')); more.hidden = !always; more.textContent = `More${own ? ` · ${own}` : ''} ▾`;
    let folded = 0;
    // what is switched off goes first, from the end
    for (const c of [...chips].reverse().sort((a, b) => a.classList.contains('on') - b.classList.contains('on'))) { if (row.scrollWidth <= row.clientWidth + 1) break; c.classList.add('folded'); more.hidden = false; folded++; }
  };
  fit(); new ResizeObserver(fit).observe(row);
}

// Log x in one click for scans spaced over decades (T1, long echoes). Offered when every plotted x is above zero.
function logXChip(f) {
  const x = f.data[f.detector]?.proc?.x || [], on = !!f.style.x?.log;
  const positive = x.length > 2 && x.every((v) => v === null || v > 0);
  if (!on && !positive) return null;
  return h('button', { class: `chip ${on ? 'on' : ''}`, title: 'Logarithmic x axis (display only; the fit is unchanged)', 'aria-pressed': String(on),
    onclick: () => { commit('x axis scale'); f.style.x = { ...(f.style.x || {}), log: !on }; f.xrange = null; emit(); } }, 'Log x');
}

function setTool(f, tool) {
  f.tool = tool;
  if (plotEl?.data) Plotly.relayout(plotEl, { dragmode: f.ttPick ? 'select' : tool === 'pan' ? 'pan' : tool === 'select' ? 'select' : 'zoom' });
  emit();
}

function plotSection(f) {
  const card = h('section', { class: 'plotcard', 'aria-label': 'Plot', 'data-drop': kindOf(f) !== '2d' ? 'compare' : null }, plotDiv());
  if (f.fitStale) card.append(h('div', { style: 'position:absolute;right:12px;bottom:10px;z-index:2', class: 'row' },
    h('span', { class: 'pill WARN' }, 'Fit is from earlier settings'), h('button', { class: 'btn sm', onclick: () => runFit(f) }, 'Refit')));
  if (f.data[f.detector]?.baseline_note) card.append(h('div', { style: 'position:absolute;left:12px;bottom:8px;z-index:2;color:#4A5262;font-size:11.5px' }, f.data[f.detector].baseline_note));
  if (kindOf(f) === '2d') {
    const cuts = besideCuts(f) ? null : linecuts(f);
    // Maps keep their shape, so several side by side leave the height free: their cuts go below them, not beside them.
    const below = cuts && mapPanels(f).length > 1;
    const wrap = h('div', { class: below ? '' : 'row', style: `flex:1;min-height:${below ? 520 : 380}px;gap:10px;align-items:stretch${below ? ';display:flex;flex-direction:column' : ''}` }, card);
    if (cuts) {
      cutEl = cutEl || h('div', { class: 'plot' });
      wrap.append(h('section', { class: 'plotcard', style: below ? 'flex:0 0 38%;min-height:200px' : 'flex:0 0 32%;min-width:260px' }, cutEl));
    }
    return wrap;
  }
  return card;
}

function drawPlot(f, now = false) {
  const el = plotDiv();
  const k = kindOf(f);
  let fig;
  if (k === '1d') fig = figure1D(f);
  else if (k === 'tt') fig = figureTT(f);
  else fig = dressMap(figureMaps(f, displayedOverlay(f)), f);
  if (!fig) return;
  if (fftEl?.isConnected) {
    const pk = fig.fftPeak, sampling = fftAvailability(f);
    fftEl.textContent = f.layers.fft && !sampling.ok ? `FFT unavailable: ${sampling.reason}`
      : f.layers.fft && pk && Number.isFinite(pk.f) ? `FFT peak ≈ ${fmt(pk.f, 5)} ${pk.unit || ''}` : '';
  }
  fig.layout.dragmode = f.ttPick && k === 'tt' ? 'select' : f.tool === 'pan' ? 'pan' : f.tool === 'select' ? 'select' : 'zoom';
  // Only the newest request draws. If the box is not laid out yet, retry each frame: the plot div is reused, so the
  // ResizeObserver alone never fires when it settles at its previous size (the next file then stayed undrawn/stale).
  const token = ++drawToken;
  let tries = 0;
  const attempt = () => {
    if (token !== drawToken) return;
    if (!roomy(el)) {
      if (++tries < 90) requestAnimationFrame(attempt); else plotPending = true;
      return;
    }
    plotPending = false;
    if (k !== '2d') autoPlace(fig, el.clientWidth, el.clientHeight); else { placePanels(fig, el.clientWidth, el.clientHeight); forgetConstraints(el); }
    // The double-click editor owns all text: native editing steals its second click and prints hints on empty titles.
    const before = k === '2d' ? null : snapshot(el);
    Plotly.react(el, fig.data, fig.layout, plotConfig({ edits: { ...plotConfig().edits, titleText: false, axisTitleText: false, legendText: false } }));
    bindPlot(el);
    if (k === '2d') stopGlide(el); else glide(el, before);
    if (k === '2d') { fitColorbars(el).then(() => { rememberMapRanges(el); drawEdges(f, el, fig.panels); }); drawCuts(f); }
  };
  if (now) attempt(); else requestAnimationFrame(attempt);
}

function drawCuts(f) {
  const cuts = besideCuts(f) ? null : linecuts(f);
  if (!cuts || !cutEl) return;
  const colors = ['#D63384', '#11998C', '#1F5FBF'];
  const data = [], st = baseStyle(f.style);
  const norm = f.map.cutNorm !== false && cuts.length > 1;
  const nz = (arr) => { if (!norm) return arr; const m = finiteExtent(arr, [0, 0])[1]; return arr.map((v) => v / (m || 1)); };
  cuts.forEach((c, i) => {
    if (c.h) c.h = { ...c.h, y: nz(c.h.y) };
    if (c.v) c.v = { ...c.v, y: nz(c.v.y) };
    if (c.h) data.push({ type: 'scatter', mode: 'lines+markers', x: c.h.x, y: c.h.y, name: c.label, legendgroup: c.label, line: { color: colors[i], width: 1.6 }, marker: { size: 4 } });
    if (c.v) data.push({ type: 'scatter', mode: 'lines+markers', x: c.v.x, y: c.v.y, name: c.label, legendgroup: c.label, showlegend: !c.h, line: { color: colors[i], width: 1.6 }, marker: { size: 4 }, xaxis: c.h ? 'x2' : 'x', yaxis: c.h ? 'y2' : 'y' });
  });
  // Each cut has its own axis, named after what it runs along and where it lies. Wide box: side by side, else stacked.
  const hCut = cuts.find((c) => c.h)?.h, vCut = cuts.find((c) => c.v)?.v, both = hCut && vCut, wide = both && cutEl.clientWidth > 1.4 * cutEl.clientHeight;
  const axis = (cut, xTitle) => ({ title: { text: xTitle && cut.label ? `${xTitle}<br>${cut.label}` : cut.label, standoff: 6 }, showline: true, mirror: true, ticks: 'outside' });
  const value = { showline: true, mirror: true, ticks: 'outside', exponentformat: 'SI', title: { text: norm ? 'Normalized to max' : mapValueLabel(f) } };
  const layout = {
    margin: { l: 56, r: 12, t: 28, b: cuts[0].xTitle ? 58 : 46 }, font: { family: 'Arial', size: 11 }, showlegend: true, legend: { orientation: 'h', x: 0, y: 1.01, yanchor: 'bottom', font: { size: 11 } },
    xaxis: { ...axis(hCut || vCut, cuts[0].xTitle), domain: wide ? [0, 0.47] : [0, 1], anchor: 'y' },
    yaxis: { ...value, domain: both && !wide ? [0.58, 1] : [0, 1] },
    separators: '.',
  };
  if (both) { layout.xaxis2 = { ...axis(vCut), domain: wide ? [0.53, 1] : [0, 1], anchor: 'y2' }; layout.yaxis2 = { ...value, ...(wide ? { title: undefined } : {}), domain: wide ? [0, 1] : [0, 0.42], anchor: 'x2' }; }
  Plotly.react(cutEl, data, layout, { displayModeBar: false, responsive: true });
}

// A cut line dragged on a map: the cut follows, on the nearest row or column.
function dragCut(f, el, ev) {
  const key = Object.keys(ev).find((k) => /^shapes\[\d+\]\.x0$/.test(k)), i = key && Number(key.match(/\d+/)[0]), name = key && el.layout.shapes?.[i]?.name;
  if (name !== 'cut-h' && name !== 'cut-v') return false;
  const d = displayMap(f.data[f.detector].map, f.map.swap), [cx, cy] = f.map.cursor;
  f.map.cursor = name === 'cut-h' ? [cx, d.y[nearest(d.y, ev[`shapes[${i}].y0`])]] : [d.x[nearest(d.x, ev[key])], cy];
  emit();
  return true;
}

function bindPlot(el) {
  if (plotBound) return;
  plotBound = true;
  inlinePlotEditor(el, active, () => clearTimeout(legendTimer));
  bindEdges(el, () => { emit(); });
  // On a map only the user's marks and the cut lines can be dragged. The rest (fitted ellipses, headings, scale bar)
  // must let the pointer through to the pixels below.
  el.on('plotly_afterplot', () => {
    const f = active();
    if (!f || kindOf(f) !== '2d') return;
    const own = (name) => /^(u\d+|cut-[hv])$/.test(name || '');
    (el.layout.shapes || []).forEach((s, i) => { if (!own(s.name)) el.querySelectorAll(`.shapelayer [data-index="${i}"]`).forEach((n) => { n.style.pointerEvents = 'none'; }); });
    (el.layout.annotations || []).forEach((a, i) => { if (!own(a.name)) el.querySelectorAll(`.annotation[data-index="${i}"], .annotation[data-index="${i}"] *`).forEach((n) => { n.style.pointerEvents = 'none'; }); });
  });
  let mapClickTimer = null;
  const cancelMapClick = () => { if (mapClickTimer !== null) { clearTimeout(mapClickTimer); mapClickTimer = null; } };
  el.on('plotly_click', (ev) => {
    const f = active();
    if (!f || !ev.points?.length) return;
    const p = ev.points[0];
    if (kindOf(f) === '2d') {
      if (p.data.meta?.measured) { openMeasured(f, ev); return; }
      if (p.data.type !== 'heatmap') return;
      // Plotly emits a click before it recognizes a double-click reset. Defer the
      // cursor action so a reset cannot unexpectedly open the linecut panel.
      cancelMapClick();
      if (ev.event?.detail >= 2) return;
      const path = f.path, detector = f.detector, linecut = f.map.linecut, point = [p.x, p.y];
      mapClickTimer = setTimeout(() => {
        mapClickTimer = null;
        const current = active();
        if (!current || current.path !== path || current.detector !== detector || kindOf(current) !== '2d' || current.map.linecut !== linecut) return;
        if (linecut === 'line') {
          // Display coordinates (after swap); a third click starts a new line.
          const L = current.map.line;
          current.map.line = L && L.length === 1 ? [L[0], point] : [point];
        } else {
          current.map.cursor = point;
          if (linecut === 'none' && !current.map.inspect) current.map.linecut = 'h';
        }
        emit();
      }, 350);
      return;
    }
    if (f.tool === 'measure') {
      f.measure = [...(f.measure || []), { x: p.x, y: p.y }].slice(-2);
      emit(); return;
    }
    const key = p.data.meta?.key;
    if (key !== 'data' && !String(key || '').startsWith('tt:')) return;
    const pin = { x: p.x, y: p.y, i: p.pointIndex, key };
    const multi = ev.event.ctrlKey || ev.event.shiftKey || ev.event.metaKey;
    const exists = f.pins.findIndex((q) => q.i === pin.i && q.key === key);
    if (exists >= 0) f.pins.splice(exists, 1);
    else f.pins = multi ? [...f.pins, pin] : [pin];
    emit();
  });
  // Live hover readout: edit the readout text directly (no emit/re-render), throttled to one update per frame.
  let hoverEv = null, hoverRaf = 0;
  el.on('plotly_hover', (ev) => {
    hoverEv = ev;
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      const f = active(), p = hoverEv?.points?.[0];
      if (!f || !p || !readoutLive || !readoutLive.isConnected) return;
      let text = null;
      if (kindOf(f) === '2d') {
        if (p.data.type !== 'heatmap') return;
        const parts = [];
        for (const det of f.info.detectors) {
          const m = f.data[det]?.map;
          if (!m) continue;
          const d = displayMap(m, f.map.swap, f.map.source || 'value');
          parts.push(`${detLabel(f, det)} ${fmt(d.z[nearest(d.y, p.y)]?.[nearest(d.x, p.x)], 6)}${mapUnitSuffix(f)}`);
        }
        const d0 = displayMap(f.data[f.detector].map, f.map.swap);
        text = [`${friendlyAxis(d0.xl).split(' [')[0]} ${fmt(p.x, 6)}`, `${friendlyAxis(d0.yl).split(' [')[0]} ${fmt(p.y, 6)}`, ...parts].join(' · ');
      } else {
        const key = p.data.meta?.key;
        if (key !== 'data' && !String(key || '').startsWith('tt:')) return;
        text = `x ${fmt(p.x, 6)} · y ${fmt(p.y, 6)}`;
      }
      readoutLive.textContent = text;
      readoutLive.classList.add('mono');
    });
  });
  el.on('plotly_unhover', () => {
    hoverEv = null;
    if (readoutLive?.isConnected) { readoutLive.textContent = readoutLive.dataset.def; readoutLive.classList.remove('mono'); }
  });
  el.on('plotly_doubleclick', cancelMapClick);
  el.on('plotly_relayout', (ev) => {
    const f = active();
    if (!f) return;
    if (kindOf(f) === '2d' && dragCut(f, el, ev)) return;
    if (applyPlotlyEdit(f, ev)) return;
    if (kindOf(f) === '2d') {
      // Zoom/pan/reset on any panel -> one shared view (linked panels follow on re-render; one-axis zooms made uniform).
      if (f.map.link === false && !Object.keys(ev).some((k) => /^[xy]axis\./.test(k))) return; // a panel zoomed on its own: the stored view is the first one's
      const view = mapRelayoutView(el, ev);
      if (view) { f.map.bounds = view.reset ? null : { x: view.x, y: view.y }; emit(); }
      return;
    }
    const ranges = Object.keys(ev).some((key) => /^(x|y)axis\.(range|autorange)/.test(key));
    if (ranges) commit('plot range');
    if (ev['xaxis.range[0]'] !== undefined) f.xrange = [ev['xaxis.range[0]'], ev['xaxis.range[1]']].map((v) => f.style.x?.log ? 10 ** v : v);
    if (ev['yaxis.range[0]'] !== undefined) f.yrange = [ev['yaxis.range[0]'], ev['yaxis.range[1]']].map((v) => f.style.y?.log ? 10 ** v : v);
    if (ev['xaxis.autorange']) f.xrange = null;
    if (ev['yaxis.autorange']) f.yrange = null;
    // Keep saved manual bounds in step with direct zoom/reset, including exports.
    for (const ax of ['x', 'y']) if (f.style[ax] && Object.keys(ev).some((k) => k.startsWith(`${ax}axis.range`) || k === `${ax}axis.autorange`)) {
      if (f.style[ax].min != null || f.style[ax].max != null) { f.style[ax].min = f[`${ax}range`]?.[0] ?? null; f.style[ax].max = f[`${ax}range`]?.[1] ?? null; }
    }
  });
  el.on('plotly_restyle', (ev) => { const f = active(); if (f) applyPlotlyEdit(f, ev, el, 'restyle'); });
  el.on('plotly_legendclick', (ev) => {
    const f = active(); if (!f) return true;
    const key = ev.data[ev.curveNumber]?.meta?.key;
    if (!key) return true;
    clearTimeout(legendTimer);
    if (ev.event?.altKey) { openSeriesEditor(f, key, ev.event.clientX, ev.event.clientY); return false; }
    if (ev.event?.detail >= 2) return false;
    legendTimer = setTimeout(() => {
      commit('legend visibility'); f.style.series = f.style.series || {};
      const cur = f.style.series[key]?.visible;
      f.style.series[key] = { ...(f.style.series[key] || {}), visible: cur === false ? true : false };
      emit();
    }, 350);
    return false;
  });
  el.on('plotly_legenddoubleclick', (ev) => {
    clearTimeout(legendTimer);
    const f = active(); if (!f) return false;
    const key = ev.data[ev.curveNumber]?.meta?.key;
    if (key) openSeriesEditor(f, key, ev.event?.clientX || 400, ev.event?.clientY || 200);
    return false;
  });
  el.on('plotly_selected', (ev) => {
    const f = active();
    if (f && kindOf(f) === 'tt') {
      const r = ev?.range?.x;
      if (!f.ttPick || !r) return;
      const k = f.tt.unit === 'min' ? 60 : 1;
      const w = [Math.min(r[0], r[1]) * k, Math.max(r[0], r[1]) * k];
      commit('window');
      f.tt.windows[f.ttPick] = w;
      toast(`Window ${f.ttPick.toUpperCase()} = ${fmt(w[0], 6)} to ${fmt(w[1], 6)} s`, 'ok');
      f.ttPick = null;
      if (plotEl?.data) Promise.resolve(Plotly.relayout(plotEl, { dragmode: f.tool === 'pan' ? 'pan' : 'zoom', selections: [] })).catch(() => {});
      emit();
      return;
    }
    if (!f || !ev?.points?.length || kindOf(f) !== '1d') return;
    const d = f.data[f.detector];
    const idx = new Set(f.proc.excluded);
    const picked = ev.points.filter((p) => p.data.meta?.key === 'data');
    picked.forEach((p) => (d.proc.groups[p.pointIndex] || []).forEach((r) => idx.add(r)));
    const interpolated = picked.some((p) => d.proc.derived?.[p.pointIndex]);
    toast(`Excluded ${ev.points.length} point(s)${interpolated ? '; interpolated points remove the measured points they were computed from' : ''}. Undo with Ctrl+Z.`);
    f.tool = 'zoom'; // one-shot: return to zoom after excluding
    setProc(f, { excluded: [...idx] }, 'exclude selection');
  });
  el.addEventListener('dblclick', (e) => {
    const f = active();
    if (!f) return;
    if (kindOf(f) === '2d') cancelMapClick();
    const t = e.target.closest('.scatterlayer .trace, .legendtext, .legendtoggle');
    if (t && e.target.closest('.legend')) return; // handled by legend events
  });
  el.addEventListener('mousedown', (e) => { if (e.button === 2) e.stopPropagation(); }, true);
  el.on('plotly_hover', (ev) => { const p = ev.points?.[0]; if (p?.data?.type === 'heatmap') lastMapHover = [p.x, p.y]; });
  el.addEventListener('contextmenu', (e) => {
    const f = active(); if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    const map = kindOf(f) === '2d';
    const cutAt = (pos, mode) => { if (!pos) return; f.map.cursor = pos; f.map.linecut = mode; emit(); };
    contextMenu(e.clientX, e.clientY, [
      map && lastMapHover ? { label: 'Horizontal cut here', run: () => cutAt(lastMapHover, 'h') } : null,
      map && lastMapHover ? { label: 'Vertical cut here', run: () => cutAt(lastMapHover, 'v') } : null,
      map && lastMapHover ? { label: 'Both cuts here', run: () => cutAt(lastMapHover, 'cross') } : null,
      map ? { label: 'Cut at peak', run: () => cutAt(peakCell(f, f.detector), f.map.linecut === 'none' ? 'cross' : f.map.linecut) } : null,
      map ? { label: 'Cut at dip', run: () => cutAt(peakCell(f, f.detector, true), f.map.linecut === 'none' ? 'cross' : f.map.linecut) } : null,
      map && f.map.cursor ? { label: 'Clear cut', run: () => { f.map.cursor = null; f.map.linecut = 'none'; emit(); } } : null,
      { label: 'Edit plot…', run: () => { S.editor.open = true; emit(); } },
      { label: 'Copy figure', kbd: 'Ctrl Shift C', run: () => copyFigure(f) },
      { label: 'Reset view', kbd: 'Ctrl Home', run: () => resetView(f) },
      f.pins.length ? { label: `Exclude ${f.pins.length} pinned point(s)`, run: () => excludePins(f) } : null,
      f.pins.length ? { label: 'Clear pinned points', kbd: 'Esc', run: () => { f.pins = []; emit(); } } : null,
      { label: 'Add to Figure composer', run: () => import('./figure.js').then((m) => m.addCurrentPlot()) },
    ]);
  });
}

// Tab-separated table of the processed data currently shown (active detector for 1D; every detector for time traces).
function dataTable(f) {
  const cell = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '' : String(v));
  const cols = [], head = [];
  const tt = kindOf(f) === 'tt';
  const dets = tt ? f.info.detectors : [f.detector];
  const xt = tt ? 'Elapsed time [s]' : xTitle(f);
  for (const det of dets) {
    const d = f.data[det];
    if (!d?.proc) continue;
    const fit = currentResult(f,det);
    const tag = dets.length > 1 ? ` · ${detLabel(f, det)}` : '';
    const x = d.proc.x || [];
    cols.push(tt ? x : xDisplay(f, comparisonFiles(f)).transform(x)); head.push(`x${tag} (${xt})`);
    cols.push(d.proc.y || []); head.push(`y${tag} (${tt ? `${detLabel(f, det)}${f.info.unit ? ` [${f.info.unit}]` : ''}` : `${MODE_LABEL[f.mode]} [${f.mode === 'contrast' ? 'dimensionless' : f.info.unit || 'a.u.'}] · processed, not normalized · ${iterationProvenance(f)}`})`);
    if (d.proc.sem) { cols.push(d.proc.sem); head.push(`sem${tag}`); }
    if (d.proc.shot) { cols.push(d.proc.shot); head.push(`shot_noise${tag}`); }
    if (d.proc.smooth) { cols.push(d.proc.smooth); head.push(`smoothed${tag} (${d.proc.smoothing_window ?? f.proc.smooth} pt)`); }
    if (fit?.x && fit.y_fit) {
      const same = fit.x.length === x.length && fit.x.every((v, i) => Math.abs(v - x[i]) <= 1e-9 * Math.max(1, Math.abs(v)));
      const fy = x.map((xv, i) => { const j = same ? i : fit.x.findIndex((v) => Math.abs(v - xv) <= 1e-9 * Math.max(1, Math.abs(v))); return j >= 0 ? fit.y_fit[j] : null; });
      const aligned = (values) => x.map((xv) => { const j = fit.x.findIndex((v) => Math.abs(v - xv) <= 1e-9 * Math.max(1, Math.abs(v))); return j >= 0 ? values?.[j] : null; });
      cols.push(fy); head.push(`fit${tag} (${fit.plot_y_label || f.mode} · ${fitTargetLabel(fit)})`);
      cols.push(aligned(fit.plot_y)); head.push(`fit_target_y${tag} (${fit.plot_y_label || f.mode})`);
      cols.push(aligned(fit.residuals)); head.push(`residual${tag} (stored fit-space target − fit)`);
    }
  }
  const n = Math.max(0, ...cols.map((c) => c.length));
  const lines = [head.join('\t')];
  for (let i = 0; i < n; i++) lines.push(cols.map((c) => cell(c[i])).join('\t'));
  return lines.join('\n');
}

function copyData(f) {
  if (!f.data[f.detector]?.proc) { toast('No processed data to copy yet.'); return; }
  const t = dataTable(f);
  copyText(t, `Data copied (${t.split('\n').length - 1} rows, tab-separated)`);
}

// Time traces: drag a box on the plot to set window A or B.
function setWindowByDrag(f, which) {
  f.ttPick = f.ttPick === which ? null : which;
  if (plotEl?.data) Plotly.relayout(plotEl, { dragmode: f.ttPick ? 'select' : (f.tool === 'pan' ? 'pan' : 'zoom') });
  if (f.ttPick) toast(`Drag a box on the plot to set window ${which.toUpperCase()}.`);
  emit();
}

function readout(f) {
  const d = f.data[f.detector];
  const fit = currentResult(f);
  const row = h('div', { class: 'readout' });
  readoutLive = null; fftEl = null;
  if (f.tool === 'measure') {
    const m = f.measure || [];
    if (m.length < 2) row.append(h('span', { class: 'muted' }, `Measure: click ${2 - m.length} point${m.length ? '' : 's'} on the plot.`));
    else row.append(h('span', { class: 'muted' }, 'Δ'), h('span', { class: 'mono' }, `Δx ${fmt(m[1].x - m[0].x, 6)}`), h('span', { class: 'mono' }, `Δy ${fmt(m[1].y - m[0].y, 6)}`),
      h('span', { class: 'mono dim' }, `slope ${fmt((m[1].y - m[0].y) / (m[1].x - m[0].x), 4)}`), h('button', { class: 'btn sm', onclick: () => { f.measure = []; emit(); } }, 'Clear'));
    return row;
  }
  if (!f.pins.length) {
    const hint = h('span', { class: 'dim hint-line', title: kindOf(f) === 'tt' ? '' : 'Click a point to pin it · Ctrl-click adds more · Esc clears · double-click a legend label, title or axis title to rename it · Alt-click a legend entry (or Series → Style & legend) to change its appearance · drag the legend/results box to move it · right-click for more' },
      kindOf(f) === 'tt' ? 'Click a sample to inspect its timing. Set A and Set B mark the two windows.' : 'Click to pin a point · double-click any text to edit · right-click for more');
    hint.dataset.def = hint.textContent; readoutLive = hint;
    fftEl = f.layers.fft ? h('span', { class: 'mono' }) : null;
    row.append(hint, fftEl, h('span', { class: 'sp' }));
    return row;
  }
  const p = f.pins[f.pins.length - 1];
  if (f.layers.fft && kindOf(f) === '1d') { fftEl = h('span', { class: 'mono' }); row.append(fftEl); }
  row.append(h('span', { class: 'row', style: 'gap:6px' }, h('span', { style: 'width:9px;height:9px;border-radius:5px;border:2px solid #E0A400;display:inline-block' }), h('span', { class: 'muted' }, f.pins.length > 1 ? `${f.pins.length} pinned` : 'Pinned')),
    h('span', { class: 'mono' }, `x ${p.x}`), h('span', { class: 'mono' }, `y ${p.y}`));
  if (kindOf(f) === 'tt') {
    const det = String(p.key).split(':')[1] || f.detector;
    const tm = f.data[det]?.time;
    const retry = tm?.retries?.find((r) => r.index === p.i);
    const sched = tm?.scheduled?.[p.i], late = tm?.lateness?.[p.i];
    row.append(h('span', { class: 'mono dim' }, `sample ${p.i + 1} · scheduled ${Number.isFinite(Number(sched)) ? fmt(Number(sched), 5) + ' s' : 'n/a'} · lateness ${Number.isFinite(Number(late)) ? fmt(Number(late), 3) + ' s' : 'n/a'} · ${retry ? `${retry.count} retry` : 'no retry'}`));
  } else {
    const bars = errorBars(d, f.errorSource), err = bars?.values[p.i];
    if (err) row.append(h('span', { class: 'mono dim' }, `± ${fmt(err, 3)} ${bars.name}`));
    if (fit) { const nativeX = xDisplay(f, comparisonFiles(f)).inverse(p.x); const j = fit.x.findIndex((v) => Math.abs(v - nativeX) < 1e-9 * Math.max(1, Math.abs(v))); if (j >= 0) row.append(h('span', { class: 'mono dim' }, `fit ${fmt(fit.y_fit[j], 6)}`)); }
    if (f.pins.length > 1) { const q = f.pins[f.pins.length - 2]; row.append(h('span', { class: 'mono dim' }, `Δx ${fmt(p.x - q.x, 6)} · Δy ${fmt(p.y - q.y, 5)}`)); }
    row.append(h('span', { class: 'sp' }), h('button', { class: 'btn sm', onclick: () => excludePins(f) }, `Exclude ${f.pins.length > 1 ? f.pins.length + ' points' : 'point'}`));
  }
  row.append(h('button', { class: 'btn sm', onclick: () => copyText(f.pins.map((q) => `${q.x}\t${q.y}`).join('\n'), 'Pinned values copied') }, 'Copy'),
    h('button', { class: 'btn sm', onclick: () => { f.pins = []; emit(); } }, 'Clear'));
  return row;
}

// ---------------------------------------------------------------- 2D toolbar
// Choosing "No cut" is respected by later clicks, which then only read out a cell. Until it is chosen, the first
// click on a map opens a horizontal cut.
function setCut(f, v) {
  const M = f.map;
  if (v !== 'none' && v !== 'line' && !M.cursor) M.cursor = peakCell(f, f.detector);
  Object.assign(M, { linecut: v, inspect: v === 'none' }); emit();
}
// The scans taken at a clicked marker: open the only one, or choose.
function openMeasured(f, ev) {
  const p = ev.points[0], src = S.files[p.data.meta.path] || f, place = measuredHere(src)[p.pointIndex];
  if (!place) return;
  const open = (path) => openFile(path).then(() => emit()).catch((e) => toast(e.message));
  if (place.scans.length === 1) { open(place.scans[0].path); return; }
  setTimeout(() => contextMenu(ev.event.clientX, ev.event.clientY, place.scans.map((s) => ({ label: `${tagName(s.tag)} · ${s.name}`, kbd: sinceMap(s.dt), run: () => open(s.path) }))));
}
function cutAtButtons(f) {
  const M = f.map, at = (dark) => { M.cursor = peakCell(f, f.detector, dark); if (M.linecut === 'none') M.linecut = 'h'; emit(); };
  return [h('button', { class: 'btn sm', title: 'Put the cursor (and linecuts) on the brightest cell', onclick: () => at(false) }, 'Cut at peak'), h('button', { class: 'btn sm', title: 'Put the cursor (and linecuts) on the darkest cell', onclick: () => at(true) }, 'Cut at dip')];
}
// What is changed all the time on a map; colours, limits and pixels are under Map, the rest of the cuts under Cuts.
function mapToolbar(f) {
  const M = f.map, places = measuredHere(f), taken = places.reduce((n, p) => n + p.scans.length, 0);
  const set = (patch) => { Object.assign(M, patch); emit(); };
  const layouts = [['single', 'Single'], ...(f.info.detectors.length > 1 ? [['side', 'Both']] : crossFileSource(f) ? [['side', 'Both']] : []), ['overlay', 'Overlay'], ['maps+overlay', 'Maps + overlay']];
  const choose = async (v) => { M.prevLayout = M.layout; M.layout = v; if (v.includes('overlay')) await ensureOverlay(f); emit(); };
  const cuts = [['none', 'No cut', 'Clicks only read out a cell; no cut is drawn'], ['h', '―', 'Horizontal cut'], ['v', '|', 'Vertical cut'], ['cross', '┼', 'Horizontal and vertical cuts'], ['line', '╱', 'Profile between two clicked points']];
  const chips = h('div', { class: 'grow' }, seg(layouts, M.layout, choose), h('div', { class: 'cutseg' }, seg(cuts, M.linecut, (v) => setCut(f, v))),
    h('label', { class: 'row cmap', title: 'Colormap' }, h('span', { class: 'cm on', style: `background:linear-gradient(90deg,${CMAP_GRADIENT[M.cmap] || CMAP_GRADIENT.viridis})` }), select(COLORMAPS, M.cmap, (v) => set({ cmap: v }), { 'aria-label': 'Colormap' })),
    taken ? h('button', { class: `chip ${M.showMeasured ? 'on' : ''}`, 'aria-pressed': String(!!M.showMeasured), onclick: () => set({ showMeasured: !M.showMeasured }),
      title: `Mark where ${taken} other scan${taken === 1 ? '' : 's'} of this folder ${taken === 1 ? 'was' : 'were'} taken on this map (${kinds(places.flatMap((p) => p.scans))}).\nFrom the stage position each file recorded at its start; drift between the scans is not corrected.\nClick a marker to open its scan.` }, `Measured here ${taken}`) : null, foldButton());
  return { chips, figure: figureButtons(f), pointer: pointerTools(f), quick: null };
}
const COLORMAPS = ['viridis', 'parula', 'cividis', 'magma', 'inferno', 'plasma', 'turbo', 'coolwarm', 'RdBu', 'gray'];

const swapLabel = (f) => { const m = f.data[f.detector]?.map; return m ? `${friendlyAxis(m.x_label).split(' [')[0]} / ${friendlyAxis(m.y_label).split(' [')[0]}` : 'axes'; };

function mapReadout(f) {
  const cuts = linecuts(f);
  const row = h('div', { class: 'readout' });
  readoutLive = null;
  if (f.map.linecut === 'line') {
    const L = f.map.line || [];
    const dd = displayMap(f.data[f.detector].map, f.map.swap);
    const nm = (l) => friendlyAxis(l).split(' [')[0];
    if (L.length < 2) row.append(h('span', { class: 'muted' }, L.length ? 'Click the second point on the map' : 'Click two points on the map'));
    else row.append(h('span', { class: 'muted' }, 'Line'), h('span', { class: 'mono' }, `length ${fmt(lineLength(L), 6)} (axis units)`),
      h('span', { class: 'mono dim' }, `(${nm(dd.xl)}, ${nm(dd.yl)}): (${fmt(L[0][0], 6)}, ${fmt(L[0][1], 6)}) to (${fmt(L[1][0], 6)}, ${fmt(L[1][1], 6)})`));
    row.append(h('span', { class: 'sp' }), h('button', { class: 'btn sm', onclick: () => { f.map.cursor = null; f.map.line = null; f.map.linecut = 'none'; emit(); } }, 'Clear'));
    return row;
  }
  if (!f.map.cursor) {
    const hint = h('span', { class: 'dim hint-line', title: f.map.inspect ? 'Click the map to read out a cell · scroll to zoom · drag to box-zoom · double-click or Ctrl+Home resets. Choose Horiz., Vert. or Both to draw cuts.' : 'Click the map to pin a cell and draw linecuts · scroll to zoom · drag to box-zoom · double-click or Ctrl+Home resets' }, `${f.map.inspect ? 'Click to read out a cell' : 'Click to pin a cell + linecuts'} · drag to zoom · double-click resets`);
    hint.dataset.def = hint.textContent; readoutLive = hint;
    row.append(hint, h('span', { class: 'sp' })); return row;
  }
  const m = f.data[f.detector].map;
  const d = displayMap(m, f.map.swap);
  row.append(h('span', { class: 'muted' }, 'Cursor'), h('span', { class: 'mono' }, `${friendlyAxis(d.xl).split(' [')[0]} ${f.map.cursor[0]}`), h('span', { class: 'mono' }, `${friendlyAxis(d.yl).split(' [')[0]} ${f.map.cursor[1]}`));
  (cuts || f.info.detectors.map((det) => ({ det, label: detLabel(f, det), value: (() => { const dd = displayMap(f.data[det].map, f.map.swap); return dd.z[nearest(dd.y, f.map.cursor[1])][nearest(dd.x, f.map.cursor[0])]; })() })))
    .forEach((c) => row.append(h('span', { class: 'mono' }, `${c.label} ${fmt(c.value, 6)}${mapUnitSuffix(f)}`)));
  row.append(h('span', { class: 'sp' }), h('button', { class: 'btn sm', onclick: () => { f.map.cursor = null; f.map.line = null; f.map.linecut = 'none'; emit(); } }, 'Clear'));
  return row;
}

export function mapRequest(f) {
  const M = f.map;
  let second = M.compareWith;
  if (!second && f.info.detectors.length > 1) second = { path: f.path, detector: f.info.detectors.find((d) => d !== f.detector) };
  if (!second) return null;
  return {
    first: { path: f.path, detector: f.detector, mode: f.mode, source: M.source || 'value' },
    second: { ...second, mode: f.mode, source: M.source || 'value' },
    opts: { shared: M.overlayScale === 'shared', background: M.background, palette: M.palette, swap: M.swap },
  };
}
function displayedOverlay(f) {
  const overlay = overlayCache[f.path];
  if (!overlay || canonical(overlay.request) !== canonical(mapRequest(f))) return null;
  for (const env of overlay.analyses || []) {
    const owner = Object.values(S.files).find((o) => sourcePath(o.path) === env.descriptor.source);
    if (owner?.info.source_revision?.sha256 && owner.info.source_revision.sha256 !== env.source_revision?.sha256) return null;
  }
  return overlay;
}
export async function ensureOverlay(f) {
  const request = mapRequest(f);
  if (!request) {
    toast('Add another 2D file of the same plane, then pick it in Compare.');
    return;
  }
  delete f.overlayErrorKey;
  try {
    const result = await call('map_overlay', request, { label: 'Building overlay' });
    recordResult(f, result, { kind: 'map_overlay' });
    if (canonical(request) === canonical(mapRequest(f))) {
      overlayCache[f.path] = result;
      return result;
    }
  } catch (e) {
    overlayCache[f.path] = null;
    f.overlayErrorKey = canonical(request);
  }
}

// ---------------------------------------------------------------- inspector
const TABS = {
  '1d': [['fit', 'Fit'], ['proc', 'Process'], ['plot', 'Plot'], ['export', 'Export'], ['info', 'Info']],
  tt: [['stats', 'Stats'], ['fit', 'Fit'], ['proc', 'Process'], ['plot', 'Plot'], ['export', 'Export'], ['info', 'Info']],
  '2d': [['map', 'Map'], ['spots', 'Spots'], ['compare', 'Compare'], ['export', 'Export'], ['info', 'Info']],
};
export const tabLabel = (kind, tab) => TABS[kind].find(([t]) => t === tab)?.[1] || '';
// Alt+1..7 keep the original app's numbering: Model, Params, Process, Plot, Results, Map, Export.
export const ALT_TABS = { 1: 'fit', 2: 'fit', 3: 'proc', 4: 'plot', 5: 'fit', 6: 'map', 7: 'export', 8: 'info' };

const inspectorScroll = new WeakMap();
const lastSection = {}; // kind of file -> tool used last, so that another file of the kind opens on it
const BUILDERS = { fit: fitTab, proc: procTab, plot: plotTab, export: exportTab, info: infoTab, map: mapTab, spots: spotsTab, compare: mapCompareTab,
  stats: (f) => { const pane = statsTab(f); pane.append(sec('steps', sci.ttSciCard(f))); return pane; } };
const FIRST = { fit: 'model', proc: 'process', plot: 'look', export: 'export', info: 'info', stats: 'windows', map: 'map', spots: 'spots', compare: 'mapcmp' };
const holder = (els) => h('div', { class: 'secbody' }, els);

// The parts of one subject for a popup or a section of the full panel.
export function sectionParts(f, id, panes = {}) {
  const [, tab] = sectionOf(kindOf(f), id) || [];
  return tab ? partsOf(panes[tab] ||= BUILDERS[tab](f), id, FIRST[tab]) : [];
}
export function showSection(f, id) { const s = sectionOf(kindOf(f), id); if (!s) return; f.tab = s[1]; f.sect = id; lastSection[kindOf(f)] = id; }
export const shownSection = (f) => sectionFor(kindOf(f), f.tab, f.sect, lastSection[kindOf(f)]);

function keepScroll(f, insp, key) {
  const previous = insp.querySelector('.insp-body');
  if (previous && previous.dataset.path === f.path) { const saved = inspectorScroll.get(f) || {}; saved[previous.dataset.key] = previous.scrollTop; inspectorScroll.set(f, saved); }
  const body = h('div', { class: 'insp-body' });
  body.dataset.path = f.path; body.dataset.key = key; body.dataset.tab = f.tab;
  body.addEventListener('scroll', () => { const saved = inspectorScroll.get(f) || {}; saved[body.dataset.key] = body.scrollTop; inspectorScroll.set(f, saved); });
  const keep = previous && previous.dataset.path === f.path && previous.dataset.key === key ? redrawState(previous) : null;
  return { body, done: () => { body.scrollTop = inspectorScroll.get(f)?.[key] || 0; if (keep) restoreRedrawState(body, keep); } };
}

export function renderInspector(f, insp) {
  const k = kindOf(f), tabs = TABS[k], u = S.ui;
  if (!tabs.some(([t]) => t === f.tab)) f.tab = sectionOf(k, lastSection[k])?.[1] || tabs[0][0];
  const tabRow = (cls) => h('div', { class: cls, role: 'tablist' }, tabs.map(([t, l]) => h('button', { class: f.tab === t ? 'on' : '', role: 'tab', onclick: () => { f.tab = t; f.sect = null; emit('insp'); } }, l)));
  insp.className = `inspector ${u.panel}`;
  if (u.panel === 'tools') return toolPanel(f, insp, k);
  if (S.editor.open) { insp.className = 'inspector drawer'; mount(insp, editorPanel(f)); return; }
  const { body, done } = keepScroll(f, insp, f.tab);
  if (u.panel === 'tabs') body.append(BUILDERS[f.tab](f));
  else body.append(...sectionStack(f, k));
  mount(insp, resultHeader(f), tabRow(u.panel === 'tabs' ? 'tabs' : 'seg wide'), body);
  done();
  if (u.panel === 'stack') openWhatFits(body);
}

// ---- icon column and one panel
function toolPanel(f, insp, k) {
  const u = S.ui, cur = shownSection(f), tools = toolList(k, u).filter(([id]) => !u.pops[`s:${id}`]);
  const pick = (id) => () => {
    if (id === cur && !S.editor.open && u.panelOpen) { setUi({ panelOpen: false }); return; }
    S.editor.open = false; showSection(f, id); setUi({ panelOpen: true });
  };
  let group = '';
  const column = h('div', { class: 'tcol', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': 'Tools' },
    tools.map(([id, tab, name, ic]) => {
      const line = group && group !== tab && !u.order[k]?.length; group = tab;
      return [line ? h('i', { class: 'tline' }) : null, h('button', { class: `tool ${id === cur && u.panelOpen && !S.editor.open ? 'on' : ''}`, role: 'tab', 'aria-selected': String(id === cur), 'aria-label': name, 'data-tool': id, title: SECTION_HINT[id],
        onclick: pick(id), oncontextmenu: (e) => { e.preventDefault(); toolMenu(e, f, k, id, name); }, draggable: 'true',
        ondragstart: (e) => { e.dataTransfer.setData(TOOL_DRAG, id); e.dataTransfer.effectAllowed = 'move'; },
        ondragover: (e) => { if (!e.dataTransfer.types.includes(TOOL_DRAG)) return; e.preventDefault(); const b = e.currentTarget.getBoundingClientRect(); e.currentTarget.dataset.drop7 = e.clientY < b.top + b.height / 2 ? 'before' : 'after'; },
        ondragleave: (e) => { delete e.currentTarget.dataset.drop7; },
        ondrop: (e) => {
          const from = e.dataTransfer.getData(TOOL_DRAG), after = e.currentTarget.dataset.drop7 === 'after'; delete e.currentTarget.dataset.drop7;
          if (!from || from === id) return;
          e.preventDefault(); e.stopPropagation();
          const ids = toolList(k, u, true).map(([s]) => s), rest = ids.filter((s) => s !== from);
          setUi({ order: { ...u.order, [k]: reorder(ids, from, after ? rest[rest.indexOf(id) + 1] ?? null : id) } });
        } }, icon(ic, 19), h('span', {}, name))];
    }), h('i', { class: 'sp' }),
    h('button', { class: `tool ${S.editor.open ? 'on' : ''}`, 'aria-label': 'Edit plot', title: 'Every detail of the drawing: series, axes, legend, texts, marks', onclick: () => { S.editor.open = !S.editor.open; setUi({ panelOpen: true }); } }, icon('edit', 19), h('span', {}, 'Editor')));
  const panel = h('div', { class: 'tpanel' });
  mountTools(insp, column, panel);
  if (!u.panelOpen) return;
  if (S.editor.open) { panel.classList.add('drawer'); panel.append(editorPanel(f)); return; }
  const [, , name] = sectionOf(k, cur), { body, done } = keepScroll(f, insp.keep || insp, cur);
  const pane = BUILDERS[f.tab](f);
  // Everything of the tab is there, so that a tool found by name can be shown; only the parts of this subject are visible.
  for (const el of pane.children) el.classList.toggle('off', (el.dataset.sec || FIRST[f.tab]) !== cur);
  body.append(pane);
  panel.append(resultHeader(f, true), h('div', { class: 'thead', 'data-lift': `s:${cur}`, title: 'Drag out to make it a popup' }, h('b', {}, name), h('span', { class: 'note ellip' }, SECTION_HINT[cur]),
    h('button', { class: 'ibtn sm', title: 'Show as a popup', 'aria-label': `Show ${name} as a popup`, onclick: () => liftOut(`s:${cur}`) }, icon('popout', 14))), body);
  if (insp.dataset.cur !== cur && !motionOff()) body.classList.add('enter'); insp.dataset.cur = cur;
  rollResult(f, panel);
  if (cur === 'result' && !f.fit?.[f.detector]) body.prepend(h('div', { class: 'note' }, 'No fit yet. Run it above or with Ctrl+F.'));
  done();
}
// The headline value rolls to its new digits when the same file is fitted again.
const said = new WeakMap();
function rollResult(f, panel) { const el = panel.querySelector('.result-main'); if (!el) return; const now = el.textContent; roll(el, said.get(f)); said.set(f, now); }
const TOOL_DRAG = 'application/x-sf-tool';
// The old panel is still needed for a moment: its scroll position and the field being typed in are carried over.
function mountTools(insp, column, panel) { const old = h('div', {}); old.append(...insp.childNodes); insp.keep = old; insp.append(column, panel); }
export function liftOut(key, at = null) { const n = Object.keys(S.ui.pops).length; setUi({ pops: { ...S.ui.pops, [key]: { x: at?.x ?? innerWidth * .34 + n * 28, y: at?.y ?? 130 + n * 28, w: key[0] === 'v' ? 430 : 340, h: key[0] === 'v' ? 270 : null } } }); }
function toolMenu(e, f, k, id, name) {
  const u = S.ui, away = u.away[k] || [];
  contextMenu(e.clientX, e.clientY, [{ label: `Show ${name} as a popup`, run: () => liftOut(`s:${id}`) },
    { label: `Hide ${name}`, run: () => { setUi({ away: { ...u.away, [k]: [...away, id] } }); toast(`${name} is hidden. Right-click any tool to bring it back.`); } },
    ...away.map((a) => ({ label: `Bring back ${sectionOf(k, a)?.[2] || a}`, run: () => setUi({ away: { ...u.away, [k]: away.filter((x) => x !== a) } }) })),
    u.order[k]?.length ? { label: 'Usual order', run: () => { const order = { ...u.order }; delete order[k]; setUi({ order }); } } : null,
    { label: u.names ? 'Icons without names' : 'Icons with names', run: () => setUi({ names: !u.names }) },
    { label: `Move the tools to the ${u.toolSide === 'right' ? 'left' : 'right'}`, run: () => setUi({ toolSide: u.toolSide === 'right' ? 'left' : 'right' }) }]);
}

// ---- full panel: every subject of the tab under its own title, as many open as there is room for
function sectionStack(f, k) {
  const u = S.ui, pane = BUILDERS[f.tab](f);
  const keep = new Map([...pane.children].map((el) => [el, el.dataset.sec || FIRST[f.tab]]));
  return toolList(k, u).filter(([id, tab]) => tab === f.tab && !u.pops[`s:${id}`]).map(([id, , name]) => {
    const els = [...keep].filter(([, s]) => s === id).map(([el]) => el);
    if (!els.length) return null;
    const own = u.open[id], box = h('section', { class: `sect ${own ? 'open' : ''} ${own === undefined ? 'auto' : ''}`, 'data-sec': id },
      h('header', { 'data-lift': `s:${id}`, title: 'Click to open or close · drag out to make it a popup', onclick: (e) => { if (e.target.closest('button') || e.currentTarget.dataset.dragged) return; const now = !box.classList.contains('open'); box.classList.remove('auto'); box.classList.toggle('open', now); setUi({ open: { ...S.ui.open, [id]: now } }, { redraw: false }); } },
        h('i', { class: 'chev' }), h('b', {}, name), h('span', { class: 'note ellip' }, SECTION_HINT[id]), h('button', { class: 'ibtn sm', title: 'Show as a popup', 'aria-label': `Show ${name} as a popup`, onclick: () => liftOut(`s:${id}`) }, icon('popout', 14))),
      h('div', { class: 'sectwrap' }, holder(els)));
    return box;
  }).filter(Boolean);
}
function openWhatFits(body) {
  if (body.clientHeight < 40) { requestAnimationFrame(() => body.isConnected && openWhatFits(body)); return; }
  body.querySelectorAll('.sect.auto').forEach((s, i) => { s.classList.add('open'); if (i && body.scrollHeight > body.clientHeight + 4) s.classList.remove('open'); });
}

// UX08: a redraw rebuilds the inspector; carry over which sections were open and which field had focus
// (located by its position among the pane's fields) so a background load or fit does not interrupt editing.
const FIELDS = 'input, select, textarea, button';
function redrawState(body) {
  const fields = [...body.querySelectorAll(FIELDS)], active = document.activeElement;
  const i = active && body.contains(active) ? fields.indexOf(active) : -1;
  return {
    open: new Set([...body.querySelectorAll('details[open] > summary')].map((s) => s.textContent)),
    closed: new Set([...body.querySelectorAll('details:not([open]) > summary')].map((s) => s.textContent)),
    focus: i >= 0 ? { i, count: fields.length, tag: active.tagName, value: active.value, start: active.selectionStart, end: active.selectionEnd } : null,
  };
}
function restoreRedrawState(body, keep) {
  body.querySelectorAll('details > summary').forEach((s) => {
    if (keep.open.has(s.textContent)) s.parentElement.open = true;
    else if (keep.closed.has(s.textContent)) s.parentElement.open = false;
  });
  const fields = [...body.querySelectorAll(FIELDS)], el = keep.focus && fields.length === keep.focus.count ? fields[keep.focus.i] : null;
  if (!el || el.tagName !== keep.focus.tag) return;
  el.focus({ preventScroll: true });
  // An uncommitted edit in a text field survives the redraw instead of snapping back to the stored value.
  if (el.tagName === 'INPUT' && el.value !== keep.focus.value && /^(text|search|)$/.test(el.type)) el.value = keep.focus.value;
  try { if (keep.focus.start != null) el.setSelectionRange(keep.focus.start, keep.focus.end); } catch { /* not a text input */ }
}

// UX06: what the shown result belongs to, always visible above the tabs.
// A map says what is brightest on it: its spots once they are fitted, else its highest cell.
function mapHeader(f, identity) {
  const d = f.data[f.detector]?.map && displayMap(f.data[f.detector].map, f.map.swap, f.map.source || 'value'), at = d && peakCell(f, f.detector), spots = visibleSpots(f, f.detector) || [];
  const top = at ? d.z[nearest(d.y, at[1])][nearest(d.x, at[0])] : NaN, name = (l) => friendlyAxis(l).split(' [')[0].replace(/^Stage /, '').toLowerCase(), unit = d && (/\[(.*)\]/.exec(friendlyAxis(d.xl)) || [])[1];
  return h('div', { class: 'result-head', role: 'status', title: f.path }, h('div', { class: 'row' }, h('div', { class: 'result-main ellip' }, spots.length ? `${spots.length} spot${spots.length > 1 ? 's' : ''}` : Number.isFinite(top) ? `Peak ${f.info.unit ? fmtCounts(top) : fmt(top, 4)}${mapUnitSuffix(f)}` : 'Map')),
    at ? h('div', { class: 'ellip' }, `${spots.length ? `Peak ${fmtCounts(top)}${mapUnitSuffix(f)} at ` : 'at '}${name(d.xl)} ${fmt(at[0], 5)}, ${name(d.yl)} ${fmt(at[1], 5)}${unit ? ` ${unit}` : ''}`.replaceAll(' -', ' −')) : null, h('div', { class: 'dim ellip' }, identity));
}
function resultHeader(f, run = false) {
  const busy = f.fitting || f.compareFitting, runs = run && kindOf(f) !== '2d' ? h('button', { class: `btn sm ${f.fit?.[f.detector] && !f.fitStale ? '' : 'primary'}`, disabled: busy, title: 'Run the fit (Ctrl+F)', onclick: () => runFitScoped(f) }, busy ? h('span', { class: 'spinner' }) : null, 'Fit') : null;
  const fit = f.fit?.[f.detector];
  const p = f.proc || {};
  const proc = [p.bin > 1 ? `bin ${p.bin}` : '', p.roi_min != null || p.roi_max != null ? 'ROI' : '', p.excluded?.length ? `${p.excluded.length} excluded` : '',
    p.steps?.length ? `${p.steps.length} transform${p.steps.length > 1 ? 's' : ''}` : '', p.iterations ? 'iteration subset' : ''].filter(Boolean);
  const identity = [detLabel(f, f.detector), MODE_LABEL[f.mode] || f.mode, proc.length ? proc.join(', ') : 'unprocessed'].join(' · ');
  if (!fit && kindOf(f) === '2d') return mapHeader(f, identity);
  if (!fit) return h('div', { class: 'result-head', role: 'status', title: f.path }, h('div', { class: 'row' }, h('div', { class: 'result-main none' }, 'Not fitted'), runs), h('div', { class: 'dim ellip' }, identity));
  const status = f.fitStale ? 'STALE' : fit.status;
  // The same headline values as the results box and tiles (π for Rabi, T1, T2*, line centre and width).
  const key = fit.nothing_found ? [`No ${fit.nothing_found} found`] : resultLines(fit, f.info).filter((l) => !l.defaultOff && l.key !== 'r2').slice(0, 2)
    .map((l) => {
      const show = filePresentation(f, f);
      return openRange(l, show.units)?.replace(' = ', ' ') || `${l.label} ${displayValue(l.value, l.err, l.unit === '-' ? '' : l.unit, show).withUnit}`;
    });
  return h('div', { class: 'result-head', role: 'status', 'aria-label': 'Shown result' },
    h('div', { class: 'row', style: 'gap:8px' }, h('div', { class: 'result-main ellip', title: `${f.info.name}\n${key.join(' · ')}${key.some((t) => t.includes('/−')) ? '\n+ and −: up to the ends of the 68 % range' : ''}` }, key.length ? key[0] : `R² ${fmt(fit.r2, 4)}`), h('span', { class: `pill ${status}`, title: f.fitStale ? 'Processing or fit settings changed since this fit; refit to update it' : fit.reason || '' }, status), runs),
    h('div', { class: 'ellip' }, [...key.slice(1), modelName(fit.model, fit.params), `R² ${fmt(fit.r2, 4)}`].join(' · ')),
    h('div', { class: 'dim ellip', title: identity }, identity));
}

// chip: one on/off button for the toolbar; the Plot tab spells out both choices.
function t1DisplayControl(f, chip = false) {
  const fit = f.fit[f.detector], direct = isDirectT1(fit), n = direct || t1Normalization(fit);
  const label = direct ? 'Plot as decay' : 'Normalized 1 − data', shown = displaySpace(f);
  const set = (v) => {
    commit('T1 display units'); f.display = { ...f.display, t1: v }; f.yrange = null;
    if (f.style.y) { f.style.y.min = null; f.style.y.max = null; }
    emit();
  };
  if (chip) return h('button', { class: `chip ${shown === 'normalized' ? 'on' : ''}`, 'aria-pressed': String(shown === 'normalized'), disabled: !n && shown === 'normalized',
    title: 'Display only: on shows the T1 as a decay, off shows the original units', onclick: () => set(shown === 'normalized' ? 'original' : 'normalized') }, label);
  return seg([['original', 'Original units'], ['normalized', label]], shown, set, { disabled: n ? [] : ['original'] });
}

function overlaysCard(f) {
  const paths = comparisonFiles(f).map((o) => o.path).filter((p) => p !== f.path);
  const rows = comparisonFiles(f).map((o) => o.path).map((p) => {
    const o = S.files[p], det = o.info.detectors.includes(f.detector) ? f.detector : o.detector;
    const r = currentResult(o,det), t1 = r?.params.find((q) => q.name === 'T1');
    return { o, det, r, t1 };
  });
  return h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:8px' },
    h('div', { class: 'row wrap' }, h('span', { class: 'lbl sec' }, `Overlays (${paths.length})`), h('span', { class: 'sp' }),
      h('button', { class: 'btn sm', onclick: () => openOverlayPicker(f) }, 'Compare with…'), h('button', { class: 'btn sm', onclick: () => browseOverlays(f) }, 'Browse…')),
    h('div', { class: 'note', title: 'Same observable and detector where available; otherwise the file’s active detector. Each normalized file uses its own lo/span. Data-derived normalization is marked in the legend.' }, kindOf(f) === 'tt' ? 'Time traces, each with its own processing.' : 'Same observable/detector; each file keeps its own normalization (hover for details).'),
    paths.map((p) => h('div', { class: 'row', title: p }, h('span', { class: 'ellip', style: 'flex:1' }, basename(p)),
      h('button', { class: 'btn sm', onclick: () => { commit('remove comparison'); removeOverlay(p); } }, 'Remove'))),
    paths.length ? check('Show compared fits (dashed, same colour)', f.display?.overlayFits !== false, (v) => { commit('compared fits visibility'); f.display = { ...f.display, overlayFits: v }; emit(); }) : null,
    paths.length ? h('div', { class: 'row wrap' }, h('button', { class: 'btn sm', onclick: () => { commit('clear comparisons'); S.overlays = []; emit(); } }, 'Clear all'),
      h('button', { class: 'btn sm', disabled: f.compareFitting, title: 'Copies the current fit settings and range. Each file keeps its own processing; existing fit results are replaced. Does not change the primary file.', onclick: async () => {
        commit('fit compared files'); f.compareFitting = true; emit('insp');
        try {
          for (const p of paths) {
            const o = S.files[p]; if (!o) continue;
            try {
              await fitSeries(f, o, { recordUndo: false });
            } catch (e) { toast(`Fit skipped for ${basename(p)}: ${e.message}`, 'err'); }
          }
        } finally { f.compareFitting = false; emit(); }
      } }, f.compareFitting ? 'Fitting…' : 'Fit compared files')) : null,
    paths.length && rows.some((r) => r.t1) ? h('table', { class: 'tbl', 'aria-label': 'T1 comparison results' },
      h('tr', {}, h('th', {}, 'File / detector'), h('th', {}, 'T1 ± error'), h('th', {}, 'Unit')),
      rows.map(({ o, det, r, t1 }) => h('tr', { title: `${o.path}\n${r?.selection || 'Not fit'}${o.fitStale ? '\nFit is from earlier settings' : ''}` },
        h('td', { class: 'txt', style: 'max-width:145px;overflow-wrap:anywhere' }, `${o.info.name} · ${detLabel(o, det)}`),
        h('td', {}, t1 ? displayValue(t1.value, t1.error, t1.unit || o.info.x_unit || 'ns', filePresentation(f, o)).text : 'Not fit'), h('td', {}, t1 ? prettyUnit(displayValue(t1.value, t1.error, t1.unit || o.info.x_unit || 'ns', filePresentation(f, o)).unit) : '—')))) : null);
}

// ---- ODMR display controls (rendering lives in plot1d.js; stored in f.display = { invert, xscale, xoffset })
function displayControls(f) {
  f.display = f.display || { invert: false, xscale: 1, xoffset: 0 };
  const D = f.display;
  const upd = (patch) => { commit('display'); Object.assign(D, patch); emit(); };
  return h('div', { class: 'f' }, h('span', { class: 'lbl' }, 'Display'),
    seg([[false, 'Peaks'], [true, 'Dips (invert)']], !!D.invert, (v) => upd({ invert: v })),
    h('div', { class: 'g2' }, field('Axis scale (×)', input(D.xscale ?? 1, (v) => upd({ xscale: num(v) || 1 }), { numeric: true, title: 'Displayed x = scale · x + offset' })),
      field(`Axis offset (native ${f.info.x_unit || 'axis units'})`, input(D.xoffset ?? 0, (v) => upd({ xoffset: num(v) ?? 0 }), { numeric: true }))),
    h('div', { class: 'note' }, 'Display only: the fit and exported numbers stay in the file\'s own units.'));
}

// ---- Fit tab
const MODELS_BY_FAMILY = {
  Rabi: [['Auto compare', 'Auto compare (fit quality + BIC)'], ['Adaptive pulse-area (recommended)', 'Adaptive pulse area'], ['Phase-ramp', 'Phase ramp'], ['Long damped Rabi', 'Long damped'], ['Chirped cosine', 'Chirped cosine'], ['Constant-frequency damped cosine', 'Constant-frequency damped cosine']],
};
const MODEL_HELP = {
  'Auto compare': 'Fits every Rabi model and keeps the best by fit quality and BIC, rejecting pathological adaptive solutions.',
  'Adaptive pulse-area (recommended)': 'Fits an explicit delay, a stretched decay envelope and a smooth pulse-area calibration. chirp1/chirp2 describe rotation rate vs programmed duration, not carrier chirp.',
  'Phase-ramp': 'Exponential amplitude turn-on (τr) plus a stretched decay envelope.',
  'Long damped Rabi': 'Emphasizes the early calibration lobes of long, strongly decayed scans.',
  'Chirped cosine': 'Comparison model with a linear frequency chirp.',
  'Constant-frequency damped cosine': 'Classic damped cosine; useful as a reference.',
};

export function openFitSettingsDialog(o) {
  const body = h('div', { style: 'overflow:auto;padding:14px' });
  const shade = h('div', { class: 'modal-back', role: 'dialog', 'aria-label': `Fit settings ${o.info.name}` });
  let off;
  const close = () => { off?.(); document.removeEventListener('keydown', esc, true); shade.remove(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  shade.append(h('div', { class: 'modal' }, h('div', { class: 'row', style: 'padding:12px' }, h('strong', {}, `Own settings · ${o.info.name}`), h('span', { class: 'sp' }), h('button', { class: 'btn sm primary', onclick: close }, 'Done')), body));
  const draw = () => mount(body, fitTab(o));
  off = subscribe(draw); draw(); document.body.append(shade); document.addEventListener('keydown', esc, true);
}

// The one number of a check scan (π pulse, pulse train): its mean over the points, with the scatter between iterations.
function levelCard(f) {
  const v = f.data[f.detector]?.level;
  if (!v) return '';
  const d = displayValue(v.mean, v.sem, f.mode === 'contrast' ? '' : f.info.unit || '', filePresentation(f, f));
  return h('div', { class: 'card pad' }, h('div', { class: 'lbl' }, `Mean ${MODE_LABEL[f.mode].toLowerCase()}${f.info.detectors.length > 1 ? ` · ${detLabel(f, f.detector)}` : ''}`),
    h('div', { class: 'metric' }, h('div', { class: 'val' }, d.withUnit || d.text)),
    h('div', { class: 'note' }, `Over ${v.points} point${v.points > 1 ? 's' : ''}${v.sem_from === 'iterations' ? `; ± is the standard error from ${v.iterations} iterations` : v.sem_from === 'shot' ? '; ± is the shot noise of the saved photon counts' : ''}.`));
}

const scanNote = (i) => i.metadata?.scan_notes || i.metadata?.notes || '';

function fitTab(f) {
  const s = f.fitSpec;
  const fam = family(f);
  const fit = f.fit[f.detector];
  const set = (patch, label = 'fit settings') => { commit(label); Object.assign(s, patch); f.fitStale = !!Object.keys(f.fit).length; f.iterationFitsStale = true; emit('insp'); };
  const out = h('div', { style: 'display:flex;flex-direction:column;gap:12px' });
  const generic = [['Auto', fam === 'CustomSequence' ? 'None · plot only' : `Auto · ${fam}`], ['GaussianPeaks', 'Gaussian peaks'], ['CustomModel', 'Custom expression']];
  if (kindOf(f) === 'tt') generic.splice(0, 1, ['Auto', 'TimeTraceDecay · background + A·exp(−t/τ)']);
  out.append(field('Model', select(generic, s.model, (v) => set({ model: v }))));
  if (fam === 'ODMR' && kindOf(f) === '1d') out.append(displayControls(f));
  if (fam === 'CustomSequence') out.append(levelCard(f), h('div', { class: 'note' }, `The saved sequence swept ${f.info.metadata?.swept_pulse ? `“${f.info.metadata.swept_pulse}”` : 'no RF pulse'}, so no standard model applies. Pick an experiment above the plot, or a model here, to fit it anyway. The Info tab draws the sequence.`));
  if (s.model === 'Auto') {
    if (fam === 'Rabi') {
      out.append(field('Rabi model', select(MODELS_BY_FAMILY.Rabi, s.rabi_mode, (v) => set({ rabi_mode: v }))), h('div', { class: 'note' }, MODEL_HELP[s.rabi_mode] || ''));
    } else if (fam === 'Ramsey') {
      out.append(field('Ramsey model', select(['Auto', 'Simple damped cosine', 'Damped cosine + drift', 'N14 hyperfine', 'N14 hyperfine + drift', 'N15 hyperfine', 'N15 hyperfine + drift', 'Extended'], s.ramsey_model, (v) => set({ ramsey_model: v }))),
        h('div', { class: 'note' }, 'Auto tries simple and N14, each with and without a slow baseline drift, plus extended, and keeps the lowest BIC (+10 for every parameter stuck at a limit). Pick N15 yourself for nitrogen-15 NVs (3.03 MHz doublet).'));
    } else if (fam === 'ODMR') {
      out.append(h('div', { class: 'g2' }, field('Polarity', select(['Auto', 'Peak', 'Dip'], s.odmr_polarity, (v) => set({ odmr_polarity: v }))),
        field('Peaks', select([['auto', 'Auto'], ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [String(n), String(n)])], s.odmr_auto_peaks ? 'auto' : String(s.odmr_peaks), (v) => set(v === 'auto' ? { odmr_auto_peaks: true } : { odmr_auto_peaks: false, odmr_peaks: Number(v), odmr_multi: Number(v) > 1 })))),
      s.odmr_auto_peaks ? h('div', { class: 'note', title: 'Lorentzian lines are added where the residual most supports one. A new line must lower BIC by about 10, and the curve must fall between neighbours by at least twice the scatter of the points. Lines closer than that are fitted as one; pick a number to force the count.' },
        'Auto fits as many lines as the data support, up to 8. Pick a number to force it.') : null,
      odmrRangeChips(f, s, set));
      out.append(peakPickCard(f));
    } else if (fam === 'T1') {
      out.append(field('Preprocess', seg([['Auto', 'Auto'], ['Direct T1', 'Direct'], ['Normalize then 1-data', 'Normalize, 1 − data']], s.t1_prep, (v) => set({ t1_prep: v }))),
        h('div', { class: 'note' }, 'Auto fits the measured data directly (rise or decay model by trace direction). Use “Plot as decay” above the plot to show a direct fit as 1 − data (no rescaling).'),
        field('Shape', seg([['Regular exponential', 'Exponential'], ['Stretched exponential', 'Stretched']], s.t1_family, (v) => set({ t1_family: v }))));
    } else if (fam === 'SpinEcho') {
      out.append(h('div', { class: 'note' }, 'Stretched exponential y0 + A·exp(−(τ/T2)ⁿ). τ is the delay of one arm, so T2 over the total evolution 2τ is twice the value shown. Lock n in Seeds & bounds to force n = 1, 2 or 3.'));
    } else if (fam === 'LineScan' || fam === 'Scan2D') {
      out.append(h('div', { class: 'note' }, fam === 'LineScan' ? 'Auto fits one Gaussian peak on a constant background (as Batch does). Choose Gaussian peaks to fit several.' : '2D maps are not fitted here; use Spots to fit Gaussian spots.'));
    }
  }
  if (s.model === 'GaussianPeaks') out.append(field('Number of peaks', select([1, 2, 3, 4, 5, 6, 7, 8], s.peaks, (v) => set({ peaks: Number(v) }))),
    h('div', { class: 'note' }, 'Positive Gaussians on a shared constant background. Centers, σ and FWHM are in axis units. A fitted component is not proof of a separate emitter.'));
  if (s.model === 'CustomModel') {
    const ta = h('textarea', { class: 'field', rows: 2 }, s.custom_expr);
    ta.addEventListener('change', () => set({ custom_expr: ta.value, custom_params: exprParams(ta.value, s.custom_params) }));
    if (!s.custom_params.length) s.custom_params = exprParams(s.custom_expr);
    out.append(field('Expression in x (numpy functions: exp, log, sqrt, sin, cos, abs, clip)', ta),
      h('table', { class: 'tbl' }, h('tr', {}, h('th', {}, 'Param'), h('th', {}, 'Seed'), h('th', {}, 'Min'), h('th', {}, 'Max')),
        s.custom_params.map((p) => h('tr', {}, h('td', { class: 'txt' }, p.name), ['seed', 'min', 'max'].map((k) => h('td', {}, input(p[k] ?? '', (v) => { p[k] = num(v); set({}); }, { numeric: true, placeholder: k === 'seed' ? '1' : '–' })))))));
  }
  if (fam !== 'Scan2D') out.append(...sci.weightsField(f, set, fam).filter(Boolean));
  part(out, 'model');
  // range
  const fr = f.data[f.detector]?.proc?.x || [];
  const splitAt = out.children.length; // everything appended from here on is secondary (moved below the results)
  const rangeUnit = f.info.type === 'TimeTrace' ? 's' : f.info.x_unit || '';
  out.append(h('div', { class: 'f' }, h('span', { class: 'lbl' }, `Fit range (native ${f.info.type === 'TimeTrace' ? 's' : f.info.x_unit || 'axis units'})`),
    h('div', { class: 'row wrap', style: 'gap:4px' }, input(s.range_min ?? '', (v) => set({ range_min: num(v) }), { numeric: true, unit: rangeUnit, placeholder: fr.length ? fmt(finiteExtent(fr)[0], 5) : 'min', style: 'width:90px' }), h('span', { class: 'dim' }, 'to'),
      input(s.range_max ?? '', (v) => set({ range_max: num(v) }), { numeric: true, unit: rangeUnit, placeholder: fr.length ? fmt(finiteExtent(fr)[1], 5) : 'max', style: 'width:90px' }),
      h('button', { class: 'btn sm', title: 'Use the current zoomed x range', onclick: () => { const r = f.xrange?.map(f.info.type === 'TimeTrace' ? (v) => v * (f.tt.unit === 'min' ? 60 : 1) : xDisplay(f, comparisonFiles(f)).inverse).sort((a, b) => a - b); set({ range_min: r?.[0] ?? null, range_max: r?.[1] ?? null }); } }, 'Use view'),
      h('button', { class: 'btn sm', onclick: () => set({ range_min: null, range_max: null }) }, 'All'),
      h('button', { class: 'btn sm', disabled: !fr.length, title: 'Fit only the first 20 % of the x range', onclick: () => { const [lo, hi] = finiteExtent(fr); set({ range_min: null, range_max: lo + 0.2 * (hi - lo) }); } }, 'Head 20%'),
      h('button', { class: 'btn sm', title: 'Profile default: clear the range so the experiment profile chooses it', onclick: () => set({ range_min: null, range_max: null }) }, 'Profile')),
    kindOf(f) === 'tt' && lightOf(f)?.spans?.length ? check('Only while the 488 was on', s.lit_only !== false, (v) => set({ lit_only: v })) : null));
  // options
  const opts = h('details', { class: 'card pad', open: !!f.display.fitOptions, ontoggle: (e) => { f.display.fitOptions = e.target.open; } }, h('summary', {}, `Options · multistart ${s.multistart}${s.apply_both ? ' · both detectors' : ''}`),
    h('div', { style: 'display:flex;flex-direction:column;gap:8px;margin-top:8px' },
      h('div', { class: 'g2' }, field('Multistart', input(s.multistart, (v) => set({ multistart: Math.max(4, num(v) || 12) }), { numeric: true })),
        fam === 'Rabi' ? field('Delay / dead time (ns)', input(s.dead_time_ns || '', (v) => set({ dead_time_ns: num(v) || 0 }), { numeric: true, unit: 'ns', placeholder: 'fit' })) : h('span')),
      fam === 'Rabi' ? [check('Lock to π / π/2 times', s.pi_lock, (v) => set({ pi_lock: v })),
        s.pi_lock ? h('div', { class: 'g2' }, field('π (ns)', input(s.pi_ns, (v) => set({ pi_ns: num(v) }), { numeric: true, unit: 'ns' })), field('π/2 (ns)', input(s.pi2_ns, (v) => set({ pi2_ns: num(v) }), { numeric: true, unit: 'ns' }))) : null] : null,
      f.proc.steps.length ? check('Fit the transformed data', s.fit_transformed, (v) => set({ fit_transformed: v })) : null,
      f.info.detectors.length > 1 ? field('Apply to', seg([[false, 'Active detector'], [true, 'Both detectors']], s.apply_both, (v) => set({ apply_both: v }))) : null));
  out.append(h('div', { class: 'card pad' }, check('Fit smoothed data', s.fit_smoothed, (v) => { if (v) f.layers.smooth = true; set({ fit_smoothed: v }); emit(); }),
    h('div', { class: 'note', title: `Window ${f.data[f.detector]?.proc?.smoothing_window || 1} points (requested ${f.proc.smooth}; change in Process). Default off. Smoothing correlates neighbouring samples, so ordinary fit uncertainties are underestimated; no corrected estimate is supplied, and SEM weighting is disabled for smoothed fits.` },
      s.fit_smoothed ? `${f.data[f.detector]?.proc?.smoothing_window || 1}-pt window · errors underestimated (hover for details)` : `${f.data[f.detector]?.proc?.smoothing_window || 1}-pt window (Process tab) · hover for caveats`)), opts, presetCard(f));
  part(out, 'start');
  const series = comparisonFiles(f), all = fitScopeAll(f), busy = f.fitting || f.compareFitting;
  if (series.length > 1) out.append(h('div', { class: 'card pad fit-scope', style: 'display:flex;flex-direction:column;gap:6px' },
    field('Run fit applies to', seg([['all', `All ${series.length} series`], ['primary', 'This file only']], all ? 'all' : 'primary', (v) => { f.display.fitScope = v; emit('insp'); })),
    // One model for every file is the usual case: say it once. Otherwise list each file with its own model.
    all ? (() => {
      const plans = series.map((o) => ({ o, name: `${o === f ? '★ ' : ''}${o.info.name.replace(/\.mat$/i, '')}`, ...fitPlan(f, o) }));
      const same = plans.every((p) => p.model === plans[0].model && !p.source.startsWith('own'));
      return h('div', { class: 'fit-plan', title: plans.map((p) => `${p.name}: ${p.model} (${p.source})`).join('\n') },
        same ? h('span', { style: 'grid-column:1/-1' }, `Every file: ${plans[0].model}`)
          : plans.flatMap((p) => [h('span', { title: p.name }, p.name), h('span', { title: p.source }, p.model + (p.source.startsWith('own') ? ' · own settings' : ''))]));
    })() : null));
  out.append(h('div', { class: 'row fit-run' },
    h('button', { class: 'btn primary', style: 'flex:1;justify-content:center', disabled: busy, onclick: () => runFitScoped(f) }, busy ? h('span', { class: 'spinner' }) : null, all ? `Run fit · ${series.length} files` : 'Run fit', h('span', { class: 'kbd' }, 'Ctrl F')),
    h('button', { class: 'btn', style: 'flex:1;justify-content:center', disabled: busy, title: 'Fits subsets of the data and keeps the candidate that best describes the full trace', onclick: () => runFitScoped(f, { robust: true }) }, 'Robust fit', h('span', { class: 'kbd' }, 'Ctrl Shift F'))));
  part(out, 'model');
  if (kindOf(f) === '1d') out.append(iterationFitActions(f));
  part(out, 'dup');
  const deer = /^DEER/.test(f.info.type || '') ? sci.deerContextCard(f, fit) : null;
  const primaryResults = fit ? [['result', resultCard(f, fit)], ['plan', deer], ['plan', planningCard(f, fit)], ['start', paramCard(f, fit)]].filter(([, el]) => el).map(([id, el]) => { if (el.dataset) el.dataset.sec = id; return el; }) : [];
  const fittedSpec = () => {
    const hs = f.fitHistory.find((e) => e.res === fit);
    const spec = clone(hs ? hs.spec : f.fitSpec); spec.robust = false;
    if (spec.model === 'CustomModel') spec.custom_spec = customSpec(spec);
    return spec;
  };
  if (fit) out.append(...primaryResults, sci.bootstrapCard(f, fit, fittedSpec), kindOf(f) === '1d' ? sci.rangeCheckCard(f, fit, fittedSpec) : '');
  part(out, 'checks');
  if (deer && !fit) out.append(deer);
  if (fam === 'ODMR' && kindOf(f) === '1d' && !/^DEER/.test(f.fitSpec.experiment || f.info.type || '')) out.append(sci.nvFieldCard(f, () => { const spec = clone(f.fitSpec); spec.robust = false; return spec; }));
  part(out, 'plan');
  if (f.fitHistory.length > 1) out.append(historyCard(f));
  part(out, 'result');
  // Most-used first: model choice, then Run fit and its result; range/smoothing/options/presets/iterations follow.
  const anchor = out.children[splitAt], run = out.querySelector('.fit-run');
  const scope = out.querySelector('.fit-scope');
  if (anchor && run) { if (scope) out.insertBefore(scope, anchor); out.insertBefore(run, anchor); primaryResults.forEach((el) => el instanceof Node && out.insertBefore(el, anchor)); }
  return out;
}

function resultCard(f, fit) {
  const lines = resultLines(fit, f.info).filter((l) => l.key !== 'r2');
  const centres = lines.filter((l) => l.key.startsWith('p:x0_'));  // every ODMR line gets a tile, before the summary values
  const tiles = [...centres, ...lines.filter((l) => !centres.includes(l))].slice(0, Math.max(6, centres.length)).map((l) => {
    const d = displayValue(l.value, l.err, l.unit, filePresentation(f, f));
    // "(1.23 ± 0.12) × 10^6" is one number: give both halves the shared power of ten.
    const sci10 = /^\((.*) ± (.*)\) × 10\^(-?\d+)$/.exec(d.text), parts = sci10 ? [`${sci10[1]}e${sci10[3]}`, `${sci10[2]}e${sci10[3]}`] : d.text.split(' ± ');
    const uneven = unevenError(l, filePresentation(f, f).units);
    const unit = d.unit === 'dimensionless contrast' ? '' : prettyUnit(d.unit);
    return h('div', { class: 'metric', title: unit !== prettyUnit(d.unit) ? `${l.label}: ${d.unit}` : '' }, h('div', { class: 'lbl' }, l.label, l.note && !l.defaultOff ? h('span', { class: 'dim' }, ` ${l.note}`) : null),
      h('div', { class: 'val' }, uneven?.value ?? parts[0], unit ? h('small', {}, ' ' + unit) : null),
      uneven ? h('div', { class: 'sub', title: `68 % range: ${rangeText(l.ranges[0], l.unit, filePresentation(f, f).units, l.value)}` }, `+${uneven.up} / −${uneven.down} ${unit}`)
        : lopsided(l.ranges?.[0], l.value) ? h('div', { class: 'sub', title: `${d.error && parts[1] ? `± ${parts[1]} ${unit} if the uncertainty were symmetric. It is not, so quote` : 'Quote'} this range instead.` }, `68 %: ${rangeText(l.ranges[0], l.unit, filePresentation(f, f).units, l.value)}`)
        : d.error && parts[1] ? h('div', { class: 'sub' }, `± ${parts[1]} ${unit}`) : (l.key === 'pi_time_ns' && fit.metrics.programmed_pi_time_ns ? h('div', { class: 'sub' }, `programmed ${fmt(fit.metrics.programmed_pi_time_ns, 4)} ns`) : l.key === 'pi_over_2_time_ns' && fit.metrics.programmed_pi_over_2_time_ns ? h('div', { class: 'sub' }, `programmed ${fmt(fit.metrics.programmed_pi_over_2_time_ns, 4)} ns`) : null));
  });
  const card = h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:10px' },
    h('div', { class: 'row' }, h('span', { style: 'font-weight:600' }, `Result${f.info.detectors.length > 1 ? ' · ' + detLabel(f, f.detector) : ''}`), h('span', { class: 'sp' }), h('span', { class: `pill ${fit.status}`, title: fit.reason }, fit.status)),
    h('div', { class: 'note', title: [fit.model, fit.selection].filter(Boolean).join(' · ') }, [modelName(fit.model, fit.params), fitTargetLabel(fit), /^selected |peak\(s\)/.test(fit.selection || '') ? '' : fit.selection].filter(Boolean).join(' · ')),
    modelEquation(fit.model) ? h('div', { class: 'note mono', title: fit.model.startsWith('ODMR') || fit.model === 'GaussianPeaks' ? 'x: the scan axis' : 't: the scan axis, in the file’s own units' }, equationTerms(modelEquation(fit.model)).map((t) => h('span', { style: t.length < 36 ? 'display:inline-block' : '' }, t))) : null,
    fit.provenance?.uncertainty_note ? h('div', { class: 'note' }, fit.provenance.uncertainty_note) : null,
    tiles.length ? h('div', { class: 'g2' }, tiles) : null,
    h('div', { class: 'kv' }, h('span', { class: 'k', title: 'Fraction of the data variance the fit explains (1 = perfect). Close to 1 is necessary but not sufficient: a wrong model can still score high on a large, clean signal, and a flat or noisy trace scores low even when the fit is right. Check the residuals too.' }, 'R²'), h('span', { class: 'v' }, fmt(fit.r2, 5)),
      h('span', { class: 'k', title: 'Root-mean-square residual, in the y units of the fitted data. Compare it with the point-to-point noise: about equal is good; much larger means the model misses structure.' }, 'RMSE'), h('span', { class: 'v' }, fmt(fit.rmse, 4)),
      sci.dwRow(fit),
      h('span', { class: 'k', title: 'Information criteria: n·ln(RSS/n) plus a penalty per free parameter (AIC 2k, BIC k·ln n; BIC penalises extra parameters more). Only differences matter, and only between fits of the same data and range. Lower is better: Δ ≳ 2 is a mild preference, Δ ≳ 10 is strong. Use them to choose between models (e.g. 1 vs 2 peaks), not to judge one fit on its own.' }, 'AIC / BIC'), h('span', { class: 'v' }, `${fmt(fit.aic, 5)} / ${fmt(fit.bic, 5)}`),
      h('span', { class: 'k', title: 'Number of fitted parameters sitting on a bound. Should be 0. A hit means the true best value may lie outside the allowed range and that parameter (and its error bar) is unreliable: widen the bound or fix the parameter.' }, 'Bound hits'), h('span', { class: 'v' }, String(fit.bound_hits)), sci.weightsRows(fit), sci.chi2Rows(fit), sci.shotRow(fit)),
    sci.chi2Note(fit),
    residualNote(f, fit),
    fit.status !== 'PASS' ? h('div', { class: 'note', style: 'color:var(--warn)' }, fit.reason) : null,
    identifiabilityCard(fit),
    peakReviewCard(fit, f),
    rabiCalibrationCard(fit),
    modelSelectionCard(fit),
    rangesCard(f, fit, lines),
    h('details', {}, h('summary', {}, 'All derived values'), h('div', { class: 'kv', style: 'margin-top:6px' }, Object.entries(fit.metrics || {}).flatMap(([k, v]) => [h('span', { class: 'k' }, k), h('span', { class: 'v' }, typeof v === 'number' ? fmt(v, 6) : String(v))])),
      h('pre', { class: 'note', style: 'white-space:pre-wrap;font-family:var(--mono);font-size:11px' }, /^`\wtol`.* satisfied\.$/.test(fit.message || '') ? `The search for the best fit converged (${fit.message.match(/`.tol`/g).join(' and ').replaceAll('`', '')}).` : fit.message)),
    h('div', { class: 'row' }, h('button', { class: 'btn', style: 'flex:1;justify-content:center', onclick: () => copyText(slidesTable(f, fit), 'Results copied as a table for slides') }, 'Copy for slides'),
      h('button', { class: 'btn', style: 'flex:1;justify-content:center', onclick: () => copyText(notebookText(f, fit), 'Results copied for your notebook') }, 'Copy to notebook')));
  return card;
}

const outside = (r, v) => (r.low != null && v < r.low) || (r.high != null && v > r.high);
// 68 % and 95 % ranges of the decay times.
function rangesCard(f, fit, lines) {
  const rows = lines.filter((l) => l.ranges), units = filePresentation(f, f).units;
  const failed = Object.entries(fit.intervals || {}).filter(([, r]) => r.error);
  if (!rows.length && !failed.length) return null;
  return h('details', {}, h('summary', {}, 'Confidence ranges'),
    rows.length ? h('table', { class: 'tbl', style: 'margin-top:6px' }, h('tr', {}, ['', '68 %', '95 %'].map((t) => h('th', {}, t))),
      rows.map((l) => h('tr', {}, h('td', { class: 'txt' }, l.label), l.ranges.map((r) => h('td', {}, rangeText(r, l.unit, units, l.value)))))) : null,
    failed.map(([name, r]) => h('div', { class: 'note', style: 'color:var(--warn)' }, `${name}: ${r.error}`)),
    rows.filter((l) => outside(l.ranges[0], l.value)).map((l) => h('div', { class: 'note', style: 'color:var(--warn)' }, `The fitted ${l.label} lies outside its own range: another parameter stopped at the fit's search limit and held it there. Trust the range, not the value.`)),
    Object.entries(fit.intervals || {}).filter(([, r]) => Object.keys(r.held || {}).length).map(([name, r]) => h('div', { class: 'note', style: 'color:var(--warn)' }, `${name}: ${Object.entries(r.held).map(([k, v]) => `${k} stopped at its limit of ${fmt(v, 3)}`).join(', ')}. The range holds only within that limit; without it, it would be wider.`)),
    h('div', { class: 'note' }, 'Each value is moved away from the best one while the other parameters are refitted, until the fit is worse than noise allows (profile likelihood). A side without a limit means these data cannot rule out any larger (or smaller) value. Like the ± errors, this assumes the model is right and the noise independent from point to point.'));
}

// When a fit leaves more than shot noise, the server tries the next model of the same kind (one more ODMR line, a
// stretched exponential). It is offered here only when it clearly does better; the accepted fit is never replaced.
const alternatives = new WeakMap(); // fit -> null while asking, then { found }
function alternativeNote(f, fit) {
  const peaks = fit.model === 'GaussianPeaks';
  if (!(peaks ? fit.extras?.shape_note : sci.failsShotNoise(fit) && /^(ODMR|T1)/.test(fit.model)) || fit.analysis?.settings?.robust) return null;
  if (!alternatives.has(fit)) {
    alternatives.set(fit, null);
    call('fit_alternative', { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc, spec: fit.analysis?.settings || f.fitSpec }, { quiet: true })
      .then((found) => alternatives.set(fit, { found }), () => alternatives.set(fit, { found: null })).finally(() => emit('insp'));
  }
  const a = alternatives.get(fit)?.found;
  if (!a) return null;
  return h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:6px' },
    h('div', { class: 'note', style: 'color:var(--text)' }, peaks ? `With ${a.label} the fit follows the measured shape (BIC lower by ${fmt(a.bic_gain, 3)}). Along z a second peak often comes from the optics, not from a second particle.`
      : `With ${a.label} the residuals drop to ${fmt(a.new_ratio, 3)}× shot noise (BIC lower by ${fmt(a.bic_gain, 3)}).`),
    h('div', { class: 'row' }, h('button', { class: 'btn sm', disabled: !!f.fitting, onclick: () => { commit('fit settings'); Object.assign(f.fitSpec, a.patch); runFit(f); } }, `Fit ${a.label}`)));
}

// The residual verdict with a way to look: show the residual panel, and pin the outliers so they can be judged
// (and excluded, if there is a reason to) on the plot.
function residualNote(f, fit) {
  const shown = kindOf(f) === '1d' ? xDisplay(f, comparisonFiles(f)) : { transform: (x) => x, unit: f.info.x_unit || 's' };
  const v = sci.residualVerdict(fit, (x) => `${fmt(shown.transform([x])[0], 5)} ${prettyUnit(shown.unit || '')}`.trim(), f.data[f.detector]?.noise);
  if (!v) return null;
  const xs = f.data[f.detector]?.proc?.x || [];
  const at = v.outliers.map((o) => xs.findIndex((x) => Math.abs(x - o.x) <= 1e-9 * Math.max(1, Math.abs(o.x)))).filter((i) => i >= 0);
  const mark = () => {
    const trace = plotEl?.data?.find((t) => t.meta?.key === 'data');
    if (!trace) return;
    f.pins = at.filter((i) => i < trace.x.length).map((i) => ({ x: trace.x[i], y: trace.y[i], i, key: 'data' }));
    f.layers.res = true; f.layersTouched = true; emit();
  };
  return h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
    v.lines.map((t) => h('div', { class: 'note', style: v.level === 'warn' ? 'color:var(--warn)' : '' }, t)),
    alternativeNote(f, fit),
    colourNote(f),
    v.level === 'warn' ? h('div', { class: 'row wrap', style: 'gap:6px' },
      f.layers.res ? null : h('button', { class: 'btn sm', onclick: () => { f.layers.res = true; f.layersTouched = true; emit(); } }, 'Show residuals'),
      at.length ? h('button', { class: 'btn sm', title: 'Pins the points on the plot. Pinned points can be excluded from the bar under the plot.', onclick: mark }, `Mark ${at.length === 1 ? 'the point' : 'the points'} on the plot`) : null) : null);
}

// How the uncertainty is drawn, and which one, when the file has both.
export function uncertaintyFields(f) {
  const p = f.data[f.detector]?.proc, set = (patch) => { commit('uncertainty'); Object.assign(f, patch); f.layers.band = true; emit(); };
  const both = p?.sem && p?.shot, noise = f.data[f.detector]?.noise;
  return h('div', { class: 'f', style: 'gap:8px' }, field('Uncertainty', seg([['band', 'Band'], ['bars', 'Error bars']], f.errorMode, (errorMode) => set({ errorMode }))),
    both ? field('Which error', seg([['sem', 'Iteration SEM'], ['shot', 'Shot noise']], f.errorSource === 'shot' ? 'shot' : 'sem', (errorSource) => set({ errorSource })),
      { title: 'Iteration SEM: from how much the iterations differ, so it includes drift, but it is a rough estimate with few iterations. Shot noise: from the photons counted at every point, the least error possible.' }) : null,
    noise ? h('div', { class: 'note' }, sci.noiseText(noise)) : null);
}

function slidesTable(f, fit) {
  const rows = [['Quantity', 'Value', 'Unit'], ['Fit target', fitTargetLabel(fit), '']];
  if (fit.provenance?.uncertainty_note) rows.push(['Uncertainty warning', fit.provenance.uncertainty_note, '']);
  resultLines(fit, f.info).forEach((l) => { const d = displayValue(l.value, l.err, l.unit, filePresentation(f, f)); rows.push([l.note && !l.defaultOff ? `${l.label} (${l.note})` : l.label, d.text, d.unit]); });
  return rows.map((r) => r.join('\t')).join('\n');
}
function notebookText(f, fit) {
  const lines = [`${f.info.name}${f.info.detectors.length > 1 ? ` (${detLabel(f, f.detector)})` : ''}`, `${modelName(fit.model, fit.params)}, ${MODE_LABEL[f.mode]}, R² = ${fmt(fit.r2, 4)} (${fit.status})`, modelEquation(fit.model), fitTargetLabel(fit), fit.provenance?.uncertainty_note || ''];
  resultLines(fit, f.info).filter((l) => l.key !== 'r2').forEach((l) => lines.push(`  ${l.note && !l.defaultOff ? `${l.label} (${l.note})` : l.label} = ${displayValue(l.value, l.err, l.unit, filePresentation(f, f)).withUnit}${lopsided(l.ranges?.[0], l.value) ? ` (68 % range: ${rangeText(l.ranges[0], l.unit, filePresentation(f, f).units, l.value)})` : ''}`));
  if (f.fitSpec.range_min !== null || f.fitSpec.range_max !== null) lines.push(`  fit range ${f.fitSpec.range_min ?? 'start'} to ${f.fitSpec.range_max ?? 'end'} ${f.info.type === 'TimeTrace' ? 's' : f.info.x_unit || 'axis units'} (native)`);
  lines.push(`  ${f.path}`);
  return lines.join('\n');
}

// AN11: ODMR centre ranges as removable chips; range n constrains fitted peak n (in order). Native x units.
function odmrRangeChips(f, s, set) {
  const ranges = (s.odmr_ranges || []).filter((r) => r && r[0] != null && r[1] != null);
  const unit = f.info.x_unit || '';
  const draft = (f.odmrRangeDraft ||= [null, null]);
  const add = () => {
    const [lo, hi] = draft;
    if (lo == null || hi == null) { toast('Enter both ends of the range first.'); return; }
    f.odmrRangeDraft = [null, null];
    set({ odmr_ranges: [...ranges, [Math.min(lo, hi), Math.max(lo, hi)]] });
  };
  return h('div', { class: 'f' }, h('span', { class: 'lbl' }, `Centre ranges (native ${unit || 'x units'}) · range n constrains peak n`),
    h('div', { class: 'chips-s', style: 'margin:2px 0 6px' }, ranges.length ? ranges.map((r, i) => h('span', { class: 'chip-s ok', title: `Peak ${i + 1} centre must lie in this range` },
      `${i + 1}: ${fmt(r[0], 6)}–${fmt(r[1], 6)} `, h('button', { class: 'ibtn', style: 'height:14px;width:14px;font-size:10px', 'aria-label': `Remove range ${i + 1}`, onclick: () => set({ odmr_ranges: ranges.filter((_, j) => j !== i) }) }, '×')))
      : h('span', { class: 'dim', style: 'font-size:11px' }, 'Any centre')),
    h('div', { class: 'row', style: 'gap:4px' },
      input(draft[0] ?? '', (v) => { draft[0] = num(v); }, { numeric: true, unit, placeholder: 'from', style: 'width:84px', 'aria-label': 'Range start' }),
      h('span', { class: 'dim' }, 'to'),
      input(draft[1] ?? '', (v) => { draft[1] = num(v); }, { numeric: true, unit, placeholder: 'to', style: 'width:84px', 'aria-label': 'Range end' }),
      h('button', { class: 'btn sm', onclick: add }, 'Add range')));
}

// AN11: per-peak values and local fit quality for ODMR fits.
function peakReviewCard(fit, f) {
  const rows = fit.peak_review;
  if (!rows?.length) return null;
  const unit = f.info.x_unit || '';
  const v = (x, e) => {
    const d = displayValue(x, e, unit, filePresentation(f, f)), [value, err] = d.text.split(' ± '), u = d.unit ? ` ${prettyUnit(d.unit)}` : '';
    return h('td', { style: 'white-space:nowrap' }, `${value}${u}`, err ? h('div', { class: 'dim' }, `± ${err}`) : null);
  };
  return h('details', { open: rows.some((r) => r.flags.length) }, h('summary', {}, `Peaks · ${rows.length}${rows.some((r) => r.flags.length) ? ' · check flagged' : ''}`),
    h('table', { class: 'tbl', style: 'margin-top:6px' }, h('tr', {}, [['#'], ['Centre'], ['FWHM'], ['Height'], ['Residual', 'Residual RMS near this peak over that of the whole scan']].map(([t, title = '']) => h('th', { title }, t))),
      rows.map((r, i) => h('tr', { title: r.flags.join('\n') || `${r.points} points within ±2 FWHM` }, h('td', {}, String(i + 1)), v(r.center, r.center_err),
        v(r.fwhm, r.fwhm_err), h('td', {}, fmt(r.amplitude, 3)), h('td', { style: r.flags.length ? 'color:var(--warn)' : '' }, r.rms_ratio == null ? '–' : `${fmt(r.rms_ratio, 2)}×${r.flags.length ? ' ⚠' : ''}`)))),
    ...rows.flatMap((r, i) => r.flags.map((t) => h('div', { class: 'note', style: 'color:var(--warn)' }, `Peak ${i + 1}: ${t}`))),
    h('div', { class: 'note' }, 'FWHM = 2 × the Lorentzian half width w. Residual: the RMS within ±2 FWHM of the centre over that of the whole scan; well above 1× means the shape does not fit there.'));
}

// AN11: Rabi π / π/2 timing with definitions and the context needed to reuse the calibration later.
function rabiCalibrationCard(fit) {
  const c = fit.rabi_calibration;
  if (!c || !Object.keys(c.values || {}).length) return null;
  const ctx = c.context || {};
  const text = () => [
    `Rabi calibration · ${ctx.source} · ${ctx.detector || ''} · ${ctx.observable}`,
    ...Object.entries(c.values).map(([k, q]) => `${k} = ${fmt(q.value, 6)} ns${q.error ? ` ± ${fmt(q.error, 3)} ns (${q.error_kind})` : ''}  [${q.definition}]`),
    `Model: ${modelName(ctx.model)} (${ctx.model}), ${modelEquation(ctx.model)}; ${ctx.selection || ''}`, `Quality: ${c.quality.status}, R² ${fmt(c.quality.r2, 4)}, ${c.quality.converged ? 'converged' : 'did not converge'}, parameters at a limit: ${c.quality.bound_hits}`,
    `Acquired ${ctx.acquired || 'unknown'} (${ctx.acquired_source}); fitted ${ctx.fitted_at}; scan ${fmt(ctx.scan_ns[0], 5)}–${fmt(ctx.scan_ns[1], 5)} ns, ${ctx.points} points, ${ctx.iterations ?? '?'} iterations`,
    ctx.rf_frequency_ghz ? `RF ${ctx.rf_frequency_ghz} GHz` : '', ctx.source_sha256 ? `Source SHA-256 ${ctx.source_sha256}` : '', ctx.path || ''].filter(Boolean).join('\n');
  return h('details', {}, h('summary', {}, 'Rabi calibration'),
    h('table', { class: 'tbl', style: 'margin-top:6px' }, Object.entries(c.values).map(([k, q]) => h('tr', { title: q.definition },
      h('td', { class: 'txt' }, k.replace(/_ns$/, '').replace(/_/g, ' ')), h('td', {}, `${fmt(q.value, 5)} ns`), h('td', { class: 'dim' }, q.error ? `± ${fmt(q.error, 2)}${q.error_kind === 'frequency only' ? ' (f only)' : ''}` : '')))),
    h('div', { class: 'note' }, `Acquired ${ctx.acquired || 'unknown'} (${ctx.acquired_source}) · ${modelName(ctx.model)} · ${c.quality.status}. Hover a row for its definition; "f only" errors omit the pulse-area terms.`),
    h('button', { class: 'btn sm', onclick: () => copyText(text(), 'Rabi calibration copied') }, 'Copy calibration'));
}

// AN08: warnings about weakly determined parameters, always visible; the correlation matrix behind a disclosure.
function identifiabilityCard(fit) {
  const id = fit.identifiability;
  if (!id || (!id.warnings?.length && !id.correlation)) return null;
  const c = id.correlation;
  const cell = (r) => h('td', { style: `color:${Math.abs(r) >= 0.95 ? 'var(--warn)' : Math.abs(r) >= 0.8 ? 'var(--text)' : 'var(--text3)'}` }, fmt(r, 2));
  return h('div', {},
    ...(id.warnings || []).map((w) => h('div', { class: 'note', style: 'color:var(--warn)' }, `⚠ ${w}`)),
    c ? h('details', {}, h('summary', {}, 'Parameter correlations'),
      h('table', { class: 'tbl', style: 'margin-top:6px' }, h('tr', {}, h('th', {}, ''), c.names.map((n) => h('th', {}, n))),
        c.names.map((n, i) => h('tr', {}, h('td', { class: 'txt' }, n), c.matrix[i].map((r, j) => (j === i ? h('td', { class: 'dim' }, '1') : cell(r)))))),
      h('div', { class: 'note' }, 'From the fit covariance (a linear approximation, like the ± errors). |r| ≥ 0.95 means the data pin down a combination of the two parameters better than either alone.')) : null);
}

// AN03: every model Auto compared, with the scores its selection rules use.
function modelSelectionCard(fit) {
  const rows = fit.candidates;
  if (!rows?.length) return null;
  const fitted = rows.filter((r) => !r.skipped && Number.isFinite(r.bic));
  const best = fitted.length ? Math.min(...fitted.map((r) => r.bic)) : NaN;
  return h('details', { open: false }, h('summary', {}, `Model selection · ${rows.length} candidates`),
    h('div', { class: 'note', style: 'margin:6px 0' }, `Rule: ${fit.selection || 'see model notes'}`),
    h('table', { class: 'tbl' }, h('tr', {}, ['', 'Model', 'R²', 'ΔBIC', 'Params', 'Bound hits', 'Converged'].map((t) => h('th', {}, t))),
      rows.map((r) => r.skipped
        ? h('tr', { class: 'dim' }, h('td', {}, ''), h('td', { class: 'txt' }, r.role || r.model), h('td', { colspan: 5, class: 'txt' }, `skipped: ${r.skipped}`))
        : h('tr', {}, h('td', {}, r.chosen ? '✓' : ''), h('td', { class: 'txt', title: `${r.model}: ${modelEquation(r.model)}` }, r.role ? `${r.role} (${modelName(r.model)})` : modelName(r.model)),
          h('td', {}, fmt(r.r2, 4)), h('td', {}, Number.isFinite(r.bic) && Number.isFinite(best) ? fmt(r.bic - best, 3) : '–'),
          h('td', {}, r.free_params ?? '–'), h('td', {}, String(r.bound_hits ?? '–')), h('td', {}, r.converged === false ? 'no' : 'yes')))),
    h('div', { class: 'note' }, 'ΔBIC compares models on the same data (lower is better; above ~10 is strong evidence against). Auto can prefer a lower-R² model for a physical or complexity reason stated in the rule.'));
}

function paramCard(f, fit) {
  const s = f.fitSpec;
  f.pv = f.pv || 'res';
  const card = h('div', { class: 'card pad' });
  card.append(h('div', { class: 'row', style: 'margin-bottom:4px' }, h('span', { style: 'font-weight:600' }, 'Parameters'), h('span', { class: 'sp' }),
    seg([['res', 'Result'], ['seed', 'Seeds & bounds']], f.pv, (v) => { f.pv = v; emit('insp'); })));
  if (f.pv === 'res') {
    card.append(h('table', { class: 'tbl' }, fit.params.map((p) => {
      const d = displayValue(p.value, p.error, parameterUnit(p, f.info), filePresentation(f, f));
      return h('tr', { title: `${p.desc}\nNative: ${p.value} ${parameterUnit(p, f.info)}; seeds/bounds use native units.` },
        h('td', { class: 'txt', style: 'color:var(--text2)' }, `${p.name}${d.unit && d.unit !== '-' ? ` (${prettyUnit(d.unit)})` : ''}`),
        h('td', {}, d.text), h('td', { style: 'color:var(--text3)' }, p.locked ? 'locked' : p.error == null ? 'n/a' : ''),
        h('td', { style: 'width:14px;color:var(--warn)', title: p.bound_hit ? 'At a bound' : '' }, p.bound_hit ? '⚑' : ''));
    })));
    if (isNormalizedT1(fit)) card.append(h('div', { class: 'note', style: 'margin-top:6px' }, 'A and y0 remain in normalized 1 − data space. Time/frequency values above are display-scaled only; fitting, seeds and bounds remain in the labelled native units.'));
    if (fit.params.some((p) => !p.locked && p.error == null)) card.append(h('div', { class: 'note', style: 'margin-top:6px' }, 'n/a: the covariance gives no usable standard error for this parameter (degenerate or at a bound).'));
  } else {
    s.params = s.params || {};
    card.append(h('table', { class: 'tbl' }, h('tr', {}, h('th', {}, 'Param'), h('th', {}, 'Value'), h('th', {}, 'Min'), h('th', {}, 'Max'), h('th', {}, 'Lock')),
      fit.params.map((p) => {
        const e = s.params[p.name] || {};
        const upd = (patch) => { commit('parameter bounds'); s.params_model = fit.model; s.params[p.name] = { ...e, ...patch }; emit('insp'); };
        return h('tr', {}, h('td', { class: 'txt' }, `${p.name}${parameterUnit(p, f.info) ? ` (${parameterUnit(p, f.info)})` : ''}`), h('td', {}, input(e.value ?? '', (v) => upd({ value: num(v) }), { numeric: true, unit: parameterUnit(p, f.info), placeholder: fmt(p.value, 4) })),
          h('td', {}, input(e.min ?? '', (v) => upd({ min: num(v) }), { numeric: true, unit: parameterUnit(p, f.info), placeholder: '–' })), h('td', {}, input(e.max ?? '', (v) => upd({ max: num(v) }), { numeric: true, unit: parameterUnit(p, f.info), placeholder: '–' })),
          h('td', {}, h('input', { type: 'checkbox', checked: !!e.lock, 'aria-label': `Lock ${p.name}`, onchange: (ev) => upd({ lock: ev.target.checked, value: e.value ?? p.value }) })));
      })),
    h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'btn sm', onclick: () => { commit('seeds'); s.params_model = fit.model; fit.params.forEach((p) => { s.params[p.name] = { ...(s.params[p.name] || {}), value: p.value }; }); emit('insp'); } }, 'Values from current fit'),
      h('button', { class: 'btn sm', onclick: () => { commit('clear bounds'); s.params = {}; delete s.params_model; emit('insp'); } }, 'Clear'), h('button', { class: 'btn sm', onclick: () => savePreset(f) }, 'Save as preset')));
  }
  return card;
}

async function savePreset(f) {
  const name = prompt('Preset name', `${f.info.type} preset`);
  if (!name) return;
  const presets = { ...(S.settings.fit_presets || {}), [name]: { ...clone(f.fitSpec), type: f.info.type } };
  S.settings = await call('settings_set', { patch: { fit_presets: presets } });
  toast(`Saved preset “${name}”.`, 'ok'); emit('insp');
}

function presetCard(f) {
  const presets = S.settings.fit_presets || {};
  const names = Object.keys(presets).sort((a, b) => (presets[b].type === f.info.type) - (presets[a].type === f.info.type) || a.localeCompare(b));
  const keep = f.keepRange !== false;
  const apply = (spec) => { commit('apply preset'); const { type, ...rest } = clone(spec); const r = keep ? { range_min: f.fitSpec.range_min, range_max: f.fitSpec.range_max } : {}; f.fitSpec = { ...defaultFitSpec(f.info), ...rest, ...r }; emit(); };
  const del = async (name) => { const next = { ...presets }; delete next[name]; S.settings = await call('settings_set', { patch: { fit_presets: next } }); emit('insp'); toast(`Deleted preset “${name}”.`); };
  const picker = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
  picker.addEventListener('change', () => {
    const file = picker.files[0]; if (!file) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const j = JSON.parse(String(rd.result));
        const pn = j.param_names || [];
        if (!j.expression) throw new Error('no "expression" field');
        const lim = (v) => (v === undefined || v === null || Math.abs(v) >= 1e299 ? null : v);
        commit('import custom model');
        Object.assign(f.fitSpec, { model: 'CustomModel', custom_expr: j.expression,
          custom_params: pn.map((n, i) => ({ name: n, seed: j.seed?.[i] ?? 1, min: lim(j.lower?.[i]), max: lim(j.upper?.[i]) })) });
        toast(`Imported custom model${j.name ? ` “${j.name}”` : ''}.`, 'ok'); emit();
      } catch (e) { toast(`Could not import model JSON: ${e.message}`, 'err'); }
    };
    rd.readAsText(file); picker.value = '';
  });
  return h('details', { class: 'card pad' }, h('summary', {}, `Presets (${names.length})`),
    h('div', { style: 'display:flex;flex-direction:column;gap:6px;margin-top:8px' },
      check('Keep current fit range when applying', keep, (v) => { f.keepRange = v; emit('insp'); }),
      names.length ? names.map((n) => h('div', { class: 'row' }, h('span', { class: 'ellip', style: 'flex:1', title: presets[n].type || '' }, n, presets[n].type ? h('span', { class: 'dim' }, ` · ${presets[n].type}`) : null),
        h('button', { class: 'btn sm', onclick: () => apply(presets[n]) }, 'Apply'), h('button', { class: 'btn sm', onclick: () => del(n) }, 'Delete')))
        : h('div', { class: 'note' }, 'None yet. Use Seeds & bounds › Save as preset.'),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => picker.click() }, 'Import custom model JSON…'), picker)));
}

function historyCard(f) {
  return h('details', { class: 'card pad' }, h('summary', {}, `Fit history (${f.fitHistory.length})`),
    h('table', { class: 'tbl', style: 'margin-top:6px' }, f.fitHistory.map((e, i) => h('tr', { class: 'click', title: 'Restore this fit', onclick: () => { commit('restore fit'); f.fit[e.det] = e.res; f.fitSpec = clone(e.spec); emit(); } },
      h('td', { class: 'txt' }, `${e.at} · ${modelName(e.res.model, e.res.params)}${f.info.detectors.length > 1 ? ' · ' + detLabel(f, e.det) : ''}`), h('td', {}, `R² ${fmt(e.res.r2, 4)}`)))));
}

// ---- Process tab
function procTab(f) {
  const d = f.data[f.detector];
  const its = d?.iterations;
  const out = h('div', { style: 'display:flex;flex-direction:column;gap:14px' });
  if (kindOf(f) === '1d') out.append(iterationCard(f), iterationFitActions(f),
    h('button', { class: 'btn block', onclick: () => openCombineDialog(f) }, 'Combine runs…'));
  part(out, 'iters');
  out.append(h('div', { class: 'g2' },
    field('Bin size', input(f.proc.bin, (v) => setProc(f, { bin: Math.max(1, Math.round(num(v) || 1)) }), { numeric: true })),
    field(kindOf(f) === 'tt' ? 'Smoothing (points)' : 'Smoothing window', input(f.proc.smooth, (v) => { const smooth = Math.max(1, Math.round(num(v) || 1)); f.layers.smooth = smooth > 1; setProc(f, { smooth }); }, { numeric: true }))));
  out.append(h('div', { class: 'g2' }, field('Data from', input(f.proc.roi_min ?? '', (v) => setProc(f, { roi_min: num(v) }), { numeric: true, placeholder: 'start' })), field('to', input(f.proc.roi_max ?? '', (v) => setProc(f, { roi_max: num(v) }), { numeric: true, placeholder: 'end' }))));
  const nCompared = comparisonFiles(f).length - 1;
  if (nCompared) out.append(h('div', { class: 'f' }, h('span', { class: 'lbl' }, `Apply to the ${nCompared} compared file${nCompared > 1 ? 's' : ''}`),
    h('div', { class: 'row wrap', style: 'gap:4px' }, [[['bin'], 'Bin', 'bin size'], [['smooth'], 'Smoothing', 'smoothing'], [['roi_min', 'roi_max'], 'Data range', 'data range'], [['steps'], 'Transforms', 'transforms'],
      [['bin', 'smooth', 'roi_min', 'roi_max', 'steps'], 'All of these', 'processing']].map(([keys, text, label]) =>
      h('button', { class: 'btn sm', title: `Copy this file's ${label} to every compared file (one-time; iterations, exclusions and baseline stay per file)`, onclick: () => applyProcToCompared(f, keys, label) }, text)))));
  const nEx = f.proc.excluded.length + f.proc.exclusion_ranges.length;
  out.append(h('div', { class: 'f' }, h('span', { class: 'lbl' }, 'Excluded points'),
    nEx ? h('div', { class: 'row wrap' }, h('span', { class: 'mono' }, `${f.proc.excluded.length} point(s)`), h('button', { class: 'btn sm', onclick: () => setProc(f, { excluded: [], exclusion_ranges: [] }, 'restore points') }, 'Restore all'))
      : h('div', { class: 'note' }, 'None. Click a point and press Exclude, or use the box-select tool (pencil) to exclude several. Excluded points are dropped from fits but never from the file.')));
  const exr = f.proc.exclusion_ranges || [];
  const exIn = [h('input', { class: 'field', placeholder: 'x from', style: 'width:80px' }), h('input', { class: 'field', placeholder: 'to', style: 'width:80px' })];
  out.append(h('div', { class: 'f' }, h('span', { class: 'lbl' }, 'Exclude x range'),
    h('div', { class: 'row' }, exIn, h('button', { class: 'btn sm', onclick: () => { const a = num(exIn[0].value), b = num(exIn[1].value); if (a === null || b === null) { toast('Enter both ends of the range.'); return; } setProc(f, { exclusion_ranges: [...exr, [Math.min(a, b), Math.max(a, b)]] }, 'exclude range'); } }, 'Add')),
    exr.map((r, i) => h('div', { class: 'row' }, h('span', { class: 'mono', style: 'flex:1' }, `${fmt(r[0], 6)} to ${fmt(r[1], 6)}`),
      h('button', { class: 'ibtn', title: 'Remove range', onclick: () => setProc(f, { exclusion_ranges: exr.filter((_, j) => j !== i) }, 'remove exclusion range') }, icon('close', 14))))));
  // baseline file
  const others = Object.values(S.files).filter((o) => o.path !== f.path && o.info.dim !== 'scan2d');
  out.append(field('Subtract another file', select([['', 'None'], ...others.map((o) => [o.path, o.info.name])], f.proc.baseline?.path || '',
    (v) => setProc(f, { baseline: v ? { path: v, detector: f.detector } : null }, 'baseline file'))));
  // transform steps
  const KINDS = [['baseline', 'Baseline'], ['detrend', 'Detrend'], ['normalize', 'Normalize'], ['derivative', 'Derivative'], ['integral', 'Integral'], ['resample', 'Resample'], ['expression', 'Expression']];
  const stepRows = f.proc.steps.map((st, i) => {
    const upd = (patch) => { const steps = clone(f.proc.steps); Object.assign(steps[i], patch); setProc(f, { steps }, 'transform'); };
    let param = null;
    if (st.kind === 'baseline') param = select([['median', 'median'], ['mean', 'mean'], ['first', 'first point'], ['linear', 'linear fit']], st.params?.method || 'median', (v) => upd({ params: { method: v } }), { style: 'width:110px;height:26px' });
    if (st.kind === 'normalize') param = select([['minmax', 'min–max'], ['zscore', 'z-score'], ['area', 'area']], st.params?.method || 'minmax', (v) => upd({ params: { method: v } }), { style: 'width:110px;height:26px' });
    if (st.kind === 'resample') param = input(st.params?.count || '', (v) => upd({ params: { count: num(v) } }), { numeric: true, placeholder: 'points', style: 'width:80px;height:26px' });
    if (st.kind === 'expression') param = input(st.params?.expression || 'y', (v) => upd({ params: { expression: v } }), { style: 'height:26px', placeholder: 'e.g. y / max(y)' });
    return h('div', { class: 'card', style: 'padding:6px 8px;display:flex;align-items:center;gap:8px' },
      h('input', { type: 'checkbox', checked: st.enabled !== false, 'aria-label': 'Enable step', onchange: (e) => upd({ enabled: e.target.checked }) }),
      h('span', { style: 'min-width:80px' }, KINDS.find(([k]) => k === st.kind)?.[1]), param, h('span', { class: 'sp' }),
      h('button', { class: 'ibtn', title: 'Remove step', onclick: () => { const steps = clone(f.proc.steps); steps.splice(i, 1); setProc(f, { steps }, 'remove transform'); } }, icon('close', 14)));
  });
  out.append(h('div', { class: 'f' }, h('div', { class: 'row' }, h('span', { class: 'lbl sec' }, 'Transform steps · in order'), h('span', { class: 'sp' }),
    select([['', 'Add step…'], ...KINDS], '', (v) => { if (v) setProc(f, { steps: [...clone(f.proc.steps), { kind: v, params: {}, enabled: true }] }, 'add transform'); }, { style: 'width:120px;height:26px' })),
  stepRows.length ? stepRows : h('div', { class: 'note' }, 'Steps change only the analysed copy. Fits use the untransformed data unless "Fit the transformed data" is ticked in Fit › Options.')));
  if (kindOf(f) === '1d') out.append(sci.deerCard(f));
  part(out, 'process');
  if (kindOf(f) !== '2d') out.append(overlaysCard(f));
  part(out, 'compare');
  return out;
}

// How the data are drawn and the unit of the axis: used often enough to come first.
function drawingFields(f) {
  return h('div', { class: 'g2' }, field('Draw data as', select([['both', 'Line + points'], ['pts', 'Points'], ['line', 'Line']], f.styleMode, (v) => { f.styleMode = v; emit(); })),
    kindOf(f) === '1d' ? field('X unit', select(unitOptions(f.info.x_unit), f.display.xunit || 'auto', (xunit) => { commit('x display units'); f.display.xunit = xunit; emit(); }, { title: 'Display only; fits stay in native units' })) : null);
}

// ---- Plot tab (quick settings; full control in the plot editor)
function plotTab(f) {
  const st = f.style;
  const set = (patch) => { commit('plot style'); Object.assign(st, patch); emit(); };
  const s = baseStyle(st);
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    kindOf(f) !== '2d' ? sec('dup', overlaysCard(f)) : null,
    kindOf(f) !== '2d' ? drawingFields(f) : null,
    isNormalizedT1(f.fit[f.detector]) || isDirectT1(f.fit[f.detector]) ? field('T1 display units', t1DisplayControl(f)) : null,
    field('Title', input(st.title || '', (v) => set({ title: v }), { placeholder: 'None (double-click the plot to edit)' })),
    h('div', { class: 'g2' }, field('X label', input(st.x?.title ?? xTitle(f), (v) => set({ x: { ...(st.x || {}), title: v } }))), field('Y label', input(st.y?.title ?? (kindOf(f) === 'tt' ? '' : yTitle(f)), (v) => set({ y: { ...(st.y || {}), title: v } })))),
    h('div', { class: 'g2' }, field('X range', input(st.x?.min != null ? `${st.x.min}, ${st.x.max}` : 'auto', (v) => { const p = v.split(/[,;\s]+/).map(num); set({ x: { ...(st.x || {}), min: p[0] ?? null, max: p[1] ?? null } }); })),
      field('Y range', input(st.y?.min != null ? `${st.y.min}, ${st.y.max}` : 'auto', (v) => { const p = v.split(/[,;\s]+/).map(num); set({ y: { ...(st.y || {}), min: p[0] ?? null, max: p[1] ?? null } }); }))),
    field('Style preset', seg([['presentation', 'Presentation'], ['paper', 'Paper'], ['dense', 'Dense']], s.preset, (v) => import('./ploteditor.js').then((m) => m.applyPreset(f, v)))),
    styleToolsBox(f),
    field('Legend', seg([['auto', 'Auto'], ['ul', 'Upper left'], ['ur', 'Upper right'], ['lr', 'Lower right'], ['outside', 'Outside'], ['hidden', 'Hidden']], !f.layers.legend ? 'hidden' : s.legend.x != null ? '' : s.legend.pos || 'auto',
      (v) => { commit('legend'); if (v === 'hidden') f.layers.legend = false; else { f.layers.legend = true; st.legend = { ...(st.legend || {}), pos: v, x: null, y: null }; } emit(); })),
    kindOf(f) === '1d' ? field('Results box', seg([['off', 'Off'], ['compact', 'Compact'], ['pm', 'With errors']], !f.layers.results ? 'off' : (s.results.format === 'pm' ? 'pm' : 'compact'),
      (v) => { commit('results box'); f.layers.results = v !== 'off'; st.results = { ...(st.results || {}), format: v === 'pm' ? 'pm' : 'sig4' }; emit(); })) : null,
    kindOf(f) === '1d' ? displayControls(f) : null,
    kindOf(f) === '1d' ? uncertaintyFields(f) : null,
    h('div', { class: 'g3' }, field('Width (in)', input(s.width_in, (v) => set({ width_in: num(v) || 8.5 }), { numeric: true })), field('Height (in)', input(s.height_in, (v) => set({ height_in: num(v) || 5.5 }), { numeric: true })), field('DPI', input(s.dpi, (v) => set({ dpi: num(v) || 300 }), { numeric: true }))),
    h('div', { class: 'row wrap' }, check('Grid', s.grid, (v) => set({ grid: v })), check('Mirror ticks', s.mirror, (v) => set({ mirror: v })), kindOf(f) === '1d' ? check('Residual panel', f.layers.res, (v) => { f.layers.res = v; emit(); }) : null),
    h('button', { class: 'btn block', onclick: () => { S.editor.open = true; emit(); } }, 'Open full plot editor'),
    h('div', { class: 'note' }, 'Double-click the title or an axis label on the plot to retype it. Drag the legend or results box to move them. Double-click a legend entry to restyle that series.'));
}

// ---- Export tab
function exportTab(f) {
  const k = kindOf(f);
  const st = baseStyle(f.style);
  f.exp = f.exp || { png: true, pdf: false, svg: false, json: true, csv: k === '1d', origin: false, report: false, detectors_raw: false, time_trace: k === 'tt', spots_csv: k === '2d', map_csv: false, session: false };
  const e = f.exp;
  const c = (key, label, dis) => check(label, e[key], (v) => { e[key] = v; }, { disabled: dis });
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    h('div', { class: 'f' }, h('span', { class: 'lbl sec' }, 'Figure (as shown)'), h('div', { class: 'row wrap' }, c('png', 'PNG'), c('svg', 'SVG (vector)'), c('pdf', 'PDF'))),
    h('div', { class: 'note' }, `${st.width_in} × ${st.height_in} in at ${st.dpi} dpi. Change size in Plot. PDF embeds the ${st.dpi}-dpi image; use SVG for editable vector output.`),
    h('div', { class: 'f' }, h('span', { class: 'lbl sec' }, 'Data files'),
      c('json', 'Results JSON (settings, fit, provenance)'),
      k === '1d' ? [c('csv', 'Fit parameters CSV'), c('origin', 'Origin bundle CSV (x, y, smooth, fit, residual)'), ...[['report', 'Report PNG (figure + all metrics)'], ['report_pdf', 'Report PDF (figure + all metrics)']].map(([key, label]) => check(label, e[key], (v) => { e[key] = v; emit('insp'); }))] : null,
      k === '1d' && f.fit[f.detector] && (e.report || e.report_pdf) ? reportPicker(f) : null,
      k === 'tt' ? [c('time_trace', '__time_trace.csv (both detectors, indices, timing)'), c('csv', 'Fit parameters CSV')] : null,
      k === '2d' ? [c('spots_csv', '__spots.csv (full spot table)'), c('map_csv', '__map_comparison.csv (cells, values, RGB)', !overlayCache[f.path])] : null,
      f.info.detectors.length > 1 ? c('detectors_raw', 'Both detectors, unprocessed counts (CSV)') : null,
      c('session', 'Analysis session (reopen everything later)')),
    field('File name', input(f.expStem || stem(f.path), (v) => { f.expStem = v; }, { tail: true })),
    field('Folder', h('div', { class: 'row' }, input(f.expDir || `${dirname(f.path)}\\SmartFitter results`, (v) => { f.expDir = v; }, { tail: true }), h('button', { class: 'btn sm', onclick: async () => { const p = await call('dialog', { kind: 'open_folder', directory: dirname(f.path) }); if (p) { f.expDir = p; emit('insp'); } } }, 'Browse'))),
    h('button', { class: 'btn primary block', onclick: () => saveResults(f) }, 'Save results', h('span', { class: 'kbd' }, 'Ctrl S')),
    h('div', { class: 'row even' }, k === '2d' ? null : h('button', { class: 'btn', title: 'Tab-separated: x, y, sem, smoothed, fit, residual', onclick: () => copyData(f) }, 'Copy data'),
      h('button', { class: 'btn', title: 'Add this plot to the Figure page', onclick: () => import('./figure.js').then((m) => m.addCurrentPlot()) }, 'Add to Figure')));
}

export async function saveResults(f) {
  if (!f) return;
  const k = kindOf(f);
  if(k==='2d' && f.map.layout.includes('overlay') && !displayedOverlay(f)) {
    await ensureOverlay(f);
    if(!displayedOverlay(f))throw new Error('Map overlay is unavailable; rebuild it before exporting.');
  }
  f.exp = f.exp || { png: true, json: true, csv: k === '1d', time_trace: k === 'tt', spots_csv: k === '2d' };
  const e = f.exp;
  const st = baseStyle(f.style);
  const fig = currentFigure(f);
  const images = {};
  const size = { width_in: st.width_in, height_in: st.height_in, dpi: st.dpi };
  if (e.png || e.pdf) { const png = await renderImage(fig, size); if (e.png) images.png = png; if (e.pdf) images.pdf_png = png; }
  if (e.svg || e.pdf) { const svg = await renderImage(fig, { ...size, format: 'svg' }); if (e.svg) images.svg = svg; if (e.pdf) images.pdf_svg = svg; }
  const fit = currentResult(f);
  let reportImgs = null;
  if ((e.report || e.report_pdf) && fit) {
    const rs = { width_in: st.width_in + 3.2, height_in: st.height_in, dpi: st.dpi }, rf = reportFigure(f, fig, fit);
    const rpng = await renderImage(rf, rs);
    if (e.report) images.report_png = rpng;
    if (e.report_pdf) reportImgs = { pdf_png: rpng, pdf_svg: await renderImage(rf, { ...rs, format: 'svg' }) };
  }
  const dir = f.expDir || `${dirname(f.path)}\\SmartFitter results`;
  const det = f.info.detectors.length > 1 ? `__${f.detector}` : '';
  const stemName = (f.expStem || stem(f.path)) + det;
  const spotsRows = k === '2d' ? f.info.detectors.flatMap((d) => visibleSpots(f, d).map((s) => ({ ...s, detector_label: detLabel(f, d) }))) : null;
  const M = f.map;
  const res = await call('export', { req: {
    output_dir: dir, stem: stemName, images, dpi: st.dpi, source: f.path, detector: f.detector, mode: f.mode, processing: f.proc, fit_spec: f.fitSpec,
    fit: fit ? { ...fit, raw: undefined, dense: undefined } : null, json: e.json, csv: e.csv && !!fit, origin: e.origin, detectors_raw: e.detectors_raw, time_trace: e.time_trace,
    provenance: f.data[f.detector]?.provenance, iteration_fits: f.iterationFits, iteration_sensitivity: f.iterationSensitivity, combined_recipe: f.combinedRecipe,
    spots: spotsRows, spot_axes: spotsRows ? [f.data[f.detector]?.map?.x_label, f.data[f.detector]?.map?.y_label] : undefined, spots_csv: e.spots_csv && spotsRows?.length,
    extra_csv: k === '1d' && e.csv ? { '_comparison.csv': comparisonCSV(f), ...(f.iterationFits?.[f.detector] ? { '_iterations.csv': iterationCSV(f) } : {}) } : undefined,
    analysis:envelopeFor(f), historical_results:Object.values(S.results).filter(r=>r.analysis.descriptor.source===sourcePath(f.path)),
    map_comparison: k==='2d' ? displayedOverlay(f) : null,
    plot_state: { map:k==='2d' ? clone(f.map) : undefined, style: f.style, layers: f.layers, sample: f.sample, display: f.display, xrange: f.xrange, yrange: f.yrange,
      comparison: k === '1d' ? comparisonRows(f) : undefined,
      series: k === '1d' ? comparisonFiles(f).map((o) => ({ path: o.path, mode: o.mode, detector: o.detector, processing: o.proc, fit_spec: o.fitSpec, fit: Object.fromEntries(Object.entries(o.fit).map(([det, r]) => [det, { ...r, raw: undefined }])) })) : undefined },
    map_comparison_csv: !!e.map_csv && !!displayedOverlay(f),
  } }, { label: `Saving ${f.info.name}`, retry: () => saveResults(f) });
  const reportRes = reportImgs ? await call('export', { req: { output_dir: dir, stem: `${stemName}_report`, images: reportImgs, dpi: st.dpi, json: false } }, { label: 'Saving report PDF' }) : null;
  [...(res.warnings || []), ...(reportRes?.warnings || [])].forEach((w) => toast(w, 'err', 9000));
  if (e.session) { const { saveSession } = await import('./library.js'); await saveSession(`${dir}\\${stemName}.sfsession.json`); }
  toast(`Saved ${res.written.length} file(s) to ${res.folder}`, 'ok');
  return res;
}

function reportKeyList(f, fit) {
  const base = resultLines(fit, f.info).map((l) => [l.key, l.label]);
  return [['model', 'Model + status'], ...base, ['rmse', 'RMSE / Durbin–Watson'], ['aicbic', 'AIC / BIC'], ['params', 'Parameters table']];
}
function reportPicker(f) {
  const fit = f.fit[f.detector];
  const all = reportKeyList(f, fit);
  const cur = new Set(f.reportKeys || all.map(([k]) => k));
  return h('details', { class: 'card pad' }, h('summary', {}, `Report contents (${all.filter(([k]) => cur.has(k)).length}/${all.length})`),
    h('div', { style: 'display:flex;flex-direction:column;gap:4px;margin-top:6px' },
      all.map(([k, lab]) => check(lab, cur.has(k), (v) => { v ? cur.add(k) : cur.delete(k); f.reportKeys = all.map(([q]) => q).filter((q) => cur.has(q)); emit('insp'); }))));
}

function reportFigure(f, fig, fit) {
  const has = (k) => !f.reportKeys || f.reportKeys.includes(k);
  const lines = resultLines(fit, f.info).filter((l) => has(l.key)).map((l) => openRange(l, filePresentation(f, f).units) || `${l.label} = ${displayValue(l.value, l.err, l.unit, filePresentation(f, f)).withUnit}`);
  const params = fit.params.map((p) => `${p.name} = ${displayValue(p.value, p.error, parameterUnit(p, f.info), filePresentation(f, f)).withUnit}`);
  const sam = f.sample || {};
  const sampleLine = [sam.id, sam.condition, sam.power, sam.date].filter(Boolean).join(' · ');
  const txt = [`<b>${f.info.name}</b>`, sampleLine || null, fitTargetLabel(fit) || null, fit.provenance?.uncertainty_note ? 'Smoothed: ordinary errors underestimated; no correction.' : null, has('model') ? `${modelName(fit.model, fit.params)} · ${MODE_LABEL[f.mode]}` : null, has('model') ? `Status ${fit.status}` : null, '', ...lines,
    has('params') ? '<br><b>Parameters</b>' : null, ...(has('params') ? params : []),
    has('rmse') || has('aicbic') ? '' : null, has('rmse') ? `RMSE ${fmt(fit.rmse, 4)} · DW ${fmt(fit.dw, 3)}` : null, has('aicbic') ? `AIC ${fmt(fit.aic, 5)} · BIC ${fmt(fit.bic, 5)}` : null].filter((t) => t !== null).join('<br>');
  const layout = clone(fig.layout);
  layout.margin = { ...(layout.margin || {}), r: 320 };
  layout.annotations = [...(layout.annotations || []).filter((a) => a.name !== 'results'), { xref: 'paper', yref: 'paper', x: 1.03, y: 1, xanchor: 'left', yanchor: 'top', align: 'left', showarrow: false, text: txt, font: { family: 'Consolas, monospace', size: 11 } }];
  return { data: fig.data, layout };
}

// ---- Info tab
function infoTab(f) {
  const i = f.info;
  const meta = i.metadata || {};
  const rows = [['Type', typeName(i.type)], ...(scanNote(i) ? [['Notes', scanNote(i)]] : []), ['Scan', i.dim], ['Axes', (i.axes || []).join(', ')], ['Detectors', i.detectors.map((d) => detLabel(f, d)).join(', ')], ['Units', i.unit || '–']];
  f.sample = f.sample || {};
  const sm = (key, label, props = {}) => field(label, input(f.sample[key] ?? '', (v) => { commit('sample'); f.sample[key] = v; emit('insp'); }, props));
  const notes = h('textarea', { class: 'field', rows: 3 }, f.sample.notes || '');
  notes.addEventListener('change', () => { f.sample.notes = notes.value; });
  notes.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); });
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    h('div', { class: 'f' }, h('span', { class: 'lbl sec' }, 'File'), h('div', { class: 'file-path ellip path-tail', title: i.path }, h('bdi', {}, dirname(i.path))),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => call('reveal', { path: f.path }) }, 'Show in folder'), h('button', { class: 'btn sm', onclick: () => copyText(f.path, 'Path copied') }, 'Copy path'))),
    h('div', { class: 'kv' }, rows.flatMap(([k, v]) => [h('span', { class: 'k' }, k), h('span', { class: 'v', style: 'font-size:11.5px' }, v)])),
    runCard(f),
    doseCard(f),
    h('div', { class: 'f' }, h('span', { class: 'lbl sec', title: 'Saved with the session and in the results JSON' }, 'Sample'),
      h('div', { class: 'g2' }, sm('id', 'Sample ID'), sm('condition', 'Condition')),
      h('div', { class: 'g2' }, sm('power', 'Power'), sm('date', 'Date', { placeholder: 'YYYY-MM-DD' })),
      field('Notes', notes)),
    i.detectors.length > 1 ? h('div', { class: 'f' }, h('span', { class: 'lbl sec', title: 'For this session; saved in exports' }, 'Detector labels'),
      i.detectors.map((d) => input(detLabel(f, d), (v) => { f.labels[d] = v; emit(); }))) : null,
    Object.keys(i.detector_errors || {}).length ? h('div', { class: 'note', style: 'color:var(--bad)' }, Object.entries(i.detector_errors).map(([k, v]) => `${k}: ${v}`).join('\n')) : null,
    colourCard(f),
    sequenceCard(f),
    logCard(f),
    matParamsCard(f),
    h('details', { open: true }, h('summary', {}, `File metadata (${Object.keys(meta).length})`),
      h('div', { class: 'kv', style: 'margin-top:6px' }, Object.entries(meta).flatMap(([k, v]) => [h('span', { class: 'k' }, k), h('span', { class: 'v', style: 'font-size:11px' }, String(v))]))));
}

// Acquisition settings exactly as saved in the .mat (params / scanInfo / metadata); read on first open, no interpretation.
function matParamsCard(f) {
  const st = (f.matParams ||= { open: false, filter: '' });
  const load = async () => {
    st.loading = true; emit('insp');
    try { st.data = await call('mat_params', { path: f.path }, { label: 'Reading .mat parameters' }); st.error = null; }
    catch (e) { st.error = e.message; } finally { st.loading = false; emit('insp'); }
  };
  if (st.open && !st.data && !st.loading && !st.error) load();
  // Live filter: hides non-matching rows in place so typing never loses focus to a re-render.
  const applyFilter = (root) => {
    const q = st.filter.trim().toLowerCase();
    root.querySelectorAll('[data-param]').forEach((el) => { el.style.display = !q || el.dataset.param.includes(q) ? '' : 'none'; });
    root.querySelectorAll('details[data-section]').forEach((d) => { if (q) d.open = !!d.querySelector('[data-param]:not([style*="none"])'); });
  };
  const filter = h('input', { class: 'field', value: st.filter, placeholder: 'Filter (e.g. piTime, RF, duration)', 'aria-label': 'Filter .mat parameters',
    oninput: (e) => { st.filter = e.target.value; applyFilter(e.target.closest('.mat-params')); } });
  filter.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); });
  const card = h('details', { open: st.open, ontoggle: (e) => { if (e.target.open !== st.open) { st.open = e.target.open; emit('insp'); } } },
    h('summary', {}, 'Run parameters (saved in the .mat)'),
    !st.open ? null : st.loading ? h('div', { class: 'note' }, 'Reading…')
      : st.error ? h('div', { class: 'note', style: 'color:var(--bad)' }, st.error, ' ', h('button', { class: 'btn sm', onclick: () => { st.error = null; load(); } }, 'Retry'))
      : st.data ? h('div', { class: 'mat-params', style: 'display:flex;flex-direction:column;gap:6px;margin-top:6px' },
        h('div', { class: 'row' }, filter, h('button', { class: 'btn sm', title: 'Copy all parameters as tab-separated text',
          onclick: () => copyText(st.data.sections.flatMap((s) => s.rows.map(([k, v]) => `${k}\t${v}`)).join('\n'), 'Parameters copied') }, 'Copy')),
        st.data.sections.map((s) => h('details', { open: s.name !== 'Data', 'data-section': s.name }, h('summary', {}, `${s.name} (${s.rows.length})`),
          h('div', { class: 'kv', style: 'margin-top:4px' }, s.rows.flatMap(([k, v]) => {
            const key = `${k} ${v}`.toLowerCase();
            return [h('span', { class: 'k', 'data-param': key, style: 'overflow-wrap:anywhere' }, k.slice(s.name.length + 1) || k),
              h('span', { class: 'v', 'data-param': key, style: 'font-size:11px;overflow-wrap:anywhere' }, v)];
          })))),
        h('div', { class: 'note' }, 'Values as stored by the acquisition code (no unit conversion). Values that only MATLAB can read (tables and other objects) are marked as such.')) : null);
  const body = card.querySelector('.mat-params');
  if (body && st.filter) applyFilter(body);
  return card;
}

// ---- Time-trace stats tab
function statsTab(f) {
  const tt = f.tt;
  const d = f.data[f.detector];
  const lit = lightOf(f)?.spans?.length;
  ensureWindows(f);
  const selection = traceSelection(f), picked = Object.keys(sampleSelection(f)).length > 0;
  const statsKey = JSON.stringify([tt.windows, f.mode, selection]);
  if (!tt.stats || tt.statsKey !== statsKey) {
    tt.statsKey = statsKey;
    call('time_stats', { path: f.path, mode: f.mode, windows: tt.windows, proc: selection }, { quiet: true }).then((r) => { if (tt.statsKey === statsKey) { tt.stats = r; emit('insp'); } });
  }
  const wIn = (key, j) => input(tt.windows[key] ? fmt(tt.windows[key][j], 4) : '', (v) => { commit('window'); tt.windows[key] = [...(tt.windows[key] || [0, 0])]; tt.windows[key][j] = num(v) ?? 0; emit(); }, { numeric: true, style: 'width:70px' });
  const dt = d?.time?.dt || {};
  const st = tt.stats || {}, hasOff = f.info.detectors.some((det) => st[det]?.off);
  const share = (v) => (v != null ? `${(100 * v).toFixed(1)} %` : '–');
  const change = (v) => (v >= 10 ? `×${fmt(1 + v, 3)}` : `${v > 0 ? '+' : ''}${share(v)}`); // over ten times reads better as a factor: ×111, not 10980.0 %
  const statRow = (name, value, hint = '') => h('tr', { title: hint }, h('td', { class: 'txt' }, name), f.info.detectors.map((det) => h('td', {}, value(st[det] || {}) ?? '–')));
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    h('div', { class: 'g2' }, h('div', { class: 'f' }, h('span', { class: 'lbl' }, 'Window A (s)'), h('div', { class: 'row' }, wIn('a', 0), '–', wIn('a', 1))),
      h('div', { class: 'f' }, h('span', { class: 'lbl' }, 'Window B (s)'), h('div', { class: 'row' }, wIn('b', 0), '–', wIn('b', 1)))),
    h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { if (f.xrange) { commit('window'); tt.windows.a = [...f.xrange].map((v) => v * (tt.unit === 'min' ? 60 : 1)); emit(); } else toast('Zoom the plot to the range you want first.'); } }, 'A = current view'),
      h('button', { class: 'btn sm', onclick: () => { if (f.xrange) { commit('window'); tt.windows.b = [...f.xrange].map((v) => v * (tt.unit === 'min' ? 60 : 1)); emit(); } else toast('Zoom the plot to the range you want first.'); } }, 'B = current view')),
    h('div', { class: 'card pad' }, h('table', { class: 'tbl' }, h('tr', {}, h('th', {}, ''), f.info.detectors.map((det) => h('th', {}, detLabel(f, det)))),
      statRow('Mean', (r) => fmtCounts(r.mean)), statRow('SD', (r) => fmtCounts(r.sd)), statRow('CV', (r) => share(r.cv), 'SD divided by the mean'),
      statRow('Mean in A', (r) => fmtCounts(r.a_mean)), statRow('Mean in B', (r) => fmtCounts(r.b_mean)), statRow('A→B', (r) => change(r.change)),
      hasOff ? statRow('488 off', (r) => (r.off?.moved ? `${fmtCounts(r.off.start.mean)} → ${fmtCounts(r.off.end.mean)}` : fmtCounts(r.off?.mean)), 'Mean with the 488 off, measured in this trace. Two values: the level before the light and the level after it clearly differ, so each is subtracted from its own end of the trace.') : null,
      hasOff ? statRow('A→B above 488 off', (r) => change(r.net_change), 'The same change after subtracting the level with the 488 off') : null),
    h('div', { class: 'note', style: 'margin-top:6px' }, picked ? 'Without the samples you excluded or left out of the data range. A→B compares window means.' : selection.lit_only ? 'Only while the 488 was on. A→B compares window means.' : 'Whole trace; A→B compares window means.',
      ['a', 'b'].filter((k) => Object.values(st).some((r) => r?.[`${k}_n`] === 0)).map((k) => ` Window ${k.toUpperCase()} holds no samples${picked ? ' of this selection' : ''}.`)),
    h('button', { class: 'btn sm', style: 'margin-top:6px', onclick: () => copyText([`Detector\tMean\tSD\tCV\tA mean\tB mean\tA→B${hasOff ? '\t488 off\tA→B net' : ''}`].concat(f.info.detectors.map((det) => { const r = st[det] || {}; return [detLabel(f, det), r.mean, r.sd, r.cv, r.a_mean, r.b_mean, r.change, ...(hasOff ? [r.off?.mean, r.net_change] : [])].join('\t'); })).join('\n'), 'Stats copied') }, 'Copy table')),
    lit ? check('Leave out what was measured with the 488 off', f.fitSpec.lit_only !== false, (v) => { commit('488 samples'); f.fitSpec.lit_only = v; emit(); }) : null,
    sec('steps', segmentsCard(f, st, detLabel, fmtCounts)),
    sec('steps', h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:6px' }, h('span', { style: 'font-weight:600' }, 'Sampling'),
      h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Median Δt'), h('span', { class: 'v' }, `${fmt(dt.median, 4)} s`), h('span', { class: 'k' }, '5–95 % Δt'), h('span', { class: 'v' }, `${fmt(dt.p5, 4)}–${fmt(dt.p95, 4)} s`),
        h('span', { class: 'k' }, 'Longest gap'), h('span', { class: 'v' }, `${fmt(dt.max, 4)} s`), h('span', { class: 'k' }, 'Retries'), h('span', { class: 'v' }, String(d?.time?.retries?.length || 0))),
      h('div', { class: 'note' }, f.info.irregular ? 'FFT is off because sampling is uneven. The Lomb–Scargle periodogram handles uneven spacing.' : 'Sampling is regular.'),
      h('button', { class: 'btn', onclick: () => showPeriodogram(f) }, 'Show periodogram'))),
    field('Time unit', seg([['s', 'Seconds'], ['min', 'Minutes']], tt.unit, (v) => { tt.unit = v; f.xrange = null; emit(); })));
}

// What repeats in the trace, in words and numbers.
export function periodicFindings(f, results) {
  const period = (s) => (s < 1 ? `${fmt(s * 1000, 4)} ms` : s < 600 ? `${fmt(s, 4)} s` : `${fmt(s / 60, 4)} min`);
  const rows = results.flatMap(([det, r]) => (r.tones || []).map((t) => [det, t]));
  const unjudged = results.some(([, r]) => r.judged === false);
  const dark = Math.max(0, ...results.map(([, r]) => r.trimmed || 0));
  return h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
    rows.length ? h('table', { class: 'tbl' }, h('tr', {}, ['Detector', 'Repeats every', 'Frequency', 'Amplitude', 'Chance'].map((t) => h('th', {}, t))),
      rows.map(([det, t]) => h('tr', {}, h('td', { class: 'txt' }, detLabel(f, det)), h('td', {}, period(t.period_s)), h('td', {}, `${fmt(t.freq_hz, 5)} Hz`),
        h('td', {}, t.relative == null ? fmt(t.amplitude, 3) : `± ${fmt(100 * t.relative, 3)} %`), h('td', {}, t.false_alarm < 1e-4 ? '< 0.01 %' : `${fmt(100 * t.false_alarm, 2)} %`))))
      : h('div', {}, unjudged ? 'Too few samples to judge what repeats (at least 50 are needed).' : 'Nothing repeats beyond what noise and drift explain.'),
    h('div', { class: 'note' }, `Power is the share of the variance at each frequency. Peaks are judged against the noise around them, so drift does not count, and must complete at least 5 cycles and be there in both halves of the trace. Anything faster than half the sampling rate (${fmt(results[0]?.[1]?.nyquist_hz, 3)} Hz) shows up at a false, lower frequency.${dark ? ` ${dark} dark sample${dark > 1 ? 's' : ''} at the ends left out.` : ''}`));
}

// Log axis from just below the typical noise to just above the highest curve; single deep nulls do not stretch it.
export function powerRange(traces) {
  const all = traces.flatMap((t) => t.y).filter((v) => v > 0).sort((a, b) => a - b);
  if (!all.length) return [-4, 0];
  return [Math.log10(all[Math.floor(all.length * 0.03)]) - 0.3, Math.min(0, Math.log10(all[all.length - 1])) + 0.15];
}

async function showPeriodogram(f) {
  const { modal } = await import('./util.js');
  const div = h('div', { style: 'height:360px' });
  const found = h('div');
  const m = modal(h('div', { style: 'padding:14px;display:flex;flex-direction:column;gap:8px' }, h('div', { style: 'font-weight:600' }, `Lomb–Scargle periodogram · ${f.info.name}`), div, found));
  m.box.style.width = 'min(900px,94vw)';
  const data = [], results = [];
  for (const [i, det] of f.info.detectors.entries()) {
    const r = await call('periodogram', { path: f.path, detector: det, mode: f.mode, proc: traceSelection(f) }, { label: 'Periodogram' });
    results.push([det, r]);
    const color = ['#1F5FBF', '#0E8A7E'][i];
    data.push({ type: 'scatter', mode: 'lines', x: r.freq_hz, y: r.power, name: detLabel(f, det), line: { width: 1.2, color } });
    if (r.threshold) data.push({ type: 'scatter', mode: 'lines', x: r.freq_hz, y: r.threshold, name: '1 % chance level', line: { width: 1, dash: 'dot', color }, hoverinfo: 'skip' });
  }
  mount(found, periodicFindings(f, results));
  Plotly.newPlot(div, data, { margin: { l: 60, r: 10, t: 10, b: 50 }, xaxis: { title: { text: 'Frequency [Hz]' }, exponentformat: 'power', type: 'log', showline: true, mirror: true, ticks: 'outside' }, yaxis: { title: { text: 'Share of variance' }, type: 'log', range: powerRange(data), exponentformat: 'power', showline: true, mirror: true, ticks: 'outside' }, font: { family: 'Arial', size: 12 } }, { displayModeBar: false, responsive: true });
}

// ---- 2D: Map tab
function mapTab(f) {
  const M = f.map;
  const set = (patch) => { Object.assign(M, patch); emit(); };
  const bound = (ax, i) => (v) => { if (!setViewBound(f, ax, i, num(v))) toast('Min must be below max.', 'err'); emit(); };
  const m = f.data[f.detector]?.map;
  // The view bounds are those of the drawn axes, which may be swapped.
  const names = [m?.x_label, m?.y_label].map((l, i) => friendlyAxis(l || '').replace(/^Stage |\s*\[.*$/g, '') || ['X', 'Y'][i]), shownAxis = M.swap ? [names[1], names[0]] : names;
  const sources = [['value', `${MODE_LABEL[f.mode]} (observable)`], ...(m?.z?.signal ? [['signal', 'Signal counts']] : []), ...(m?.z?.reference ? [['reference', 'Reference counts']] : [])];
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    h('div', { class: 'g2' }, field('Colormap', select(['viridis', 'parula', 'cividis', 'magma', 'inferno', 'plasma', 'turbo', 'coolwarm', 'RdBu', 'gray'], M.cmap, (v) => { set({ cmap: v }); call('settings_set', { patch: { colormap: v } }, { quiet: true }); })),
      field('Color scale', seg([[false, 'Linear'], [true, 'Log']], M.log, (v) => set({ log: v })))),
    check('Reverse colormap', M.reverse, (v) => set({ reverse: v })),
    field('Map shows', select(sources, M.source || 'value', (v) => set({ source: v }))),
    field('Color limits', seg([['auto', 'Full range'], ['robust', 'Percentiles'], ['manual', 'Manual']], M.limits, (v) => set({ limits: v }))),
    M.limits === 'manual' ? h('div', { class: 'card pad', style: 'display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,1fr);gap:6px 8px;align-items:center' },
      h('span'), h('span', { class: 'lbl' }, 'Min'), h('span', { class: 'lbl' }, 'Max'),
      (M.scale === 'shared' ? ['shared'] : f.info.detectors).flatMap((det) => [h('span', {}, det === 'shared' ? 'All' : detLabel(f, det)),
        input(M.manual[det]?.[0] ?? '', (v) => { M.manual[det] = [num(v), M.manual[det]?.[1] ?? null]; emit(); }, { numeric: true }), input(M.manual[det]?.[1] ?? '', (v) => { M.manual[det] = [M.manual[det]?.[0] ?? null, num(v)]; emit(); }, { numeric: true })])) : null,
    h('div', { class: 'f' }, h('span', { class: 'lbl' }, 'View bounds'),
      h('div', { style: 'display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,1fr);gap:6px 8px;align-items:center' },
        h('span', { class: 'muted' }, shownAxis[0]), input(M.bounds?.x?.[0] ?? '', bound('x', 0), { numeric: true, placeholder: 'auto' }), input(M.bounds?.x?.[1] ?? '', bound('x', 1), { numeric: true, placeholder: 'auto' }),
        h('span', { class: 'muted' }, shownAxis[1]), input(M.bounds?.y?.[0] ?? '', bound('y', 0), { numeric: true, placeholder: 'auto' }), input(M.bounds?.y?.[1] ?? '', bound('y', 1), { numeric: true, placeholder: 'auto' }))),
    M.limits === 'robust' ? h('div', { class: 'g2' }, field('From percentile', input(M.plo, (v) => set({ plo: num(v) ?? 1 }), { numeric: true })), field('To percentile', input(M.phi, (v) => set({ phi: num(v) ?? 99.5 }), { numeric: true }))) : null,
    mapPanels(f).filter((p) => p.kind === 'map').length > 1 ? h('div', { class: 'g2' }, field('Colour limits of the maps', seg([['independent', 'Own'], ['shared', 'Shared']], M.scale, (v) => set({ scale: v }))),
      field('Arrange', seg([['auto', 'Auto', 'Whichever draws the maps larger'], ['row', 'Beside'], ['column', 'Stacked']], M.arrange || 'auto', (v) => set({ arrange: v })))) : null,
    field('Pixels', seg([['physical', 'Physical size'], ['square', 'Square']], M.geometry, (v) => { set({ geometry: v }); call('settings_set', { patch: { pixel_geometry: v } }, { quiet: true }); })),
    h('button', { class: 'btn', title: 'Which axis runs across', onclick: () => { commit('swap axes'); M.swap = !M.swap; M.bounds = null; f.style = swapStyle(f.style); M.cursorAuto = null; M.cursor = M.cursor ? [M.cursor[1], M.cursor[0]] : null; if (M.line) M.line = M.line.map((q) => [q[1], q[0]]); if (overlayCache[f.path]) ensureOverlay(f).then(emit); emit(); } }, `Swap ${swapLabel(f)}`),
    h('div', { class: 'note' }, 'Maps are never stretched: physical keeps equal data units on both axes; square keeps every pixel square. Swapping axes keeps the geometry.'),
    sec('cuts', h('div', { class: 'g2' }, field('Linecut', select([['none', 'None'], ['h', 'Horizontal'], ['v', 'Vertical'], ['cross', 'Both'], ['line', 'Line (two clicks)']], M.linecut, (v) => setCut(f, v)))),
      field('Drawn', seg([['beside', 'On the map'], ['plot', 'Own plot']], M.cutStyle || 'beside', (v) => set({ cutStyle: v }))),
      field('Linecut source', select(sources, M.cutSource || M.source || 'value', (v) => set({ cutSource: v })))),
    check('Link zoom across maps', M.link !== false, (v) => set({ link: v })),
    sec('cuts', check('Normalize linecuts per detector', M.cutNorm !== false, (v) => set({ cutNorm: v })), h('div', { class: 'row wrap' }, ...cutAtButtons(f)), h('div', { class: 'note' }, 'Drag a cut on the map to move it. The curves stay beside the map.')),
    h('button', { class: 'btn block', onclick: () => { S.editor.open = true; emit(); } }, 'Titles, axes, scale bar, marks'));
}

// ---- 2D: Spots tab
function spotsTab(f) {
  const o = f.spotOpts;
  const M = f.map;
  const set = (patch) => { Object.assign(o, patch); emit('insp'); };
  const run = async () => {
    commit('spot detection');
    const dets = o.scope === 'both' ? f.info.detectors : [f.detector];
    for (const det of dets) f.spots[det] = await call('spots', { path: f.path, detector: det, mode: f.mode, opts: o }, { label: `Detecting spots · ${detLabel(f, det)}` });
    f.spotRemoved = {}; f.spotSel = [];
    toast(dets.map((det) => `${detLabel(f, det)}: ${f.spots[det].spots.length} spot(s)`).join(' · '), 'ok');
    emit();
  };
  const ax = mapAxes(f.data[f.detector]?.map);
  const rows = f.info.detectors.flatMap((det) => visibleSpots(f, det).map((s) => reportedSpot(ax, s, det)));
  const removedAny = Object.values(f.spotRemoved).some((a) => a.length);
  const toggle = (key, e, r) => {
    const multi = e.ctrlKey || e.shiftKey || e.metaKey;
    const sel = new Set(multi ? f.spotSel : []); sel.has(key) ? sel.delete(key) : sel.add(key); f.spotSel = [...sel];
    if (!multi && sel.has(key) && r) centerOnSpot(f, r);
    emit();
  };
  const sortBy = (col) => { const s0 = f.spotSort; f.spotSort = s0 && s0.col === col ? { col, dir: -s0.dir } : { col, dir: 1 }; emit('insp'); };
  const SORT = { det: (r) => `${r.det}:${String(r.spot_id).padStart(6, '0')}`, x: (r) => r.at[0], y: (r) => r.at[1], fwhm: (r) => r.fwhm_major, snr: (r) => r.snr, r2: (r) => r.r_squared };
  if (f.spotSort && SORT[f.spotSort.col]) { const g = SORT[f.spotSort.col], dr = f.spotSort.dir; rows.sort((a, b) => { const A = g(a), B = g(b); return (A < B ? -1 : A > B ? 1 : 0) * dr; }); }
  const th = (col, label) => h('th', { style: 'cursor:pointer;user-select:none', title: 'Click to sort', onclick: () => sortBy(col) }, label, f.spotSort?.col === col ? (f.spotSort.dir > 0 ? ' ▲' : ' ▼') : '');
  const [ux, uy] = ax.units, [nx, ny] = ax.names, one = ux === uy ? ux : '', at = (v, e) => (e ? displayValue(v, e, '').text : fmt(v, 6));
  // Positions to the digit their error reaches; the tooltip has the error itself.
  const pos = (v, e) => (e ? v.toFixed(Math.min(6, Math.max(0, -Math.floor(Math.log10(e))))) : fmt(v, 6));
  const SOURCES = { signal: 'signal', reference: 'reference', difference: 'reference − signal', value: MODE_LABEL[f.mode] || f.mode };
  const done = f.info.detectors.filter((det) => f.spots[det]), maps = done.map((det) => f.spots[det].map).filter(Boolean);
  const facts = done.length && maps.length ? [
    maps.every((m) => m === maps[0]) ? `Fitted on the ${SOURCES[maps[0]]} map.` : `Fitted on ${done.map((det) => `${detLabel(f, det)}: ${SOURCES[f.spots[det].map]}`).join(', ')}. Amplitudes of different maps cannot be compared.`,
    ...done.filter((det) => f.spots[det].skipped).map((det) => `${detLabel(f, det)}: ${f.spots[det].skipped} weaker spot${f.spots[det].skipped === 1 ? '' : 's'} above the threshold left out by Max spots (${f.spotOpts.max_spots || 12}).`)] : [];
  if (rows.some((r) => r.warning)) facts.push('Amber R²: hover the row to see what to check.');
  const cmpSel = f.spotSel.map((k) => { const [det, id] = k.split(':'); return rows.find((r) => r.det === det && String(r.spot_id) === id); }).filter(Boolean);
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    h('div', { class: 'row wrap' }, h('button', { class: 'btn primary', onclick: run }, 'Detect and fit'), f.info.detectors.length > 1 ? seg([['both', 'Both detectors'], ['active', 'Active']], o.scope, (v) => set({ scope: v })) : null),
    h('div', { class: 'g2' }, field('Analyze', select([['auto', 'Auto fluorescence'], ['value', 'Current observable'], ['signal', 'Signal'], ['reference', 'Reference'], ['difference', 'Difference']], o.source, (v) => set({ source: v }))),
      field('Polarity', select(['Auto', 'Bright', 'Dark', 'Bright and dark'], o.polarity, (v) => set({ polarity: v })))),
    h('div', { class: 'g3' }, field('Max spots', input(o.max_spots ?? '', (v) => set({ max_spots: num(v) }), { numeric: true, placeholder: '12', title: 'Per detector, brightest first' })), field('Threshold (σ)', input(o.threshold, (v) => set({ threshold: num(v) || 3 }), { numeric: true })), field('Min pixels', input(o.min_pixels, (v) => set({ min_pixels: num(v) || 4 }), { numeric: true })), field('Background', input(o.bg_window || 'auto', (v) => set({ bg_window: num(v) || 0 }), { numeric: true }))),
    h('div', { class: 'row wrap' }, check('Fitted shapes', M.showShapes, (v) => { M.showShapes = v; emit(); }), check('Centers', M.showCenters, (v) => { M.showCenters = v; emit(); }), check('Numbers', M.showNumbers, (v) => { M.showNumbers = v; emit(); })),
    h('div', { class: 'card pad' },
      h('div', { class: 'row' }, h('span', { style: 'font-weight:600' }, `${rows.length} spot${rows.length === 1 ? '' : 's'}`), h('span', { class: 'sp' }),
        h('button', { class: 'btn sm', disabled: !M.bounds, title: 'Reset the map view to the full map', onclick: () => { M.bounds = null; emit(); } }, 'Show all'),
        h('button', { class: 'btn sm', disabled: !rows.length, onclick: () => copyText(spotTable(f, rows), 'Spot table copied (tab-separated)') }, 'Copy table')),
      rows.length ? h('table', { class: 'tbl', style: 'margin-top:6px' }, h('tr', {}, th('det', 'Det.'), th('x', ux ? `${nx} [${ux}]` : nx), th('y', uy ? `${ny} [${uy}]` : ny), th('fwhm', one ? `FWHM [${one}]` : 'FWHM'), th('snr', 'SNR'), th('r2', 'R²')),
        rows.map((r) => { const key = `${r.det}:${r.spot_id}`; return h('tr', { class: `click ${f.spotSel.includes(key) ? 'sel' : ''}`, title: `${r.warning ? `⚠ ${r.warning}\n` : ''}${nx} ${at(r.at[0], r.err[0])}, ${ny} ${at(r.at[1], r.err[1])} (1σ from the fit)\ncontrast ${fmt(r.contrast_percent, 3)} % · axis ratio ${fmt(r.axis_ratio, 3)} · long axis ${fmt(r.angle, 3)}° from ${nx} towards ${ny}`, onclick: (e) => toggle(key, e, r), onmouseenter: () => hoverSpot(f, key), onmouseleave: () => hoverSpot(f, null) },
          h('td', { class: 'txt' }, `${detLabel(f, r.det).replace('Detector ', 'D')}·${r.spot_id}`), h('td', {}, pos(r.at[0], r.err[0])), h('td', {}, pos(r.at[1], r.err[1])), h('td', {}, `${fmt(r.fwhm_major, 2)}×${fmt(r.fwhm_minor, 2)}`), h('td', {}, fmt(r.snr, 2)), h('td', { style: r.warning ? 'color:var(--warn)' : '' }, r.r_squared == null ? '–' : r.r_squared.toFixed(2))); }))
        : h('div', { class: 'note', style: 'margin-top:6px' }, Object.keys(f.spots).length ? 'No spots above the threshold.' : 'Run Detect and fit to characterize fluorescent spots (rotated elliptical Gaussians on a local background).'),
      facts.map((t) => h('div', { class: 'note', style: 'margin-top:6px' }, t)),
      h('div', { class: 'row wrap', style: 'margin-top:8px' },
        h('button', { class: 'btn sm', disabled: !f.spotSel.length, onclick: () => { commit('remove spots'); f.spotSel.forEach((k) => { const [det, id] = k.split(':'); f.spotRemoved[det] = [...(f.spotRemoved[det] || []), Number(id)]; }); f.spotSel = []; emit(); } }, 'Remove selected'),
        h('button', { class: 'btn sm', disabled: !f.spotSel.length, onclick: () => { commit('keep spots'); for (const det of f.info.detectors) { const keep = f.spotSel.filter((k) => k.startsWith(det + ':')).map((k) => Number(k.split(':')[1])); f.spotRemoved[det] = (f.spots[det]?.spots || []).map((s) => s.spot_id).filter((id) => !keep.includes(id)); } f.spotSel = []; emit(); } }, 'Keep selected only'),
        h('button', { class: 'btn sm', disabled: !removedAny, onclick: () => { commit('restore spots'); f.spotRemoved = {}; emit(); } }, 'Restore removed'))),
    f.info.detectors.length > 1 ? spotOffsetCard(f) : null,
    f.info.detectors.length > 1 ? spotCompareCard(f, cmpSel) : null);
}

// Centre the map view on a spot. bounds are display coordinates (axes swapped when f.map.swap).
function centerOnSpot(f, r) {
  const m = f.data[r.det]?.map || f.data[f.detector]?.map;
  if (!m) return;
  const step = (a) => (a.length > 1 ? Math.abs(a[a.length - 1] - a[0]) / (a.length - 1) : 1);
  const swap = !!f.map.swap;
  const dx = swap ? m.y : m.x, dy = swap ? m.x : m.y;
  const [cx, cy] = swap ? [r.center_y, r.center_x] : [r.center_x, r.center_y];
  const half = Math.max(3 * (r.fwhm_major || 0), 4 * Math.max(step(dx), step(dy)));
  const win = (c, a) => {
    const [lo, hi] = finiteExtent(a); const pad = step(a) / 2, L = lo - pad, H = hi + pad;
    const hw = Math.min(half, (H - L) / 2);
    let a0 = c - hw, a1 = c + hw;
    if (a0 < L) { a1 += L - a0; a0 = L; }
    if (a1 > H) { a0 -= a1 - H; a1 = H; }
    return [Math.max(a0, L), Math.min(a1, H)];
  };
  f.map.bounds = { x: win(cx, dx), y: win(cy, dy) };
}

function hoverSpot(f, key) {
  if (f.spotHover === key) return;
  f.spotHover = key;
  drawPlot(f);
}

// A fitted spot with its position, errors and angle along the named axes of its map.
const reportedSpot = (ax, s, det) => ({ ...s, det, at: reportPair(ax, s.center_x, s.center_y), err: reportPair(ax, s.center_x_err, s.center_y_err), angle: reportAngle(ax, s.angle_deg) });
function spotTable(f, rows) {
  const sorted = [...rows].sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]);
  const { units: [ux, uy], names: [nx, ny] } = mapAxes(f.data[f.detector]?.map), u = (label, unit) => (unit ? `${label} (${unit})` : label), w = ux === uy ? ux : '';
  return [['Spot', 'Detector', u(nx, ux), u(`${nx} error`, ux), u(ny, uy), u(`${ny} error`, uy), u('FWHM major', w), u('FWHM minor', w), `Angle from ${nx} (°)`, 'SNR', 'R²', 'Map', 'Note'].join('\t'),
    ...sorted.map((r) => [r.spot_id, detLabel(f, r.det), fmt(r.at[0], 7), r.err[0] == null ? '' : fmt(r.err[0], 2), fmt(r.at[1], 7), r.err[1] == null ? '' : fmt(r.err[1], 2), fmt(r.fwhm_major, 3), fmt(r.fwhm_minor, 3), fmt(r.angle, 3), fmt(r.snr, 3), fmt(r.r_squared, 3), f.spots[r.det]?.map || '', r.warning || ''].join('\t'))].join('\n');
}

// One shift between the detectors from every spot both of them see.
function spotOffsetCard(f) {
  const [d1, d2] = f.info.detectors, lists = [d1, d2].map((d) => visibleSpots(f, d));
  if (lists.some((l) => l.length < 2)) return null;
  const key = JSON.stringify(lists.map((l) => l.map((s) => [s.center_x, s.center_y])));
  if (f.spotShiftKey !== key) {
    f.spotShiftKey = key; f.spotShift = undefined;
    call('spot_offset', { first: lists[0], second: lists[1] }, { quiet: true }).then((r) => { if (f.spotShiftKey === key) { f.spotShift = r; emit('insp'); } });
  }
  const r = f.spotShift, ax = mapAxes(f.data[f.detector]?.map), [ux, uy] = ax.units, [nx, ny] = ax.names;
  const card = h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:8px' },
    h('span', { style: 'font-weight:600' }, `Offset of ${detLabel(f, d2)} from ${detLabel(f, d1)}`));
  if (r === undefined) { card.append(h('span', { class: 'spinner' })); return card; }
  if (!r) { card.append(h('div', { class: 'note' }, 'Not enough matching spots. At least two spots that both detectors see completely are needed.')); return card; }
  const warn = (t) => h('div', { class: 'note', style: 'color:var(--warn)' }, t), n = r.pairs.length;
  const d = reportPair(ax, r.dx, r.dy), de = reportPair(ax, r.dx_err, r.dy_err);
  const v = (x, e, u) => displayValue(e == null ? Number(x.toPrecision(2)) : x, e, u).withUnit;
  card.append(h('div', { class: 'kv' }, h('span', { class: 'k' }, `Δ${nx}`), h('span', { class: 'v' }, v(d[0], de[0], ux)), h('span', { class: 'k' }, `Δ${ny}`), h('span', { class: 'v' }, v(d[1], de[1], uy)),
    h('span', { class: 'k' }, 'Spots matched'), h('span', { class: 'v', title: r.pairs.map(([a, b]) => `${a} ↔ ${b}`).join('\n') }, `${n} of ${r.usable[0]} and ${r.usable[1]}`)));
  if (n < 3) card.append(warn('Only two spots matched, so a chance match is possible. Check them on the map.'));
  if (r.rival >= n) card.append(warn(`Another offset matches ${r.rival} spots just as well. Treat this one as a guess.`));
  if (r.change) {
    const c = r.change, k = (c.along === 'x') !== ax.flip ? 0 : 1, side = ax.names[k], u = ax.units[k], from = reportPair(ax, ...c.from), to = reportPair(ax, ...c.to);
    card.append(warn(`The offset is not the same everywhere: along ${side}, from ${fmt(c.range[0], 5)} to ${fmt(c.range[1], 5)} ${u}, Δ${nx} goes from ${v(from[0], null, ux)} to ${v(to[0], null, ux)} and Δ${ny} from ${v(from[1], null, uy)} to ${v(to[1], null, uy)} (chance ${fmt(100 * c.p, 2)} % if it were constant). Drift during the scan or a tilt between the two images would do this.`));
  }
  card.append(h('div', { class: 'note' }, 'Error-weighted mean over the matched spots, second detector minus first. The ± includes how much the spots disagree. Spots cut by the map edge are left out.'));
  return card;
}

function spotCompareCard(f, sel) {
  const pair = sel.length === 2 && sel[0].det !== sel[1].det ? sel : null;
  const auto = !pair && f.info.detectors.every((d) => visibleSpots(f, d).length === 1) ? f.info.detectors.map((d) => ({ ...visibleSpots(f, d)[0], det: d })) : null;
  const use = pair || auto;
  const card = h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:8px' }, h('span', { style: 'font-weight:600' }, `${detLabel(f, f.info.detectors[0])} vs ${detLabel(f, f.info.detectors[1])}`));
  if (!use) { card.append(h('div', { class: 'note' }, 'Select one spot from each detector (Ctrl-click rows) to compare them.')); return card; }
  const key = use.map((s) => `${s.det}:${s.spot_id}`).join('|');
  if (f.spotCmpKey !== key) {
    f.spotCmpKey = key; f.spotCmp = null;
    call('compare_spots', { a: { ...use[0], path: f.path, detector: use[0].det, source: f.spotOpts.source }, b: { ...use[1], path: f.path, detector: use[1].det, source: f.spotOpts.source }, mode: f.mode }, { quiet: true })
      .then((r) => { f.spotCmp = r; emit('insp'); });
  }
  const c = f.spotCmp, ax = mapAxes(f.data[f.detector]?.map), unit = ax.units[0] === ax.units[1] ? ax.units[0] : '';
  const off = (v, e) => displayValue(v, e ?? null, unit).withUnit;
  if (!c) { card.append(h('span', { class: 'spinner' })); return card; }
  const d = reportPair(ax, c.dx, c.dy), de = reportPair(ax, c.dx_err, c.dy_err);
  card.append(h('div', { class: 'kv' },
    h('span', { class: 'k' }, `Center offset Δ${ax.names[0]}`), h('span', { class: 'v' }, off(d[0], de[0])), h('span', { class: 'k' }, `Center offset Δ${ax.names[1]}`), h('span', { class: 'v' }, off(d[1], de[1])),
    h('span', { class: 'k' }, '|Δ|'), h('span', { class: 'v', title: 'Pixels: Δx and Δy each divided by that axis\'s own pixel spacing' }, `${off(c.distance, c.distance_err)}${c.distance_px ? ` (≈ ${fmt(c.distance_px, 2)} px)` : ''}`),
    h('span', { class: 'k' }, 'FWHM ratio (major, minor)'), h('span', { class: 'v' }, `${fmt(c.fwhm_major_ratio, 3)}, ${fmt(c.fwhm_minor_ratio, 3)}`),
    h('span', { class: 'k' }, 'Angle difference'), h('span', { class: 'v' }, `${fmt(ax.flip ? -c.angle_diff : c.angle_diff, 3)}°`), h('span', { class: 'k' }, 'Amplitude ratio'), h('span', { class: 'v' }, fmt(c.amplitude_ratio, 3)),
    h('span', { class: 'k' }, 'Local profile correlation'), h('span', { class: 'v', title: c.profile_correlation_note || '' }, c.profile_correlation_note ? 'n/a' : fmt(c.profile_correlation, 3))),
  h('div', { class: 'note' }, `Offsets of the fitted centres, second minus first. The ± is 1σ from the two fits; it leaves out stage drift and any real difference in spot shape. ${auto ? 'Using the only spot on each detector.' : ''}`));
  return card;
}

// ---- 2D: Compare tab (RGB overlays)
function mapCompareTab(f) {
  const M = f.map;
  const candidates = [];
  if (f.info.detectors.length > 1) f.info.detectors.filter((d) => d !== f.detector).forEach((d) => candidates.push({ path: f.path, detector: d, label: `${detLabel(f, d)} (this file)` }));
  Object.values(S.files).filter((o) => o.path !== f.path && o.info.dim === 'scan2d').forEach((o) => o.info.detectors.forEach((d) => candidates.push({ path: o.path, detector: d, label: `${o.info.name} · ${detLabel(o, d)}`, axes: o.info.axes })));
  const cur = M.compareWith ? `${M.compareWith.path}|${M.compareWith.detector}` : (candidates[0] ? `${candidates[0].path}|${candidates[0].detector}` : '');
  const update = async (patch) => { Object.assign(M, patch); await ensureOverlay(f); if (!M.layout.includes('overlay')) { M.prevLayout = M.layout; M.layout = 'maps+overlay'; } emit(); };
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    field('Compare with', select(candidates.map((c) => [`${c.path}|${c.detector}`, c.label]), cur, (v) => { const [p, d] = v.split('|'); update({ compareWith: { path: p, detector: d } }); })),
    h('div', { class: 'note' }, 'Lists maps from loaded files. They must cover the same plane (XY, XZ, YZ), including opposite stored axis order. Add more files from the Library.'),
    field('Palette', seg(['Pink / teal', 'Green / magenta', 'Red / cyan'], M.palette, (v) => update({ palette: v }))),
    field('Normalization', seg([['independent', 'Independent'], ['shared', 'Shared']], M.overlayScale, (v) => update({ overlayScale: v }))),
    field('Background removed (percentile)', input(M.background, (v) => update({ background: Math.min(100, Math.max(0, num(v) ?? 10)) }), { numeric: true })),
    h('div', { class: 'note' }, 'Different grids are combined on native pixel edges by copying each measured cell. No interpolation or extrapolation; uncovered area stays transparent.'),
    h('div', { class: 'row wrap' }, h('button', { class: 'btn primary', onclick: () => update({}) }, 'Show overlay'),
      h('button', { class: 'btn', disabled: !M.prevLayout, onclick: () => { M.layout = M.prevLayout || 'side'; M.prevLayout = null; emit(); } }, 'Restore previous view')));
}
