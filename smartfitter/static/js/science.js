// Tools around a fit and a trace: error estimates, range check, NV field, DEER, steps, ratio, drift. This file runs them
// and puts what they found into words; tool_*.js show it. State lives on f._sci / f.boot / f.rangeCheck / f.deerRatio.
import { call } from './api.js';
import { emit, envelopeFor, recordResult, resultFreshness, traceSelection } from './state.js';
import { fmt, num } from './util.js';
import { displayValue } from './unitdisplay.js';

export const sci = (f) => (f._sci = f._sci || {});
// Results of the tools (bootstrap, steps, drift, …) that were made with other settings than the ones shown now.
export function outdatedTools(f) {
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
  return stale.length;
}
// Run an async action with a busy flag on f._sci[key]; re-render the inspector before/after.
export async function work(f, key, fn) {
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


// ---- what is known about the noise and the residuals
// Rabi keeps its own switch (sem_weights, default on); every other model uses sem_weights_all (default off).
export const weightsKey = (fam) => (fam === 'Rabi' ? 'sem_weights' : 'sem_weights_all');
export function weightsNow(f, fam) {
  const p = f.data[f.detector]?.proc, wanted = !f.fitSpec[weightsKey(fam)] ? 'none' : f.fitSpec.weights_from === 'shot' ? 'shot' : 'sem';
  // The fit falls back to equal weights when the file lacks the chosen errors: show what it will do, not the setting.
  const missing = p && wanted !== 'none' && !p[wanted];
  return { wanted, missing: !!missing, now: missing ? 'none' : wanted, sem: !p || !!p.sem, shot: !!p?.shot };
}
// χ² per free point, where the error bars behind it are known: a SEM of fewer than five iterations is itself so
// uncertain that dividing by it says nothing (the mean of χ² has no finite value up to three).
export function chiOf(fit, f) {
  const chi = fit?.extras?.reduced_chi2, n = f?.data[f.detector]?.iterations?.selected?.length;
  return Number.isFinite(chi) && (fit.weights_from === 'shot' || !(n < 5)) ? chi : null;
}
// Which weighting this result used, in words.
export function weightsUsed(fit) {
  const applied = fit?.extras?.sem_weights_applied, tail = fit?.extras?.tail_weights, kind = fit?.weights_from === 'shot' ? 'shot noise' : 'iteration SEM';
  if (tail) return `${applied === true ? `${kind}; ` : ''}${tail}`;
  return applied === true ? kind : applied === false ? `equal (${kind === 'shot noise' ? 'no photon counts' : 'no SEM'} for these points)` : 'equal';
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

// One sentence on the scatter between iterations. More than shot noise means drift or an unstable laser.
export function noiseText(n) {
  const r = `${fmt(n.ratio, 3)} ± ${fmt(n.error, 1)}`;
  if (n.ratio - 3 * n.error <= 1.05) return `Iterations scatter ${r}× the shot noise: counting noise explains it, so only more photons will shrink the errors.`;
  const level = n.ratio_steady && n.ratio_steady < 0.75 * n.ratio;
  return `Iterations scatter ${r}× the shot noise: ${level ? `mostly because the whole curve moves up and down between iterations (${fmt(n.ratio_steady, 3)}× without that)` : 'something besides counting noise varies between iterations'}.`;
}

// ---- bootstrap
export const runBootstrap = (f, fit, spec) => work(f, 'boot', async () => {
  const s = sci(f), det = f.detector; s.bootErr = null;
  const res = await call('bootstrap', { path: f.path, detector: det, mode: f.mode, proc: f.proc, spec, n_boot: Math.max(10, Math.round(s.nBoot ?? 200)) }, { label: 'Bootstrap' });
  (f.boot ||= {})[det] = { res, parentSignature: fit.analysis?.signature, n_boot: res.n_boot };
});

// ---- does the fit range matter?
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

export const runRangeCheck = (f, fit, spec) => work(f, 'range', async () => {
  const s = sci(f), det = f.detector; s.rangeErr = null;
  const res = await call('fit_range_check', { path: f.path, detector: det, mode: f.mode, proc: f.proc, spec }, { label: 'Fit-range check' });
  (f.rangeCheck ||= {})[det] = { res, parentSignature: fit.analysis?.signature };
  if (!res.full[s.rangeParam]) s.rangeParam = res.headline;
});

// ---- magnetic field from ODMR lines
export const nvState = (f) => (sci(f).nv ||= { fitD: false, fitE: false, text: '' });
export const lineUnit = (f) => ({ ghz: 'GHz', mhz: 'MHz', hz: 'Hz' }[String(f.info.x_unit || '').trim().toLowerCase()] || null);
export const fieldFromFit = (f, spec0) => work(f, 'nv', async () => {
  const nv = nvState(f), unit = lineUnit(f); sci(f).nvErr = null;
  const spec = { ...spec0, fit_D: nv.fitD, fit_E: nv.fitE, odmr_multi: true, ...(unit ? { x_unit: unit } : {}) };
  const r = await call('nv_field_from_fit', { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc, spec }, { label: 'NV field' });
  Object.assign(nv, { res: { ...r.field, analysis: r.analysis }, source: 'fit', centres: r.centres_ghz, centreErr: r.centre_errors_ghz });
});
export const fieldFromLines = (f) => work(f, 'nv', async () => {
  const nv = nvState(f); sci(f).nvErr = null;
  const freqs = nv.text.split(/[,;\s]+/).filter(Boolean).map(Number).filter((v) => Number.isFinite(v));
  if (!freqs.length) throw new Error('Enter resonance frequencies in GHz, e.g. 2.80, 2.94.');
  Object.assign(nv, { res: await call('nv_field', { freqs_ghz: freqs, fit_D: nv.fitD, fit_E: nv.fitE }, { label: 'NV field' }), source: 'manual', centres: freqs, centreErr: null });
});

// ---- what the saved NV line says about a DEER scan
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

export const deerState = (f) => (sci(f).deer ||= { B: '', fGHz: '' });
export function divideBy(f, path) {
  if (!path) { f.deerRatio = null; emit('insp'); return null; }
  return work(f, 'deer', async () => {
    sci(f).deerErr = null; f.deerRatio = null;
    const res = await call('deer_ratio', { path: f.path, detector: f.detector, mode: f.mode, ref_path: path, ref_detector: f.detector }, { label: 'DEER ratio' });
    f.deerRatio = { refPath: path, res, det: res.analysis?.descriptor.detector || f.detector };
  });
}
export const electronLine = (f) => work(f, 'deerRes', async () => {
  const d = deerState(f), B = num(d.B), fg = num(d.fGHz); sci(f).deerResErr = null;
  if (B === null && fg === null) throw new Error('Enter a field (mT) or a frequency (GHz).');
  d.res = await call('deer_resonance', { B_T: B === null ? null : B / 1000, f_GHz: fg }, { label: 'DEER resonance' });
});

// ---- time traces
export const traceState = (f) => (sci(f).tt ||= { sigma: 4, minSeg: 5, minPct: 2, driftWin: 'whole' });
export const runSteps = (f) => work(f, 'steps', async () => {
  const t = traceState(f); sci(f).stepsErr = null;
  t.steps = await call('tt_steps', { path: f.path, detector: f.detector, mode: f.mode, proc: traceSelection(f), opts: { min_size_sigma: t.sigma, min_segment: Math.max(2, Math.round(t.minSeg)) } }, { label: 'Detect steps' });
  markSteps(f, filteredSteps(t));
});
export const runRatio = (f) => work(f, 'ratio', async () => { sci(f).ratioErr = null; traceState(f).ratio = await call('tt_ratio', { path: f.path, mode: f.mode, proc: traceSelection(f) }, { label: 'Detector ratio' }); });
export const runDrift = (f) => work(f, 'drift', async () => {
  const t = traceState(f), window = t.driftWin === 'a' && f.tt.windows.a ? f.tt.windows.a : null; sci(f).driftErr = null;
  t.drift = { ...(await call('tt_drift', { path: f.path, detector: f.detector, mode: f.mode, window, proc: traceSelection(f) }, { label: 'Drift rate' })), win: window ? 'window A' : 'whole trace' };
});
export function syncStepMarks(f) {
  const scale = f.tt.unit === 'min' ? 1 / 60 : 1;
  (f.style.shapes || []).forEach((d) => { if (d.stepT !== undefined) d.x = d.stepT * scale; });
}

export function markSteps(f, steps) {
  f.style.shapes = (f.style.shapes || []).filter((d) => d.stepT === undefined);
  const scale = f.tt.unit === 'min' ? 1 / 60 : 1;
  steps.forEach((st) => f.style.shapes.push({ kind: 'vline', x: st.t_s * scale, color: '#C0392B', text: 'step', stepT: st.t_s }));
  emit();
}

export const clearSteps = (f) => { f.style.shapes = (f.style.shapes || []).filter((d) => d.stepT === undefined); emit(); };
export function filteredSteps(t) {
  const all = t.steps?.steps || [];
  return all.filter((st) => !(t.minPct > 0) || !Number.isFinite(st.level_before) || st.level_before === 0 || (100 * Math.abs(st.size / st.level_before)) >= t.minPct);
}
