// Time traces: Windows (mean and change between two stretches) and Changes (steps, drift, detector ratio, what repeats).
import { commit, emit, detLabel, traceSelection, sampleSelection } from './state.js';
import { call } from './api.js';
import { h, fmt, num, fmtCounts, toast } from './util.js';
import { btn, line, switchLine, pick, typed, facts, note, care, wrong, part, head, table, doing, more } from './ui.js';
import { lightOf, ensureWindows } from './ttlight.js';
import { copyText } from './export.js';
import { chart } from './minichart.js';
import * as sci from './science.js';

const seconds = (f) => (f.tt.unit === 'min' ? 60 : 1), COLOURS = ['--d1', '--d2'];
const signed = (v, digits) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${typeof v === 'number' ? Math.abs(v).toFixed(digits) : v}`;
// A relative change in words: "−12.3 %"; over ten times as a factor, ×111, not 10980 %.
export const change = (v) => (v == null || !Number.isFinite(v) ? '–' : v >= 10 ? `×${fmt(1 + v, 3)}` : `${signed(100 * v, 1)} %`);
const pm = (v, e, unit = '') => `${fmt(v, 4)}${Number.isFinite(e) ? ` ± ${fmt(e, 2)}` : ''}${unit ? ` ${unit}` : ''}`;

// Means of both windows, the whole trace and the level with the 488 off, for every detector. Undefined until they are in.
export function traceStats(f) {
  ensureWindows(f);
  const tt = f.tt, selection = traceSelection(f), key = JSON.stringify([tt.windows, f.mode, selection]);
  if (!tt.stats || tt.statsKey !== key) {
    if (tt.statsKey !== key) call('time_stats', { path: f.path, mode: f.mode, windows: tt.windows, proc: selection }, { quiet: true }).then((r) => { if (tt.statsKey === key) { tt.stats = r; emit('insp'); } }).catch(() => {});
    tt.statsKey = key;
  }
  return tt.stats;
}

// ------------------------------------------------------------------ Windows
export function windowsTool(f) {
  const tt = f.tt, s = traceStats(f) || {}, dets = f.info.detectors, k = seconds(f), off = dets.some((d) => s[d]?.off), selection = traceSelection(f), picked = Object.keys(sampleSelection(f)).length > 0;
  const edge = (key, j) => typed(tt.windows[key] ? fmt(tt.windows[key][j] / k, 5) : '', (v) => { commit('window'); tt.windows[key] = [...(tt.windows[key] || [0, 0])]; tt.windows[key][j] = (num(v) ?? 0) * k; emit(); }, { numeric: true, unit: tt.unit, width: 88, 'aria-label': `Window ${key.toUpperCase()} ${j ? 'end' : 'start'}` });
  const fromView = (key) => { if (!f.xrange) { toast('Zoom the plot to the stretch you want first.'); return; } commit('window'); tt.windows[key] = [...f.xrange].map((v) => v * k); emit(); };
  const one = (key) => h('div', { class: `t-window is-${key}` }, h('b', {}, key.toUpperCase()), edge(key, 0), h('span', { class: 't-to' }, 'to'), edge(key, 1), btn('From view', () => fromView(key), { title: 'Takes what the plot shows now' }));
  const cells = (get) => dets.map((d) => (s[d] ? get(s[d]) ?? '–' : '…')), share = (v) => (v == null ? '–' : `${(100 * v).toFixed(1)} %`), empty = ['a', 'b'].filter((w) => Object.values(s).some((r) => r?.[`${w}_n`] === 0));
  const rows = [['Mean in A', ...cells((r) => fmtCounts(r.a_mean))], ['Mean in B', ...cells((r) => fmtCounts(r.b_mean))], { cells: ['A to B', ...cells((r) => change(r.change))], cls: 'lead', title: 'Change of the mean from A to B' },
    off ? { cells: ['488 off', ...cells((r) => (r.off?.moved ? `${fmtCounts(r.off.start.mean)} → ${fmtCounts(r.off.end.mean)}` : fmtCounts(r.off?.mean)))], title: 'Mean with the 488 off, measured in this trace. Two values: before and after the light the level clearly differs, so each is subtracted from its own end.' } : null,
    off ? { cells: ['A to B above it', ...cells((r) => change(r.net_change))], title: 'The same change after subtracting the level with the 488 off' } : null,
    ['Whole trace', ...cells((r) => fmtCounts(r.mean))], { cells: ['Spread', ...cells((r) => share(r.cv))], title: 'Standard deviation divided by the mean' }];
  const copy = () => copyText([`Detector\tMean\tSD\tCV\tA mean\tB mean\tA→B${off ? '\t488 off\tA→B net' : ''}`, ...dets.map((d) => { const r = s[d] || {}; return [detLabel(f, d), r.mean, r.sd, r.cv, r.a_mean, r.b_mean, r.change, ...(off ? [r.off?.mean, r.net_change] : [])].join('\t'); })].join('\n'), 'Values copied');
  return [
    part(null, head('Window A and B', h('small', { class: 't-unit' }, 'drag them on the plot')), one('a'), one('b')),
    part(head('Compared', btn('Copy', copy, { ic: 'copy' })), table(['', ...dets.map((d) => detLabel(f, d))], rows, { label: 'Means of the windows', cls: 'fields' }),
      empty.length ? care(`Window ${empty.map((w) => w.toUpperCase()).join(' and ')} holds no points${picked ? ' of this selection' : ''}.`) : null,
      note(picked ? 'Without the points you left out.' : selection.lit_only ? 'Only what was measured with the 488 on.' : 'All points count.')),
    segments(f, s, dets),
    part(null, lightOf(f)?.spans?.length ? switchLine('Only with the 488 on', f.fitSpec.lit_only !== false, (v) => { commit('488 samples'); f.fitSpec.lit_only = v; emit(); }, { title: 'Leaves out what was measured in the dark, here and in the fit' }) : null,
      line('Time in', pick([['s', 'Seconds'], ['min', 'Minutes']], tt.unit, (v) => { tt.unit = v; f.xrange = null; emit(); }))),
  ];
}
// One row per stretch between re-centrings or switches of the light.
function segments(f, s, dets) {
  const has = dets.filter((d) => (s[d]?.segments || []).length > 1);
  if (!has.length) return null;
  const moved = lightOf(f)?.tracking?.length, n = s[has[0]].segments[0].edge_n;
  return part(moved ? 'Between re-centrings' : 'Each time the 488 was on', has.map((d) => [has.length > 1 ? h('span', { class: 'u-label' }, detLabel(f, d)) : null,
    table(['Seconds', 'Start', 'End', 'Change', ['Back', 'The start compared with the end before it']], s[d].segments.map((g) => ({ cells: [`${fmt(g.t0, 3)}–${fmt(g.t1, 3)}`, fmtCounts(g.start), fmtCounts(g.end), change(g.change), change(g.recovery)], title: `${g.n} points, mean ${fmtCounts(g.mean)}` })), { cls: 'values' })]),
  note(`Start and end are means of up to ${n} points. What comes back after ${moved ? 're-centring was lost to drift, not to bleaching' : 'a dark pause'} shows under Back.`));
}

// ------------------------------------------------------------------ Changes
export function stepsTool(f) {
  sci.syncStepMarks(f);
  const picked = Object.keys(sampleSelection(f)).length;
  return [steps(f), drift(f), f.info.detectors.length > 1 ? ratio(f) : null, repeats(f), sampling(f),
    note(picked ? 'Uses the points you kept. Binning, smoothing and transforms do not apply here.' : traceSelection(f).lit_only ? 'Uses only what was measured with the 488 on.' : 'Uses every point as measured.')];
}
function steps(f) {
  const s = sci.sci(f), t = sci.traceState(f), res = t.steps, all = res?.steps || [], shown = res ? sci.filteredSteps(t) : [], unit = f.info.unit || '', marked = (f.style.shapes || []).some((d) => d.stepT !== undefined);
  const worse = all.length && res.drift_delta_bic != null && res.drift_delta_bic < 0;
  return part(head('Steps', marked ? btn('Clear marks', () => sci.clearSteps(f)) : null, doing(res ? 'Look again' : 'Look for steps', !!s.stepsBusy, () => sci.runSteps(f))),
    s.stepsErr ? wrong(s.stepsErr) : null,
    res && !shown.length ? note(all.length ? `${all.length} found, all smaller than ${t.minPct} % of the level.` : 'No sudden step stands out of the noise.') : null,
    shown.length ? table(['Time (s)', `Level${unit ? ` (${unit})` : ''}`, 'Step', ['Sure', 'How far it stands out of the noise, in standard errors']], shown.map((q) => ({ cells: [fmt(q.t_s, 4), `${fmtCounts(q.level_before)} → ${fmtCounts(q.level_after)}`, q.level_before ? change(q.size / q.level_before) : fmt(q.size, 3), `${fmt(q.significance, 2)}σ`],
      title: `${fmt(q.size, 4)} ${unit}, ${fmt(q.size_sigma, 3)}σ of the point noise. Time known to ± ${fmt(q.t_half_gap_s, 2)} s.` })), { cls: 'values', label: 'Steps found' }) : null,
    worse ? care(`A smooth drift describes this trace better than ${all.length === 1 ? 'this step' : `these ${all.length} steps`} (ΔBIC ${fmt(res.drift_delta_bic, 3)}). Read it as drift.`) : null,
    res?.n_found > all.length ? care(`${res.n_found} passed the limit; the ${all.length} strongest are kept. Ask for a larger step.`) : null,
    more('step-limits', 'What counts as a step', line('At least', typed(t.minPct, (v) => { t.minPct = Math.max(0, num(v) ?? 2); if (t.steps) sci.markSteps(f, sci.filteredSteps(t)); emit('insp'); }, { numeric: true, unit: '% of the level', width: 132 })),
      line('And', typed(t.sigma, (v) => { t.sigma = Math.max(1, num(v) || 4); emit('insp'); }, { numeric: true, unit: 'σ of the noise', width: 132 })), line('Lasting', typed(t.minSeg, (v) => { t.minSeg = Math.max(2, num(v) || 5); emit('insp'); }, { numeric: true, unit: 'points', width: 132 })),
      note(`Constant levels are fitted to the trace, all steps together. The noise${res ? ` (σ = ${fmt(res.sigma, 4)} ${unit}, ${res.n} points)` : ''} is taken from one point to the next; noise that lasts longer makes steps look surer than they are.${res?.n_spikes ? ` ${res.n_spikes} lone spike${res.n_spikes > 1 ? 's were' : ' was'} not taken for a step.` : ''}`)));
}
function drift(f) {
  const s = sci.sci(f), t = sci.traceState(f), d = t.drift, unit = f.info.unit || 'units';
  return part(head('Drift', f.tt.windows.a ? pick([['whole', 'All'], ['a', 'In A']], t.driftWin, (v) => { t.driftWin = v; emit('insp'); }, { label: 'Where' }) : null, doing('Measure', !!s.driftBusy, () => sci.runDrift(f))),
    s.driftErr ? wrong(s.driftErr) : null,
    d ? [facts([['Per minute', pm(d.percent_per_min, d.percent_per_min_se, '%'), 'Slope of a straight line, as a share of the mean'], ['Slope', pm(d.slope_per_s, d.slope_se_per_s, `${unit}/s`)], ['Mean', `${fmtCounts(d.window_mean)}${f.info.unit ? ` ${f.info.unit}` : ''}`], ['Over its error', `${fmt(Math.abs(d.z), 3)} ×`, 'Below about 3 there is no clear drift']]),
      note(`A straight line through ${d.win === 'window A' ? 'window A' : 'the whole trace'}${d.n ? `, ${d.n} points` : ''}.${d.note ? ` ${d.note}` : ''}`)] : null);
}
function ratio(f) {
  const s = sci.sci(f), r = sci.traceState(f).ratio, k = seconds(f), [one, two] = f.info.detectors.map((d) => detLabel(f, d)), body = [];
  if (r) {
    const ok = r.ratio.filter(Number.isFinite), mean = ok.reduce((a, v) => a + v, 0) / (ok.length || 1), x = r.t_s.map((t) => t / k), edge = (sign) => r.ratio.map((v, i) => v + sign * (r.sigma?.[i] ?? 0));
    body.push(chart(170, [{ type: 'scatter', mode: 'lines', x, y: edge(1), line: { width: 0 }, hoverinfo: 'skip' }, { type: 'scatter', mode: 'lines', x, y: edge(-1), line: { width: 0 }, fill: 'tonexty', hoverinfo: 'skip' }, { type: 'scatter', mode: 'lines', x, y: r.ratio, line: { width: 1.2 } }], { x: `Time (${f.tt.unit})`, y: `${two} / ${one}`, lines: [{ y: mean }] }),
      note(`Mean ${fmt(mean, 5)} (dashed). The band is ± 1σ of each point, from ${r.sigma_source}. ${r.n_matched} points in both${r.n_unmatched_1 + r.n_unmatched_2 ? `, ${r.n_unmatched_1 + r.n_unmatched_2} in only one left out` : ''}${r.n_nearest ? `; ${r.n_nearest} paired with the nearest within ${fmt(r.tolerance_s, 3)} s` : ''}.`));
  }
  return part(head('Detector ratio', doing(r ? 'Again' : 'Draw it', !!s.ratioBusy, () => sci.runRatio(f))), s.ratioErr ? wrong(s.ratioErr) : null, body.length ? body : s.ratioErr ? null : note(`${two} divided by ${one} over time. A ratio that moves means the colour changed, not just the brightness.`));
}

// What repeats in the trace.
export const periodWords = (s) => (s < 1 ? `${fmt(s * 1000, 4)} ms` : s < 600 ? `${fmt(s, 4)} s` : `${fmt(s / 60, 4)} min`);
export const chance = (p) => (p < 1e-4 ? '< 0.01 %' : `${fmt(100 * p, 2)} %`);
export function repeating(results) {
  return results.flatMap(([det, r]) => (r.tones || []).map((t) => ({ det, every: periodWords(t.period_s), hz: t.freq_hz, size: t.relative == null ? fmt(t.amplitude, 3) : `± ${fmt(100 * t.relative, 3)} %`, chance: chance(t.false_alarm) })));
}
// Log axis from just below the typical noise to just above the highest curve; single deep nulls do not stretch it.
export function powerRange(traces) {
  const all = traces.flatMap((t) => t.y).filter((v) => v > 0).sort((a, b) => a - b);
  if (!all.length) return [-4, 0];
  return [Math.log10(all[Math.floor(all.length * 0.03)]) - 0.3, Math.min(0, Math.log10(all[all.length - 1])) + 0.15];
}
const runRepeats = (f) => sci.work(f, 'repeats', async () => {
  const s = sci.sci(f), key = JSON.stringify([f.mode, traceSelection(f)]), out = []; s.repeatsErr = null;
  for (const det of f.info.detectors) out.push([det, await call('periodogram', { path: f.path, detector: det, mode: f.mode, proc: traceSelection(f) }, { label: 'What repeats' })]);
  s.repeats = { key, out };
});
function repeats(f) {
  const s = sci.sci(f), got = s.repeats, body = [];
  if (got) {
    const curves = got.out.flatMap(([det, r], i) => [{ type: 'scatter', mode: 'lines', x: r.freq_hz, y: r.power, name: detLabel(f, det), line: { width: 1.2 }, color: COLOURS[i] }, r.threshold ? { type: 'scatter', mode: 'lines', x: r.freq_hz, y: r.threshold, name: '1 % by chance', line: { width: 1, dash: 'dot' }, color: COLOURS[i], hoverinfo: 'skip' } : null]).filter(Boolean);
    const rows = repeating(got.out), dark = Math.max(0, ...got.out.map(([, r]) => r.trimmed || 0)), many = got.out.length > 1;
    body.push(got.key !== JSON.stringify([f.mode, traceSelection(f)]) ? care('From an earlier selection; look again.') : null, chart(210, curves, { x: 'Frequency (Hz)', y: 'Share of the variance', xlog: true, ylog: true, yrange: powerRange(curves), legend: true }),
      rows.length ? table([many ? 'Detector' : '', 'Every', 'Frequency', 'Size', ['Chance', 'How likely noise alone would do this']], rows.map((r) => [many ? detLabel(f, r.det) : '', r.every, `${fmt(r.hz, 5)} Hz`, r.size, r.chance]), { cls: 'values', label: 'What repeats' })
        : note(got.out.some(([, r]) => r.judged === false) ? 'Too few points to judge (at least 50 are needed).' : 'Nothing repeats beyond what noise and drift explain.'),
      more('repeat-how', 'How this is judged', note(`A Lomb–Scargle periodogram, made for uneven spacing. A peak counts when it stands out of the noise around it, completes at least 5 cycles and is there in both halves of the trace. Anything faster than half the sampling rate (${fmt(got.out[0]?.[1]?.nyquist_hz, 3)} Hz) shows at a false, lower frequency.${dark ? ` ${dark} dark point${dark > 1 ? 's' : ''} at the ends left out.` : ''}`)));
  }
  return part(head('What repeats', doing(got ? 'Again' : 'Look for it', !!s.repeatsBusy, () => runRepeats(f))), s.repeatsErr ? wrong(s.repeatsErr) : null, body);
}
function sampling(f) {
  const time = f.data[f.detector]?.time, dt = time?.dt || {};
  return more('sampling', 'Time between points', facts([['Typical', `${fmt(dt.median, 4)} s`], ['Most within', `${fmt(dt.p5, 4)}–${fmt(dt.p95, 4)} s`, '5th to 95th percentile'], ['Longest gap', `${fmt(dt.max, 4)} s`], ['Read again', String(time?.retries?.length || 0), 'Points that had to be read a second time']]),
    note(f.info.irregular ? 'The points are unevenly spaced, so the FFT is off. What repeats works with any spacing.' : 'The points are evenly spaced.'));
}
