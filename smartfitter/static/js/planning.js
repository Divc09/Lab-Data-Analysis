// Measurement planning beside a fit: convergence with iterations, next scan points, ODMR magnetic sensitivity.
import { call } from './api.js';
import { S, emit, detLabel } from './state.js';
import { h, mount, select, modal, dialogHead, toast, fmt, clone } from './util.js';
import { displayUnit, parameterUnit, prettyUnit } from './unitdisplay.js';
import { baseStyle, baseLayout, axisLayout, plotConfig } from './plotstyle.js';
import { prepareFitSpec } from './fitting.js';

export const planOf = (f) => (f.plan ||= { conv: {}, points: {}, view: { target: 5, count: 10, auto: false } });
export const requestKey = (f, spec) => JSON.stringify({ d: f.detector, m: f.mode, p: f.proc, s: { ...spec, custom_spec: undefined }, r: f.sourceRevision || 0 });
export const planStale = (f, r, spec) => !r || r.key !== requestKey(f, spec);

export function fmtDuration(s) {
  if (!Number.isFinite(s) || s < 0) return '–';
  if (s < 90) return `${fmt(s, 2)} s`;
  if (s < 90 * 60) return `${fmt(s / 60, 2)} min`;
  if (s < 48 * 3600) return `${fmt(s / 3600, 2)} h`;
  return `${fmt(s / 86400, 2)} d`;
}
export function fmtTesla(t) {
  if (!Number.isFinite(t)) return '–';
  const a = Math.abs(t);
  const [scale, unit] = a >= 1e-3 ? [1e3, 'mT'] : a >= 1e-6 ? [1e6, 'µT'] : a >= 1e-9 ? [1e9, 'nT'] : [1e12, 'pT'];
  return `${fmt(t * scale, 3)} ${unit}`;
}

// Positions and offsets (resonance centres, baselines, phases) need an absolute target: their error relative to the
// value depends on where zero is (2.87 GHz, or a baseline near 0), not on how well they are measured.
// Case-sensitive: lowercase c is the Rabi offset, uppercase C the ODMR contrast amplitude.
export const isLocation = (name) => /^(x0(_\d+)?|center(_\d+)?|y0|c|phi\d*|t0|delay|background|offset|baseline)$/.test(name);

// Iterations needed to reach the target, assuming error ∝ 1/√N: a percentage for scale parameters,
// an absolute ± (native unit) for location parameters.
export function iterationsFor(row, n, view) {
  const loc = isLocation(row.name), t = loc ? view.abs?.[row.name] : view.target;
  const ratio = loc ? row.error / t : row.relative / (t / 100);
  if (!(t > 0) || !Number.isFinite(ratio)) return null;
  return Math.max(n, Math.ceil(n * ratio ** 2));
}

// analyze.js imports this module too; the cycle is safe because prepareFitSpec is only called at run time.
export const specFor = (f) => prepareFitSpec(f);

export async function runConvergence(f, { quiet = false } = {}) {
  const p = planOf(f);
  if (p.busy) return;
  const spec = specFor(f), det = f.detector;
  const key = requestKey(f, spec);
  p.busy = 'conv'; emit('insp');
  try {
    const result = await call('fit_convergence', { path: f.path, detector: det, mode: f.mode, proc: clone(f.proc), spec, target_percent: p.view.target },
      { quiet, label: 'Fitting cumulative iteration means' });
    if (S.files[f.path] !== f) return;
    result.key = key;
    p.conv[det] = result;
  } catch (e) { if (!quiet) toast(e.message, 'err'); }
  finally { p.busy = ''; emit('insp'); }
}

export async function runPoints(f) {
  const p = planOf(f);
  if (p.busy) return;
  const spec = specFor(f), det = f.detector;
  const key = requestKey(f, spec);
  p.busy = 'points'; emit('insp');
  try {
    const result = await call('suggest_next_points', { path: f.path, detector: det, mode: f.mode, proc: clone(f.proc), spec,
      parameter: p.view.param || null, count: p.view.count || 10, x_max: p.view.xmax ?? null }, { label: 'Ranking candidate scan points' });
    if (S.files[f.path] !== f) return;
    result.key = key;
    p.points[det] = result;
    p.view.param = result.parameter;
  } catch (e) { toast(e.message, 'err'); }
  finally { p.busy = ''; emit('insp'); }
}

export function convergenceFigure(f, r, parameter, view) {
  const rows = r.rows.filter((x) => x.comparable);
  const pick = (row) => row.params.find((q) => q.name === parameter);
  const loc = isLocation(parameter), unit = pick(rows[rows.length - 1])?.unit || '';
  const metric = (q) => !q || !Number.isFinite(q.error) ? null : loc ? q.error : q.value ? 100 * q.error / Math.abs(q.value) : null;
  const target = loc ? view.abs?.[parameter] : view.target;
  const last = rows[rows.length - 1], now = metric(pick(last));
  const need = Number.isFinite(now) && target > 0 ? Math.max(last.iterations, Math.ceil(last.iterations * (now / target) ** 2)) : null;
  const projX = Number.isFinite(now) ? [last.iterations, Math.max(need || 0, last.iterations * 1.5)] : [];
  const st = baseStyle({ title: `${parameter}: ${loc ? 'error' : 'relative error'} vs iterations`, x: {}, y: {} });
  const targetText = loc ? `${fmt(target, 3)} ${unit}` : `${fmt(target, 3)}%`;
  return { data: [
    { type: 'scatter', mode: 'lines+markers', name: 'measured', x: rows.map((x) => x.iterations), y: rows.map((x) => metric(pick(x))), marker: { size: 8, color: '#2a78d6' } },
    { type: 'scatter', mode: 'lines', name: '1/√N projection', x: projX, y: projX.map((m) => now * Math.sqrt(last.iterations / m)), line: { dash: 'dash', color: '#d56722' } },
  ], layout: baseLayout(st, { xaxis: { ...axisLayout(st, 'x', 'Iterations averaged'), type: 'log' },
    yaxis: { ...axisLayout(st, 'y', loc ? `± ${parameter} [${unit || 'native'}]` : 'Error / |value| [%]'), type: 'log' },
    shapes: target > 0 ? [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: target, y1: target, line: { dash: 'dot', color: '#3a9d5d' } }] : [],
    annotations: target > 0 ? [{ xref: 'paper', x: 1, y: Math.log10(target), xanchor: 'right', yanchor: 'bottom', text: `target ${targetText}${need ? ` → ${need} iterations` : ''}`, showarrow: false, font: { size: 11, color: '#3a9d5d' } }] : [],
    margin: { l: 65, r: 20, b: 45, t: 35 }, legend: { x: 0, y: 0, xanchor: 'left', yanchor: 'bottom' } }) };
}

export function valueFigure(f, r, parameter) {
  const rows = r.rows.filter((x) => x.comparable);
  const pick = (row) => row.params.find((q) => q.name === parameter);
  const st = baseStyle({ title: `${parameter} vs iterations averaged`, x: {}, y: {} });
  const last = pick(rows[rows.length - 1]), { unit, scale } = displayUnit(last?.value, parameterUnit({ unit: last?.unit }, f.info));
  const shown = (v) => (Number.isFinite(v) ? v * scale : null);
  return { data: [{ type: 'scatter', mode: 'markers', x: rows.map((x) => x.iterations), y: rows.map((x) => shown(pick(x)?.value)),
    error_y: { type: 'data', array: rows.map((x) => shown(pick(x)?.error)) }, marker: { size: 8, color: '#2a78d6' }, showlegend: false }],
  layout: baseLayout(st, { xaxis: { ...axisLayout(st, 'x', 'Iterations averaged'), type: 'log' }, yaxis: axisLayout(st, 'y', `${parameter} [${prettyUnit(unit) || 'native'}]`),
    margin: { l: 65, r: 20, b: 45, t: 35 }, showlegend: false }) };
}

export function openConvergencePlot(f) {
  const p = planOf(f), r = p.conv[f.detector];
  if (!r) return;
  const names = r.summary.map((x) => x.name);
  let parameter = names.includes(p.view.plotParam) ? p.view.plotParam : names.find((n) => /^(T1|T2|T2_star|tau|f|x0)$/.test(n)) || names[0];
  const a = h('div', { class: 'iteration-chart' }), b = h('div', { class: 'iteration-chart' }), body = h('div', { class: 'iteration-results' });
  const draw = () => {
    mount(body, dialogHead('Convergence', () => m.close(), { sub: `${f.info.name} · ${detLabel(f, r.detector)}`, actions: select(names, parameter, (x) => { parameter = p.view.plotParam = x; draw(); }, { 'aria-label': 'Parameter', style: 'width:auto' }) }),
    h('div', { class: 'note' }, r.note), a, b);
    const fa = convergenceFigure(f, r, parameter, p.view), fb = valueFigure(f, r, parameter);
    Plotly.react(a, fa.data, fa.layout, plotConfig({ edits: {} }));
    Plotly.react(b, fb.data, fb.layout, plotConfig({ edits: {} }));
  };
  const m = modal(body, { className: 'iteration-results-modal', onClose: () => { Plotly.purge(a); Plotly.purge(b); } });
  draw();
}
