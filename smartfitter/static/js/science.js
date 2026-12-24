// Scientific helpers for the Analyze inspector: reduced chi-squared, bootstrap errors, NV field from ODMR lines,
// DEER reference normalisation + resonance helper, and time-trace step / ratio / drift tools.
// Everything here states its method and assumptions next to the numbers. State lives on f._sci / f.boot / f.deerRatio.
import { modelName } from './modelinfo.js';
import { call } from './api.js';
import { S, emit, commit, detLabel, envelopeFor, recordResult, resultFreshness, sampleSelection, traceSelection, litOnly } from './state.js';
import { h, input, check, field, select, seg, fmt, fmtPm, num } from './util.js';
import { filePresentation, comparisonFiles } from './seriescontrol.js';
import { displayUnit, displayValue, parameterUnit, prettyUnit, unitGroup, unitScale, xDisplay } from './unitdisplay.js';

const sci = (f) => (f._sci = f._sci || {});
export function historicalToolNote(f) {
  const records = [
    ...Object.values(f.boot || {}).map((b) => b.res),
    ...Object.values(f.peakPick || {}),
    f.deerRatio?.res,
    f._sci?.nv?.res,
    f._sci?.tt?.steps,
    f._sci?.tt?.ratio,
    f._sci?.tt?.drift,
  ].filter(Boolean);
  const stale = records.filter((r) => !resultFreshness(f, r, r.analysis?.descriptor.detector || f.detector).fresh);
  return stale.length
    ? warn(`${stale.length} scientific result(s) are historical or unverified. Rerun their tools for this analysis.`)
    : null;
}
const spin = () => h('span', { class: 'spinner' });
const card = (...kids) => h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:8px' }, ...kids);
const title = (t, right) =>
  h('div', { class: 'row' }, h('span', { style: 'font-weight:600' }, t), h('span', { class: 'sp' }), right || null);
const note = (t, style = '') => h('div', { class: 'note', style }, t);
const warn = (t) => note(t, 'color:var(--warn)');
const th = (...c) =>
  h(
    'tr',
    {},
    c.map((x) => h('th', {}, x))
  );
const td = (...c) =>
  h(
    'tr',
    {},
    c.map((x, i) => h('td', i === 0 ? { class: 'txt' } : {}, x))
  );

// Small Plotly plot inside an inspector card (drawn after the card is attached).
function miniPlot(height, data, layout) {
  const div = h('div', { style: `height:${height}px;background:#fff;border-radius:4px` });
  setTimeout(() => {
    if (!div.isConnected || typeof Plotly === 'undefined') return;
    Plotly.newPlot(
      div,
      data,
      {
        margin: { l: 56, r: 10, t: 8, b: 44 },
        font: { family: 'Arial', size: 11, color: '#1D2330' },
        paper_bgcolor: '#fff',
        plot_bgcolor: '#fff',
        showlegend: false,
        ...layout,
        xaxis: { showline: true, mirror: true, ticks: 'outside', automargin: true, ...(layout.xaxis || {}) },
        yaxis: { showline: true, mirror: true, ticks: 'outside', automargin: true, exponentformat: 'SI', ...(layout.yaxis || {}) },
      },
      { displayModeBar: false, responsive: true }
    );
  }, 40);
  return div;
}

// Run an async action with a busy flag on f._sci[key]; re-render the inspector before/after.
async function run(f, key, fn) {
  const s = sci(f);
  if (s[key + 'Busy']) return;
  s[key + 'Busy'] = true;
  emit('insp');
  const inputs =
    key === 'nv'
      ? { fit_D: s.nv?.fitD, fit_E: s.nv?.fitE, text: s.nv?.text }
      : key === 'deerRes'
        ? { B: s.deer?.B, fGHz: s.deer?.fGHz }
        : key === 'boot'
          ? { n_boot: s.nBoot ?? 200, parentSignature: f.fit[f.detector]?.analysis?.signature }
          : {};
  const analysis = envelopeFor(f, f.detector, { tool: key, inputs }, key);
  try {
    await fn();
    const bind = (r) => {
      if (r && typeof r === 'object') {
        r.analysis ||= analysis;
        recordResult(f, r, { kind: key });
      }
    };
    if (key === 'boot') bind(f.boot?.[analysis.descriptor.detector]?.res);
    else if (key === 'range') bind(f.rangeCheck?.[analysis.descriptor.detector]?.res);
    else if (key === 'deer') bind(f.deerRatio?.res);
    else if (key === 'nv') bind(s.nv?.res);
    else if (key === 'deerRes') bind(s.deer?.res);
    else if (s.tt) bind(s.tt[key]);
  } catch (e) {
    s[key + 'Err'] = e.message;
  } finally {
    s[key + 'Busy'] = false;
    emit('insp');
  }
}

// ------------------------------------------------------------------ 1. SEM weighting + reduced chi-squared
// Rabi keeps its own switch (sem_weights, default on); every other model uses sem_weights_all (default off).
export function weightsField(f, set, fam) {
  const key = fam === 'Rabi' ? 'sem_weights' : 'sem_weights_all';
  const p = f.data[f.detector]?.proc, count = f.data[f.detector]?.iterations?.selected?.length;
  const wanted = !f.fitSpec[key] ? 'none' : f.fitSpec.weights_from === 'shot' ? 'shot' : 'sem';
  // The fit falls back to equal weights when the file lacks the chosen errors; show what it will do, not the setting.
  const missing = p && wanted !== 'none' && !p[wanted], now = missing ? 'none' : wanted;
  return [field('Weights', seg([['none', 'None (equal)'], ...(!p || p.sem ? [['sem', 'Iteration SEM']] : []), ...(p?.shot || now === 'shot' ? [['shot', 'Shot noise']] : [])], now,
    (v) => set({ [key]: v !== 'none', weights_from: v === 'shot' ? 'shot' : undefined })),
    { title: 'Shot noise: weighted by the photons counted at every point, which also works with one iteration. None: every point counts equally and errors come from the residual scatter. Iteration SEM: weighted least squares with the per-point SEM of the iteration mean; errors come from the SEM and reduced χ² is reported. Needs per-iteration data in the file. The two can give different values; say which one a number came from.' }),
    missing ? h('div', { class: 'note' }, wanted === 'sem' ? 'Iteration SEM needs the values of at least two iterations, which this file does not have, so every point counts equally.' : 'Shot noise needs the saved photon counts; this file has none, so every point counts equally.') : null,
    now === 'sem' && p?.shot && count < 5 && f.mode === 'contrast' ? h('div', { class: 'note' }, `The SEM of only ${count} iterations is itself uncertain; Shot noise gives steadier weights.`) : null,
    f.fitSpec.fit_smoothed ? h('div', { class: 'note' }, 'Ignored while fitting smoothed data (SEM weighting is disabled for smoothed fits).') : null];
}
// kv rows for the result card: which weighting the fit actually used.
export function weightsRows(fit) {
  const applied = fit?.extras?.sem_weights_applied;
  const tail = fit?.extras?.tail_weights; // Ramsey fits count late points less
  const kind = fit?.weights_from === 'shot' ? 'Shot noise' : 'Iteration SEM';
  const v = applied === true ? kind : applied === false ? `None (${kind === 'Shot noise' ? 'no photon counts' : 'no per-iteration SEM'} for these points)` : 'None (equal)';
  return [h('span', { class: 'k', title: `Weighting used by this fit result (not the current setting).${tail ? ' Ramsey fits also count late points less.' : ''}` }, 'Weights'),
    h('span', { class: 'v' }, tail ? `${applied === true ? `${kind}; ` : ''}${tail}` : v)];
}

// Durbin–Watson beside the value this model would give for pure noise, which is 2 only when nothing is fitted.
export function dwRow(fit) {
  const c = fit.residual_check;
  return [h('span', { class: 'k', title: `Tests whether neighbouring residuals are correlated (range 0–4). Lower than expected: runs of same-sign residuals, so the model misses a feature, there is drift, or the data were smoothed. Higher: residuals alternate from point to point.${c ? ` Independent noise fitted with this model at these x values gives ${fmt(c.dw_expected, 3)} ± ${fmt(c.dw_sd, 2)}.` : ' About 2 is typical of independent noise.'}` }, 'Durbin–Watson'),
    h('span', { class: 'v' }, c ? `${fmt(c.dw, 3)} (expect ${fmt(c.dw_expected, 3)})` : fmt(fit.dw, 3))];
}

// What the residuals say, in words. Returns { level: 'ok' | 'warn', lines: [text], outliers }, or null without a check.
// `noise`: the scatter between iterations over the shot noise, when the file has several iterations.
export const SHOT_LIMIT = 1.3;
export const failsShotNoise = (fit) => !!fit?.shot_check && fit.shot_check.p < 0.001 && fit.shot_check.ratio > SHOT_LIMIT;
export function residualVerdict(fit, xText = (x) => fmt(x, 5), noise = null) {
  const c = fit?.residual_check;
  if (!c || c.p_low === null || c.p_low === undefined) return null;
  if (fit.provenance?.fit_target === 'smoothed') return { level: 'ok', outliers: [], lines: ['Smoothing correlates neighbouring points, so the residual check does not apply to this fit.'] };
  const lines = [], chance = (p) => (p < 0.001 ? '< 0.1%' : `${fmt(100 * p, 2)}%`);
  if (c.p_low < 0.01) lines.push(`Neighbouring residuals follow each other (chance from noise alone: ${chance(c.p_low)}). The model misses a feature or a drift, and the quoted errors are probably too small.`);
  else if (c.p_high < 0.01) lines.push(`Residuals alternate from point to point more than noise does (chance: ${chance(c.p_high)}).`);
  const shot = fit.shot_check;
  if (failsShotNoise(fit)) lines.push(`The points scatter ${fmt(shot.ratio, 3)}× their shot noise around the fit. ${noise && noise.ratio < 1.15 ? 'The iterations agree with each other to within shot noise, so the curve really has a different shape from the model.' : 'Counting noise alone does not explain what is left.'}`);
  if (c.outliers.length) lines.push(`${c.outliers.length === 1 ? 'One point is' : `${c.outliers.length} points are`} far from the fit: ${c.outliers.slice(0, 4).map((o) => `x = ${xText(o.x)} (${Math.abs(o.t) > 20 ? 'over 20' : fmt(Math.abs(o.t), 2)}σ)`).join(', ')}${c.outliers.length > 4 ? ` and ${c.outliers.length - 4} more` : ''}.`);
  return lines.length ? { level: 'warn', lines, outliers: c.outliers } : { level: 'ok', outliers: [], lines: [shot && shot.ratio <= SHOT_LIMIT ? `Residuals look like independent noise at ${fmt(shot.ratio, 2)}× the shot noise, with no outliers.` : 'Residuals look like independent noise, with no outliers.'] };
}

// Residual scatter over the shot noise of the saved photon counts: an absolute goodness of fit that needs no weights.
export function shotRow(fit) {
  const c = fit?.shot_check;
  if (!c) return [];
  return [h('span', { class: 'k', title: `How far the points scatter around the fit, in units of their shot noise (${fmt(c.sigma, 2)} per point, from the saved photon counts). About 1: the fit leaves nothing but counting noise. Well above 1: the model misses something, or the signal drifted. Expect 1 ± ${fmt(1 / Math.sqrt(2 * c.dof), 2)}.` }, 'Residual / shot noise'),
    h('span', { class: 'v' }, fmt(c.ratio, 3))];
}
// One sentence on the scatter between iterations. More than shot noise means drift or an unstable laser.
export function noiseText(n) {
  const r = `${fmt(n.ratio, 3)} ± ${fmt(n.error, 1)}`;
  if (n.ratio - 3 * n.error <= 1.05) return `Iterations scatter ${r}× the shot noise: counting noise explains it, so only more photons will shrink the errors.`;
  const level = n.ratio_steady && n.ratio_steady < 0.75 * n.ratio;
  return `Iterations scatter ${r}× the shot noise: ${level ? `mostly because the whole curve moves up and down between iterations (${fmt(n.ratio_steady, 3)}× without that)` : 'something besides counting noise varies between iterations'}.`;
}

// kv rows for the result card (empty when the fit has no reduced chi-squared).
export function chi2Rows(fit) {
  const c = fit?.extras?.reduced_chi2;
  if (c === undefined || c === null || !Number.isFinite(c)) return [];
  return [h('span', { class: 'k', title: '≈ 1 good; ≫ 1 the model misses structure or the SEM underestimates the noise; ≪ 1 the SEM overestimates the noise or the fit is over-parameterised.' }, 'reduced χ²'),
    h('span', { class: 'v' }, fmt(c, 4))];
}
export function chi2Note(fit) {
  const c = fit?.extras?.reduced_chi2;
  if (c === undefined || c === null || !Number.isFinite(c)) return null;
  return note(`reduced χ² = ${fmt(c, 3)}: ≈ 1 is good; ≫ 1 means the model misses structure or the errors used as weights are too small.`
    + (c > 3 ? ' Analytic ± errors are probably optimistic here.' : ''));
}

// ------------------------------------------------------------------ 2. Bootstrap
export function bootstrapCard(f, fit, getSpec) {
  const s = sci(f);
  const det = f.detector;
  f.boot = f.boot || {};
  const b = f.boot[det];
  const busy = !!s.bootBusy;
  const n = s.nBoot ?? 200;
  const go = () => run(f, 'boot', async () => {
    s.bootErr = null;
    const spec = getSpec();
    const res = await call('bootstrap', { path: f.path, detector: det, mode: f.mode, proc: f.proc, spec, n_boot: Math.max(10, Math.round(s.nBoot ?? 200)) }, { label: 'Bootstrap' });
    f.boot[det] = { res, parentSignature:fit.analysis?.signature, n_boot: res.n_boot };
  });
  const out = card(title('Bootstrap errors', null),
    h('div', { class: 'row' }, field('Resamples', input(n, (v) => { s.nBoot = Math.max(10, Math.round(num(v) || 200)); emit('insp'); }, { numeric: true, style: 'width:70px' })),
      h('button', { class: 'btn', style: 'flex:1;justify-content:center;margin-top:16px', disabled: busy || f.fitting, onclick: go }, busy ? spin() : null, busy ? 'Running…' : 'Bootstrap errors')),
    note('Refits resampled data (multistart ≤ 4 for speed). Can take a minute or more at 200 resamples; try 30 first.'));
  if (s.bootErr) out.append(note(s.bootErr, 'color:var(--bad)'));
  if (b) {
    const r = b.res;
    const units = Object.fromEntries(fit.params.map((p) => [p.name, parameterUnit(p, f.info)]));
    // Same units as the results: 324 µs, not 323540 ns.
    const shown = filePresentation(f, f).units;
    const row = ([name, p]) => {
      const native = unitGroup(units[name]) ? units[name] : '';
      const d = displayUnit(p.value, native, shown);
      const v = (x, digits = 4) => (Number.isFinite(x) ? fmt(x * d.scale, digits) : 'n/a');
      return h('tr', {}, h('td', { class: 'txt' }, d.unit ? `${name} (${prettyUnit(d.unit)})` : name), h('td', {}, displayValue(p.value, p.analytic_error, native, { units: shown }).text),
        h('td', {}, `± ${v(p.std, 2)}`, h('div', { style: 'color:var(--text3);font-size:10.5px;white-space:nowrap' }, Number.isFinite(p.p16) ? `${v(p.p16)} … ${v(p.p84)}` : '')));
    };
    const method = r.method === 'iterations'
      ? `iteration resampling (${r.n_iterations ? `the ${r.n_iterations} measured iterations` : 'whole iterations'} drawn with replacement, then averaged)`
      : `residual resampling (fit residuals redrawn${r.weighted ? ' in units of each point’s SEM' : ''})`;
    const wider = Object.entries(r.params || {}).filter(([, p]) => p.std > 2 * p.analytic_error && p.analytic_error > 0).map(([name]) => name);
    if (b.parentSignature !== fit.analysis?.signature || !resultFreshness(f,r,det).fresh) out.append(warn('Historical bootstrap result; rerun after changing the analysis.'));
    out.append(h('table', { class: 'tbl' }, th('Parameter', 'Fit ± analytic', 'Bootstrap, 16–84 %'), Object.entries(r.params || {}).map(row)));
    out.append(note(`Method: ${method}. Successful refits: ${r.n_success} / ${r.n_boot}. Model: ${modelName(r.model)}.`));
    if (r.n_success < 0.8 * r.n_boot) out.append(warn('Many refits failed; bootstrap errors are unreliable.'));
    if (wider.length) out.append(warn(`Bootstrap σ is more than twice the analytic ± for ${wider.join(', ')}. Resampled data can settle on a different solution, so quote the 16–84 % range for ${wider.length > 1 ? 'these' : 'this one'}.`));
    if (r.method === 'iterations' && r.n_iterations < 6) out.append(note(`With only ${r.n_iterations} iterations the bootstrap σ is itself uncertain by about ${Math.round(100 / Math.sqrt(2 * (r.n_iterations - 1)))} %.`));
    out.append(note('Bootstrap σ is the standard deviation of refit values (the 16–84 % interval is the percentile range). Both include only noise that resampling can reproduce; neither covers systematic model error.'));
  }
  return out;
}

// ------------------------------------------------------------------ 2b. Fit range
// One sentence on whether a value depends on where the fit starts or stops. { level, text }
export function rangeVerdict(res, name, text) {
  const v = res.verdicts?.[name], full = res.full?.[name];
  if (!v) return { level: 'warn', text: `No refit could test ${name}: with fewer points it is not determined.` };
  const where = `the ${v.side === 'start' ? 'first' : 'last'} ${v.dropped} points`;
  if (v.stable) return { level: 'ok', text: `${name} does not depend on the range: dropping points from either end moves it no more than chance (largest ${fmt(Math.abs(v.z), 2)}σ).` };
  const small = Number.isFinite(full?.error) && Math.abs(v.shift) < full.error;
  return small
    ? { level: 'ok', text: `${name} moves by ${text(v.shift)} without ${where}. That is more than chance (${fmt(Math.abs(v.z), 2)}σ) but smaller than its own ± error.` }
    : { level: 'warn', text: `${name} moves by ${text(v.shift)} without ${where} (${fmt(Math.abs(v.z), 2)}σ beyond chance). The model misses something near ${v.side === 'start' ? 'the start' : 'the end'}, so the ± error does not cover it.` };
}

export function rangeCheckCard(f, fit, getSpec) {
  const s = sci(f), det = f.detector;
  const all = (f.rangeCheck ||= {}), busy = !!s.rangeBusy;
  const go = () => run(f, 'range', async () => {
    s.rangeErr = null;
    const res = await call('fit_range_check', { path: f.path, detector: det, mode: f.mode, proc: f.proc, spec: getSpec() }, { label: 'Fit-range check' });
    all[det] = { res, parentSignature: fit.analysis?.signature };
    if (!res.full[s.rangeParam]) s.rangeParam = res.headline;
  });
  const out = card(title('Does the fit range matter?'),
    h('button', { class: 'btn', style: 'justify-content:center', disabled: busy || f.fitting, onclick: go }, busy ? spin() : null, busy ? 'Refitting…' : all[det] ? 'Check again' : 'Check the fit range'),
    note('Refits with 5 to 40 % of the points dropped, first from the start and then from the end. Your fit is not changed.'));
  if (s.rangeErr) out.append(note(s.rangeErr, 'color:var(--bad)'));
  const r = all[det]?.res;
  if (!r) return out;
  const name = r.full[s.rangeParam] ? s.rangeParam : r.headline, full = r.full[name];
  const p = fit.params.find((q) => q.name === name), native = p ? parameterUnit(p, f.info) : '';
  const grouped = unitGroup(native) ? native : '';
  const rows = r.rows.filter((q) => q.params[name]);
  const d = displayUnit(full.value, grouped, filePresentation(f, f).units);
  const v = rangeVerdict(r, name, (x) => `${x < 0 ? '−' : '+'}${fmt(Math.abs(x) * d.scale, 3)}${d.unit ? ` ${prettyUnit(d.unit)}` : ''}`);
  if (all[det].parentSignature !== fit.analysis?.signature) out.append(warn('From an earlier fit; check again after changing the analysis.'));
  const series = (side, label, color) => {
    const q = rows.filter((x) => x.side === side);
    return { type: 'scatter', mode: 'lines+markers', name: label, x: q.map((x) => 100 * x.dropped / r.points), y: q.map((x) => x.params[name].value * d.scale),
      error_y: { type: 'data', array: q.map((x) => (Number.isFinite(x.params[name].error) ? x.params[name].error * d.scale : 0)), thickness: 1, width: 3, color }, line: { color, width: 1.5 }, marker: { color, size: 6 } };
  };
  // A refit that lost the parameter has a huge value or error; keep the axis on the ones that still know it.
  const sane = rows.map((q) => q.params[name]).filter((q) => Number.isFinite(q.error) && q.error < 5 * Math.max(full.error || 0, Math.abs(full.value) * 0.02));
  const lows = [full.value - (full.error || 0), ...sane.map((q) => q.value - q.error)], highs = [full.value + (full.error || 0), ...sane.map((q) => q.value + q.error)];
  const lo = Math.min(...lows) * d.scale, hi = Math.max(...highs) * d.scale, pad = 0.08 * (hi - lo || Math.abs(hi) || 1);
  out.append(field('Parameter', select(Object.keys(r.full), name, (x) => { s.rangeParam = x; emit('insp'); })),
    note(v.text, v.level === 'warn' ? 'color:var(--warn)' : ''),
    miniPlot(214, [series('start', 'start dropped', '#1D5FBF'), series('end', 'end dropped', '#D56722')], {
      showlegend: true, legend: { orientation: 'h', x: 0, y: 1, yanchor: 'bottom', font: { size: 10 } }, margin: { l: 56, r: 10, t: 26, b: 48 },
      xaxis: { title: { text: 'Points dropped [%]', standoff: 6 }, rangemode: 'tozero' }, yaxis: { title: { text: `${name}${d.unit ? ` [${prettyUnit(d.unit)}]` : ''}` }, range: [lo - pad, hi + pad], exponentformat: 'power' },
      shapes: [{ type: 'rect', xref: 'paper', x0: 0, x1: 1, y0: (full.value - (full.error || 0)) * d.scale, y1: (full.value + (full.error || 0)) * d.scale, fillcolor: '#8a93a3', opacity: 0.22, line: { width: 0 }, layer: 'below' }] }),
    note('Grey band: your fit ± its error.'));
  const failed = r.rows.filter((q) => q.error).length;
  if (failed) out.append(note(`${failed} of ${r.rows.length} refits could not be compared (${[...new Set(r.rows.map((q) => q.error).filter(Boolean))].slice(0, 2).join('; ')}).`));
  out.append(h('details', {}, h('summary', {}, 'Method'), note(`The fits share most points, so they should agree far better than their ± errors suggest: chance alone moves a value by √(σ²fewer − σ²all) (Hausman 1978). A shift above ${r.limit}σ is reported; in simulated scans that follow the model this happens 1–2 % of the time. Passing does not prove the model: small drifts can go unnoticed.`)));
  return out;
}

// ------------------------------------------------------------------ 3. NV field from ODMR lines
const f5 = (v) => (Number.isFinite(v) ? v.toFixed(5) : '–');
const pm = (v, e, unit = '') => `${e != null && Number.isFinite(e) ? fmtPm(v, e) : fmt(v, 5)}${unit ? ' ' + unit : ''}`;

export function nvFieldCard(f, getSpec) {
  const s = sci(f);
  s.nv = s.nv || { fitD: false, fitE: false, text: '' };
  const nv = s.nv;
  const busy = !!s.nvBusy;
  const xu = String(f.info.x_unit || '').trim();
  const unitKey = { ghz: 'GHz', mhz: 'MHz', hz: 'Hz' }[xu.toLowerCase()] || null;
  const fromFit = () => run(f, 'nv', async () => {
    s.nvErr = null;
    const spec = { ...getSpec(), fit_D: nv.fitD, fit_E: nv.fitE, odmr_multi: true };
    if (unitKey) spec.x_unit = unitKey;
    const r = await call('nv_field_from_fit', { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc, spec }, { label: 'NV field' });
    nv.res = {...r.field,analysis:r.analysis}; nv.source = 'fit'; nv.centres = r.centres_ghz; nv.centreErr = r.centre_errors_ghz;
  });
  const manual = () => run(f, 'nv', async () => {
    s.nvErr = null;
    const freqs = nv.text.split(/[,;\s]+/).map((t) => Number(t)).filter((v) => Number.isFinite(v));
    if (!freqs.length) throw new Error('Enter resonance frequencies in GHz, e.g. 2.80, 2.94.');
    nv.res = await call('nv_field', { freqs_ghz: freqs, fit_D: nv.fitD, fit_E: nv.fitE }, { label: 'NV field' });
    nv.source = 'manual'; nv.centres = freqs; nv.centreErr = null;
  });
  const txt = h('input', { class: 'field', value: nv.text, placeholder: 'e.g. 2.80, 2.94', style: 'flex:1' });
  txt.addEventListener('input', () => { nv.text = txt.value; });
  txt.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') manual(); });
  const out = card(title('NV magnetic field (from ODMR lines)'),
    note('Spin-1 NV ground state, γe = 28.024 GHz/T. D = 2.870 GHz and E = 0 are assumed unless fitted below. 13C/14N hyperfine structure is ignored. Lines come from the multi-Lorentzian fit; they are resonance frequencies in GHz.'),
    h('div', { class: 'row wrap' }, check('Fit D', nv.fitD, (v) => { nv.fitD = v; emit('insp'); }, { title: 'Needs at least as many lines as fitted parameters (ensemble: 4+ lines).' }),
      check('Fit E', nv.fitE, (v) => { nv.fitE = v; emit('insp'); }, { title: 'Strain splitting in each NV frame; ensemble fits only, indicative.' })),
    h('button', { class: 'btn', style: 'justify-content:center', disabled: busy, onclick: fromFit, title: 'Runs the ODMR multi-peak fit with your current Fit settings, then converts the fitted centres.' }, busy ? spin() : null, 'From fitted centres'),
    unitKey ? null : warn(`The file's x unit is "${xu || 'unknown'}"; the unit will be inferred from the size of the centres (reported in the notes).`),
    h('div', { class: 'row' }, txt, h('button', { class: 'btn', disabled: busy, onclick: manual }, 'Compute from lines (GHz)')));
  if (s.nvErr) out.append(note(s.nvErr, 'color:var(--bad)'));
  const r = nv.res;
  if (!r) return out;
  const estimateOnly = r.mode === 'quick' || r.mode === 'single' || !r.success || (r.dof ?? 0) <= 0;
  out.append(h('div', { class: 'note', style: 'border-top:1px solid var(--line);padding-top:8px' }, `Result (${nv.source === 'fit' ? 'fitted centres' : 'manual lines'}) · mode: ${
    { quick: 'quick linear estimate (1 line)', single: 'single NV orientation (2 lines)', ensemble: 'ensemble of NV orientations' }[r.mode] || r.mode}`));
  if (r.mode === 'quick') out.append(warn('Estimate only: one line cannot determine the field. This is the small-field |B∥| ≈ (f − D)/γe assuming the stated D.'));
  else if (r.mode === 'single') out.append(warn('One NV orientation (two lines): only |B| and the angle to that NV axis are determined, not the direction in the crystal. Treat as an on-axis estimate if B⊥ is small.'));
  if (!r.success) out.append(warn('The solver did not reach an exact solution; lines may be inconsistent with this model (check D, E and which lines belong together).'));
  const kv = [['|B|', `${pm(r.B_mT, r.B_mT_err, 'mT')}`], ['|B|', `${pm(r.B_gauss, r.B_mT_err != null ? r.B_mT_err * 10 : null, 'G')}`]];
  if (r.mode === 'single') {
    if (r.angle_to_axis_deg != null) kv.push(['angle to NV axis', pm(r.angle_to_axis_deg, r.angle_to_axis_deg_err, '°')]);
    if (r.B_par_T != null) kv.push(['B∥ / B⊥', `${fmt(r.B_par_T * 1e3, 5)} / ${fmt((r.B_perp_T ?? 0) * 1e3, 5)} mT`]);
    if (r.on_axis_estimate) kv.push(['on-axis estimate B∥', `${fmt(r.on_axis_estimate.B_par_T * 1e3, 5)} mT (B⊥ = 0)`]);
  } else if (r.mode === 'ensemble') {
    kv.push(['θ (from crystal z)', pm(r.theta_deg, r.theta_deg_err, '°')], ['φ (from crystal x toward y)', pm(r.phi_deg, r.phi_deg_err, '°')]);
  }
  kv.push(['D used', `${f5(r.D_ghz)} GHz ${nv.fitD && r.mode === 'ensemble' ? '(fitted)' : '(assumed)'}`], ['E used', `${f5(r.E_ghz)} GHz ${nv.fitE && r.mode === 'ensemble' ? '(fitted)' : '(assumed)'}`]);
  if (r.mode !== 'quick') kv.push(['rms residual', `${fmt(r.rms_mhz, 3)} MHz`]);
  out.append(h('div', { class: 'kv' }, kv.flatMap(([k, v]) => [h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)])));
  if ((r.lines_measured_ghz || []).length) {
    const pred = r.lines_predicted_ghz || [];
    out.append(h('table', { class: 'tbl' }, th('Line', 'Measured (GHz)', 'Predicted (GHz)', 'Δ (MHz)'),
      r.lines_measured_ghz.map((m, i) => td(String(i + 1), f5(m), pred[i] != null ? f5(pred[i]) : '–', r.residuals_ghz?.[i] != null ? fmt(r.residuals_ghz[i] * 1e3, 3) : '–'))));
  }
  if (r.errors_basis) out.append(/NOT/.test(r.errors_basis) ? warn(`Error basis: ${r.errors_basis}`) : note(`Error basis: ${r.errors_basis}`));
  if (estimateOnly && r.mode === 'ensemble') out.append(warn('No spare degrees of freedom: the error bars are not a statistical test of the model.'));
  if (r.mode === 'ensemble') out.append(note('Degeneracy: B and −B, and (for E = 0) permutations/sign flips of the crystal axes, give identical spectra. Angles are reported in the fundamental domain |Bx| ≥ |By| ≥ |Bz|, so the crystal direction is not unique from lines alone.'));
  if ((r.alternatives || []).length) out.append(note(`${r.alternatives.length} other solution(s) also fit; see Notes in the details below.`));
  if ((r.notes || []).length) out.append(h('details', {}, h('summary', {}, `Notes (${r.notes.length})`), r.notes.map((t) => note(t, 'margin-top:4px'))));
  return out;
}

// ------------------------------------------------------------------ 3b. What the saved NV line says about a DEER scan
const deg = (v) => `${v.toFixed(1)}°`;
// Rows and warnings from deer_context; `fwhm` = {value, error} in GHz or null, `drive` = the RF2 frequency of a scan that does not sweep it.
export function deerContextRows(c, { pulse = null, fwhm = null, drive = null, f0err = null } = {}) {
  const MHz = (v, e) => `${displayValue(v * 1e3, e ? e * 1e3 : null, '', {}).text} MHz`, rows = [], notes = [];
  rows.push([`Field, from the NV line at ${fmt(c.nv_GHz, 6)} GHz`, `${fmt(c.B_T * 1e3, 4)} mT`], ['Free electron (g = 2.0023) expected at', `${(c.expected_GHz * 1e3).toFixed(1)} MHz`],
    ['The same with the field tilted by 10°', `${(c.expected_10deg_GHz * 1e3).toFixed(1)} MHz`]);
  if (c.f0_GHz != null) {
    const d = c.offset_GHz * 1e3;
    rows.push(['Fitted line', MHz(c.f0_GHz, f0err)], ['Fitted − expected', `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1)} MHz${c.offset_sigma != null ? ` (${Math.abs(c.offset_sigma).toFixed(1)}σ)` : ''}`]);
    if (c.tilt_deg > 0) rows.push(['Tilt that would explain it', deg(c.tilt_deg) + (c.tilt_low_deg != null && c.tilt_high_deg != null ? ` (${deg(c.tilt_low_deg)} to ${deg(c.tilt_high_deg)})` : '')]);
    if (c.branch === 'lower' && c.offset_sigma < -3) notes.push('The line lies below what a g = 2 electron can have for any tilt of the field. Check that the NV frequency was on resonance.');
  }
  if (drive) rows.push(['RF2 was driven at', `${(drive * 1e3).toFixed(1)} MHz`]);
  if (c.pulse_fwhm_GHz && !drive) {
    rows.push([`Narrowest line a ${fmt(pulse, 4)} ns π pulse allows`, `${(c.pulse_fwhm_GHz * 1e3).toFixed(1)} MHz`]);
    if (fwhm && Number.isFinite(fwhm.error) && fwhm.value + 2 * fwhm.error < c.pulse_fwhm_GHz) notes.push('The fitted line is narrower than the RF2 pulse allows, so it is probably noise.');
  }
  return { rows, notes };
}

export function deerContextCard(f, fit) {
  const meta = f.info.metadata || {}, nv = meta.rf_frequency_ghz;
  if (!nv) return null;
  const swept = f.info.type === 'DEERFrequency', pulse = meta.rf2_duration_ns || null, ghz = (p, k = 1) => { const u = p && unitScale(parameterUnit(p, f.info), 'GHz'); return u ? { value: p.value * u * k, error: Number.isFinite(p.error) ? p.error * u * k : null } : null; };
  const lines = swept && fit && !fit.nothing_found ? fit.params.filter((p) => /^x0(_\d+)?$/.test(p.name)) : [], f0 = lines.length === 1 ? ghz(lines[0]) : null;
  const hw = f0 && fit.params.find((p) => p.name === 'w'), w = hw ? ghz({ ...hw, value: Math.abs(hw.value) }, 2) : null; // Lorentzian w is the half width
  const s = sci(f), args = { nv_GHz: nv, pulse_ns: pulse, f0_GHz: f0?.value ?? null, f0_err_GHz: f0?.error ?? null }, key = JSON.stringify(args);
  if (s.deerCtx?.key !== key) { // light arithmetic, no data: computed as soon as the card is shown
    s.deerCtx = { key };
    call('deer_context', args, { quiet: true }).then((res) => { if (s.deerCtx.key === key) { s.deerCtx.res = res; emit('insp'); } }, (e) => { if (s.deerCtx.key === key) { s.deerCtx.err = e.message; emit('insp'); } });
  }
  const { res, err } = s.deerCtx;
  if (err) return card(title('Electron resonance'), note(err, 'color:var(--warn)'));
  if (!res) return null;
  const { rows, notes } = deerContextRows(res, { pulse, fwhm: w, drive: swept ? null : meta.rf2_frequency_ghz, f0err: f0?.error });
  const marks = f.style.shapes || [], marked = marks.some((d) => d.deerExpected);
  const mark = () => {
    commit('expected resonance');
    if (marked) f.style.shapes = marks.filter((d) => !d.deerExpected);
    else f.style.shapes = [...marks, { kind: 'vline', deerExpected: true, x: xDisplay(f, comparisonFiles(f)).transform([res.expected_GHz], 'GHz')?.[0], text: 'g = 2.0023, no tilt', color: '#7A4FD6' }];
    emit();
  };
  return card(title('Electron resonance'),
    h('div', { class: 'kv', style: 'grid-template-columns:minmax(0,1fr) auto' }, rows.flatMap(([k, v]) => [h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)])),
    ...notes.map(warn), f0 && fit.status === 'FAIL' ? warn('The fit failed its checks, so do not rely on this comparison.') : null,
    swept ? h('button', { class: 'btn sm', onclick: mark }, marked ? 'Remove the mark' : 'Mark the expected line on the plot') : null,
    note(`From the frequencies and pulse saved with the scan. Assumes the NV was driven on resonance, D = 2.870 GHz, a bare electron spin${swept && pulse ? ', and that the RF2 pulse is a π pulse' : ''}.`));
}

// ------------------------------------------------------------------ 4. DEER reference + resonance helper
export function deerCard(f) {
  const s = sci(f);
  s.deer = s.deer || { B: '', fGHz: '' };
  const others = Object.values(S.files).filter((o) => o.path !== f.path && o.info.dim !== 'scan2d' && o.info.type !== 'TimeTrace');
  const isDeer = String(f.info.type || '').startsWith('DEER');
  const busy = !!s.deerBusy;
  const pick = (path) => {
    if (!path) { f.deerRatio = null; emit('insp'); return; }
    run(f, 'deer', async () => {
      s.deerErr = null; f.deerRatio = null;
      const res = await call('deer_ratio', { path: f.path, detector: f.detector, mode: f.mode, ref_path: path, ref_detector: f.detector }, { label: 'DEER ratio' });
      f.deerRatio = { refPath: path, res, det: res.analysis?.descriptor.detector || f.detector };
    });
  };
  const dr = f.deerRatio;
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:8px;margin-top:8px' },
    field('Divide by reference echo', select([['', 'None'], ...others.map((o) => [o.path, o.info.name])], dr?.refPath || '', pick)),
    others.length ? null : note('Open the reference file (same x axis, no pulses on the DEER frequency) so that it appears in the Library list.'),
    busy ? h('div', { class: 'row' }, spin(), note('Computing…')) : null,
    s.deerErr ? note(s.deerErr, 'color:var(--bad)') : null);
  if (dr) {
    const r = dr.res;
    const xl = `${f.info.x_label || 'x'}${f.info.x_unit ? ` [${f.info.x_unit}]` : ''}`;
    const data = [{ type: 'scatter', mode: 'lines+markers', x: r.x, y: r.ratio, marker: { size: 4, color: '#1F5FBF' }, line: { width: 1, color: '#1F5FBF' },
      error_y: r.sem ? { type: 'data', array: r.sem, visible: true, thickness: 1, width: 0, color: 'rgba(31,95,191,0.45)' } : undefined }];
    body.append(miniPlot(220, data, { xaxis: { title: { text: xl } }, yaxis: { title: { text: 'DEER / reference (dimensionless)' } } }),
      note(`Ratio y_DEER / y_ref per point (${dr.res.x.length} points). Error bars: first-order propagation of both SEMs, independent errors. ${r.interpolated ? 'Reference was interpolated onto the DEER grid.' : 'Reference on the identical grid.'}${r.n_dropped ? ` ${r.n_dropped} point(s) dropped.` : ''}`),
      r.note ? note(r.note) : null,
      note('This ratio is shown here only; it is not applied to the fit or the main plot.'),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { f.deerRatio = null; emit('insp'); } }, 'Clear ratio')));
  }
  // resonance helper
  const res = s.deer.res;
  const rc = () => run(f, 'deerRes', async () => {
    const B = num(s.deer.B), fg = num(s.deer.fGHz);
    if (B === null && fg === null) throw new Error('Enter a field (mT) or a frequency (GHz).');
    s.deer.res = await call('deer_resonance', { B_T: B === null ? null : B / 1000, f_GHz: fg }, { label: 'DEER resonance' });
  });
  body.append(h('div', { class: 'f', style: 'border-top:1px solid var(--line);padding-top:8px' }, h('span', { class: 'lbl' }, 'Resonance helper (free electron spin, g ≈ 2.0023)'),
    h('div', { class: 'g2' }, field('B (mT)', input(s.deer.B, (v) => { s.deer.B = v; emit('insp'); })), field('f (GHz)', input(s.deer.fGHz, (v) => { s.deer.fGHz = v; emit('insp'); }))),
    h('button', { class: 'btn sm', onclick: rc }, 'Compute'),
    s.deerResErr ? note(s.deerResErr, 'color:var(--bad)') : null,
    res ? h('div', { class: 'kv' }, res.f_GHz != null ? [h('span', { class: 'k' }, `f at B = ${fmt(res.B_T * 1e3, 5)} mT`), h('span', { class: 'v' }, `${fmt(res.f_GHz, 6)} GHz`)] : null,
      res.B_T_from_f != null ? [h('span', { class: 'k' }, `B at f = ${fmt(res.f_in_GHz, 6)} GHz`), h('span', { class: 'v' }, `${fmt(res.B_T_from_f * 1e3, 6)} mT`)] : null,
      h('span', { class: 'k' }, 'g · μB/h'), h('span', { class: 'v' }, `${fmt(res.g, 5)} · ${fmt(res.mu_B_over_h_GHz_per_T, 6)} GHz/T`)) : null,
    note('f = g·μB·B/h for a bare electron spin. Hyperfine, g-shifts and the NV transition itself are not included; compare with a measured DEER dip as a sanity check, not as proof of the species.')));
  return h('details', { class: 'card pad', open: isDeer || !!dr },
    h('summary', {}, `Reference file${isDeer ? ' · DEER normalisation' : ' (DEER)'}`), body);
}

// ------------------------------------------------------------------ 5. Time-trace tools
const fmtSec = (v) => `${fmt(v, 5)} s`;

function syncStepMarks(f) {
  const scale = f.tt.unit === 'min' ? 1 / 60 : 1;
  (f.style.shapes || []).forEach((d) => { if (d.stepT !== undefined) d.x = d.stepT * scale; });
}

function markSteps(f, steps) {
  f.style.shapes = (f.style.shapes || []).filter((d) => d.stepT === undefined);
  const scale = f.tt.unit === 'min' ? 1 / 60 : 1;
  steps.forEach((st) => f.style.shapes.push({ kind: 'vline', x: st.t_s * scale, color: '#C0392B', text: 'step', stepT: st.t_s }));
  emit();
}

export function ttSciCard(f) {
  const s = sci(f);
  const t = (s.tt = s.tt || { sigma: 4, minSeg: 5, minPct: 2, driftWin: 'whole' });
  syncStepMarks(f);
  const unit = f.info.unit || 'signal units';
  const out = h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:10px' }, title('Time-trace analysis'),
    Object.keys(sampleSelection(f)).length ? note('Uses the samples left by your exclusions and data range. Binning, smoothing and transforms do not apply here.') : null,
    litOnly(f) ? note('Uses only what was measured while the 488 was on.') : null);

  // --- steps
  const stepsBusy = !!s.stepsBusy;
  const detect = () => run(f, 'steps', async () => {
    s.stepsErr = null;
    t.steps = await call('tt_steps', { path: f.path, detector: f.detector, mode: f.mode, proc: traceSelection(f), opts: { min_size_sigma: t.sigma, min_segment: Math.max(2, Math.round(t.minSeg)) } }, { label: 'Detect steps' });
    markSteps(f, filteredSteps(t));
  });
  const nMarked = (f.style.shapes || []).filter((d) => d.stepT !== undefined).length;
  const steps = h('div', { class: 'f' }, h('span', { class: 'lbl' }, `Step detection · ${detLabel(f, f.detector)}`),
    h('div', { class: 'g2' }, field('Min size (σ of noise)', input(t.sigma, (v) => { t.sigma = Math.max(1, num(v) || 4); emit('insp'); }, { numeric: true })),
      field('Min segment (points)', input(t.minSeg, (v) => { t.minSeg = Math.max(2, num(v) || 5); emit('insp'); }, { numeric: true }))),
    field('Min step size (% of level)', input(t.minPct, (v) => { t.minPct = Math.max(0, num(v) ?? 2); if (t.steps) markSteps(f, filteredSteps(t)); emit('insp'); }, { numeric: true, title: 'Client-side filter: hides steps smaller than this fraction of the level before the step.' })),
    h('div', { class: 'row' }, h('button', { class: 'btn', style: 'flex:1;justify-content:center', disabled: stepsBusy, onclick: detect }, stepsBusy ? spin() : null, 'Detect steps'),
      h('button', { class: 'btn', disabled: !nMarked, onclick: () => { f.style.shapes = (f.style.shapes || []).filter((d) => d.stepT === undefined); emit(); } }, 'Clear step marks')),
    s.stepsErr ? note(s.stepsErr, 'color:var(--bad)') : null);
  if (t.steps) {
    const all = t.steps.steps || [];
    const shown = filteredSteps(t);
    if (shown.length) {
      steps.append(h('table', { class: 'tbl' }, th('t (s)', `level (${unit})`, 'change', 'signif.'),
        shown.map((st) => h('tr', { title: `Change ${fmt(st.size, 4)} ${unit} = ${fmt(st.size_sigma, 3)}σ of the point noise; time known to ± ${fmt(st.t_half_gap_s, 2)} s` },
          h('td', {}, fmt(st.t_s, 4)), h('td', {}, `${fmt(st.level_before, 4)} → ${fmt(st.level_after, 4)}`),
          h('td', {}, st.level_before ? `${st.size > 0 ? '+' : '−'}${fmt(100 * Math.abs(st.size / st.level_before), 2)} %` : fmt(st.size, 3)), h('td', {}, `${fmt(st.significance, 2)}σ`)))));
    }
    steps.append(note(`${shown.length} of ${all.length} detected steps shown (≥ ${t.minPct} % of level); σ (noise) = ${fmt(t.steps.sigma, 4)} ${unit} from the point-to-point differences, N = ${t.steps.n}. Marked on the main plot in red.`));
    if (!all.length) steps.append(note('No steps found at this threshold.'));
    const drift = t.steps.drift_delta_bic;
    if (all.length && drift != null) {
      steps.append(drift < 0
        ? warn(`A smooth drift (cubic in time) describes this trace better than ${all.length} step${all.length > 1 ? 's' : ''} (ΔBIC = ${fmt(drift, 3)}). Treat these as drift, not events.`)
        : note(`Steps describe this trace better than a smooth drift (ΔBIC = +${fmt(drift, 3)}).`));
    }
    if (t.steps.n_found > all.length) steps.append(warn(`${t.steps.n_found} steps passed the threshold; only the ${all.length} strongest are kept. Raise the minimum size.`));
    if (t.steps.n_spikes) steps.append(note(`${t.steps.n_spikes} isolated point${t.steps.n_spikes > 1 ? 's' : ''} beyond 4σ limited during the search, so a lone spike is not taken for a step. The levels use the data as measured.`));
    steps.append(note('Least-squares fit of constant levels, all steps placed together; a step is kept only if removing it would worsen the fit by the minimum size. The noise σ assumes independent points: correlated noise makes steps look more significant than they are.'));
  }
  out.append(steps);

  // --- ratio D2/D1
  if (f.info.detectors.length > 1) {
    const rb = !!s.ratioBusy;
    const rgo = () => run(f, 'ratio', async () => { s.ratioErr = null; t.ratio = await call('tt_ratio', { path: f.path, mode: f.mode, proc: traceSelection(f) }, { label: 'Detector ratio' }); });
    const ratio = h('div', { class: 'f', style: 'border-top:1px solid var(--line);padding-top:8px' }, h('span', { class: 'lbl' }, 'Detector ratio D2 / D1'),
      h('button', { class: 'btn', disabled: rb, onclick: rgo }, rb ? spin() : null, 'Ratio D2/D1'),
      s.ratioErr ? note(s.ratioErr, 'color:var(--bad)') : null);
    if (t.ratio) {
      const r = t.ratio;
      const fin = r.ratio.map((v, i) => [v, r.sigma?.[i]]).filter(([v]) => Number.isFinite(v));
      const mean = fin.reduce((a, [v]) => a + v, 0) / (fin.length || 1);
      const lo = r.ratio.map((v, i) => v - (r.sigma?.[i] ?? 0)), hi = r.ratio.map((v, i) => v + (r.sigma?.[i] ?? 0));
      const tx = r.t_s;
      ratio.append(miniPlot(200, [
        { type: 'scatter', mode: 'lines', x: tx, y: hi, line: { width: 0 }, hoverinfo: 'skip' },
        { type: 'scatter', mode: 'lines', x: tx, y: lo, line: { width: 0 }, fill: 'tonexty', fillcolor: 'rgba(31,95,191,0.25)', hoverinfo: 'skip' },
        { type: 'scatter', mode: 'lines', x: tx, y: r.ratio, line: { width: 1, color: '#1F5FBF' } },
        { type: 'scatter', mode: 'lines', x: [tx[0], tx[tx.length - 1]], y: [mean, mean], line: { width: 1.2, color: '#C0392B', dash: 'dash' } },
      ], { xaxis: { title: { text: 'Elapsed time [s]' } }, yaxis: { title: { text: `${r.definition || 'D2/D1'} (dimensionless)` } } }));
      ratio.append(note(`Mean (unweighted) = ${fmt(mean, 5)} (red dashed); band = ±1σ per point. ${r.definition}; ${r.n_matched} matched time stamps (${r.n_exact} exact, ${r.n_nearest} nearest within ${fmt(r.tolerance_s, 3)} s); ${r.n_unmatched_1 + r.n_unmatched_2} unmatched dropped. σ source: ${r.sigma_source}. First-order propagation, independent detector errors.`));
    }
    out.append(ratio);
  }

  // --- drift
  const wa = f.tt.windows.a;
  const db = !!s.driftBusy;
  const dgo = () => run(f, 'drift', async () => {
    s.driftErr = null;
    const window = t.driftWin === 'a' && wa ? wa : null;
    t.drift = { ...(await call('tt_drift', { path: f.path, detector: f.detector, mode: f.mode, window, proc: traceSelection(f) }, { label: 'Drift rate' })), win: window ? 'window A' : 'whole trace' };
  });
  const drift = h('div', { class: 'f', style: 'border-top:1px solid var(--line);padding-top:8px' }, h('span', { class: 'lbl' }, `Drift rate · ${detLabel(f, f.detector)}`),
    h('div', { class: 'row' }, seg([['whole', 'Whole trace'], ['a', 'Window A']], t.driftWin, (v) => { t.driftWin = v; emit('insp'); }),
      h('button', { class: 'btn', style: 'flex:1;justify-content:center', disabled: db, onclick: dgo }, db ? spin() : null, 'Drift rate')),
    s.driftErr ? note(s.driftErr, 'color:var(--bad)') : null);
  if (t.drift) {
    const d = t.drift;
    drift.append(h('div', { class: 'kv' },
      h('span', { class: 'k' }, `slope (${unit}/s)`), h('span', { class: 'v' }, fmtPm(d.slope_per_s, d.slope_se_per_s)),
      h('span', { class: 'k' }, 'relative drift (% of mean per min)'), h('span', { class: 'v' }, fmtPm(d.percent_per_min, d.percent_per_min_se)),
      h('span', { class: 'k' }, 'mean over window'), h('span', { class: 'v' }, `${fmt(d.window_mean, 5)} ${unit}`),
      h('span', { class: 'k' }, 'slope / SE'), h('span', { class: 'v' }, fmt(d.z, 3)),
      h('span', { class: 'k' }, 'window'), h('span', { class: 'v' }, `${d.win}: ${fmt(d.t_start_s, 5)}–${fmt(d.t_end_s, 5)} s, N = ${d.n}`)));
    drift.append(note('Ordinary least-squares line; ± is the standard error from the residual scatter (N − 2 dof). It assumes uncorrelated residuals, so it is optimistic for a trace with slow fluctuations. % per min neglects the uncertainty of the mean.'));
  }
  out.append(drift);
  return out;
}

function filteredSteps(t) {
  const all = t.steps?.steps || [];
  return all.filter((st) => !(t.minPct > 0) || !Number.isFinite(st.level_before) || st.level_before === 0 || (100 * Math.abs(st.size / st.level_before)) >= t.minPct);
}
