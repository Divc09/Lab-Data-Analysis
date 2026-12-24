// What happened while a scan ran: fluorescence, pauses and stage moves against the time each point was measured.
import { call } from './api.js';
import { emit, detLabel } from './state.js';
import { h, fmt, stem } from './util.js';
import { copyText } from './export.js';
import { chartModal, chartAxis, chartLayout } from './chartmodal.js';

const DET = { detector1: '#1F5FBF', detector2: '#C2571A' }, AXIS = { X: '#2E9E4F', Y: '#B0489E', Z: '#7A4FD6' };
export const hasHistory = (f) => f.info.dim === 'time' && f.info.type !== 'TimeTrace' && !f.path.startsWith('combined:');
export const span = (s) => (s >= 5400 ? `${fmt(s / 3600, 3)} h` : s >= 90 ? `${fmt(s / 60, 3)} min` : `${fmt(s, 3)} s`);

function load(f) {
  const st = (f.history ||= {});
  if (!('data' in st) && !st.loading) {
    st.loading = true;
    call('run_history', { path: f.path }, { quiet: true }).then((r) => { st.data = r; }, () => { st.data = null; }).finally(() => { st.loading = false; emit('insp'); });
  }
  return st.data;
}

// Change of the fluorescence from the first to the last complete iteration and its standard error, in percent of the first.
export function levelChange(per, error) {
  const seen = (per || []).map((v, j) => [v, error?.[j]]).filter(([v, e]) => Number.isFinite(v) && Number.isFinite(e));
  if (seen.length < 2) return null;
  const [[a, da], [b, db]] = [seen[0], seen[seen.length - 1]];
  return { change: 100 * (b / a - 1), error: 100 * (b / a) * Math.hypot(da / a, db / b) };
}
// Read-back is steady to about 0.01 µm within a run, so 0.05 µm is a real slip.
export function slipText(meta = {}) {
  const s = ['x', 'y'].map((a) => [a.toUpperCase(), meta[`stage_slip_${a}_um`]]).filter(([, v]) => Math.abs(v) >= 0.05);
  return s.length ? `Read-back: the stage slipped ${s.map(([a, v]) => `${v < 0 ? '−' : '+'}${fmt(Math.abs(v), 2)} µm in ${a}`).join(' and ')} beyond its commanded moves.` : '';
}

// One line per timed 488 exposure; equal ones between the iterations are counted together.
export function exposureFacts(list = []) {
  const kinds = new Map();
  for (const e of list) {
    const mw = e.head_mW ?? e.setpoint_mW;
    const what = `${span(Math.round(e.seconds * 10) / 10)} of 488 light${mw == null ? '' : ` at ${fmt(mw, 3)} mW (${e.head_mW == null ? 'set' : 'measured at the laser head'})`}${e.note ? `, ${e.note}` : ''}, 532 ${e.with_532 ? 'on' : 'off'}`;
    const key = `${e.before === 1 || e.before == null}|${what}`;
    if (!kinds.has(key)) kinds.set(key, { what, first: e.before === 1, list: [] });
    kinds.get(key).list.push(e);
  }
  return [...kinds.values()].map(({ what, first, list: same }) => {
    const waits = same.map((e) => e.wait).filter((w) => Number.isFinite(w) && w >= 0), lit = same.reduce((s, e) => s + e.lit_points, 0);
    return `${same.length > 1 ? `${same.length} × ` : ''}${what}, ${first ? 'before the first point' : `before ${same.length > 1 ? 'iterations' : 'iteration'} ${same.map((e) => e.before ?? '?').join(', ')}`}.`
      + (lit ? ` ${lit === 1 ? '1 point was' : `${lit} points were`} measured while the 488 was still on, so ${lit === 1 ? 'its' : 'their'} counts include 488 light.` : waits.length ? ` The next point started ${span(Math.min(...waits))} after the light went off.` : '');
  });
}

export function historyFacts(d, name = (k) => k) {
  const out = [`${span(d.duration)} from the first point to the last${d.iterations > 1 ? `, ${span(d.duration / d.iterations)} per iteration` : ''}; ${fmt(100 * d.measuring / d.duration, 2)}% of it measuring.`];
  for (const [det, per] of Object.entries(d.per_iteration || {})) {
    const c = levelChange(per, d.error?.[det]);
    if (!c) continue;
    out.push(Math.abs(c.change) > 3 * c.error ? `${name(det)}: fluorescence ${c.change < 0 ? 'fell' : 'rose'} ${fmt(Math.abs(c.change), 2)} ± ${fmt(c.error, 1)}% from the first iteration to the last.`
      : `${name(det)}: no change of the fluorescence from the first iteration to the last beyond the scatter (±${fmt(c.error, 1)}%).`);
  }
  out.push(...exposureFacts(d.exposures));
  if (d.pauses.length) out.push(`${d.pauses.length} ${d.recentring ? 're-centring' : 'pause'}${d.pauses.length > 1 ? 's' : ''}, ${span(d.pauses.reduce((s, [a, b]) => s + b - a, 0))} in all.`);
  for (const [axis, s] of Object.entries(d.searches?.axes || {})) {
    if (s.edge) out.push(`${axis}: the best position was the last one searched in ${s.edge} of ${s.searches} re-centrings, so the true maximum may lie further out than the search range.`);
  }
  if (d.searches?.rejected) out.push(`${d.searches.rejected} large move${d.searches.rejected > 1 ? 's were' : ' was'} refused because the verification scan disagreed.`);
  const moved = Object.entries(d.moved || {}).map(([a, v]) => {
    const last = v[v.length - 1], most = Math.max(...v.map(Math.abs));
    return Math.abs(last) < 1e-3 ? `${a} moved by up to ${fmt(most, 3)} µm and came back` : `${a} ended ${last < 0 ? '−' : '+'}${fmt(Math.abs(last), 3)} µm from where it started`;
  });
  if (moved.length) out.push(`Stage: ${moved.join('; ')}.`);
  return out;
}

export function historyFigure(d, name = (k) => k) {
  const minutes = d.duration > 180, k = minutes ? 1 / 60 : 1, t = d.t.map((v) => v * k), axes = Object.entries(d.moved || {});
  const data = Object.entries(d.level).map(([det, y]) => ({ type: 'scattergl', mode: 'markers', x: t, y: y.map((v) => (v === null ? null : 100 * v)), name: name(det), marker: { size: 4, color: DET[det], opacity: 0.55 },
    customdata: d.t.map((_, i) => [d.iteration[i] + 1, d.point[i] + 1]), hovertemplate: 'iteration %{customdata[0]}, point %{customdata[1]}<br>%{y:.4g}%<extra></extra>' }));
  if (d.iterations > 1) for (const [det, per] of Object.entries(d.per_iteration)) {
    // one step per iteration, over the time it took
    const x = [], y = [];
    per.forEach((v, j) => { const own = t.filter((_, i) => d.iteration[i] === j); if (v !== null && own.length) { x.push(own[0], own[own.length - 1], null); y.push(100 * v, 100 * v, null); } });
    data.push({ type: 'scatter', mode: 'lines', x, y, name: `${name(det)} · mean of each iteration`, line: { color: DET[det], width: 3 }, hoverinfo: 'skip' });
  }
  axes.forEach(([a, v]) => data.push({ type: 'scatter', mode: 'lines', x: t, y: v, yaxis: 'y2', name: `Stage ${a}`, line: { color: AXIS[a], width: a === 'X' ? 4 : 2, dash: a === 'Z' ? 'dash' : 'solid', shape: 'hv' }, hovertemplate: `${a} %{y:+.3f} µm<extra></extra>` }));
  const axis = chartAxis;
  return { data, layout: { ...chartLayout,
    legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom' },
    xaxis: { ...axis, mirror: axes.length ? 'all' : true, anchor: axes.length ? 'y2' : 'y', title: { text: `Time since the first point [${minutes ? 'min' : 's'}]` } },
    yaxis: { ...axis, domain: [axes.length ? 0.4 : 0, 1], title: { text: d.iterations > 1 ? 'Reference counts<br>[% of the point’s mean]' : 'Reference counts<br>[% of the mean]' } },
    ...(axes.length ? { yaxis2: { ...axis, domain: [0, 0.32], title: { text: 'Stage move [µm]' } } } : {}),
    shapes: [...(d.exposures || []).filter((e) => e.on > 0 && Number.isFinite(e.off)).map((e) => ({ type: 'rect', xref: 'x', yref: 'paper', x0: e.on * k, x1: e.off * k, y0: 0, y1: 1, line: { width: 0 }, fillcolor: '#2F7DE1', opacity: 0.25, layer: 'below' })),
      ...d.pauses.map(([a, b]) => ({ type: 'rect', xref: 'x', yref: 'paper', x0: a * k, x1: b * k, y0: 0, y1: 1, line: { width: 0 }, fillcolor: '#F0A93C', opacity: 0.22, layer: 'below' }))] } };
}

const table = (d) => [['time_s', 'iteration', 'point', ...Object.keys(d.level).map((k) => `${k}_reference_relative`), ...Object.keys(d.moved).map((a) => `stage_${a}_move_um`)],
  ...d.t.map((t, i) => [t, d.iteration[i] + 1, d.point[i] + 1, ...Object.values(d.level).map((v) => v[i]), ...Object.values(d.moved).map((v) => v[i])])];

export function openRunHistory(f) {
  const d = load(f);
  if (!d) return;
  const name = (k) => detLabel(f, k);
  chartModal({ title: `During the run · ${stem(f.info.name)}`, fig: historyFigure(d, name), table: table(d),
    note: `${[...historyFacts(d, name), slipText(f.info.metadata)].filter(Boolean).join(' ')}${d.pauses.length ? ` Shaded: ${d.recentring ? 're-centring (breaks between points while optimization was on)' : 'breaks between points'}.` : ''}` });
}

// The MATLAB console output saved with the run, read when opened.
export function logCard(f) {
  if (f.path.startsWith('combined:')) return null;
  const st = (f.runLog ||= { open: false });
  if (st.open && !st.data && !st.loading && !st.error) {
    st.loading = true;
    call('run_log', { path: f.path }, { quiet: true }).then((r) => { st.data = r; }, (e) => { st.error = e.message; }).finally(() => { st.loading = false; emit('insp'); });
  }
  return h('details', { open: st.open, ontoggle: (e) => { if (e.target.open !== st.open) { st.open = e.target.open; emit('insp'); } } }, h('summary', {}, 'Run log (MATLAB console)'),
    !st.open ? null : st.error ? h('div', { class: 'note', style: 'color:var(--bad)' }, st.error) : !st.data ? h('div', { class: 'note' }, 'Reading…')
      : !st.data.text ? h('div', { class: 'note' }, 'No console output was saved with this file.')
        : h('div', { style: 'display:flex;flex-direction:column;gap:6px;margin-top:6px' },
          h('div', { class: 'row' }, h('span', { class: 'note', style: 'flex:1' }, st.data.short === st.data.text ? '' : 'Call stacks of warnings left out; Copy has them.'), h('button', { class: 'btn sm', onclick: () => copyText(st.data.text, 'Run log copied') }, 'Copy')),
          h('pre', { class: 'runlog', tabindex: 0 }, st.data.short)));
}

export function runCard(f) {
  if (!hasHistory(f)) return null;
  const d = load(f);
  if (!d) return null;
  return h('div', { class: 'f' }, h('div', { class: 'row' }, h('span', { class: 'lbl sec' }, 'During the run'), h('span', { class: 'sp' }), h('button', { class: 'btn sm', onclick: () => openRunHistory(f) }, 'Plot…')),
    [...historyFacts(d, (k) => detLabel(f, k)), slipText(f.info.metadata)].filter(Boolean).map((t) => h('div', { class: 'note' }, t)));
}
