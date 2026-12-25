// Leave-one-out diagnostics and explicit, recorded iteration exclusions.
import { call } from './api.js';
import { S, commit, emit, loadData, detLabel } from './state.js';
import { h, toast, fmt, clone } from './util.js';
import { btn, list, over, typed, toggle, note, care, waits, gap, table, pop } from './ui.js';
import { plotWindow } from './plotwindow.js';
import { runName } from './names.js';
import { displayValue, displayUnit, parameterUnit, prettyUnit } from './unitdisplay.js';
import { formatIterationRange, parseIterationRange } from './iterations.js';
import { baseStyle, baseLayout, axisLayout } from './plotstyle.js';

const specKey = (spec) => { const s = { ...spec }; delete s.custom_spec; return JSON.stringify(s); };
export function sensitivityStale(f, result = f.iterationSensitivity?.[f.detector]) {
  return !result || !!result.source_changed || result.detector !== f.detector || result.mode !== f.mode
    || JSON.stringify(result.applied_processing || result.processing) !== JSON.stringify(f.proc)
    || specKey(result.applied_spec || result.requested_spec) !== specKey(f.fitSpec);
}
export const sensitivityParameter = (result) => result.baseline.params.find((p) => /^(T1|T2|tau|f|omega)/i.test(p.name))?.name || result.baseline.params[0]?.name;
export function flaggedIterations(result, parameter, threshold = 10) {
  return sensitivityRows(result, parameter).slice(0, result.rows.length)
    .filter((r) => r.omitted.length === 1 && Number.isFinite(r.percent) && Math.abs(r.percent) >= threshold)
    .flatMap((r) => r.omitted);
}
export function sensitivityRows(result, parameter) {
  const baseline = result.baseline.params.find((p) => p.name === parameter);
  return [...result.rows, ...(result.group ? [result.group] : [])].map((row) => {
    const p = row.fit?.params?.find((p) => p.name === parameter);
    const comparable = row.comparable && p?.unit === baseline?.unit && Number.isFinite(p?.value) && Number.isFinite(baseline?.value);
    const delta = comparable ? p.value - baseline.value : null;
    return { ...row, parameter, baseline, parameter_fit: p, delta,
      percent: comparable && baseline.value !== 0 ? 100 * delta / Math.abs(baseline.value) : null };
  });
}
export function sensitivityCSV(f, result = f.iterationSensitivity?.[f.detector]) {
  if (!result) return '';
  const keys = ['omitted', 'source_iterations', 'retained', 'detector', 'observable', 'parameter', 'native_unit', 'baseline_value', 'baseline_error',
    'value', 'error', 'change', 'change_percent', 'r2', 'status', 'reason', 'stale', 'processing', 'fit_spec', 'exclusion_review'];
  const rows = result.baseline.params.flatMap((p) => sensitivityRows(result, p.name).map((r) => [
    formatIterationRange(r.omitted), JSON.stringify(r.sources), formatIterationRange(r.retained), result.detector, result.mode, p.name, p.unit,
    p.value, p.error, r.parameter_fit?.value, r.parameter_fit?.error, r.delta, r.percent, r.fit?.r2, r.status, r.reason,
    sensitivityStale(f, result), JSON.stringify(result.processing), JSON.stringify(result.fit_spec), JSON.stringify(result.review || null),
  ]));
  const cell = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  return [keys.join(','), ...rows.map((r) => r.map(cell).join(','))].join('\r\n');
}
// One point per refit, named by what was left out; the line is the fit with all of them, the band the limit around it.
export function sensitivityFigure(f, result, parameter, { errorBars = true, revision = 0, omitted = [], threshold = null } = {}) {
  const rows = sensitivityRows(result, parameter), base = result.baseline.params.find((p) => p.name === parameter), unit = parameterUnit(base || {}, f.info), shown = displayUnit(base?.value, unit);
  const st = baseStyle({ title: '', x: {}, y: {} }), level = Number.isFinite(base?.value) ? base.value * shown.scale : null, out = (r) => r.omitted.length === 1 && omitted.includes(r.omitted[0]), far = (r) => Number.isFinite(r.percent) && Math.abs(r.percent) >= threshold;
  const colour = rows.map((r) => (threshold !== null && far(r) ? '#d56722' : '#2a78d6')), wide = level === null || threshold === null ? 0 : Math.abs(level) * threshold / 100;
  return { data: [{ type: 'scatter', mode: 'markers', x: rows.map((r, i) => (i < result.rows.length ? formatIterationRange(r.omitted) : `${formatIterationRange(r.omitted)} together`)),
    y: rows.map((r) => (r.comparable && Number.isFinite(r.parameter_fit?.value) ? r.parameter_fit.value * shown.scale : null)),
    marker: { size: 9, color: colour, symbol: rows.map((r) => (out(r) ? 'circle-open' : 'circle')), line: { width: 2, color: colour } }, customdata: rows.map((r) => (Number.isFinite(r.percent) ? `${r.percent >= 0 ? '+' : '−'}${fmt(Math.abs(r.percent), 3)} %` : '')),
    hovertemplate: `without %{x}<br>${parameter} = %{y:.5g} ${prettyUnit(shown.unit)}<br>%{customdata}<extra></extra>`,
    error_y: { type: 'data', array: rows.map((r) => (Number.isFinite(r.parameter_fit?.error) ? r.parameter_fit.error * shown.scale : null)), visible: errorBars }, showlegend: false }],
  layout: baseLayout(st, { xaxis: { ...axisLayout(st, 'x', 'Iteration left out'), type: 'category' }, yaxis: axisLayout(st, 'y', `${parameter}${shown.unit ? ` [${prettyUnit(shown.unit)}]` : ''}`),
    shapes: level === null ? [] : [wide ? { type: 'rect', xref: 'paper', x0: 0, x1: 1, y0: level - wide, y1: level + wide, line: { width: 0 }, fillcolor: '#2a78d6', opacity: .1, layer: 'below' } : null, { type: 'line', xref: 'paper', x0: 0, x1: 1, y0: level, y1: level, line: { dash: 'dash', color: '#2a78d6', width: 1.2 } }].filter(Boolean),
    uirevision: `${parameter}:${errorBars}:${revision}`, margin: { l: 65, r: 20, b: 45, t: 20 }, showlegend: false }) };
}
function downloadCSV(f, result) {
  const a = h('a', { download: `${f.info.name.replace(/\.mat$/i, '')}_iteration_sensitivity.csv`,
    href: URL.createObjectURL(new Blob([sensitivityCSV(f, result)], { type: 'text/csv;charset=utf-8' })) });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function runSensitivity(f) {
  if (f.fitting || f.iterationFitting || f.sensitivityFitting) return;
  const { prepareFitSpec } = await import('./fitting.js');
  const args = { path: f.path, detector: f.detector, mode: f.mode, proc: clone(f.proc), spec: prepareFitSpec(f) };
  const sourceRevision = f.sourceRevision || 0;
  commit('iteration sensitivity'); f.sensitivityFitting = true; emit('insp');
  try {
    const result = await call('iteration_sensitivity', args, { label: 'Fitting full selection and each leave-one-out mean' });
    if (S.files[f.path] !== f) return;
    if ((f.sourceRevision || 0) !== sourceRevision) result.source_changed = true;
    (f.iterationSensitivity ||= {})[args.detector] = result;
    const previous = f.iterationView?.sensitivity || {};
    const parameter = result.baseline.params.some((p) => p.name === previous.parameter) ? previous.parameter : sensitivityParameter(result);
    const view = (f.iterationView ||= {}).sensitivity = { ...previous, threshold: previous.threshold ?? 10, parameter, omitted: [], reason: '' };
    view.omitted = flaggedIterations(result, parameter, view.threshold);
    result.flagged = [...view.omitted];
    f.sensitivityFitting = false;
    if (!sensitivityStale(f, result)) {
      if (view.omitted.length < result.selected.length) await applySensitivitySelection(f, result, view);
      else toast('Every iteration exceeded the threshold. No selection changed; raise the threshold or choose iterations to keep.', 'err');
    }
    emit();
    if (f.detector === args.detector) openSensitivity(f);
  } finally { f.sensitivityFitting = false; emit(); }
}
export async function applySensitivitySelection(f, result, view) {
  if (f.fitting || f.iterationFitting || f.sensitivityFitting || sensitivityStale(f, result)) throw new Error('Rerun sensitivity for the current detector, observable and settings first.');
  const omitted = [...new Set(view.omitted || [])].sort((a, b) => a - b);
  const retained = result.selected.filter((i) => !omitted.includes(i));
  if (!retained.length || omitted.some((i) => !result.selected.includes(i))) throw new Error('Retain at least one baseline iteration.');
  const { runFit } = await import('./fitting.js');
  commit('exclude reviewed iterations and refit');
  const review = { baseline_selection: result.selected, omitted, retained, parameter: view.parameter, threshold_percent: view.threshold,
    sources: omitted.map((i) => result.sources[result.selected.indexOf(i)]), reason: view.reason?.trim() || `Sensitivity exclusion: |${view.parameter} change| ≥ ${view.threshold}% (user-adjustable rule).`, at: new Date().toISOString() };
  result.review = review;
  f.proc.iterations = retained;
  f.proc.iteration_review = clone(review);
  // Retain Auto choices used for the comparison in the final fit as well.
  Object.assign(f.fitSpec, result.locked);
  result.applied_processing = clone(f.proc);
  result.applied_spec = clone(f.fitSpec);
  if (Object.keys(f.fit).length) f.fitStale = true;
  f.iterationFitsStale = true;
  await loadData(f);
  await runFit(f, { recordUndo: false });
}

export function openSensitivity(f) {
  const result = f.iterationSensitivity?.[f.detector]; if (!result) return;
  const names = result.baseline.params.map((p) => p.name), view = ((f.iterationView ||= {}).sensitivity ||= { threshold: 10, omitted: [], reason: '' });
  if (!names.includes(view.parameter)) view.parameter = sensitivityParameter(result);
  view.omitted = result.selected.filter((i) => !(f.data[f.detector]?.iterations?.selected || result.selected).includes(i));
  let busy = '';
  const leaveOut = async (omitted) => {
    if (busy) return;
    const old = [...view.omitted]; busy = 'Fitting…'; w.redraw();
    try { await applySensitivitySelection(f, result, { ...view, omitted }); view.omitted = [...omitted]; } catch (e) { view.omitted = old; toast(e.message, 'err'); } finally { busy = ''; w.redraw(); emit(); }
  };
  const flip = (i) => leaveOut(view.omitted.includes(i) ? view.omitted.filter((n) => n !== i) : [...view.omitted, i]);
  const together = async () => {
    if (busy || !view.omitted.length) return;
    busy = 'Fitting…'; f.sensitivityFitting = true; w.redraw();
    try {
      const out = await call('iteration_sensitivity', { path: f.path, detector: result.detector, mode: result.mode, proc: clone(result.processing), spec: clone(result.fit_spec), omit_groups: [view.omitted] }, { label: 'Fitting without all of them' });
      commit('test combined iteration omission'); result.group = out.rows[0];
    } finally { busy = ''; f.sensitivityFitting = false; w.redraw(); emit('insp'); }
  };
  const typedRange = (text) => { try { const out = parseIterationRange(text, f.data[f.detector]?.iterations?.count || Math.max(...result.selected) + 1); if (out.some((i) => !result.selected.includes(i))) throw new Error('Only iterations that were part of this check can be left out here.'); leaveOut(out); } catch (e) { toast(e.message, 'err'); } };
  const signed = (v, text) => (Number.isFinite(v) ? `${v < 0 ? '−' : '+'}${text}` : '–');
  const w = plotWindow({ title: 'Leave one out', sub: `${runName(f.path, f.info)} · ${detLabel(f, result.detector)}`, name: 'sensitivity', of: f, width: 900, height: 700, onClose: () => emit('insp'),
    click: (p) => { const r = result.rows[p.pointIndex]; if (r?.omitted.length === 1 && !busy && !sensitivityStale(f, result)) flip(r.omitted[0]); },
    build: () => {
      const old = sensitivityStale(f, result), rows = sensitivityRows(result, view.parameter), base = result.baseline.params.find((p) => p.name === view.parameter), unit = parameterUnit(base || {}, f.info), off = !!busy || old;
      const shown = displayUnit(base?.value, unit), show = (p) => displayValue(p?.value, p?.error, unit, { precision: 3 }).withUnit, over_ = flaggedIterations(result, view.parameter, view.threshold);
      return { figs: [sensitivityFigure(f, result, view.parameter, { omitted: view.omitted, threshold: view.threshold })],
        bar: [list(names, view.parameter, (v) => { view.parameter = v; w.redraw(); }, { label: 'Value compared' }), h('span', { class: 'w-label' }, 'Limit'), typed(view.threshold, (v) => { const x = Number(v); view.threshold = v !== '' && x >= 0 ? x : 10; w.redraw(); }, { numeric: true, unit: '%', width: 74, 'aria-label': 'Limit in percent' }),
          btn(over_.length ? `Leave out the ${over_.length} beyond it` : 'None beyond it', () => leaveOut(over_), { kind: 'line', disabled: off || !over_.length || over_.length >= result.selected.length }), busy ? waits(busy) : null],
        words: [old ? care('The settings have changed since. Check again before changing the choice here.') : null, note(`With all of them ${view.parameter} is ${show(base)}. The shaded band is the limit. Click a point to leave that iteration out or to bring it back; the main plot is fitted again at once.`)],
        below: table([['Without'], ['Used'], [view.parameter], ['Change'], [' '], ['R²'], [' ']], rows.map((r, i) => { const one = i < result.rows.length && r.omitted.length === 1, n = r.omitted[0], own = r.sources[0]?.iteration;
          return { title: r.sources.map((s) => `${s.path} #${s.iteration}`).join('\n'), cells: [one ? [`${n + 1}`, own === n + 1 ? null : h('small', {}, `${runName(r.sources[0]?.path || '')} #${own}`)] : `${formatIterationRange(r.omitted)} together`,
            one ? toggle(!view.omitted.includes(n), () => flip(n), { label: `Use iteration ${n + 1}`, disabled: off }) : '', show(r.parameter_fit), Number.isFinite(r.delta) ? signed(r.delta, `${fmt(Math.abs(r.delta) * shown.scale, 3)} ${prettyUnit(shown.unit)}`) : '–', h('span', { class: Number.isFinite(r.percent) && Math.abs(r.percent) >= view.threshold ? 'care' : '' }, signed(r.percent, `${fmt(Math.abs(r.percent), 3)} %`)), fmt(r.fit?.r2, 4),
            r.comparable && r.status === 'PASS' ? '' : h('span', { class: 'care', title: r.reason }, r.comparable ? 'check it' : 'cannot be compared')] }; }), { label: 'Fits without each iteration' }) };
    },
    foot: () => { const off = !!busy || sensitivityStale(f, result); return [h('span', { class: 'w-label' }, 'Left out'), typed(formatIterationRange(view.omitted), typedRange, { width: 96, placeholder: 'none', disabled: off, 'aria-label': 'Iterations left out' }), btn('Why?', (e) => pop(e.currentTarget, 'reason', () => [over('Why these are left out', typed(view.reason || result.review?.reason || '', (v) => { view.reason = v; }, { placeholder: 'Saved with the result' })), note('Kept in the session and in the CSV.')], { side: 'above' })),
      btn('Without all of them', together, { disabled: off || view.omitted.length < 2, title: 'One more fit without all that are left out, as an extra line' }), btn('Bring all back', () => leaveOut([]), { disabled: off || !view.omitted.length }), gap(),
      btn('What this tells', (e) => pop(e.currentTarget, 'loo-how', () => [note(result.note), note('The limit is a rule for how much one iteration may move the result, not a test for outliers.')], { side: 'above', end: true })), btn('Save as CSV', () => downloadCSV(f, result), { kind: 'line' })]; } });
}
