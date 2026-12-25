// Iterations (which are used, one by one, leaving one out) and Process (what happens to the points before the fit).
import { S, commit, emit, resultFreshness, subtractable } from './state.js';
import { h, fmt, num, clone, toast, basename } from './util.js';
import { btn, iconBtn, list, line, switchLine, typed, facts, note, care, wrong, waits, row, more, part, head, doing } from './ui.js';
import { kindOf, setProc, applyProcToCompared, xField } from './fitting.js';
import { formatIterationRange, parseIterationRange, setIterationSelection, runIterationFits, openIterationResults, openCombineDialog } from './iterations.js';
import { ITER_SCALES, DEFAULT_ITER_SCALE } from './plot2d.js';
import { runSensitivity, openSensitivity, sensitivityStale } from './sensitivity.js';
import { displayUnit, parameterUnit, prettyUnit } from './unitdisplay.js';
import { comparisonFiles, filePresentation, fewPoints } from './seriescontrol.js';
import { chart } from './minichart.js';
import * as sci from './science.js';

// ------------------------------------------------------------------ Iterations
// One small square per iteration. A click flips one; pulling across flips a stretch, as one step.
export function numberGrid(count, chosen, apply, { label = 'Iteration', marked = new Set() } = {}) {
  let now = new Set(chosen), to = null;
  const box = h('div', { class: 't-grid', role: 'group', 'aria-label': `${label}s` }), cell = (i) => box.children[i];
  const flip = (i) => { now[to ? 'add' : 'delete'](i); cell(i).classList.toggle('on', to); cell(i).setAttribute('aria-pressed', String(to)); };
  const under = (e) => { const el = document.elementFromPoint(e.clientX, e.clientY); return el?.parentElement === box ? [...box.children].indexOf(el) : -1; };
  box.append(...Array.from({ length: count }, (_, i) => h('button', { type: 'button', class: `${now.has(i) ? 'on' : ''} ${marked.has(i) ? 'marked' : ''}`, 'aria-pressed': String(now.has(i)), 'aria-label': `${label} ${i + 1}`,
    onkeydown: (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); to = !now.has(i); flip(i); to = null; apply([...now].sort((a, b) => a - b)); } } }, String(i + 1))));
  box.addEventListener('pointerdown', (e) => { const i = under(e); if (i < 0 || e.button) return; to = !now.has(i); flip(i); box.setPointerCapture(e.pointerId); });
  box.addEventListener('pointermove', (e) => { if (to === null) return; const i = under(e); if (i >= 0 && now.has(i) !== to) flip(i); });
  box.addEventListener('pointerup', () => { if (to === null) return; to = null; apply([...now].sort((a, b) => a - b)); });
  return box;
}
export function numberPicker(count, selection, apply, { label = 'Iteration', marked } = {}) {
  const all = Array.from({ length: count }, (_, i) => i), sel = selection ?? all, pass = (s) => apply(s.length === count ? null : s);
  return [numberGrid(count, sel, pass, { label, marked }),
    h('div', { class: 'u-row t-tight' }, btn('All', () => apply(null), { disabled: sel.length === count }), btn('None', () => apply([]), { disabled: !sel.length }), btn('Swap', () => pass(all.filter((i) => !sel.includes(i))), { title: 'Use the others instead' }), btn('Last', () => apply([count - 1])),
      typed(formatIterationRange(sel), (v) => { try { pass(parseIterationRange(v, count)); } catch (e) { toast(e.message, 'err'); } }, { width: 80, placeholder: '1-5,8', 'aria-label': `${label} range` }))];
}
export function itersTool(f) {
  const it = f.data[f.detector]?.iterations, combine = part('Combine runs', note('Pools the iterations of several runs into one mean, each iteration counting once.'), row(btn('Choose runs…', () => openCombineDialog(f), { kind: 'line' })));
  if (!it) return [note('This file has no values per iteration for what is shown, so its saved mean is used.'), combine];
  const flagged = new Set((f.proc.iteration_review?.omitted || [])), view = (f.iterationView ||= {}), scale = view.cmap === 'gray' || ITER_SCALES[view.cmap] ? view.cmap : DEFAULT_ITER_SCALE;
  return [
    part(head('Which are used', h('small', { class: 't-unit' }, `${it.selected.length} of ${it.count}`)), numberPicker(it.count, f.proc.iterations ?? null, (s) => setIterationSelection(f, s), { marked: flagged }),
      !it.selected.length ? care('With none there is no mean and no fit.') : flagged.size ? note('Ringed: left out by Leave one out. Click to bring one back.') : null),
    part(null, switchLine('Draw each one', f.layers.iter, (v) => { commit('iteration traces'); f.layers.iter = v; emit(); }), f.layers.iter ? line('In colours', list([...Object.keys(ITER_SCALES), 'gray'], scale, (v) => { commit('iteration colours'); view.cmap = v; emit(); }, { label: 'Colours of the iterations' }), { title: 'From the first iteration to the last' }) : null,
      switchLine('Mean and spread', f.layers.meanSd, (v) => { commit('iteration spread'); f.layers.meanSd = v; emit(); }, { title: 'The mean ± one standard deviation between iterations' })),
    oneByOne(f, it, view), leaveOneOut(f, it, view), combine,
    it.sources.every((s) => s.path === it.sources[0].path) ? null : more('sources', 'Where they come from', h('div', { class: 't-sources' }, it.sources.map((s, i) => h('div', { title: s.path }, h('b', {}, String(i + 1)), `${basename(s.path)}, iteration ${s.iteration}`))), note('Only complete iterations are listed.')),
  ];
}
const LEAD = /^(T1|T2|tau|f|omega)/i;
function oneByOne(f, it, view) {
  if (fewPoints(f)) return null;
  const res = f.iterationFits?.[f.detector], busy = f.iterationFitting ? 'Fitting…' : false, done = (res?.rows || []).filter((r) => r.fit?.params?.length), names = [...new Set(done.flatMap((r) => r.fit.params.map((p) => p.name)))];
  const name = names.includes(view.parameter) ? view.parameter : names.find((n) => LEAD.test(n)) || names[0], rows = done.filter((r) => r.fit.params.some((p) => p.name === name)), val = (r) => r.fit.params.find((p) => p.name === name);
  let picture = null;
  if (rows.length) {
    const unit = parameterUnit(val(rows[0]), f.info), d = displayUnit(Math.max(...rows.map((r) => Math.abs(val(r).value))), unit, filePresentation(f, f).units), all = f.fit[f.detector]?.params.find((p) => p.name === name);
    picture = chart(150, [{ type: 'scatter', mode: 'markers', x: rows.map((r) => r.iteration), y: rows.map((r) => val(r).value * d.scale), marker: { size: 6 }, error_y: { type: 'data', array: rows.map((r) => (Number.isFinite(val(r).error) ? val(r).error * d.scale : 0)), thickness: 1.2, width: 0 } }], { x: 'Iteration', y: `${name}${d.unit ? ` (${prettyUnit(d.unit)})` : ''}`, lines: all ? [{ y: all.value * d.scale }] : [] });
  }
  return part(head('One by one', names.length > 1 ? list(names, name, (v) => { view.parameter = v; view.unit = 'auto'; emit('insp'); }, { label: 'Value drawn' }) : null), picture,
    f.iterationFitsStale && res ? care('From earlier settings; fit again.') : null,
    row(doing(res ? 'Fit each again' : 'Fit each iteration', busy, () => runIterationFits(f), { disabled: f.fitting || f.sensitivityFitting || !it.selected.length }), res ? btn('All values', () => openIterationResults(f)) : null),
    res ? switchLine('Draw their curves', f.layers.iterFits, (v) => { commit('iteration fit overlays'); f.layers.iterFits = v; emit(); }) : note('Fits every chosen iteration alone, with the curve and range of the main fit.'));
}
function leaveOneOut(f, it, view) {
  if (fewPoints(f)) return null;
  const res = f.iterationSensitivity?.[f.detector], limit = view.sensitivity?.threshold ?? 10;
  return part('Leave one out', note('Fits again without each iteration in turn. One that moves the result by more than the limit is left out and the plot is fitted again; you can bring it back above.'),
    line('Limit', typed(limit, (v) => { const x = Number(v); (view.sensitivity ||= {}).threshold = Number.isFinite(x) && x >= 0 && v !== '' ? x : 10; }, { numeric: true, unit: '%', width: 76, 'aria-label': 'Limit in percent' })),
    res && sensitivityStale(f) ? care('The last check was with other settings.') : null,
    row(doing(res ? 'Check again' : 'Check', f.sensitivityFitting ? 'Fitting…' : false, () => runSensitivity(f), { disabled: f.fitting || f.iterationFitting || it.selected.length < 2 }), res ? btn('What was found', () => openSensitivity(f)) : null));
}

// ------------------------------------------------------------------ Process
const STEPS = [['baseline', 'Subtract a level'], ['detrend', 'Remove a slope'], ['normalize', 'Scale'], ['derivative', 'Differentiate'], ['integral', 'Integrate'], ['resample', 'Resample'], ['expression', 'Own formula']];
export function processTool(f) {
  const p = f.proc, tt = kindOf(f) === 'tt', ax = xField(f), unit = ax.unit, files = comparisonFiles(f).length - 1, set = (patch, label) => setProc(f, patch, label), others = Object.values(S.files).filter((o) => o.path !== f.path && (subtractable(o, f) || o.path === p.baseline?.path));
  const step = (value, apply, words) => h('span', { class: 't-step' }, iconBtn('minus', `Less ${words}`, () => apply(Math.max(1, value - 1)), { size: 13, disabled: value <= 1 }), typed(value, (v) => apply(Math.max(1, Math.round(num(v) || 1))), { numeric: true, width: 40, 'aria-label': words }), iconBtn('plus', `More ${words}`, () => apply(value + 1), { size: 13 }));
  return [
    part(null, line('Bin', step(p.bin, (bin) => set({ bin }, 'bin size'), 'points per bin'), { hint: p.bin > 1 ? `${p.bin} points become one` : 'every point', title: 'Averages neighbouring points before the fit' }),
      line('Smooth', step(p.smooth, (smooth) => { f.layers.smooth = smooth > 1; set({ smooth }, 'smoothing'); }, 'points to smooth over'), { hint: f.fitSpec.fit_smoothed ? 'the smoothed data are fitted' : f.layers.smooth ? 'drawn, not fitted' : 'not drawn', title: 'A moving window for the eye. The fit uses the measured points unless you change that under Range.' })),
    part('Use only', row(typed(ax.show(p.roi_min), (v) => set({ roi_min: ax.read(num(v)) }, 'data range'), { numeric: true, unit, placeholder: 'start', 'aria-label': 'Use data from' }), h('span', { class: 't-to' }, 'to'), typed(ax.show(p.roi_max), (v) => set({ roi_max: ax.read(num(v)) }, 'data range'), { numeric: true, unit, placeholder: 'end', 'aria-label': 'Use data to' })), p.roi_min != null || p.roi_max != null ? row(btn('Use all', () => set({ roi_min: null, roi_max: null }, 'data range'))) : null),
    leftOut(f, set, ax), others.length ? part(null, line('Subtract', list([['', 'nothing'], ...others.map((o) => [o.path, filePresentation(f, o).label])], p.baseline?.path || '', (v) => set({ baseline: v ? { path: v, detector: f.detector } : null }, 'subtracted run'), { label: 'Subtract another run' }), { title: 'Another open run, point by point' })) : null,
    transforms(f, set), kindOf(f) === '1d' ? deer(f) : null,
    files ? part('Same for the compared runs', note(`Copies the setting to the ${files} other run${files > 1 ? 's' : ''} once. Iterations and points left out stay their own.`), row([[['bin'], 'Bin', 'bin size'], [['smooth'], 'Smooth', 'smoothing'], [['roi_min', 'roi_max'], 'Range', 'data range'], [['steps'], 'Transforms', 'transforms'], [['bin', 'smooth', 'roi_min', 'roi_max', 'steps'], 'All', 'processing']].map(([keys, text, label]) => btn(text, () => applyProcToCompared(f, keys, label), { kind: 'line' })))) : null,
  ];
}
function leftOut(f, set, ax) {
  const p = f.proc, unit = ax.unit, spans = p.exclusion_ranges || [], n = p.excluded.length, d = [null, null], add = () => { if (d[0] === null || d[1] === null) { toast('Enter both ends first.'); return; } set({ exclusion_ranges: [...spans, [Math.min(...d), Math.max(...d)]] }, 'leave out a range'); };
  return part(head('Left out', n || spans.length ? btn('Bring all back', () => set({ excluded: [], exclusion_ranges: [] }, 'bring points back')) : null),
    n ? note(`${n} point${n > 1 ? 's' : ''}.`) : spans.length ? null : note('Nothing. Click a point on the plot and press Leave out, or pull a box around several.'),
    spans.map((r, i) => line(`${fmt(ax.show(r[0]), 6)} to ${fmt(ax.show(r[1]), 6)} ${unit}`, iconBtn('close', 'Bring this range back', () => set({ exclusion_ranges: spans.filter((_, j) => j !== i) }, 'bring a range back'), { size: 13 }))),
    row(typed('', (v) => { d[0] = ax.read(num(v)); }, { numeric: true, unit, width: 92, placeholder: 'from', 'aria-label': 'Leave out from' }), typed('', (v) => { d[1] = ax.read(num(v)); }, { numeric: true, unit, width: 92, placeholder: 'to', 'aria-label': 'Leave out to' }), btn('Leave out', add, { kind: 'line' })));
}
function transforms(f, set) {
  const steps = f.proc.steps, change = (i, patch) => { const s = clone(steps); Object.assign(s[i], patch); set({ steps: s }, 'transform'); };
  const how = (st, i) => { const m = (options, first) => list(options, st.params?.method || first, (v) => change(i, { params: { method: v } }), { label: 'How' });
    return { baseline: () => m([['median', 'the median'], ['mean', 'the mean'], ['first', 'the first point'], ['linear', 'a fitted line']], 'median'), normalize: () => m([['minmax', '0 to 1'], ['zscore', 'mean 0, SD 1'], ['area', 'area 1']], 'minmax'),
      resample: () => typed(st.params?.count || '', (v) => change(i, { params: { count: num(v) } }), { numeric: true, unit: 'points', width: 92, 'aria-label': 'Number of points' }), expression: () => typed(st.params?.expression || 'y', (v) => change(i, { params: { expression: v } }), { width: 124, placeholder: 'y / max(y)', 'aria-label': 'Formula in x and y' }) }[st.kind]?.(); };
  return part(head('Transform', list([['', 'Add…'], ...STEPS], '', (v) => v && set({ steps: [...clone(steps), { kind: v, params: {}, enabled: true }] }, 'add a transform'), { label: 'Add a transform' })),
    steps.length ? steps.map((st, i) => h('div', { class: `t-trans ${st.enabled === false ? 'off' : ''}` }, h('button', { type: 'button', class: `u-check ${st.enabled !== false ? 'on' : ''}`, role: 'checkbox', 'aria-checked': String(st.enabled !== false), 'aria-label': 'Use this step', onclick: () => change(i, { enabled: st.enabled === false }) }), h('span', {}, STEPS.find(([k]) => k === st.kind)?.[1]), how(st, i),
      iconBtn('up', 'Earlier', () => { const s = clone(steps); [s[i - 1], s[i]] = [s[i], s[i - 1]]; set({ steps: s }, 'order of transforms'); }, { size: 13, disabled: !i }), iconBtn('close', 'Remove this step', () => set({ steps: clone(steps).filter((_, j) => j !== i) }, 'remove a transform'), { size: 13 }))) : note('Changes a copy of the points, step by step. The file stays as it is.'),
    steps.length ? switchLine('Fit the transformed data', f.fitSpec.fit_transformed, (v) => { commit('fit settings'); f.fitSpec.fit_transformed = v; f.fitStale = !!Object.keys(f.fit).length; emit('insp'); }) : null);
}
function deer(f) {
  const s = sci.sci(f), isDeer = /^DEER/.test(f.info.type || ''), others = Object.values(S.files).filter((o) => o.path !== f.path && o.info.dim !== 'scan2d' && o.info.type !== 'TimeTrace'), got = f.deerRatio, d = sci.deerState(f), res = d.res, r = got?.res;
  if (!isDeer && !got && !/^(SpinEcho|ODMR|DynamicDecoupling|Rabi)$/.test(f.info.type)) return null;
  const inner = [line('Divide by', list([['', 'nothing'], ...others.map((o) => [o.path, filePresentation(f, o).label])], got?.refPath || '', (v) => sci.divideBy(f, v), { label: 'Reference run' }), { hint: others.length ? '' : 'open the reference run first', title: 'The same scan without the pulses on the electron spin' }),
    s.deerBusy ? waits('Dividing…') : null, s.deerErr ? wrong(s.deerErr) : null,
    r ? [resultFreshness(f, r, got.det).fresh ? null : care('From earlier settings; choose the reference again.'), chart(170, [{ type: 'scatter', mode: 'lines+markers', x: r.x, y: r.ratio, line: { width: 1 }, marker: { size: 4 }, ...(r.sem ? { error_y: { type: 'data', array: r.sem, thickness: 1, width: 0 } } : {}) }], { x: `${f.info.x_label || 'x'}${unitOf(f)}`, y: 'Scan / reference' }),
      note(`${r.x.length} points${r.interpolated ? ', the reference interpolated onto this scan' : ', both on the same x values'}${r.n_dropped ? `, ${r.n_dropped} dropped` : ''}. The error bars combine both SEMs. Shown here only; the plot and the fit are unchanged.${r.note ? ` ${r.note}` : ''}`)] : null];
  const helper = more('electron', 'Free electron line', row(typed(d.B, (v) => { d.B = v; sci.electronLine(f); }, { numeric: true, unit: 'mT', width: 104, 'aria-label': 'Field in mT' }), h('span', { class: 't-to' }, 'or'), typed(d.fGHz, (v) => { d.fGHz = v; sci.electronLine(f); }, { numeric: true, unit: 'GHz', width: 112, 'aria-label': 'Frequency in GHz' })), s.deerResErr ? wrong(s.deerResErr) : null,
    res ? facts([res.f_GHz != null ? [`At ${fmt(res.B_T * 1e3, 5)} mT`, `${fmt(res.f_GHz, 6)} GHz`] : null, res.B_T_from_f != null ? [`For ${fmt(res.f_in_GHz, 6)} GHz`, `${fmt(res.B_T_from_f * 1e3, 6)} mT`] : null]) : null, note('f = g μB B / h with g = 2.0023. A check for a measured dip, not proof of what the spin is.'));
  return isDeer || got ? part('Divide by a reference', inner, helper) : more('deer', 'Divide by a reference', inner, helper);
}
const unitOf = (f) => (f.info.x_unit ? ` (${prettyUnit(f.info.x_unit)})` : '');
