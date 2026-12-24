// Main Analyze comparison controls; presentation belongs to the primary plot, not the source files.
import { modelName } from './modelinfo.js';
import { S, emit, commit, comparable, detLabel, syncOverlay, removeOverlay, currentResult, plotFile, byAcquisition } from './state.js';
import { h, field, input, select, check, clone, toast, fmt } from './util.js';
import { SERIES_SCALES, paletteColors, cycleColor, rampColor, baseStyle, resultLines, openRange } from './plotstyle.js';
import { displayValue, unitOptions, unitScale, parameterUnit } from './unitdisplay.js';
import { openOverlayPicker } from './overlaypicker.js';
import { copyText } from './export.js';

export const fileKeys = (f, path) => path === f.path ? ['data', 'fit'] : [`ov:${path}`, `ovfit:${path}`];
export const seriesDetector = (f, o) => o.info.detectors.includes(f.detector) ? f.detector : o.detector;
// Default order is chronological (oldest first); a manual order (drag, ↑/↓, newest first) is kept in style.fileOrder,
// and files added later go to the end of a manual order, oldest first among themselves.
export function comparisonFiles(f) {
  const paths = byAcquisition([f.path, ...S.overlays.filter((p) => p !== f.path && S.files[p] && comparable(S.files[p].info, f.info))]);
  const order = f.style.fileOrder || [], fallback = new Map(paths.map((p, i) => [p, i]));
  return paths.sort((a, b) => (order.includes(a) ? order.indexOf(a) : order.length + fallback.get(a)) - (order.includes(b) ? order.indexOf(b) : order.length + fallback.get(b))).map((p) => p === f.path ? f : S.files[p]);
}
export function filePresentation(f, o) {
  const st = baseStyle(f.style), primary = o.path === f.path;
  const slot = primary ? 0 : (S.overlaySlots[o.path] ?? (S.overlaySlots[o.path] = Object.keys(S.overlaySlots).length));
  const pal = paletteColors(st.palette), scale = SERIES_SCALES[st.palette];
  const colors = st.palette === 'lab' ? ['#1BAF7A', pal[1], ...pal.slice(3)] : pal.slice(1);
  const [dk, fk] = fileKeys(f, o.path), ds = st.series[dk] || {}, fs = st.series[fk] || {};
  const cfg = st.comparison?.[o.path] || {};
  // Ordered scales colour by position in the legend order, so reordering files re-sorts the gradient.
  const order = scale ? comparisonFiles(f).map((x) => x.path) : null;
  const color = scale ? rampColor(scale, order.indexOf(o.path) / Math.max(1, order.length - 1)) : primary ? pal[0] : cycleColor(colors, slot);
  // Display layers (SEM, smoothed, iterations) follow the main plot's chips unless this file is set to its own.
  // Sessions saved before this switch existed with a per-file uncertainty keep it as their own setting.
  const display = primary ? 'follow' : cfg.display || (cfg.err !== undefined ? 'own' : 'follow');
  const layers = display === 'own' ? { err: cfg.err || 'none', smooth: !!cfg.smooth, iter: !!cfg.iter }
    : { err: f.layers.band ? (f.errorMode === 'bars' ? 'bars' : 'band') : 'none', smooth: !!f.layers.smooth, iter: !!f.layers.iter };
  return { label: o.info.name.replace(/\.mat$/i, ''), color,
    marker: primary ? 'circle' : ['diamond', 'square', 'triangle-up', 'cross', 'x', 'triangle-down'][slot % 6],
    mode: f.styleMode === 'pts' ? 'markers' : f.styleMode === 'line' ? 'lines' : 'lines+markers',
    dash: primary || scale ? 'solid' : ['solid', 'dot', 'dashdot', 'longdash'][Math.floor(slot / colors.length) % 4], fitDash: 'dash',
    ...cfg, data: (primary ? f.layers.data : true) && ds.visible !== false, fit: (primary ? f.layers.fit : f.display?.overlayFits !== false) && fs.visible !== false,
    legend: ds.legend !== false, result: cfg.result !== false, precision: cfg.precision || 2, units: cfg.units || 'auto',
    display, ...layers,
  };
}
// Alt-click on a layer chip: compared files that follow the main plot keep what they show now, so only the main file changes.
export function freezeFollowers(f) {
  f.style.comparison ||= {};
  for (const o of comparisonFiles(f)) {
    if (o === f) continue;
    const cfg = filePresentation(f, o);
    if (cfg.display === 'follow') f.style.comparison[o.path] = { ...(f.style.comparison[o.path] || {}), display: 'own', err: cfg.err, smooth: cfg.smooth, iter: cfg.iter };
  }
}
const PROC_SHARED = ['bin', 'smooth', 'roi_min', 'roi_max', 'steps'];
export const procDiffers = (f, o) => PROC_SHARED.some((k) => JSON.stringify(f.proc?.[k] ?? null) !== JSON.stringify(o.proc?.[k] ?? null));
// Default legend parameters: the headline result, the stretch exponent n when the model fitted one, then R².
export const defaultLegendKeys = (lines, o) => [...lines.filter((l) => !l.defaultOff && l.key !== 'r2').slice(0, o.info.type === 'ODMR' ? 2 : 1),
  ...lines.filter((l) => l.key === 'stretch_n' || l.key === 'r2')].map((l) => l.key);
export function legendLabel(f, o) {
  const cfg = filePresentation(f, o), fit = currentResult(o,seriesDetector(f,o));
  const lines = resultLines(fit, o.info);
  const keys = cfg.params ?? defaultLegendKeys(lines, o);
  // One file with its results box on the plot: the legend names the file and does not repeat the numbers,
  // unless this entry's legend content was set by hand.
  const own = f.style?.comparison?.[o.path] || {};
  const boxShown = o === f && f.layers?.results && own.result === undefined && !own.params && !own.template && comparisonFiles(f).length < 2;
  const failedTrace = o.info.type === 'TimeTrace' && fit?.status === 'FAIL' && !cfg.params; // most traces are no exponential
  const results = failedTrace ? '' : cfg.result && !boxShown && fit?.nothing_found && !cfg.params ? `no ${fit.nothing_found} found` : cfg.result && !boxShown ? keys.map((k) => lines.find((l) => l.key === k)).filter(Boolean).map((l) => l.key === 'r2' ? `R² = ${fmt(l.value, 4)}` : ((cfg.format || 'pm') === 'pm' && openRange(l, cfg.units)) || `${l.label} = ${displayValue(l.value, l.err, l.unit, cfg).withUnit}`).join('; ') : '';
  const target = fit?.provenance?.fit_target === 'smoothed' ? ` [SMOOTHED ${fit.provenance.smoothing_window} pt]` : '';
  return (cfg.template || '{label}{results}').replaceAll('{label}', cfg.label).replaceAll('{results}', results ? ` — ${results}` : '').replaceAll('{model}', fit?.model || '').replaceAll('{detector}', detLabel(o, seriesDetector(f, o))) + target;
}
export function updateFilePresentation(f, o, patch) {
  commit('series presentation');
  f.style.comparison = f.style.comparison || {};
  f.style.comparison[o.path] = { ...(f.style.comparison[o.path] || {}), ...patch };
  f.style.series ||= {};
  const [dk, fk] = fileKeys(f, o.path);
  if (patch.label !== undefined || patch.template !== undefined || patch.params !== undefined || patch.result !== undefined || patch.units !== undefined || patch.precision !== undefined) {
    for (const key of [dk, fk]) if (f.style.series[key]) delete f.style.series[key].name;
  }
  for (const key of [dk, fk]) {
    if (patch.color) f.style.series[key] = { ...(f.style.series[key] || {}), color: patch.color };
  }
  for (const key of ['mode', 'marker', 'dash']) if (patch[key]) f.style.series[dk] = { ...(f.style.series[dk] || {}), [key]: patch[key] };
  if (patch.fitDash) f.style.series[fk] = { ...(f.style.series[fk] || {}), dash: patch.fitDash };
  emit();
}
// Legend editor "All entries": the same presentation patch for every plotted file, as one undo step.
export function updateAllPresentations(f, patchFor, label = 'all legend entries') {
  commit(label);
  f.style.comparison ||= {}; f.style.series ||= {};
  for (const o of comparisonFiles(f)) {
    const patch = patchFor(o), [dk, fk] = fileKeys(f, o.path);
    f.style.comparison[o.path] = { ...(f.style.comparison[o.path] || {}), ...patch };
    if (patch.fitDash) f.style.series[fk] = { ...(f.style.series[fk] || {}), dash: patch.fitDash };
    else for (const key of [dk, fk]) if (f.style.series[key]) delete f.style.series[key].name;
  }
  emit();
}
export function setFileVisible(f, o, which, value) {
  commit(`${which} visibility`);
  const key = fileKeys(f, o.path)[which === 'data' ? 0 : 1];
  f.style.series = f.style.series || {};
  f.style.series[key] = { ...(f.style.series[key] || {}), visible: value };
  if (o === f) f.layers[which] = value;
  if (which === 'fit' && o !== f && value) f.display.overlayFits = true;
  emit();
}
export const fitFamily = (o, spec = o.fitSpec) => {
  const t = spec.experiment || o.info.type;
  return { DEERDuration: 'Rabi', DEERFrequency: 'ODMR', DEERDecay: 'SpinEcho', DynamicDecoupling: 'SpinEcho', DEERPosition: 'LineScan' }[t] || t;
};
// Plain-language description of what a Fit click runs for this file, and where its settings come from.
export function fitPlan(f, o) {
  const own = o === f || filePresentation(f, o).fitSettings === 'own';
  const s = own ? o.fitSpec : f.fitSpec, fam = fitFamily(o, s);
  const model = s.model === 'GaussianPeaks' ? 'Gaussian peaks' : s.model === 'CustomModel' ? `Custom: ${s.custom_expr}`
    : o.info.type === 'TimeTrace' ? 'Decay: background + A·exp(−t/τ)'
    : { T1: `T1 · ${s.t1_family === 'Stretched exponential' ? 'stretched exponential' : 'exponential'}${s.t1_prep && s.t1_prep !== 'Auto' ? ` · ${s.t1_prep}` : ''}`,
      Rabi: `Rabi · ${s.rabi_mode}`, Ramsey: `Ramsey · ${s.ramsey_model}`,
      ODMR: `ODMR · ${s.odmr_auto_peaks ? 'auto peaks' : `${s.odmr_peaks} peak${s.odmr_peaks > 1 ? 's' : ''}`} · ${String(s.odmr_polarity).toLowerCase()}`,
      SpinEcho: `${fam} · stretched exponential` }[fam] || `${fam} · auto model`;
  return { model, source: o === f ? 'Fit tab settings' : own ? 'own settings' : 'primary’s Fit tab settings' };
}
export async function fitSeries(f, o, { recordUndo = true, robust, quiet = false } = {}) {
  if (recordUndo) commit(`fit ${o.info.name}`);
  if (o !== f) {
    await syncOverlay(o, f);
    o.detector = seriesDetector(f, o);
    if (filePresentation(f, o).fitSettings !== 'own') {
      if (unitScale(f.info.x_unit || '', o.info.x_unit || '') !== 1) throw new Error('Native x units differ. Choose this file’s own fit settings; seeds and bounds stay in native units.');
      o.fitSpec = clone(f.fitSpec);
    }
  }
  const { runFit } = await import('./analyze.js');
  await runFit(o, { recordUndo: false, robust: robust ?? !!o.fitSpec.robust, quiet });
  const key = fileKeys(f, o.path)[1];
  f.style.series = f.style.series || {};
  f.style.series[key] = { ...(f.style.series[key] || {}), visible: true };
  if (o !== f) f.display.overlayFits = true;
  emit();
}
export async function fitAllSeries(f, { robust } = {}) {
  if (f.compareFitting) return;
  commit('fit all compared files'); f.compareFitting = true; emit();
  const files = comparisonFiles(f), count = {};
  try {
    for (const o of files) {
      try {
        await fitSeries(f, o, { recordUndo: false, robust, quiet: files.length > 1 });
        const status = o.fit[o.detector]?.status;
        if (status) count[status] = (count[status] || 0) + 1;
      }
      catch (e) { toast(`Fit failed for ${o.info.name}: ${e.message}`, 'err'); }
    }
    const done = Object.values(count).reduce((a, b) => a + b, 0);
    if (files.length > 1 && done) toast(`Fitted ${done} files: ${['PASS', 'WARN', 'FAIL'].filter((k) => count[k]).map((k) => `${count[k]} ${k}`).join(', ')}`, count.FAIL ? '' : 'ok');
  } finally { f.compareFitting = false; emit(); }
}
// v1 "Make primary": swap the primary with a compared file, keeping the comparison set and every per-file presentation
// (labels, colours, visibility, order). Series keys differ for the primary (data/fit) and comparisons (ov:/ovfit:).
export async function makePrimary(f, o) {
  if (o === f) return;
  commit('make primary');
  const style = clone(f.style), series = style.series || {}, swap = {};
  for (const [k, v] of Object.entries(series)) {
    if (k === 'data') swap[`ov:${f.path}`] = v;
    else if (k === 'fit') swap[`ovfit:${f.path}`] = v;
    else if (k === `ov:${o.path}`) swap.data = v;
    else if (k === `ovfit:${o.path}`) swap.fit = v;
    else if (k.startsWith('ov:') || k.startsWith('ovfit:')) swap[k] = v;
  }
  o.style = { ...o.style, comparison: style.comparison, fileOrder: style.fileOrder, series: { ...(o.style.series || {}), ...swap } };
  S.overlays = [f.path, ...S.overlays.filter((p) => p !== o.path && p !== f.path)];
  const { openFile } = await import('./state.js');
  await openFile(o.path, { primary: true, keepComparison: true });
  toast(`Now showing ${o.info.name} as the main file; ${f.info.name} stays in the comparison.`);
}
export function moveFile(f, o, direction) {
  const order = comparisonFiles(f).map((x) => x.path), i = order.indexOf(o.path), j = i + direction;
  if (j < 0 || j >= order.length) return;
  commit('series order'); [order[i], order[j]] = [order[j], order[i]]; f.style.fileOrder = order; delete f.style.seriesOrder; emit();
}

// Oldest first is the automatic order (no stored fileOrder); newest first or a manual drag stores an explicit order.
export function sortSeriesByTime(f, newestFirst = false) {
  if (!newestFirst) {
    if (!f.style.fileOrder && !f.style.seriesOrder) { toast('Series are already oldest first'); return; }
    commit('sort series oldest first'); delete f.style.fileOrder; delete f.style.seriesOrder; emit(); return;
  }
  const order = byAcquisition(comparisonFiles(f).map((o) => o.path)).reverse();
  commit('sort series newest first'); f.style.fileOrder = order; delete f.style.seriesOrder; emit();
}

export function seriesOptions(f, o) {
  const cfg = filePresentation(f, o), set = (patch) => updateFilePresentation(f, o, patch);
  const fit = currentResult(o,seriesDetector(f,o)), lines = resultLines(fit, o.info);
  const selected = cfg.params ?? defaultLegendKeys(lines, o);
  const resultUnits = [['auto', 'Auto'], ['native', 'Native (per parameter)'], ...new Map((lines.length ? lines : [{ unit: o.info.x_unit }]).flatMap((l) => unitOptions(l.unit)).filter(([u]) => u !== 'auto' && u !== 'native').map((v) => [v[0], v])).values()];
  return h('div', { class: 'series-options' },
    h('div', { class: 'g2' }, field('Data style', select([['lines+markers', 'Line + points'], ['markers', 'Points'], ['lines', 'Line']], cfg.mode, (mode) => set({ mode }))),
      field('Marker', select(['circle', 'square', 'diamond', 'triangle-up', 'cross', 'x'], cfg.marker, (marker) => set({ marker })))),
    h('div', { class: 'g2' }, field('Data line', select(['solid', 'dash', 'dot', 'dashdot', 'longdash'], cfg.dash, (dash) => set({ dash }))),
      field('Fit line', select(['solid', 'dash', 'dot', 'dashdot', 'longdash'], cfg.fitDash, (fitDash) => set({ fitDash })))),
    o !== f ? h('div', { class: 'g2' },
      field('Y axis', select([['left', 'Left (shared)'], ['right', 'Right (own scale)']], cfg.axis || 'left', (axis) => set({ axis }), { title: 'Right: this series gets an independent right-hand y axis' })),
      field('Display layers', select([['follow', 'Follow main plot'], ['own', 'This file’s own']], cfg.display, (display) => set({ display, err: cfg.err, smooth: cfg.smooth, iter: cfg.iter }),
        { title: 'Follow: the ± error, Smoothed and Iterations chips above the plot apply to this file too' }))) : null,
    o !== f ? h('div', { class: 'row wrap' },
      field('Uncertainty', select([['none', 'None'], ['band', '±1σ band'], ['bars', '±1σ bars']], cfg.err, (err) => set({ display: 'own', err, smooth: cfg.smooth, iter: cfg.iter }), { title: 'This file\'s own errors (iteration SEM or shot noise, as chosen in the Plot tab); changing it sets Display layers to this file\'s own' })),
      check('Smoothed', cfg.smooth, (smooth) => set({ display: 'own', err: cfg.err, smooth, iter: cfg.iter }), { title: 'Uses this file\'s own smoothing window (Process tab)' }),
      check('Iterations', cfg.iter, (iter) => set({ display: 'own', err: cfg.err, smooth: cfg.smooth, iter }), { title: 'This file\'s selected iterations, pale in its colour' })) : null,
    o !== f && cfg.axis === 'right' ? field('Right axis title', input(f.style.yRight?.title || '', (v) => { commit('right axis title'); f.style.yRight = { ...(f.style.yRight || {}), title: v || undefined }; emit(); }, { placeholder: 'auto (or double-click it on the plot)' })) : null,
    field('Fit settings', select([['current', 'Current primary settings'], ['own', 'This file’s own settings']], cfg.fitSettings || 'current', (fitSettings) => set({ fitSettings }))),
    o !== f ? h('button', { class: 'btn sm', onclick: () => { set({ fitSettings: 'own' }); import('./analyze.js').then((m) => m.openFitSettingsDialog(o)); } }, 'Edit this file’s fit settings…') : null,
    h('div', { class: 'row wrap' }, check('In legend', cfg.legend, (v) => { commit('legend visibility'); const key = fileKeys(f, o.path)[0]; f.style.series ||= {}; f.style.series[key] = { ...(f.style.series[key] || {}), legend: v }; emit(); }),
      check('Fit results in legend', cfg.result, (result) => set({ result }))),
    field('Legend template', input(cfg.template || '{label}{results}', (template) => set({ template }), { title: '{label}, {results}, {model}, {detector}' })),
    h('div', { class: 'g2' }, field('Precision (significant error digits)', input(cfg.precision, (v) => set({ precision: Math.max(1, Math.min(8, Number(v) || 2)) }))),
      field('Result units', select(resultUnits, cfg.units, (units) => set({ units })))),
    lines.length ? field('Legend parameters', h('div', { class: 'row wrap' }, lines.map((l) => check(l.label, selected.includes(l.key), (v) => set({ params: v ? [...selected, l.key] : selected.filter((k) => k !== l.key) }))))) : h('div', { class: 'note' }, 'Fit first to select result parameters. Display overrides never change fit values.'));
}

export function comparisonRows(f) {
  return comparisonFiles(f).flatMap((o) => {
    const det = seriesDetector(f, o), fit = currentResult(o,det), cfg = filePresentation(f, o);
    const params = fit?.params || [];
    return params.length ? params.map((p) => {
      const unit = parameterUnit(p, o.info), d = displayValue(p.value, p.error, unit, cfg);
      return { file: o.info.name, path: o.path, label: cfg.label, detector: detLabel(o, det), model: fit.model, parameter: p.name,
        value: d.value, error: d.error, unit: d.unit, formatted: d.text, native_value: p.value, native_error: p.error, native_unit: unit, status: fit.status, stale: !!o.fitStale,
        fit_target: fit.provenance?.fit_target, smoothing_window: fit.provenance?.smoothing_window, iterations: (fit.provenance?.selected_iterations || []).join(';'), sources: JSON.stringify(fit.provenance?.iteration_sources || []) };
    }) : [{ file: o.info.name, path: o.path, label: cfg.label, detector: detLabel(o, det), status: 'Not fit' }];
  });
}
export function comparisonCSV(f, delimiter = ',') {
  const keys = ['file', 'label', 'detector', 'model', 'parameter', 'value', 'error', 'unit', 'formatted', 'native_value', 'native_error', 'native_unit', 'status', 'stale', 'path', 'fit_target', 'smoothing_window', 'iterations', 'sources'];
  const cell = (v) => { const s = String(v ?? ''); return /["\n\r,\t]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  return [keys.join(delimiter), ...comparisonRows(f).map((r) => keys.map((k) => cell(r[k])).join(delimiter))].join('\r\n');
}
export function downloadComparison(f) {
  const a = h('a', { download: `${f.info.name.replace(/\.mat$/i, '')}_comparison.csv`, href: URL.createObjectURL(new Blob([comparisonCSV(f)], { type: 'text/csv;charset=utf-8' })) });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function seriesPanel(f) {
  const files = comparisonFiles(f);
  // Collapsed while only the primary is shown (opens automatically once comparisons are added); the user's choice sticks.
  const open = f.display?.seriesPanel ?? files.length > 1;
  return h('details', { class: 'series-panel', open, 'aria-label': 'Series panel', ontoggle: (e) => { if (e.target.open !== open) f.display.seriesPanel = e.target.open; } },
    h('summary', {}, files.length > 1 ? `Series (${files.length}) · data / fit / style / legend` : 'Series · style & legend for this file · add comparisons'),
    h('div', { class: 'row wrap', style: 'padding:6px 0' },
      h('button', { class: 'btn sm', onclick: () => openOverlayPicker(f) }, 'Add comparison…'),
      files.length > 1 ? h('button', { class: 'btn sm', title: 'Remove every compared file and keep only the main file (one Ctrl+Z restores them)', onclick: () => { commit('clear comparison'); S.overlays = []; emit(); } }, 'Main only') : null,
      files.length > 1 ? select([['', f.style.fileOrder ? 'Order: manual' : 'Order: oldest first'], ['oldest', 'Oldest first (automatic)'], ['newest', 'Newest first']], '', (v) => {
        if (v) sortSeriesByTime(f, v === 'newest');
      }, { 'aria-label': 'Sort series by time', style: 'width:auto' }) : null,
      files.length > 2 ? h('button', { class: `chip sm ${SERIES_SCALES[f.style.palette] ? 'on' : ''}`, 'aria-pressed': !!SERIES_SCALES[f.style.palette], title: 'Colour the files along one scale in the order above, e.g. for a dose or temperature series. Other scales: Edit plot > Colour palette. Colours set by hand stay.',
        onclick: () => { commit('palette'); if (SERIES_SCALES[f.style.palette]) f.style.palette = 'lab'; else f.style.palette = 'viridis'; emit(); } }, 'Gradient') : null,
      files.length > 1 ? h('button', { class: 'btn sm primary', disabled: f.compareFitting || files.some((o) => o.fitting), title: 'Fits every series below, each with the model shown on its row. Run fit / Ctrl+F does the same while the Fit tab says “All series”.', onclick: () => fitAllSeries(f) }, f.compareFitting ? 'Fitting…' : `Fit all ${files.length} series`) : null, h('span', { class: 'sp' }),
      h('button', { class: 'btn sm', onclick: () => downloadComparison(f) }, 'Export table CSV'),
      h('button', { class: 'btn sm', onclick: () => copyText(comparisonCSV(f, '\t'), 'Comparison results copied') }, 'Copy table')),
    h('div', { class: 'series-rows' }, files.map((o, i) => {
      const cfg = filePresentation(f, o), fit = currentResult(o,seriesDetector(f,o)), plan = fitPlan(f, o);
      const planTitle = `Fit will use: ${plan.model}\nSettings: ${plan.source}${o === f ? '' : '\nChange under Style & legend → Fit settings'}${fit ? `\nCurrent result: ${modelName(fit.model, fit.params)} · ${fit.status}` : ''}`;
      // Drag the ⋮⋮ grip onto another row to reorder (same as ↑/↓; legend and draw order follow).
      return h('div', { class: `file-series ${o === f && files.length > 1 ? 'is-main' : ''}`, 'data-path': o.path,
        ondragover: (e) => { if (e.dataTransfer.types.includes('application/x-sf-series')) { e.preventDefault(); e.currentTarget.classList.add('drop-row'); } },
        ondragleave: (e) => e.currentTarget.classList.remove('drop-row'),
        ondrop: (e) => {
          const from = e.dataTransfer.getData('application/x-sf-series');
          e.currentTarget.classList.remove('drop-row');
          if (!from || from === o.path) return;
          e.preventDefault(); e.stopPropagation();
          const order = comparisonFiles(f).map((x) => x.path).filter((p) => p !== from);
          order.splice(order.indexOf(o.path), 0, from);
          commit('series order'); f.style.fileOrder = order; delete f.style.seriesOrder; emit();
        } },
        h('div', { class: 'file-series-row' },
          h('span', { class: 'drag-grip', draggable: 'true', title: 'Drag to reorder', 'aria-label': `Reorder ${o.info.name}`,
            ondragstart: (e) => { e.dataTransfer.setData('application/x-sf-series', o.path); e.dataTransfer.effectAllowed = 'move'; } }, '⋮⋮'),
          h('input', { type: 'color', value: cfg.color, 'aria-label': `Colour ${o.info.name}`, onchange: (e) => updateFilePresentation(f, o, { color: e.target.value }) }),
          input(cfg.label, (label) => updateFilePresentation(f, o, { label }), { 'aria-label': `Legend label ${o.info.name}`, title: `${o.path}${o === f ? ' · primary' : ''}` }),
          check('Data', cfg.data, (v) => setFileVisible(f, o, 'data', v), { 'aria-label': `Data ${o.info.name}` }),
          check('Fit', cfg.fit, (v) => setFileVisible(f, o, 'fit', v), { disabled: !fit, 'aria-label': `Fit ${o.info.name}` }),
          h('span', { class: 'fit-plan', title: planTitle }, plan.model, h('span', { class: 'dim' }, o === f ? ' · Fit tab' : cfg.fitSettings === 'own' ? ' · own' : ' · primary’s'),
            o !== f && procDiffers(f, o) ? h('span', { class: 'dim', title: `Processing differs from the main file (bin ${o.proc.bin}, smooth ${o.proc.smooth}). Process tab → Apply to compared files copies the main file's.` }, ' · own processing') : null),
          h('button', { class: 'btn sm', title: planTitle, disabled: o.fitting || f.compareFitting, onclick: () => fitSeries(f, o) }, o.fitting ? 'Fitting…' : fit ? 'Refit' : 'Fit'),
          h('button', { class: 'ibtn sm', disabled: i === 0, title: 'Move up (legend/draw order)', 'aria-label': `Move up ${o.info.name}`, onclick: () => moveFile(f, o, -1) }, '↑'),
          h('button', { class: 'ibtn sm', disabled: i === files.length - 1, title: 'Move down (legend/draw order)', 'aria-label': `Move down ${o.info.name}`, onclick: () => moveFile(f, o, 1) }, '↓'),
          o !== f ? h('button', { class: 'ibtn sm', title: 'Make primary: this file gets the inspector and fit settings; the current primary becomes a comparison', 'aria-label': `Make primary ${o.info.name}`, onclick: () => makePrimary(f, o) }, '★') : null,
          h('button', { class: 'ibtn sm', title: o === f ? 'The primary stays loaded; hide its Data and Fit to remove it from the plot.' : 'Remove comparison', 'aria-label': `Remove ${o.info.name}`, disabled: o === f, onclick: () => { commit('remove comparison'); removeOverlay(o.path); } }, '✕')),
        h('details', { class: 'series-detail', open: !!cfg.optionsOpen, ontoggle: (e) => { f.style.comparison ||= {}; f.style.comparison[o.path] = { ...(f.style.comparison[o.path] || {}), optionsOpen: e.target.open }; } }, h('summary', {}, `${o === f ? 'Primary · ' : ''}${fit ? fit.status + (o.fitStale ? ' · stale' : '') : 'Not fit'} · Style & legend…`), seriesOptions(f, o)));
    })),
    files.some((o) => currentResult(o,seriesDetector(f,o))) ? h('details', { class: 'comparison-table', open: !!f.display.tableOpen, ontoggle: (e) => { f.display.tableOpen = e.target.open; } }, h('summary', {}, 'Comparison results · all parameters ± errors'),
      h('div', { style: 'overflow:auto;max-height:230px' }, h('table', { class: 'tbl', 'aria-label': 'Comparison results' },
        h('thead', {}, h('tr', {}, ['File / detector', 'Parameter', 'Value ± error', 'Unit', 'Status'].map((x) => h('th', {}, x)))),
        h('tbody', {}, comparisonRows(f).map((r) => h('tr', {}, h('td', { class: 'txt' }, `${r.label} · ${r.detector}`), h('td', {}, r.parameter || '—'), h('td', {}, r.formatted || 'Not fit'), h('td', {}, r.unit || '—'), h('td', {}, `${r.status}${r.stale ? ' · stale' : ''}`))))))) : null);
}
