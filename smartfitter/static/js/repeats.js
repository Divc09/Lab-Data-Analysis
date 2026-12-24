// The runs of each particle side by side: what a first run gave, and what every later run of the same kind gave.
import { h, fmtStamp, fmtDate, fmtTime } from './util.js';
import { displayValue } from './unitdisplay.js';
import { call } from './api.js';
import { finishedOnly } from './places.js';
import { chartModal, chartAxis, chartLayout } from './chartmodal.js';

const RUN_COLORS = ['#1F5FBF', '#E07B39', '#2E9E4F', '#B0489E', '#8A6D3B', '#5B6B7F'];
const SYMBOLS = ['circle', 'square', 'diamond', 'triangle-up', 'triangle-down', 'cross'];
const ok = (q) => (q && Number.isFinite(q.v) ? q : null);
const det = (s, d) => s.change?.find((c) => c.detector === d && !c.dark);
const short = (d) => d.replace('detector', 'D');

function quotient(a, b) {
  if (!ok(a) || !ok(b) || !(b.v > 0)) return null;
  const v = a.v / b.v;
  return { v, e: a.e == null || b.e == null ? null : Math.hypot(a.e / b.v, (v * b.e) / b.v) };
}

// What can be compared between runs. `relative`: the later run is given in % of the first, not as a difference.
export function quantitiesOf(rows) {
  const dets = [...new Set(rows.flatMap((s) => (s.change || []).map((c) => c.detector)))].sort(), out = [];
  for (const d of dets) out.push({ name: `Change over the trace, ${short(d)}`, unit: '%', of: (s) => { const c = det(s, d); return c && { v: c.value, e: c.error }; } });
  for (const end of ['start', 'end']) for (const d of dets) out.push({ name: `Level at the ${end}, ${short(d)}`, unit: 'counts/s', relative: true, of: (s) => det(s, d)?.[end] });
  if (dets.length === 2) for (const end of ['start', 'end']) out.push({ name: `D2/D1 at the ${end}`, unit: '', relative: true, of: (s) => quotient(det(s, dets[1])?.[end], det(s, dets[0])?.[end]) });
  const fits = new Map(rows.filter((s) => s.value !== null && s.status !== 'FAIL').map((s) => [s.qty, s.unit]));
  for (const [qty, unit] of fits) out.push({ name: qty, unit, of: (s) => (s.qty === qty && s.unit === unit && s.status !== 'FAIL' ? { v: s.value, e: s.err } : null) });
  if (rows.some((s) => Number.isFinite(s.level?.mean))) out.push({ name: 'Mean contrast', unit: '', sameScan: true, of: (s) => s.level && { v: s.level.mean, e: s.level.sem } });
  return out.filter((q) => rows.filter((s) => ok(q.of(s))).length > 1);
}

// rows: Day summaries; places: Map path -> place; names: Map place -> the operator's label.
// -> one entry per kind of scan that was repeated: {kind, particles: [{name, runs}]}, runs oldest first.
export function repeatsOf(rows, places, names) {
  const kinds = new Map();
  for (const s of rows) {
    const place = places.get(s.path);
    if (!place || !s.kind || ['no data', 'unreadable'].includes(s.status)) continue;
    const byPlace = kinds.get(s.kind) || new Map(); kinds.set(s.kind, byPlace);
    byPlace.set(place, [...(byPlace.get(place) || []), s]);
  }
  return [...kinds].map(([kind, byPlace]) => ({ kind, type: [...byPlace.values()][0][0].type,
    particles: [...byPlace].map(([place, own]) => {
      const keep = new Set(finishedOnly(own.map((s) => s.path), Object.fromEntries(own.map((s) => [s.path, s.info]))));
      return { name: names.get(place) || `Particle ${place.n}`, named: !!names.get(place), runs: own.filter((s) => keep.has(s.path)).sort((a, b) => a.time - b.time) };
    }).filter((p) => p.runs.length > 1).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) }))
    .filter((k) => k.particles.length).sort((a, b) => b.particles.length - a.particles.length);
}

// Whether a difference between two runs can come from the particle, from what the files recorded. Traces need the same 488
// power and filter; a mean contrast needs the same scan: sequence, range, points and pulse settings.
const PULSES = ['rf', 'rfamp', 'pi', 'pulses', 'dwell'];
const near = (a, b) => a === b || Math.abs(a - b) <= 0.01 * Math.max(Math.abs(a), Math.abs(b));
export function alike(q, s, first) {
  const a = s.info || {}, b = first.info || {}, of = (i) => [i.points, ...(i.x || []), ...PULSES.map((k) => i.settings?.[k])];
  if (a.type === 'TimeTrace') return (a.light?.mW ?? null) === (b.light?.mW ?? null) && (a.light?.note || '') === (b.light?.note || '');
  return !q.sameScan || ((a.sequence || '') === (b.sequence || '') && of(a).every((v, i) => near(v, of(b)[i])));
}

// Each later run against the first of its particle, averaged over the particles: mean and its standard error.
export function againstFirst(particles, q) {
  const letters = (p) => (p.named ? p.name.match(/^[A-Za-z]+/)?.[0] : ''), count = (g) => particles.filter((p) => letters(p) === g).length;
  const family = (p) => (letters(p) && count(letters(p)) > 1 ? letters(p) : 'Others');
  const pairs = [], skipped = [];
  for (const p of particles) p.runs.slice(1).forEach((s, i) => {
    const a = ok(q.of(p.runs[0])), b = ok(q.of(s));
    if (!a || !b || (q.relative && !(a.v > 0))) return;
    if (!alike(q, s, p.runs[0])) { skipped.push(p.name); return; }
    pairs.push({ run: i + 2, group: family(p), first: a.v, later: b.v, d: q.relative ? 100 * (b.v / a.v - 1) : b.v - a.v });
  });
  const line = (group, run, own) => {
    const n = own.length, mean = (f) => own.reduce((s, x) => s + f(x), 0) / n, m = mean((x) => x.d);
    return { group, run, n, first: mean((x) => x.first), later: mean((x) => x.later), d: m, e: n > 1 ? Math.sqrt(own.reduce((s, x) => s + (x.d - m) ** 2, 0) / (n - 1) / n) : null, up: own.filter((x) => x.d > 0).length };
  };
  const groups = [...new Set(pairs.map((x) => x.group))].sort(), runs = [...new Set(pairs.map((x) => x.run))].sort((a, b) => a - b), rows = [];
  for (const run of runs) {
    const own = pairs.filter((x) => x.run === run);
    const parts = groups.map((g) => [g, own.filter((x) => x.group === g)]).filter(([, part]) => part.length > 1 || own.length === 1);
    if (groups.length > 1 && parts.length > 1) parts.forEach(([g, part]) => rows.push(line(g, run, part)));
    if (own.length > 1 || run === runs[0]) rows.push(line('All', run, own));
  }
  return { rows, skipped: [...new Set(skipped)] };
}

// What a run is plotted against besides its order. `light`: Map path -> {seconds, joules, exposures} (endpoint light_dose).
const AGAINST = {
  run: { label: 'Run order' },
  joules: { label: '488 energy before', title: '488 energy before the run, at the laser head [J]', of: (s, p, light) => { const d = light?.get(s.path); return d && d.exposures.every((e) => e.joules != null) ? d.joules : null; } },
  seconds: { label: '488 time before', title: '488 light before the run [s]', of: (s, p, light) => light?.get(s.path)?.seconds ?? null },
  hours: { label: 'Time since run 1', title: 'Time since the first run [h]', of: (s, p) => (s.time - p.runs[0].time) / 3600 },
};
const reference = (p, q, share) => { const a = ok(q.of(p.runs[0])); return !share ? 1 : a?.v > 0 ? a.v / 100 : null; };

// Average over the particles: the runs at zero on their own, the others in groups of neighbours of about the same size, so
// that no point rests on one or two particles. A particle counts once in a group, however often it was measured there.
// d: [{p, x, y}] -> [{x, m, e, n}], n particles
export function averages(d, least = 6, most = 7) {
  const sorted = [...d].sort((a, b) => a.x - b.x), zero = sorted.filter((p) => p.x === 0), rest = sorted.filter((p) => p.x !== 0);
  const bins = Math.min(most, Math.floor(rest.length / least)), size = rest.length / bins;
  return [zero, ...Array.from({ length: bins }, (_, k) => rest.slice(Math.round(k * size), Math.round((k + 1) * size)))].map((b) => {
    const avg = (list, k) => list.reduce((s, p) => s + p[k], 0) / list.length;
    const own = [...new Set(b.map((p) => p.p))].map((id) => b.filter((p) => p.p === id)).map((list) => ({ x: avg(list, 'x'), y: avg(list, 'y') })), n = own.length, m = avg(own, 'y');
    return n < 3 ? null : { x: avg(own, 'x'), m, n, e: Math.sqrt(own.reduce((s, p) => s + (p.y - m) ** 2, 0) / (n - 1) / n) };
  }).filter(Boolean);
}

// One line per particle, and their average.
export function seriesFigure(particles, q, against, share, light) {
  const lines = [], all = [];
  particles.forEach((p, i) => {
    const unit = reference(p, q, share); if (unit === null) return;
    const pts = p.runs.filter((s) => alike(q, s, p.runs[0])).map((s) => ({ s, x: AGAINST[against].of(s, p, light), v: ok(q.of(s)) })).filter((d) => d.v && Number.isFinite(d.x)).sort((a, b) => a.x - b.x);
    if (pts.length < 2) return;
    pts.forEach((d) => all.push({ p: i, x: d.x, y: d.v.v / unit }));
    lines.push({ type: 'scatter', mode: 'lines+markers', name: p.name, showlegend: false, opacity: 0.55, x: pts.map((d) => d.x), y: pts.map((d) => d.v.v / unit), line: { width: 1.2, color: RUN_COLORS[i % RUN_COLORS.length] }, marker: { size: 5 },
      text: pts.map((d) => `${p.name}, run ${p.runs.indexOf(d.s) + 1}<br>${displayValue(d.v.v, d.v.e ?? null, q.unit).withUnit}<br>${d.s.name}`), hovertemplate: '%{text}<extra></extra>' });
  });
  const shared = averages(all);
  const mean = { type: 'scatter', mode: 'lines+markers', name: 'Average, in groups of neighbouring runs', x: shared.map((d) => d.x), y: shared.map((d) => d.m), error_y: { type: 'data', array: shared.map((d) => d.e), thickness: 1.6, width: 4 }, line: { color: '#1D2330', width: 2.5 }, marker: { size: 8, color: '#1D2330' },
    text: shared.map((d) => `${d.n} particles`), hovertemplate: '%{y:.4~g} (%{text})<extra>Average</extra>' };
  return { count: lines.length, data: [...lines, ...(shared.length > 1 ? [mean] : [])], layout: { ...chartLayout, margin: { ...chartLayout.margin, t: 34 }, hovermode: 'closest', showlegend: shared.length > 1, legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom' },
    xaxis: { ...chartAxis, title: { text: AGAINST[against].title } }, yaxis: { ...chartAxis, title: { text: share ? `${q.name} [% of run 1]` : `${q.name}${q.unit ? ` [${q.unit}]` : ''}` } } } };
}

export function repeatsFigure(particles, q, share = false) {
  const most = Math.max(...particles.map((p) => p.runs.length)), step = Math.min(0.24, 0.7 / most);
  const at = (i, k, p) => i + (k - (p.runs.length - 1) / 2) * step;
  const link = { type: 'scatter', mode: 'lines', x: [], y: [], line: { color: '#B9C2D0', width: 1.5 }, hoverinfo: 'skip', showlegend: false };
  const runs = Array.from({ length: most }, (_, k) => ({ type: 'scatter', mode: 'markers', name: `Run ${k + 1}`, x: [], y: [], text: [], error_y: { type: 'data', array: [], thickness: 1.2, width: 3 },
    marker: { size: 8, color: RUN_COLORS[k % RUN_COLORS.length], symbol: SYMBOLS[k % SYMBOLS.length] }, hovertemplate: `%{text}<extra>Run ${k + 1}</extra>` }));
  particles.forEach((p, i) => {
    const unit = reference(p, q, share);
    p.runs.forEach((s, k) => {
      const v = ok(q.of(s)); if (!v || unit === null || (share && !alike(q, s, p.runs[0]))) return;
      const x = at(i, k, p), t = runs[k];
      t.x.push(x); t.y.push(v.v / unit); t.error_y.array.push((v.e ?? 0) / unit); link.x.push(x); link.y.push(v.v / unit);
      t.text.push(`${p.name}<br>${displayValue(v.v, v.e ?? null, q.unit).withUnit}<br>${fmtDate(s.time)} ${fmtTime(s.time)}<br>${s.name}`);
    });
    link.x.push(null); link.y.push(null);
  });
  return { data: [link, ...runs.filter((t) => t.x.length)], layout: { ...chartLayout, margin: { ...chartLayout.margin, t: 34, b: particles.length > 12 ? 90 : 56 }, legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom' },
    xaxis: { ...chartAxis, showgrid: false, tickvals: particles.map((_, i) => i), ticktext: particles.map((p) => p.name), tickangle: particles.length > 12 ? -90 : 0, range: [-0.6, particles.length - 0.4] },
    yaxis: { ...chartAxis, zeroline: !q.relative, zerolinecolor: '#B9C2D0', rangemode: q.relative ? 'tozero' : 'normal', title: { text: share ? `${q.name} [% of run 1]` : `${q.name}${q.unit ? ` [${q.unit}]` : ''}` } } } };
}

function summaryTable(kind, q) {
  const { rows, skipped } = againstFirst(kind.particles, q), show = (v, e, u) => (v == null ? '–' : displayValue(v, e, u).withUnit), mean = (v) => show(Number(v.toPrecision(3)), null, q.unit);
  const signed = (r) => `${r.d > 0 ? '+' : ''}${show(r.d, r.e, q.relative ? '%' : q.unit)}${!q.relative && q.unit === '%' ? ' points' : ''}`.replaceAll('-', '−');
  const above = kind.kind === 'TimeTrace' ? ' Levels and changes are above the level with the 488 off, where that was measured.' : '';
  return [rows.length ? h('table', { class: 'tbl', style: 'margin-bottom:8px' }, h('tr', {}, ['Particles', 'Run', 'Pairs', 'Mean of the first run', 'Mean of this run', q.relative ? 'Change from the first run' : 'Difference from the first run', 'Higher / lower'].map((t) => h('th', {}, t))),
    rows.map((r) => h('tr', { style: r.group === 'All' ? 'font-weight:600' : '' }, h('td', { class: 'txt' }, r.group), h('td', {}, r.run), h('td', {}, r.n), h('td', {}, mean(r.first)), h('td', {}, mean(r.later)), h('td', {}, signed(r)), h('td', {}, `${r.up} / ${r.n - r.up}`)))) : null,
  `Errors in the table come from the scatter between particles, so they say how well the average is known.${above} Particles are recognised by their recorded stage position${rows.length > 1 ? ' and grouped by the letters their labels start with' : ''}.`,
  skipped.length ? ` Not in the table, because ${kind.kind === 'TimeTrace' ? 'the 488 power or filter' : 'the scan or its pulses'} differed from the first run: ${skipped.join(', ')}.` : ''];
}

// The filters behind the light a set of runs had received; energies behind different ones do not add up on the sample.
function filterNote(particles, light) {
  const notes = [...new Set(particles.flatMap((p) => p.runs.flatMap((s) => (light?.get(s.path)?.exposures || []).map((e) => e.note).filter(Boolean))))];
  return notes.length > 1 ? ` The 488 filter notes differ (${notes.slice(0, 4).join(', ')}${notes.length > 4 ? ', …' : ''}), so the same energy at the laser head is not the same light on the sample.` : notes.length ? ` Filter note of the 488: ${notes[0]}.` : ' No filter is noted with the 488 exposures.';
}

export function openRepeats(kinds) {
  const choices = kinds.flatMap((k) => quantitiesOf(k.particles.flatMap((p) => p.runs)).map((q) => ({ k, q })));
  let against = 'run', share = false, light = null;
  const m = chartModal({ title: 'Repeats on the same particle', height: 3.7, choiceLabel: 'Quantity', choices: choices.map(({ k, q }) => (kinds.length > 1 ? `${k.type}: ${q.name}` : q.name)),
    controls: (redraw) => [
      h('select', { class: 'field', style: 'min-width:0;max-width:190px', 'aria-label': 'Against', title: 'What the runs are plotted against', onchange: (e) => { against = e.target.value; redraw(); } }, Object.entries(AGAINST).map(([k, a]) => h('option', { value: k }, a.label))),
      h('label', { class: 'ck', style: 'white-space:nowrap', title: 'Every run in percent of the first run of its particle' }, h('input', { type: 'checkbox', onchange: (e) => { share = e.target.checked; redraw(); } }), 'Run 1 = 100 %')],
    build: (i) => {
      const { k, q } = choices[i], note = summaryTable(k, q), dose = against === 'joules' || against === 'seconds';
      const fig = against === 'run' ? repeatsFigure(k.particles, q, share) : seriesFigure(k.particles, q, against, share, light);
      if (dose) note.unshift(!light ? h('div', {}, 'Reading the 488 exposures of the folder…') : h('div', { style: 'margin-bottom:8px' }, `${fig.count} of ${k.particles.length} particles have two or more comparable runs with a known dose. Light is counted from the exposures recorded in this folder.${filterNote(k.particles, light)}`));
      return { fig, note, table: [['particle', 'run', 'start', `${q.name}${q.unit ? ` [${q.unit}]` : ''}`, 'error', '488_before_s', '488_before_J_at_laser_head', 'file'],
        ...k.particles.flatMap((p) => p.runs.map((s, n) => { const v = ok(q.of(s)), d = light?.get(s.path); return [p.name, n + 1, fmtStamp(s.time), v?.v ?? '', v?.e ?? '', d?.seconds ?? '', AGAINST.joules.of(s, p, light) ?? '', s.name]; }))] };
    } });
  const paths = [...new Set(choices.flatMap(({ k }) => k.particles.flatMap((p) => p.runs.map((s) => s.path))))];
  call('light_dose', { paths }, { quiet: true }).then((r) => { light = new Map(Object.entries(r)); }, () => { light = new Map(); }).finally(() => { if (m.box.isConnected) m.redraw(); });
}
// Kinds that have something to compare.
export const comparableKinds = (kinds) => kinds.filter((k) => quantitiesOf(k.particles.flatMap((p) => p.runs)).length);
