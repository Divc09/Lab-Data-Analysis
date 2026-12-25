// The fit tools: Model (which curve), Range (what is fitted, start values), Details (every number of the result).
import { call } from './api.js';
import { S, commit, emit, detLabel, defaultFitSpec } from './state.js';
import { h, fmt, num, clone, toast, typeName } from './util.js';
import { btn, iconBtn, pick, list, cards, line, switchLine, over, typed, facts, note, care, row, more, part, head, table, doing, waits } from './ui.js';
import { kindOf, family, setSpec, restoreFit, runFitScoped, fitScopeAll, exprParams, xField } from './fitting.js';
import { modelName, modelEquation, equationTerms } from './modelinfo.js';
import { chiOf, weightsKey, weightsNow, weightsUsed } from './science.js';
import { trial, fitPicture, tryAll, triesAll } from './trials.js';
import { resultLines, rangeText } from './plotstyle.js';
import { displayValue, parameterUnit, prettyUnit, xDisplay } from './unitdisplay.js';
import { comparisonFiles, filePresentation, fitPlan, fewPoints } from './seriescontrol.js';
import { finiteExtent } from './numeric.js';
import { isNormalizedT1 } from './fitdisplay.js';
import { fitTargetLabel } from './iterations.js';
import { lightOf } from './ttlight.js';
import { mainLine } from './headline.js';
import { shortWords } from './resultcard.js';
import { copyText } from './export.js';

// ------------------------------------------------------------------ Model
// Per kind of measurement: which setting chooses the curve, and the choices [value, name, what it means].
const CURVES = {
  T1: ['t1_family', [['Regular exponential', 'Exponential', 'One rate for everything'], ['Stretched exponential', 'Stretched', 'Many different rates at once, such as an ensemble of NVs: exp(−(t/T1)ⁿ)']]],
  Rabi: ['rabi_mode', [['Auto compare', 'Best of all', 'Fits every Rabi curve and keeps the best by fit quality and BIC'], ['Adaptive pulse-area (recommended)', 'Changing rate', 'A delay, a stretched decay and a rotation rate that changes smoothly with the pulse length'],
    ['Phase-ramp', 'Soft start', 'The rotation builds up over the start of the pulse'], ['Long damped Rabi', 'Long decay', 'Leans on the first oscillations of a long, strongly decayed scan'], ['Chirped cosine', 'Linear drift', 'The Rabi rate changes linearly'], ['Constant-frequency damped cosine', 'Damped cosine', 'The plain textbook curve']]],
  Ramsey: ['ramsey_model', [['Auto', 'Best of all', 'One line and ¹⁴N, each with and without a slow drift, and two free lines; keeps the lowest BIC'], ['Simple damped cosine', 'One line', 'A single damped cosine'], ['Damped cosine + drift', 'One line, drift', 'With a slow baseline drift'], ['N14 hyperfine', '¹⁴N', 'Three lines 2.16 MHz apart'],
    ['N14 hyperfine + drift', '¹⁴N, drift', 'Three lines and a slow drift'], ['N15 hyperfine', '¹⁵N', 'Two lines 3.03 MHz apart. Not tried by Best of all'], ['N15 hyperfine + drift', '¹⁵N, drift', 'Two lines and a slow drift'], ['Extended', 'Two lines', 'Two free frequencies and a drift']]],
};
const EXPERIMENTS = ['Ramsey', 'Rabi', 'SpinEcho', 'DynamicDecoupling', 'T1', 'ODMR', 'DEERFrequency', 'DEERDuration', 'DEERDecay', 'DEERPosition', 'LineScan', 'TimeTrace'];
const usual = (f, fam) => (kindOf(f) === 'tt' ? 'Exponential decay' : { T1: 'T1 curve', Rabi: 'Rabi oscillation', Ramsey: 'Ramsey fringes', ODMR: 'Resonance lines', SpinEcho: 'Echo decay', LineScan: 'One peak', CustomSequence: 'Nothing (plot only)' }[fam] || `${typeName(fam)} curve`);

function curveCards(f, fam) {
  const s = f.fitSpec, def = CURVES[fam]; if (!def) return null;
  const [key, options] = def, fit = f.fit[f.detector], fresh = fit && !f.fitStale, best = {};
  const tries = options.map(([v]) => (v === s[key] && fresh ? fit : trial(f, { [key]: v })));
  const bics = tries.map((t) => (t && Number.isFinite(t.bic) ? t.bic : NaN)), low = Math.min(...bics.filter(Number.isFinite));
  const many = options.length > 4, now = options.findIndex(([v]) => v === s[key]), say = [];
  if (fam === 'T1' && tries[0] && tries[1] && tries.every((t) => t.success !== false)) {
    const d = tries[0].bic - tries[1].bic, n = tries[1].params.find((p) => p.name === 'n');
    say.push(Math.abs(d) < 2 ? 'Both curves fit equally well, so the simpler one is enough.' : d > 0 ? `Stretched fits better (BIC lower by ${fmt(d, 2)})${n ? `, with a stretch of ${displayValue(n.value, n.error, '', {}).text.trim()}` : ''}.` : `The plain exponential is preferred (BIC lower by ${fmt(-d, 2)}).`);
  }
  best.i = bics.indexOf(low);
  if (many && !tries.includes(undefined)) { // what the choice of the curve itself does to the value
    const got = tries.map((t) => t && t.status !== 'FAIL' && mainLine(t, f.info)).filter(Boolean), l = fit && mainLine(fit, f.info), v = got.filter((q) => q.key === l?.key).map((q) => q.value), a = Math.min(...v), b = Math.max(...v);
    if (v.length > 2 && l.err > 0 && b - a > 3 * l.err) { const d = displayValue(b, null, l.unit === '-' ? '' : l.unit, {}), k = d.withUnit.slice(d.text.length); say.push(`${l.label} runs from ${fmt(a * (Number(d.text) / b || 1), 4)} to ${fmt(Number(d.text) || b, 4)}${k} between these curves, more than its error of ${displayValue(l.err, null, l.unit === '-' ? '' : l.unit, {}).withUnit}. The choice of the curve matters here.`); }
  }
  return [cards(options.map(([v, name, title], i) => {
    const t = tries[i], l = t && mainLine(t, f.info), small = t === null ? 'no fit' : l ? shortWords(l, f).replace(many ? / (?:± [^ ]+|\+\S+ −\S+)/ : /^$/, '') : '';
    return [v, name, fitPicture(t, { w: many ? 84 : 120, h: many ? 46 : 68, faint: i !== now, points: f.data[f.detector]?.proc }), small, `${title}${Number.isFinite(bics[i]) ? `\nBIC ${bics[i] === low ? 'lowest of these' : `${fmt(bics[i] - low, 3)} above the lowest`}` : ''}`];
  }), s[key], (v) => setSpec(f, { [key]: v }, 'model'), { label: 'Curve', cls: many ? 'many' : '' }), say.map((t) => note(t)),
    fresh && tries.some((t) => t === undefined) ? row(triesAll(f) ? waits('Trying the other curves…') : btn('Try the other curves', () => tryAll(f), { kind: 'line', title: `Fits these points with every curve, one after the other, to compare them. The last fit took ${fmt(fit.elapsed_s, 2)} s. Your result stays as it is.` })) : null];
}

export function modelTool(f) {
  const s = f.fitSpec, fam = family(f), k = kindOf(f), fit = f.fit[f.detector], set = (patch, label) => setSpec(f, patch, label);
  const auto = s.model === 'Auto', files = comparisonFiles(f), all = fitScopeAll(f), busy = f.fitting || f.compareFitting, w = weightsNow(f, fam);
  const eq = fit && !f.fitStale ? modelEquation(fit.model, fit.params) : '';
  if (fewPoints(f) && !fit) return [note(`${f.data[f.detector]?.raw?.x?.length === 1 ? 'One point is' : `${f.data[f.detector]?.raw?.x?.length} points are`} too few for a curve: a fit needs at least five. The mean stands above; compare the run with its neighbours to see what changes.`)];
  const pictures = auto ? curveCards(f, fam) : null, choose = line('Curve', list([['Auto', usual(f, fam)], ['GaussianPeaks', 'Gaussian peaks'], ['CustomModel', 'My own formula']], s.model, (v) => set({ model: v }, 'model'), { label: 'Curve' }));
  const own = [];
  if (auto && fam === 'ODMR') own.push(over('Lines', pick([['auto', 'Auto', 'As many as the data support, up to 8. A new line must lower the BIC by about 10 and stand out from the scatter; pick a number to force it.'], ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, String(n)])], s.odmr_auto_peaks ? 'auto' : s.odmr_peaks,
    (v) => set(v === 'auto' ? { odmr_auto_peaks: true } : { odmr_auto_peaks: false, odmr_peaks: v, odmr_multi: v > 1 }), { label: 'Lines', cls: 'wide' })),
    line('They are', pick([['Auto', 'Auto'], ['Dip', 'Dips'], ['Peak', 'Peaks']], s.odmr_polarity, (v) => set({ odmr_polarity: v }))));
  if (auto && fam === 'T1') own.push(line('Data', pick([['Auto', 'Auto', 'The measured values, as a rise or a decay by which way they go'], ['Direct T1', 'As measured'], ['Normalize then 1-data', '1 − data', 'Scaled to 0…1 first, then 1 − data. The usual rise and decay give the same T1.']], s.t1_prep, (v) => set({ t1_prep: v }))));
  if (auto && fam === 'SpinEcho') own.push(line('Shape of the decay', pick([['', 'Free'], [1, 'n = 1'], [2, '2'], [3, '3']], s.params?.n?.lock ? s.params.n.value : '', (v) => { const params = { ...clone(s.params || {}), n: v === '' ? undefined : { value: v, lock: true } }; if (v === '') delete params.n; set({ params }); }), { title: 'exp(−(τ/T2)ⁿ). The delay τ is one arm, so over the whole evolution 2τ the T2 is twice the value shown.' }));
  if (s.model === 'GaussianPeaks') own.push(over('Peaks', pick([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, String(n)]), s.peaks, (v) => set({ peaks: v }), { label: 'Peaks', cls: 'wide' })), note('Bright Gaussians on one flat background. A fitted peak is not proof of a separate emitter.'));
  if (s.model === 'CustomModel') own.push(...formula(f, set));
  return [
    pictures || choose,
    auto && fam === 'CustomSequence' ? note(`The saved sequence swept ${f.info.metadata?.swept_pulse ? `“${f.info.metadata.swept_pulse}”` : 'no RF pulse'}, so no usual curve applies. Pick another below to fit it anyway.`) : null,
    own,
    eq ? h('div', { class: 't-eq', title: `${modelName(fit.model, fit.params)}. t or x is the scan axis in the file’s own units.` }, equationTerms(eq).map((t) => h('span', { class: t.length > 30 ? 'long' : '' }, t))) : null,
    f.info.dim === 'scan2d' || !(w.sem || w.shot || w.now !== 'none') ? null : over('Weights', pick([['none', 'Equal', 'Every point counts the same; errors come from the scatter around the curve'], w.sem || w.now === 'sem' ? ['sem', 'Iteration SEM', 'Points whose iterations disagree count less; errors come from the SEM, and χ² is reported'] : null, w.shot || w.now === 'shot' ? ['shot', 'Shot noise', 'By the photons counted at every point; works with one iteration too'] : null], w.now,
      (v) => set({ [weightsKey(fam)]: v !== 'none', weights_from: v === 'shot' ? 'shot' : undefined }), { label: 'Weights', cls: 'wide' }), { title: 'How much each point counts. The choices can give different values, so say which one a number came from.' }),
    w.missing ? note(w.wanted === 'sem' ? 'Iteration SEM needs at least two iterations, which this file does not have.' : 'Shot noise needs the saved photon counts, which this file does not have.') : w.now === 'sem' && w.shot && f.data[f.detector]?.iterations?.selected?.length < 5 && f.mode === 'contrast' ? note(fam === 'Rabi' ? 'The SEM of so few iterations is itself rough, so every point counts almost the same.' : 'The SEM of so few iterations is itself rough. Shot noise is steadier here.') : null,
    s.fit_smoothed && w.now !== 'none' ? note('Weights are ignored while the smoothed data are fitted.') : null,
    files.length > 1 ? over('Runs', pick([['all', files.length === 2 ? 'Both runs' : `All ${files.length} runs`], ['primary', 'Only this one']], all ? 'all' : 'primary', (v) => { f.display.fitScope = v; emit('insp'); }, { label: 'Runs to fit', cls: 'wide' })) : null,
    row(doing(all ? `Fit all ${files.length}` : 'Fit', busy ? 'Fitting…' : false, () => runFitScoped(f), { kind: 'main', title: 'Ctrl+F' }), btn('Try harder', () => runFitScoped(f, { robust: true }), { kind: 'line', disabled: busy, title: 'Fits subsets of the data from many starts and keeps the curve that best describes all of it (Ctrl+Shift+F)' })),
    files.length > 1 && all ? plansNote(f, files) : null,
    more('model', 'More',
      pictures ? choose : null,
      line('Treat the run as', list([['', `${typeName(f.info.type)} (saved)`], ...EXPERIMENTS.map((t) => [t, typeName(t)])], s.experiment, (v) => { commit('experiment'); f.fitSpec.experiment = v; emit(); }, { label: 'Treat the run as' }), { title: 'What the file says it is. Another choice brings that measurement’s curves.' }),
      auto && fam === 'ODMR' && k === '1d' ? [centreRanges(f, set), pickPeaks(f)] : null),
  ];
}
// What each of the compared runs is fitted with, when they differ.
function plansNote(f, files) {
  const plans = files.map((o) => ({ o, ...fitPlan(f, o) }));
  if (plans.every((p) => p.model === plans[0].model && !p.source.startsWith('own'))) return null;
  return table(null, plans.map((p) => ({ cells: [filePresentation(f, p.o).label, p.model], title: p.source })), { label: 'What each run is fitted with', cls: 'words' });
}
function formula(f, set) {
  const s = f.fitSpec, area = h('textarea', { class: 'u-area mono', rows: 2, spellcheck: 'false', 'aria-label': 'Formula in x' }, s.custom_expr);
  area.addEventListener('change', () => set({ custom_expr: area.value, custom_params: exprParams(area.value, s.custom_params) }));
  area.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); });
  if (!s.custom_params.length) s.custom_params = exprParams(s.custom_expr);
  return [over('y =', area, { title: 'In x (or t). exp, log, sqrt, sin, cos, tan, abs and clip work as in numpy; every other name is fitted.' }),
    table(['Fitted', 'Start', 'Min', 'Max'], s.custom_params.map((p) => [p.name, ...['seed', 'min', 'max'].map((q) => typed(p[q] ?? '', (v) => { p[q] = num(v); set({}); }, { numeric: true, placeholder: q === 'seed' ? '1' : 'none', 'aria-label': `${p.name} ${q}` }))]), { label: 'Parameters of the formula', cls: 'fields' })];
}
// Where line n may lie, in the units of the file.
function centreRanges(f, set) {
  const ranges = (f.fitSpec.odmr_ranges || []).filter((r) => r && r[0] != null && r[1] != null), unit = prettyUnit(f.info.x_unit), draft = (f.odmrRangeDraft ||= [null, null]);
  const add = () => { const [lo, hi] = draft; if (lo == null || hi == null) { toast('Enter both ends first.'); return; } f.odmrRangeDraft = [null, null]; set({ odmr_ranges: [...ranges, [Math.min(lo, hi), Math.max(lo, hi)]] }); };
  return part(head('Where the lines may be', h('small', { class: 't-unit' }, unit)),
    ranges.map((r, i) => line(`Line ${i + 1}`, row(h('span', { class: 't-num' }, `${fmt(r[0], 6)} to ${fmt(r[1], 6)}`), iconBtn('close', `Remove range ${i + 1}`, () => set({ odmr_ranges: ranges.filter((_, j) => j !== i) }), { size: 13 })))),
    row(typed(draft[0] ?? '', (v) => { draft[0] = num(v); }, { numeric: true, unit, width: 96, placeholder: 'from', 'aria-label': 'Range start' }), typed(draft[1] ?? '', (v) => { draft[1] = num(v); }, { numeric: true, unit, width: 96, placeholder: 'to', 'aria-label': 'Range end' }), btn(`Limit line ${ranges.length + 1}`, add, { kind: 'line' })));
}
// Positions of the highest or lowest points, without a model and without errors.
function pickPeaks(f) {
  const o = (f.peakPickOpts ||= { prominence: 8, smoothed: !!f.fitSpec.fit_smoothed }), res = f.peakPick?.[f.detector], mark = JSON.stringify([f.mode, f.proc]), unit = f.info.x_unit || '';
  const run = async () => {
    const r = await call('odmr_pick_peaks', { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc, polarity: f.fitSpec.odmr_polarity, ranges: (f.fitSpec.odmr_ranges || []).filter((q) => q && (q[0] !== null || q[1] !== null)), smoothed: o.smoothed, prominence: o.prominence / 100 }, { label: 'Picking peaks' });
    (f.peakPick ||= {})[f.detector] = { ...r, signature: mark }; f.layers.picked = true; emit();
  };
  return part('Peaks without a fit', line('Stand out by at least', typed(o.prominence, (v) => { o.prominence = Math.max(0.1, Math.min(100, num(v) || 8)); }, { numeric: true, unit: '%', width: 74 }), { title: 'Of the whole height of the scan' }),
    f.data[f.detector]?.proc?.smoothing_window > 1 ? switchLine('On the smoothed data', o.smoothed, (v) => { o.smoothed = v; emit('insp'); }) : null,
    row(btn(res ? 'Pick again' : 'Pick peaks', run, { kind: 'line' }), res ? btn('Copy', () => copyText(res.peaks.map((p) => `${p.x}\t${p.y}`).join('\n'), 'Peak positions copied')) : null),
    res ? [res.signature !== mark ? care('The processing changed since; pick again.') : null, note(res.peaks.length ? `${res.peaks.map((p) => fmt(p.x, 7)).join(', ')} ${unit}` : 'None stands out that much.'), switchLine('Mark them on the plot', f.layers.picked !== false, (v) => { f.layers.picked = v; emit(); })] : null);
}

// ------------------------------------------------------------------ Range: what is fitted, and from where
export function startTool(f) {
  const s = f.fitSpec, fam = family(f), tt = kindOf(f) === 'tt', fit = f.fit[f.detector], set = (patch, label) => setSpec(f, patch, label);
  const xs = f.data[f.detector]?.proc?.x || [], [lo, hi] = xs.length ? finiteExtent(xs) : [null, null], ax = xField(f), unit = ax.unit, native = (r) => r?.map(tt ? (v) => v * (f.tt.unit === 'min' ? 60 : 1) : xDisplay(f, comparisonFiles(f)).inverse).sort((a, b) => a - b);
  const inside = xs.filter((x) => (s.range_min == null || x >= s.range_min) && (s.range_max == null || x <= s.range_max)).length, whole = s.range_min == null && s.range_max == null, win = f.data[f.detector]?.proc?.smoothing_window || 1;
  return [
    part(head('Fit range', h('small', { class: 't-unit' }, whole ? 'all points' : `${inside} of ${xs.length} points`)),
      row(typed(ax.show(s.range_min), (v) => set({ range_min: ax.read(num(v)) }, 'fit range'), { numeric: true, unit, placeholder: lo == null ? 'start' : fmt(ax.show(lo), 5), 'aria-label': 'Fit from' }), h('span', { class: 't-to' }, 'to'), typed(ax.show(s.range_max), (v) => set({ range_max: ax.read(num(v)) }, 'fit range'), { numeric: true, unit, placeholder: hi == null ? 'end' : fmt(ax.show(hi), 5), 'aria-label': 'Fit to' })),
      row(btn('All', () => set({ range_min: null, range_max: null }, 'fit range'), { kind: 'line', disabled: whole }), btn('What is in view', () => { const r = native(f.xrange); set({ range_min: r?.[0] ?? null, range_max: r?.[1] ?? null }, 'fit range'); }, { kind: 'line', disabled: !f.xrange, title: 'Zoom the plot first; then only what you see is fitted' }), btn('First 20 %', () => set({ range_min: null, range_max: lo + 0.2 * (hi - lo) }, 'fit range'), { kind: 'line', disabled: !xs.length })),
      note('Or pull the two handles on the plot.'),
      tt && lightOf(f)?.spans?.length ? switchLine('Only while the 488 was on', s.lit_only !== false, (v) => set({ lit_only: v })) : null),
    startValues(f, fit),
    more('start', 'More',
      line('Start from', typed(s.multistart, (v) => set({ multistart: Math.max(4, num(v) || 12) }), { numeric: true, unit: 'places', width: 96 }), { title: 'How many different start values are tried. More takes longer and finds the best curve more surely.' }),
      fam === 'Rabi' ? [line('Dead time', typed(s.dead_time_ns || '', (v) => set({ dead_time_ns: num(v) || 0 }), { numeric: true, unit: 'ns', width: 96, placeholder: 'fitted' }), { title: 'The part of a pulse that does not turn the spin' }),
        switchLine('Hold π and π/2 fixed', s.pi_lock, (v) => set({ pi_lock: v })), s.pi_lock ? row(typed(s.pi_ns, (v) => set({ pi_ns: num(v) }), { numeric: true, unit: 'ns π', 'aria-label': 'π time' }), typed(s.pi2_ns, (v) => set({ pi2_ns: num(v) }), { numeric: true, unit: 'ns π/2', 'aria-label': 'π/2 time' })) : null] : null,
      switchLine('Fit the smoothed data', s.fit_smoothed, (v) => { if (v) f.layers.smooth = true; set({ fit_smoothed: v }); emit(); }, { hint: s.fit_smoothed ? 'The quoted errors are too small' : `${win} points, set under Process`, title: 'Smoothing makes neighbouring points alike, so the errors come out too small. No corrected error is given, and weights do not apply.' }),
      f.proc.steps.length ? switchLine('Fit the transformed data', s.fit_transformed, (v) => set({ fit_transformed: v }), { hint: `${f.proc.steps.length} step${f.proc.steps.length > 1 ? 's' : ''} under Process` }) : null,
      f.info.detectors.length > 1 && !tt ? switchLine('Fit both detectors', s.apply_both, (v) => set({ apply_both: v })) : null),
    presets(f),
  ];
}
function startValues(f, fit) {
  const s = f.fitSpec;
  if (!fit?.params?.length) return part('Start values', note('They are chosen from the data. After the first fit you can set, limit or hold each one here.'));
  const names = fit.params, set = s.params || {}, any = names.some((p) => set[p.name] && Object.values(set[p.name]).some((v) => v !== null && v !== undefined && v !== false));
  const crossed = (p, patch) => { const { min, max } = { ...(set[p.name] || {}), ...patch }; return min != null && max != null && min > max; };
  const upd = (p, patch) => (crossed(p, patch) ? (toast(`The least ${p.name.replaceAll('_', '')} must be below the greatest.`, 'err'), emit('insp')) : setSpec(f, { params_model: fit.model, params: { ...(s.params || {}), [p.name]: { ...(set[p.name] || {}), ...patch } } }, 'start values'));
  return part(head('Start values and limits', any ? btn('Clear', () => setSpec(f, { params: {}, params_model: undefined }, 'clear limits'), { title: 'Back to values chosen from the data' }) : null),
    table(['', 'Start', 'Min', 'Max', ['Hold', 'Keep this value fixed']], names.map((p) => {
      const e = set[p.name] || {}, unit = parameterUnit(p, f.info), q = (key, place) => typed(e[key] ?? '', (v) => upd(p, { [key]: num(v) }), { numeric: true, unit: '', placeholder: place, 'aria-label': `${p.name} ${key}` });
      return { cells: [h('td', {}, (p.symbol || p.name).replaceAll('_', ''), unit && unit !== '-' && !/^dimensionless/.test(unit) ? h('small', {}, prettyUnit(unit)) : null), q('value', fmt(p.value, 4)), q('min', 'none'), q('max', 'none'), h('button', { type: 'button', class: `u-check ${e.lock ? 'on' : ''}`, role: 'checkbox', 'aria-checked': String(!!e.lock), 'aria-label': `Hold ${p.name}`, onclick: () => upd(p, { lock: !e.lock, value: e.value ?? p.value }) })], title: p.desc };
    }), { label: 'Start values and limits', cls: 'fields' }),
    row(btn('Start from this result', () => setSpec(f, { params_model: fit.model, params: Object.fromEntries(names.map((p) => [p.name, { ...(set[p.name] || {}), value: p.value }])) }, 'start values'), { kind: 'line' })));
}
// Settings kept under a name, and formulas brought in from a file.
function presets(f) {
  const kept = S.settings.fit_presets || {}, names = Object.keys(kept).sort((a, b) => (kept[b].type === f.info.type) - (kept[a].type === f.info.type) || a.localeCompare(b)), keep = f.keepRange !== false;
  const store = async (next, words) => { S.settings = await call('settings_set', { patch: { fit_presets: next } }); toast(words, 'ok'); emit('insp'); };
  const use = (spec) => { commit('saved settings'); const { type, ...rest } = clone(spec); f.fitSpec = { ...defaultFitSpec(f.info), ...rest, ...(keep ? { range_min: f.fitSpec.range_min, range_max: f.fitSpec.range_max } : {}) }; f.fitStale = !!Object.keys(f.fit).length; emit(); };
  const name = typed('', (v) => { if (v.trim()) store({ ...kept, [v.trim()]: { ...clone(f.fitSpec), type: f.info.type } }, `Saved as “${v.trim()}”.`); }, { placeholder: 'Name these settings', 'aria-label': 'Name for these settings' });
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  file.addEventListener('change', async () => {
    try {
      const j = JSON.parse(await file.files[0].text()), lim = (v) => (v === undefined || v === null || Math.abs(v) >= 1e299 ? null : v);
      if (!j.expression) throw new Error('it has no “expression”');
      setSpec(f, { model: 'CustomModel', custom_expr: j.expression, custom_params: (j.param_names || []).map((n, i) => ({ name: n, seed: j.seed?.[i] ?? 1, min: lim(j.lower?.[i]), max: lim(j.upper?.[i]) })) }, 'own formula');
      toast(`Brought in ${j.name ? `“${j.name}”` : 'the formula'}. It is under Model.`, 'ok');
    } catch (e) { toast(`This file is not a formula: ${e.message}`, 'err'); }
    file.value = '';
  });
  return more('presets', `Saved settings${names.length ? ` (${names.length})` : ''}`,
    names.map((n) => h('div', { class: 't-kept' }, h('button', { type: 'button', title: 'Use these settings', onclick: () => use(kept[n]) }, h('b', {}, n), kept[n].type ? h('small', {}, typeName(kept[n].type)) : null), iconBtn('trash', `Delete ${n}`, () => { const next = { ...kept }; delete next[n]; store(next, `Deleted “${n}”.`); }, { size: 14 }))),
    row(name, btn('Save', () => name.querySelector('input').blur(), { kind: 'line' })),
    names.length ? switchLine('Keep my fit range when using one', keep, (v) => { f.keepRange = v; emit('insp'); }) : null,
    row(btn('Formula from a file…', () => file.click(), { title: 'A JSON file with expression, param_names, seed, lower and upper' }), file));
}

// ------------------------------------------------------------------ Details: every number
export function resultTool(f) {
  const fit = f.fit[f.detector];
  if (!fit) return [note('Every value, its range and the earlier fits will be here.'), row(doing('Fit', f.fitting && 'Fitting…', () => runFitScoped(f), { kind: 'main', title: 'Ctrl+F' }))];
  const show = filePresentation(f, f), lines = resultLines(fit, f.info).filter((l) => l.key !== 'r2'), c = fit.residual_check, hits = fit.bound_hits;
  const target = fitTargetLabel(fit);
  return [
    note([modelName(fit.model, fit.params), target === 'Raw mean' ? '' : target, /^selected |peak\(s\)/.test(fit.selection || '') ? '' : fit.selection].filter(Boolean).join(' · ')),
    fit.status !== 'PASS' && fit.reason ? care(fit.reason) : null,
    fit.provenance?.uncertainty_note ? care(fit.provenance.uncertainty_note) : null,
    table(null, fit.params.map((p) => {
      const unit = parameterUnit(p, f.info), d = displayValue(p.value, p.error, unit, show), [v, e] = d.text.split(' ± '), u = d.unit && d.unit !== '-' && !/^dimensionless/.test(d.unit) ? prettyUnit(d.unit) : '';
      return { title: `${p.desc || ''}\nIn the file’s units: ${p.value} ${unit}`, cells: [(p.symbol || p.name).replaceAll('_', ''), h('td', {}, v, e ? h('i', {}, ` ± ${e}`) : null, u ? ` ${u}` : ''), h('td', { class: p.bound_hit ? 'care' : 'faint' }, p.locked ? 'held' : p.bound_hit ? 'at its limit' : p.error == null ? 'no error' : '')] };
    }), { label: 'Fitted values', cls: 'values' }),
    isNormalizedT1(fit) ? note('A and y0 are in the units of 1 − data, scaled to 0…1.') : null,
    peaks(f, fit, show),
    more('ranges', 'Confidence ranges', ranges(fit, lines, show)),
    more('goodness', 'Goodness of fit', facts([
      ['R²', fmt(fit.r2, 5), 'Share of the variation the curve explains. Near 1 is needed but not enough: a wrong curve also scores high on a large, clean signal.'],
      ['Typical distance (RMSE)', fmt(fit.rmse, 4), 'Root-mean-square distance of the points from the curve, in the units of the data'],
      chiOf(fit, f) !== null ? ['χ² per free point', fmt(chiOf(fit, f), 4), 'About 1 is good; well above 1 the curve misses something or the errors are too small; well below 1 the errors are too large'] : null,
      fit.shot_check ? ['Scatter / shot noise', fmt(fit.shot_check.ratio, 3), `Scatter around the curve over the counting noise of ${fmt(fit.shot_check.sigma, 2)} per point. Expect 1 ± ${fmt(1 / Math.sqrt(2 * fit.shot_check.dof), 2)}.`] : null,
      ['Durbin–Watson', c ? `${fmt(c.dw, 3)} (expect ${fmt(c.dw_expected, 3)})` : fmt(fit.dw, 3), 'Whether neighbouring residuals are alike. Lower than expected: the curve misses a feature or a drift.'],
      ['AIC, BIC', `${fmt(fit.aic, 5)}, ${fmt(fit.bic, 5)}`.replaceAll('-', '−'), 'For choosing between curves on the same data: lower is better, 2 apart is a mild preference and 10 a strong one'],
      ['At a limit', hits ? `${hits} value${hits > 1 ? 's' : ''}` : 'none', 'A value that stopped at its limit is unreliable: widen the limit or hold it'], ['Weights', weightsUsed(fit)]])),
    correlations(fit), candidates(f, fit), calibration(fit),
    more('derived', 'All derived values', facts(Object.entries(fit.metrics || {}).map(([k, v]) => [k.replaceAll('_', ' '), typeof v === 'number' ? fmt(v, 6) : String(v)])), fit.message ? note(/^`\wtol`.* satisfied\.$/.test(fit.message) ? 'The search for the best curve converged.' : fit.message) : null),
    earlier(f),
  ];
}
function ranges(fit, lines, show) {
  const rows = lines.filter((l) => l.ranges), entries = Object.entries(fit.intervals || {}), out = (r, v) => (r.low != null && v < r.low) || (r.high != null && v > r.high);
  if (!rows.length && !entries.some(([, r]) => r.error)) return [];
  return [rows.length ? table(['', '68 %', '95 %'], rows.map((l) => [l.label, ...l.ranges.map((r) => rangeText(r, l.unit, show.units, l.value))]), { label: 'Confidence ranges' }) : null,
    entries.filter(([, r]) => r.error).map(([n, r]) => care(`${n}: ${r.error}`)),
    rows.filter((l) => out(l.ranges[0], l.value)).map((l) => care(`The fitted ${l.label} lies outside its own range: another value stopped at a search limit and held it there. Trust the range.`)),
    entries.filter(([, r]) => Object.keys(r.held || {}).length).map(([n, r]) => care(`${n}: ${Object.entries(r.held).map(([k, v]) => `${k} stopped at its limit of ${fmt(v, 3)}`).join(', ')}. Without that limit the range would be wider.`)),
    note('The value is moved away from the best one while the others are fitted again, until the curve is worse than noise allows. A side without a number cannot be limited by these data. Like the ± errors, this takes the curve to be right and the noise to be independent.')];
}
function correlations(fit) {
  const c = fit.identifiability?.correlation; if (!c) return null;
  return more('corr', 'Parameter correlations', table(['', ...c.names], c.names.map((n, i) => [n, ...c.matrix[i].map((r, j) => h('td', { class: i === j ? 'faint' : Math.abs(r) >= 0.95 ? 'care' : Math.abs(r) >= 0.8 ? '' : 'faint', style: `--r:${Math.abs(i === j ? 0 : r).toFixed(2)}` }, i === j ? '1' : fmt(r, 2).replace('-', '−')))]), { label: 'Parameter correlations', cls: 'heat' }), note('Above 0.95 the data pin down a mixture of the two better than either one.'));
}
function candidates(f, fit) {
  const rows = fit.candidates; if (!rows?.length) return null;
  const low = Math.min(...rows.filter((r) => !r.skipped && Number.isFinite(r.bic)).map((r) => r.bic));
  return more('candidates', `Models compared (${rows.length})`, table(['', 'R²', ['ΔBIC', 'Above the lowest; more than about 10 is strong evidence against'], ['Free', 'Free values'], ['At a limit', 'Values that stopped at a limit']], rows.map((r) => ({ on: r.chosen, title: `${modelEquation(r.model)}${r.converged === false ? '\nDid not converge' : ''}`,
    cells: r.skipped ? [r.role || r.model, h('td', { colspan: 4, class: 'faint' }, `skipped: ${r.skipped}`)] : [r.role ? `${r.role} (${modelName(r.model)})` : modelName(r.model), fmt(r.r2, 4), Number.isFinite(r.bic) ? fmt(r.bic - low, 3) : '–', r.free_params ?? '–', String(r.bound_hits ?? '–')] })), { label: 'Models compared' }), fit.selection ? note(`Rule: ${fit.selection}`) : null);
}
function peaks(f, fit, show) {
  const rows = fit.peak_review; if (!rows?.length) return null;
  const unit = f.info.x_unit || '', v = (x, e) => { const d = displayValue(x, e, unit, show), [a, b] = d.text.split(' ± '); return h('td', {}, `${a} ${prettyUnit(d.unit || '')}`, b ? h('small', {}, `± ${b}`) : null); };
  return part('Lines', table(['', 'Centre', 'FWHM', 'Height', ['Misfit', 'Residuals within ±2 FWHM of the line over those of the whole scan']], rows.map((r, i) => ({ title: r.flags.join('\n') || `${r.points} points within ±2 FWHM`, cells: [String(i + 1), v(r.center, r.center_err), v(r.fwhm, r.fwhm_err), fmt(r.amplitude, 3), h('td', { class: r.flags.length ? 'care' : '' }, r.rms_ratio == null ? '–' : `${fmt(r.rms_ratio, 2)}×`)] })), { label: 'Lines' }),
    rows.flatMap((r, i) => r.flags.map((t) => care(`Line ${i + 1}: ${t}`))));
}
function calibration(fit) {
  const c = fit.rabi_calibration; if (!c || !Object.keys(c.values || {}).length) return null;
  const x = c.context || {}, text = () => [`Rabi calibration · ${x.source} · ${x.detector || ''} · ${x.observable}`, ...Object.entries(c.values).map(([k, q]) => `${k} = ${fmt(q.value, 6)} ns${q.error ? ` ± ${fmt(q.error, 3)} ns (${q.error_kind})` : ''}  [${q.definition}]`),
    `Model: ${modelName(x.model)} (${x.model}), ${modelEquation(x.model)}; ${x.selection || ''}`, `Quality: ${c.quality.status}, R² ${fmt(c.quality.r2, 4)}, ${c.quality.converged ? 'converged' : 'did not converge'}, parameters at a limit: ${c.quality.bound_hits}`,
    `Acquired ${x.acquired || 'unknown'} (${x.acquired_source}); fitted ${x.fitted_at}; scan ${fmt(x.scan_ns[0], 5)}–${fmt(x.scan_ns[1], 5)} ns, ${x.points} points, ${x.iterations ?? '?'} iterations`, x.rf_frequency_ghz ? `RF ${x.rf_frequency_ghz} GHz` : '', x.source_sha256 ? `Source SHA-256 ${x.source_sha256}` : '', x.path || ''].filter(Boolean).join('\n');
  return more('calibration', 'Calibration for pulses', table(null, Object.entries(c.values).map(([k, q]) => ({ title: q.definition, cells: [k.replace(/_ns$/, '').replaceAll('_', ' '), h('td', {}, `${fmt(q.value, 5)} ns`, q.error ? h('i', {}, ` ± ${fmt(q.error, 2)}`) : null), h('td', { class: 'faint' }, q.error_kind === 'frequency only' ? 'from the rate only' : '')] })), { label: 'Calibration' }), row(btn('Copy with its context', () => copyText(text(), 'Rabi calibration copied'), { kind: 'line' })));
}
function earlier(f) {
  if (f.fitHistory.length < 2) return null;
  return more('earlier', `Earlier fits (${f.fitHistory.length})`, table(null, f.fitHistory.map((e) => { const l = mainLine(e.res, f.info); return { on: f.fit[e.det] === e.res, title: `${modelName(e.res.model, e.res.params)}, R² ${fmt(e.res.r2, 4)}\nClick to go back to it`, run: () => restoreFit(f, e),
    cells: [e.at, f.info.detectors.length > 1 ? detLabel(f, e.det) : modelName(e.res.model, e.res.params), l ? shortWords(l, f) : `R² ${fmt(e.res.r2, 4)}`] }; }), { label: 'Earlier fits', cls: 'words' }));
}
