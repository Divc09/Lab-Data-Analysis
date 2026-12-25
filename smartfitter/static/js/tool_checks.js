// Checks (can this result be trusted?) and Plan (how much longer to measure, and where).
import { commit, emit, resultFreshness } from './state.js';
import { call } from './api.js';
import { h, fmt, fmtPm, num } from './util.js';
import { btn, list, line, switchLine, typed, facts, note, care, wrong, waits, row, more, part, head, table, doing, finding } from './ui.js';
import { kindOf, family, fittedSpec, runFit, runFitScoped, prepareFitSpec } from './fitting.js';
import * as sci from './science.js';
import { displayUnit, displayValue, parameterUnit, prettyUnit, unitGroup, unitScale, xDisplay } from './unitdisplay.js';
import { comparisonFiles, filePresentation } from './seriescontrol.js';
import { planOf, planStale, specFor, runConvergence, runPoints, openConvergencePlot, isLocation, iterationsFor, fmtDuration, fmtTesla } from './planning.js';
import { openColour, loadColour, colourChanges, twoProcesses, hasColour } from './colourshift.js';
import { chart } from './minichart.js';
import { copyText } from './export.js';
import { plotDiv } from './analyze.js';

// ------------------------------------------------------------------ Checks
// What there is to say about a result: [state, name, words, ...buttons]. The number of 'care' ones is shown on the tool.
export function findings(f) {
  const fit = f.fit?.[f.detector], out = []; if (!fit || fit.nothing_found) return out;
  const c = fit.residual_check, noise = f.data[f.detector]?.noise, shown = kindOf(f) === '1d' ? xDisplay(f, comparisonFiles(f)) : { transform: (x) => x, unit: f.info.x_unit || 's' };
  const at = (x) => `${fmt(shown.transform([x])[0], 4)} ${prettyUnit(shown.unit || '')}`.trim(), chance = (p) => (p < 0.001 ? 'under 0.1 %' : `${fmt(100 * p, 2)} %`), smoothed = fit.provenance?.fit_target === 'smoothed';
  if (f.fitStale) out.push(['care', 'Out of date', 'Settings changed since this fit.']);
  if (fit.success === false) out.push(['care', 'The search did not finish', 'Try harder, or give it start values under Range.']);
  const strip = f.layers.res ? null : btn('Show residuals', () => { f.layers.res = true; f.layersTouched = true; emit(); }, { kind: 'line' });
  if (smoothed) out.push(['idle', 'Residuals', 'Not checked: smoothing makes neighbouring points alike.']);
  else if (c && c.p_low != null) {
    if (c.p_low < 0.01) out.push(['care', 'The curve misses something', `Neighbouring residuals follow each other (by chance: ${chance(c.p_low)}), so the quoted errors are probably too small.`, strip]);
    else if (c.p_high < 0.01) out.push(['care', 'Residuals alternate', `From point to point, more than noise does (by chance: ${chance(c.p_high)}).`, strip]);
    else out.push(['good', 'Residuals look like noise', '']);
    if (c.outliers.length) out.push(['care', c.outliers.length === 1 ? 'One point is far off' : `${c.outliers.length} points are far off`, c.outliers.slice(0, 3).map((o) => `${at(o.x)} (${Math.abs(o.t) > 20 ? 'over 20' : fmt(Math.abs(o.t), 2)}σ)`).join(', ') + (c.outliers.length > 3 ? ' and more' : ''), btn('Mark', () => markOutliers(f, c.outliers), { kind: 'line', title: 'Pins them on the plot, where they can be left out' })]);
  }
  const shot = fit.shot_check, chi = fit.extras?.reduced_chi2;
  if (sci.failsShotNoise(fit)) out.push(['care', 'More than counting noise', `The points scatter ${fmt(shot.ratio, 3)}× their shot noise around the curve. ${noise && noise.ratio < 1.15 ? 'The iterations agree with each other, so the real curve has another shape.' : ''}`]);
  else if (shot && !smoothed) out.push(['good', 'Scatter matches the counting noise', `${fmt(shot.ratio, 2)}× the shot noise.`]);
  else if (Number.isFinite(chi)) out.push([chi > 3 ? 'care' : 'good', chi > 3 ? 'Points miss by more than their errors' : 'Scatter matches the error bars', `χ² per free point ${fmt(chi, 3)}.`]);
  if (fit.bound_hits) out.push(['care', `${fit.bound_hits} value${fit.bound_hits > 1 ? 's' : ''} at a limit`, `${fit.params.filter((p) => p.bound_hit).map((p) => p.name).join(', ')}: unreliable. Widen the limit or hold it under Range.`]);
  (fit.identifiability?.warnings || []).forEach((w) => out.push(['care', 'Poorly pinned down', w]));
  if (noise) { const t = sci.noiseText(noise), fine = noise.ratio - 3 * noise.error <= 1.05; out.push([fine ? 'good' : 'idle', fine ? 'Iterations agree' : 'Iterations differ', t.replace(/^Iterations scatter/, 'They scatter')]); }
  const shift = f.info.type === 'T1' && hasColour(f) ? loadColour(f) : null;
  if (colourChanges(shift) && twoProcesses(shift)) out.push(['care', 'More than one process', `The two detectors do not follow the same course (${fmt(Math.sqrt(shift.same_course.chi2), 3)}× shot noise): charge-state changes may add to the spin relaxation.`, btn('Plot', () => openColour(f), { kind: 'line' })]);
  return out;
}
function markOutliers(f, list) {
  const xs = f.data[f.detector]?.proc?.x || [], trace = plotDiv().data?.find((t) => t.meta?.key === 'data'); if (!trace) return;
  f.pins = list.map((o) => xs.findIndex((x) => Math.abs(x - o.x) <= 1e-9 * Math.max(1, Math.abs(o.x)))).filter((i) => i >= 0 && i < trace.x.length).map((i) => ({ x: trace.x[i], y: trace.y[i], i, key: 'data' }));
  f.layers.res = true; f.layersTouched = true; emit();
}
// When a fit leaves more than shot noise the next curve of the same kind is tried (one more line, a stretched
// exponential). It is offered only when it clearly does better, and never replaces the accepted fit by itself.
const others = new WeakMap(); // fit -> null while asking, then { found }
function better(f, fit) {
  const peaks = fit.model === 'GaussianPeaks';
  if (!(peaks ? fit.extras?.shape_note || fit.residual_check?.p_low < 0.01 : sci.failsShotNoise(fit) && /^(ODMR|T1)/.test(fit.model)) || fit.analysis?.settings?.robust) return null;
  if (!others.has(fit)) {
    others.set(fit, null);
    call('fit_alternative', { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc, spec: fit.analysis?.settings || f.fitSpec }, { quiet: true }).then((found) => others.set(fit, { found }), () => others.set(fit, { found: null })).finally(() => emit('insp'));
  }
  const a = others.get(fit)?.found; if (!a) return null;
  return finding('idea', `Try ${a.label}`, peaks ? `It follows the measured shape better (BIC lower by ${fmt(a.bic_gain, 3)}). Along z a second peak often comes from the optics, not from a second particle.` : `The scatter drops to ${fmt(a.new_ratio, 3)}× shot noise (BIC lower by ${fmt(a.bic_gain, 3)}).`,
    btn('Fit it', () => { commit('model'); Object.assign(f.fitSpec, a.patch); runFit(f); }, { kind: 'line', disabled: !!f.fitting }));
}
export function checksTool(f) {
  const fit = f.fit[f.detector]; if (!fit) return [note('The residuals, the noise and the errors of the fit are judged here.'), row(doing('Fit', f.fitting && 'Fitting…', () => runFitScoped(f), { kind: 'main', title: 'Ctrl+F' }))];
  const found = findings(f), order = { care: 0, idle: 1, good: 2 };
  return [h('div', { class: 't-finds' }, better(f, fit), [...found].sort((a, b) => order[a[0]] - order[b[0]]).map(([state, name, says, ...right]) => finding(state, name, says, ...right))),
    boot(f, fit), kindOf(f) === '1d' ? rangeMatters(f, fit) : null];
}
function boot(f, fit) {
  const s = sci.sci(f), det = f.detector, b = f.boot?.[det], show = filePresentation(f, f), n = s.nBoot ?? 200;
  const out = [row(doing(b ? 'Run again' : 'Run', s.bootBusy ? 'Refitting…' : false, () => sci.runBootstrap(f, fit, fittedSpec(f, fit)), { disabled: f.fitting }), typed(n, (v) => { s.nBoot = Math.max(10, Math.round(num(v) || 200)); emit('insp'); }, { numeric: true, unit: 'refits', width: 104, 'aria-label': 'Number of refits' })),
    b ? null : note('Fits many versions of the data drawn from the iterations or the residuals. How much the values spread is their error, without assuming a straight-line law. 30 refits give a first idea; 200 take a minute or more.'), s.bootErr ? wrong(s.bootErr) : null];
  if (b) {
    const r = b.res, units = Object.fromEntries(fit.params.map((p) => [p.name, parameterUnit(p, f.info)])), native = (name) => (unitGroup(units[name]) ? units[name] : '');
    const wide = Object.entries(r.params || {}).filter(([, p]) => p.std > 2 * p.analytic_error && p.analytic_error > 0).map(([name]) => name);
    if (b.parentSignature !== fit.analysis?.signature || !resultFreshness(f, r, det).fresh) out.push(care('From an earlier fit; run again.'));
    out.push(table(['', 'Fit', 'Spread', ['16 to 84 %', 'The middle 68 % of the refits']], Object.entries(r.params || {}).map(([name, p]) => { const d = displayUnit(p.value, native(name), show.units), v = (x, k = 4) => (Number.isFinite(x) ? fmt(x * d.scale, k) : '–'); return { title: d.unit ? `in ${prettyUnit(d.unit)}` : '', cells: [h('td', {}, name, d.unit ? h('small', {}, prettyUnit(d.unit)) : null), displayValue(p.value, p.analytic_error, native(name), { units: show.units }).text, `± ${v(p.std, 2)}`, Number.isFinite(p.p16) ? `${v(p.p16)} to ${v(p.p84)}` : '–'] }; }), { label: 'Bootstrap errors' }));
    if (wide.length) out.push(care(`${wide.join(', ')}: the refits spread more than twice the quoted error. Quote the spread.`));
    if (r.n_success < 0.8 * r.n_boot) out.push(care('Many refits failed, so these errors are unreliable.'));
    if (r.method === 'iterations' && r.n_iterations < 6) out.push(note(`With only ${r.n_iterations} iterations the spread is itself uncertain by about ${Math.round(100 / Math.sqrt(2 * (r.n_iterations - 1)))} %.`));
    out.push(note(`${r.method === 'iterations' ? `Drawn with replacement from ${r.n_iterations ? `the ${r.n_iterations} iterations` : 'whole iterations'}` : `Residuals redrawn${r.weighted ? ' in units of each point’s SEM' : ''}`}; ${r.n_success} of ${r.n_boot} refits worked. Covers the noise, not a wrong curve.`));
  }
  return part('Bootstrap errors', out);
}
function rangeMatters(f, fit) {
  const s = sci.sci(f), got = f.rangeCheck?.[f.detector], r = got?.res, out = [row(doing(r ? 'Check again' : 'Check', s.rangeBusy ? 'Refitting…' : false, () => sci.runRangeCheck(f, fit, fittedSpec(f, fit)), { disabled: f.fitting })), s.rangeErr ? wrong(s.rangeErr) : null];
  if (!r) return part('Fit range: does it matter?', note('Refits with 5 to 40 % of the points dropped, first from the start and then from the end. Your fit is not changed.'), out);
  const name = r.full[s.rangeParam] ? s.rangeParam : r.headline, full = r.full[name], p = fit.params.find((q) => q.name === name), native = p ? parameterUnit(p, f.info) : '', rows = r.rows.filter((q) => q.params[name]);
  const d = displayUnit(full.value, unitGroup(native) ? native : '', filePresentation(f, f).units), v = sci.rangeVerdict(r, name, (x) => `${x < 0 ? '−' : '+'}${fmt(Math.abs(x) * d.scale, 3)}${d.unit ? ` ${prettyUnit(d.unit)}` : ''}`);
  const side = (key, label, color) => { const q = rows.filter((x) => x.side === key); return { type: 'scatter', mode: 'lines+markers', name: label, x: q.map((x) => 100 * x.dropped / r.points), y: q.map((x) => x.params[name].value * d.scale), color, error_y: { type: 'data', array: q.map((x) => (Number.isFinite(x.params[name].error) ? x.params[name].error * d.scale : 0)), thickness: 1, width: 0 }, line: { width: 1.5 }, marker: { size: 5 } }; };
  // A refit that lost the value has a huge error; the axis stays on the ones that still know it.
  const sane = rows.map((q) => q.params[name]).filter((q) => Number.isFinite(q.error) && q.error < 5 * Math.max(full.error || 0, Math.abs(full.value) * 0.02)), lo = Math.min(full.value - (full.error || 0), ...sane.map((q) => q.value - q.error)) * d.scale, hi = Math.max(full.value + (full.error || 0), ...sane.map((q) => q.value + q.error)) * d.scale, pad = 0.08 * (hi - lo || Math.abs(hi) || 1);
  const failed = r.rows.filter((q) => q.error).length;
  return part(head('Fit range: does it matter?', Object.keys(r.full).length > 1 ? list(Object.keys(r.full), name, (x) => { s.rangeParam = x; emit('insp'); }, { label: 'Value' }) : null),
    got.parentSignature !== fit.analysis?.signature ? care('From an earlier fit; check again.') : null, (v.level === 'warn' ? care : note)(v.text),
    chart(170, [side('start', 'from the start', '--d1'), side('end', 'from the end', '--d2')], { x: 'Points dropped (%)', y: `${name}${d.unit ? ` (${prettyUnit(d.unit)})` : ''}`, legend: true, yrange: [lo - pad, hi + pad], band: [(full.value - (full.error || 0)) * d.scale, (full.value + (full.error || 0)) * d.scale] }), out,
    more('rangehow', 'How it is judged', note(`The band is your fit ± its error. The refits share most points, so they should agree far better than their errors suggest: by chance a value moves by √(σ²fewer − σ²all) (Hausman 1978). Shifts above ${r.limit}σ are reported; in simulated scans that follow the curve this happens in 1 to 2 % of cases. Passing does not prove the curve.${failed ? ` ${failed} of ${r.rows.length} refits could not be compared.` : ''}`)));
}

// ------------------------------------------------------------------ Plan
export function planTool(f) {
  const fit = f.fit[f.detector], fam = family(f), deer = /^DEER/.test(f.info.type || ''), out = [];
  if (!fit) out.push(note('Fit the run first. Then this says how many more iterations a better error takes, and which points help most.'));
  else if (fit.success === false) out.push(care('The search for the best curve did not finish, so nothing can be planned from it. Change the curve or the range and fit again.'));
  else { const spec = specFor(f); out.push(whenDone(f, spec), whereNext(f, fit, spec), sensitivity(f, fit), echoSensitivity(f, fit)); }
  if (deer) out.push(resonance(f, fit));
  if (fam === 'ODMR' && !deer && !/^DEER/.test(f.fitSpec.experiment)) out.push(nvField(f));
  return out;
}
function whenDone(f, spec) {
  const p = planOf(f), v = p.view, r = p.conv[f.detector], it = f.data[f.detector]?.iterations, saved = r?.timing?.per_iteration_s ?? f.info.metadata?.measured_iteration_seconds, per = Number.isFinite(v.minutesPerIteration) ? v.minutesPerIteration * 60 : saved, n = r?.selected?.length, old = r && planStale(f, r, spec);
  if ((it?.selected?.length || 0) < 3) return part('When is it done?', note('Needs at least 3 iterations.'));
  const rows = (r?.summary || []).map((q) => { const need = iterationsFor(q, n, v); return { q, need, left: need == null ? null : need - n, shaky: !!q.note && Number.isFinite(q.exponent) && q.exponent > -0.25, loc: isLocation(q.name), unit: parameterUnit({ unit: q.unit }, f.info) }; });
  const lead = rows.find((x) => x.q.name === (planLead(f) || '')) || rows.find((x) => !x.loc);
  return part('When is it done?',
    line('Wanted error', typed(v.target, (x) => { const t = num(x); if (t > 0) { v.target = t; emit('insp'); } }, { numeric: true, unit: '%', width: 84 }), { title: 'For times, widths and amplitudes. Positions take their own target in the table.' }),
    line('One iteration takes', typed(Number.isFinite(v.minutesPerIteration) ? v.minutesPerIteration : '', (x) => { v.minutesPerIteration = num(x) ?? undefined; emit('insp'); }, { numeric: true, unit: 'min', width: 96, placeholder: Number.isFinite(saved) ? fmt(saved / 60, 3) : 'unknown' }), { hint: Number.isFinite(v.minutesPerIteration) ? 'as you entered' : Number.isFinite(saved) ? 'from the run itself' : '' }),
    lead && !old ? h('p', { class: 't-say' }, lead.left === 0 ? [h('b', {}, 'Done.'), ` ${lead.q.name} is within ${fmt(v.target, 3)} %.`] : lead.left == null ? 'Cannot be told from these data.' : [h('b', {}, `${lead.left} more iteration${lead.left > 1 ? 's' : ''}`), Number.isFinite(per) ? `, about ${fmtDuration(lead.left * per)}, ` : ' ', `until ${lead.q.name} is known to ${fmt(v.target, 3)} %.`]) : null,
    lead?.shaky ? care('The error has not been falling as 1/√N, so this is only a guess.') : null, old ? care('The settings or the file changed since; check again.') : null,
    row(doing(r ? 'Check again' : 'Work it out', p.busy === 'conv' ? 'Fitting…' : false, () => runConvergence(f), { disabled: !!p.busy || f.fitting }), r ? btn('Plot', () => openConvergencePlot(f)) : null),
    r ? more('conv', 'Every value', table(['', 'Now', 'Error', 'Target', 'Needs'], rows.map(({ q, need, left, shaky, loc, unit }) => ({ title: [q.note, Number.isFinite(q.exponent) ? `Measured: error ∝ N^${fmt(q.exponent, 2)} (1/√N is −0.5)` : ''].filter(Boolean).join('\n'),
      cells: [q.name, displayValue(q.value, null, unit, { precision: loc ? 6 : 3 }).withUnit, loc ? displayValue(q.error, null, unit, { precision: 2 }).withUnit : Number.isFinite(q.relative) ? `${fmt(100 * q.relative, 2)} %` : '–', loc ? typed(v.abs?.[q.name] ?? '', (x) => { (v.abs ||= {})[q.name] = num(x) ?? undefined; emit('insp'); }, { numeric: true, placeholder: unit || 'set', width: 62, 'aria-label': `Target error of ${q.name} in ${unit || 'native units'}` }) : `${fmt(v.target, 2)} %`,
        h('td', { class: shaky ? 'care' : '' }, need == null ? '–' : left === 0 ? 'done' : `+${left}`, left > 0 && Number.isFinite(per) ? h('small', {}, fmtDuration(left * per)) : null)] })), { label: 'Iterations needed', cls: 'fields' }), note(`From ${n} iterations fitted in ${r.rows.length} growing steps. This takes the value to stay put and the curve to be right.${r.acquisition?.target ? ` The run itself aims for ${r.acquisition.target} iterations.` : ''}`)) : null,
    switchLine('Again when the file grows', !!v.auto, (x) => { v.auto = x; emit('insp'); }, { title: 'While a folder is watched: works it out again after every new checkpoint' }));
}
const planLead = (f) => { const fit = f.fit[f.detector]; return fit?.params.find((p) => /^(T1|T2|T2_star|tau|f|f0|tau_s)$/.test(p.name))?.name; };
function whereNext(f, fit, spec) {
  const p = planOf(f), v = p.view, r = p.points[f.detector], free = (fit.params || []).filter((q) => !q.locked).map((q) => q.name); if (!free.length || kindOf(f) !== '1d') return null;
  const unit = f.info.x_unit || '', param = free.includes(v.param) ? v.param : r?.parameter && free.includes(r.parameter) ? r.parameter : free.find((n) => /^(T1|T2|T2_star|tau|f|f1|x0|x0_1)$/.test(n)) || free[0], all = r ? r.points.flatMap((q) => Array(q.repeats).fill(q.x)) : [], own = parameterUnit(fit.params.find((q) => q.name === r?.parameter) || {}, f.info), sigma = (s) => displayValue(s, null, own, { precision: 3 }).withUnit, less = (s) => `${fmt(100 * (1 - s / r.error_now), 3)} % smaller`;
  return part('Where to measure next',
    line('To know better', list(free, param, (x) => { v.param = x; emit('insp'); }, { label: 'To know better' })),
    row(typed(v.count, (x) => { const c = Math.round(num(x)); if (c >= 1 && c <= 500) v.count = c; }, { numeric: true, unit: 'points', width: 92, 'aria-label': 'Points to suggest' }), typed(v.xmax ?? '', (x) => { v.xmax = num(x); }, { numeric: true, unit, width: 112, placeholder: 'no limit', 'aria-label': 'Largest x to suggest' }), doing(r ? 'Suggest again' : 'Suggest', p.busy === 'points' ? 'Ranking…' : false, () => { v.param = param; runPoints(f); }, { disabled: !!p.busy || f.fitting })),
    r ? [planStale(f, r, spec) ? care('The settings or the file changed since; suggest again.') : null,
      h('div', { class: 't-points' }, r.points.map((q) => h('span', { title: `${q.repeats} measurement${q.repeats > 1 ? 's' : ''} at ${q.x} ${unit}` }, fmt(q.x, 4), q.repeats > 1 ? h('i', {}, `×${q.repeats}`) : null))),
      facts([[`Error of ${r.parameter} now`, sigma(r.error_now)], [`With these ${r.count}`, `${sigma(r.error_after)}, ${less(r.error_after)}`], ['Spread evenly instead', `${sigma(r.error_uniform)}, ${less(r.error_uniform)}`], r.equivalent_uniform_points == null ? null : ['Worth', `${r.equivalent_uniform_points} evenly spread points`]]),
      row(btn(`Copy the list (${unit || 'native'})`, () => copyText(all.join(', '), `Copied ${all.length} values`), { kind: 'line' })), more('nexthow', 'What this assumes', note(`${r.note} Searched ${fmt(r.range[0], 5)} to ${fmt(r.range[1], 5)} ${unit}. The fit itself reported ± ${sigma(r.fit_error)}.`))] : null);
}
function sensitivity(f, fit) {
  const s = fit.odmr_sensitivity; if (!s) return null; if (s.error) return part('Magnetic sensitivity', note(s.error));
  const v = planOf(f).view, own = Number.isFinite(v.secondsPerPoint), t = own ? v.secondsPerPoint : s.timing?.per_point_s, eta = Number.isFinite(t) && Number.isFinite(s.delta_b_per_point_t) ? s.delta_b_per_point_t * Math.sqrt(t) : NaN, shot = s.shot_noise?.eta_t_per_rthz;
  const text = () => [`ODMR sensitivity · ${f.info.name} · ${f.detector} · ${s.mode}`, `Steepest slope at ${fmt(s.bias_frequency, 7)} ${s.x_unit}: ${fmt(s.max_slope_per_hz, 4)} per Hz; residual noise ${fmt(s.noise_rms, 4)}`, `δB per point (all iterations averaged) = ${fmtTesla(s.delta_b_per_point_t)}`, Number.isFinite(eta) ? `η = ${fmtTesla(eta)}/√Hz with ${fmtDuration(t)} per point (${own ? 'entered' : s.timing?.source})` : '',
    Number.isFinite(shot) ? `Shot-noise limit ${fmtTesla(shot)}/√Hz (C = ${fmt(s.shot_noise.contrast, 3)}, FWHM = ${fmt(s.shot_noise.fwhm_hz / 1e6, 4)} MHz, R = ${fmt(s.shot_noise.rate_per_s, 4)} /s)` : '', f.path].filter(Boolean).join('\n');
  return part('Magnetic sensitivity', facts([['η, measured', Number.isFinite(eta) ? `${fmtTesla(eta)}/√Hz` : 'enter the time per point'], ['η, shot-noise limit', Number.isFinite(shot) ? `${fmtTesla(shot)}/√Hz` : 'unavailable', s.shot_noise?.note || s.rate_source], Number.isFinite(eta) && Number.isFinite(shot) ? ['Above the limit', `${fmt(eta / shot, 3)}×`] : null, ['Best frequency', `${fmt(s.bias_frequency, 7)} ${s.x_unit}`, 'Where the line is steepest'], ['One averaged point sees', fmtTesla(s.delta_b_per_point_t), 'Noise of one point over γe × the steepest slope']]),
    line('Time per point, all iterations', typed(own ? v.secondsPerPoint : '', (x) => { v.secondsPerPoint = num(x) ?? undefined; emit('insp'); }, { numeric: true, unit: 's', width: 92, placeholder: Number.isFinite(s.timing?.per_point_s) ? fmt(s.timing.per_point_s, 4) : 'unknown' })), row(btn('Copy', () => copyText(text(), 'Sensitivity copied'), { kind: 'line' })),
    more('etahow', 'How it is worked out', note(`${s.note} Time per point: ${own ? 'entered' : s.timing?.source || 'unknown'}. Wall-clock time includes overhead, so η is on the safe side.`), note(s.shot_noise?.note || `Shot-noise limit: ${s.rate_source}.`)));
}
// AC field: photon shot-noise limit of an echo or decoupling decay at its best evolution time.
function echoSensitivity(f, fit) {
  const s = fit.echo_sensitivity; if (!s) return null; if (s.error) return part('Magnetic sensitivity (AC field)', note(s.error));
  const t = (ns) => displayValue(ns, null, 'ns').withUnit, field = Number.isFinite(s.field_hz) ? (s.field_hz >= 1e6 ? `${fmt(s.field_hz / 1e6, 3)} MHz` : `${fmt(s.field_hz / 1e3, 3)} kHz`) : '', [scale, unit] = s.eta_t_per_rthz >= 1e-6 ? [1e6, 'µT'] : [1e9, 'nT'], eta = `${fmtPm(s.eta_t_per_rthz * scale, s.eta_error * scale)} ${unit}/√Hz`;
  const text = [`AC sensitivity · ${f.info.name} · ${f.detector}`, `Shot-noise limit ${eta} at a total evolution time of ${t(s.total_evolution_ns)}${field ? `, field near ${field}` : ''}`, `Echo contrast ${fmt(100 * s.contrast, 3)} %, ${fmt(s.photons_per_readout, 3)} photons per readout, ${fmt(s.rate_per_s, 4)} counts/s, ${t(s.shot_ns)} per shot`, f.path].join('\n');
  return part('Magnetic sensitivity (AC field)', facts([['η, shot-noise limit', eta], ['Best evolution time', t(s.total_evolution_ns)], field ? ['Senses best near', field] : null, ['Echo contrast there', `${fmt(100 * s.contrast, 3)} %`], ['Photons per readout', fmt(s.photons_per_readout, 3), s.rate_source], ['Time per shot', t(s.shot_ns)]]),
    s.at_edge ? care('The best time is at the edge of the scan, so another may be better still.') : null, row(btn('Copy', () => copyText(text, 'Sensitivity copied'), { kind: 'line' })), more('etahow', 'How it is worked out', note(`${s.note} Count rate: ${s.rate_source}.`)));
}

// ---- magnetic field from the lines
const f5 = (v) => (Number.isFinite(v) ? v.toFixed(5) : '–'), pm = (v, e, u = '') => `${e != null && Number.isFinite(e) ? fmtPm(v, e) : fmt(v, 5)}${u ? ` ${u}` : ''}`;
function nvField(f) {
  const s = sci.sci(f), nv = sci.nvState(f), r = nv.res, busy = s.nvBusy ? 'Solving…' : false, spec = { ...prepareFitSpec(f), robust: false };
  const own = typed(nv.text, (v) => { nv.text = v; sci.fieldFromLines(f); }, { placeholder: 'or type lines in GHz: 2.80, 2.94', 'aria-label': 'Lines in GHz' });
  return part('Magnetic field from the lines', row(doing('From the fitted lines', busy, () => sci.fieldFromFit(f, spec), { title: 'Fits the lines with the settings under Model, then solves for the field' })), own,
    s.nvErr ? wrong(s.nvErr) : null, r ? fieldFound(nv, r) : null,
    more('nvhow', 'Assumptions', switchLine('Fit the splitting D', nv.fitD, (v) => { nv.fitD = v; emit('insp'); }, { hint: nv.fitD ? '' : '2.870 GHz assumed', title: 'Needs at least as many lines as unknowns: 4 or more for an ensemble' }), switchLine('Fit the strain E', nv.fitE, (v) => { nv.fitE = v; emit('insp'); }, { hint: nv.fitE ? '' : '0 assumed', title: 'Ensembles only, and indicative' }),
      note('Spin-1 ground state with γe = 28.024 GHz/T; hyperfine structure is ignored.'), sci.lineUnit(f) ? null : care(`The file’s x unit is “${f.info.x_unit || 'unknown'}”, so the unit is guessed from the size of the numbers.`)));
}
function fieldFound(nv, r) {
  const one = r.mode === 'single', ens = r.mode === 'ensemble', q = ens && ((r.dof ?? 0) <= 0);
  return [facts([['|B|', `${pm(r.B_mT, r.B_mT_err, 'mT')}`], ['', pm(r.B_gauss, r.B_mT_err != null ? r.B_mT_err * 10 : null, 'G')],
    one && r.angle_to_axis_deg != null ? ['Angle to the NV axis', pm(r.angle_to_axis_deg, r.angle_to_axis_deg_err, '°')] : null, one && r.B_par_T != null ? ['Along, across', `${fmt(r.B_par_T * 1e3, 5)}, ${fmt((r.B_perp_T ?? 0) * 1e3, 5)} mT`] : null, one && r.on_axis_estimate ? ['If fully along', `${fmt(r.on_axis_estimate.B_par_T * 1e3, 5)} mT`] : null,
    ens ? ['θ from crystal z', pm(r.theta_deg, r.theta_deg_err, '°')] : null, ens ? ['φ from crystal x', pm(r.phi_deg, r.phi_deg_err, '°')] : null, ['D, E', `${f5(r.D_ghz)}, ${f5(r.E_ghz)} GHz`, `D ${nv.fitD && ens ? 'fitted' : 'assumed'}, E ${nv.fitE && ens ? 'fitted' : 'assumed'}`], r.mode !== 'quick' ? ['Lines miss by (rms)', `${fmt(r.rms_mhz, 3)} MHz`] : null]),
  r.mode === 'quick' ? care('Only an estimate: one line cannot fix the field. This is |B∥| ≈ (f − D)/γe for a small field.') : one ? note('Two lines of one NV fix the size of the field and its angle to that NV, not its direction in the crystal.') : null,
  !r.success ? care('No field explains these lines exactly. Check D, E and which lines belong together.') : null, q ? care('No lines to spare, so the errors do not test the model.') : null, r.errors_basis && /NOT/.test(r.errors_basis) ? care(r.errors_basis) : null,
  more('nvmore', 'Line by line', (r.lines_measured_ghz || []).length ? table(['', 'Measured (GHz)', 'Expected (GHz)', 'Off (MHz)'], r.lines_measured_ghz.map((m, i) => [String(i + 1), f5(m), f5(r.lines_predicted_ghz?.[i]), r.residuals_ghz?.[i] != null ? fmt(r.residuals_ghz[i] * 1e3, 3) : '–']), { label: 'Lines' }) : null,
    ens ? note('B and −B, and swaps of the crystal axes when E = 0, give the same lines. The angles are given for |Bx| ≥ |By| ≥ |Bz|.') : null, r.errors_basis && !/NOT/.test(r.errors_basis) ? note(r.errors_basis) : null, (r.alternatives || []).length ? note(`${r.alternatives.length} other solution${r.alternatives.length > 1 ? 's' : ''} fit as well.`) : null, (r.notes || []).map((t) => note(t)))];
}

// ---- what the saved NV line says about a DEER scan
function resonance(f, fit) {
  const meta = f.info.metadata || {}, nv = meta.rf_frequency_ghz; if (!nv) return null;
  const swept = f.info.type === 'DEERFrequency', pulse = meta.rf2_duration_ns || null, ghz = (p, k = 1) => { const u = p && unitScale(parameterUnit(p, f.info), 'GHz'); return u ? { value: p.value * u * k, error: Number.isFinite(p.error) ? p.error * u * k : null } : null; };
  const lines = swept && fit && !fit.nothing_found ? fit.params.filter((p) => /^x0(_\d+)?$/.test(p.name)) : [], f0 = lines.length === 1 ? ghz(lines[0]) : null, hw = f0 && fit.params.find((p) => p.name === 'w'), w = hw ? ghz({ ...hw, value: Math.abs(hw.value) }, 2) : null; // w is the half width
  const s = sci.sci(f), args = { nv_GHz: nv, pulse_ns: pulse, f0_GHz: f0?.value ?? null, f0_err_GHz: f0?.error ?? null }, key = JSON.stringify(args);
  if (s.deerCtx?.key !== key) { s.deerCtx = { key }; call('deer_context', args, { quiet: true }).then((res) => { if (s.deerCtx.key === key) { s.deerCtx.res = res; emit('insp'); } }, (e) => { if (s.deerCtx.key === key) { s.deerCtx.err = e.message; emit('insp'); } }); }
  const { res, err } = s.deerCtx;
  if (!res) return part('Electron resonance', err ? care(err) : waits());
  const { rows, notes } = sci.deerContextRows(res, { pulse, fwhm: w, drive: swept ? null : meta.rf2_frequency_ghz, f0err: f0?.error }), marks = f.style.shapes || [], marked = marks.some((d) => d.deerExpected);
  const mark = () => { commit('expected resonance'); f.style.shapes = marked ? marks.filter((d) => !d.deerExpected) : [...marks, { kind: 'vline', deerExpected: true, x: xDisplay(f, comparisonFiles(f)).transform([res.expected_GHz], 'GHz')?.[0], text: 'g = 2.0023, no tilt', color: '#7A4FD6' }]; emit(); };
  return part('Electron resonance', facts(rows), notes.map((t) => care(t)), f0 && fit.status === 'FAIL' ? care('The fit failed its checks, so do not rely on this.') : null, swept ? switchLine('Mark the expected line on the plot', marked, mark) : null,
    note(`From the frequencies and pulse saved with the scan. Takes the NV to be driven on resonance, D = 2.870 GHz, a bare electron spin${swept && pulse ? ', and the RF2 pulse to be a π pulse' : ''}.`));
}
