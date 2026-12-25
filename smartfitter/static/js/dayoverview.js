// The day in numbers: time spent per experiment type, every measured quantity over the day, and
// the files that need a look. It only gathers what the list already says; it fits nothing.
import { fmt } from './util.js';
import { displayUnit, displayValue, prettyUnit } from './unitdisplay.js';

const middle = (v) => { const a = [...v].sort((x, y) => x - y), i = a.length >> 1; return a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2; };
const RUN_MAX = 43200; // s; a copied file can carry a much later save time, which is not a run length

export function overview(sums) {
  const types = new Map(), quantities = new Map(), look = [];
  const add = (label, unit, s, value, error) => {
    if (!Number.isFinite(value)) return;
    const key = `${label}|${unit}`;
    if (!quantities.has(key)) quantities.set(key, { label, unit, tag: s.tag, points: [] });
    quantities.get(key).points.push({ time: s.time, value, error: Number.isFinite(error) ? error : null, path: s.path, name: s.name, status: s.status });
  };
  for (const s of sums) {
    const t = types.get(s.type) || { type: s.type, tag: s.tag, n: 0, seconds: 0 };
    t.n += 1;
    if (s.from && s.saved > s.time && s.saved - s.time < RUN_MAX) t.seconds += s.saved - s.time;
    types.set(s.type, t);
    // A run left out by hand still took its time, but gives no value.
    if (s.out) continue;
    if (Number.isFinite(s.value)) add(`${s.type} · ${s.qty}`, s.unit || '', s, s.value, s.err);
    else if (Number.isFinite(s.level?.mean)) add(`${s.type} · mean contrast`, '', s, s.level.mean, s.level.sem);
    for (const c of s.change || []) if (!c.dark) add(`${s.type} · change${s.change.length > 1 ? `, ${c.detector.replace('detector', 'detector ')}` : ''}`, '%', s, c.value, c.error);
    const why = /^(WARN|FAIL)$/i.test(s.status) ? `fit ${s.status}` : ['unreadable', 'no data'].includes(s.status) ? s.status : '';
    if (why || s.stopped) look.push({ path: s.path, name: s.name, why: [why, s.stopped && `stopped early: ${s.stopped}`].filter(Boolean).join(' · ') });
  }
  const list = [...quantities.values()].map((q) => {
    const v = q.points.map((p) => p.value);
    return { ...q, median: middle(v), low: Math.min(...v), high: Math.max(...v) };
  }).sort((a, b) => b.points.length - a.points.length);
  return { types: [...types.values()].sort((a, b) => b.seconds - a.seconds || b.n - a.n), quantities: list, look };
}

// Dots over the day. Error bars longer than the picture are cut at its edge; a line marks zero when the values cross it.
export function dots(q, at, color, height = 44) {
  const spread = q.high - q.low || Math.abs(q.high) || 1;
  const reach = q.points.map((p) => Math.min(p.error ?? 0, spread));
  const lo = Math.min(...q.points.map((p, i) => p.value - reach[i])), hi = Math.max(...q.points.map((p, i) => p.value + reach[i]));
  const y = (v) => (5 + (height - 10) * (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo || 1))).toFixed(1);
  const x = (t) => `${(3 + 0.94 * at(t)).toFixed(2)}%`;
  const zero = lo < 0 && hi > 0 ? `<line class="zero" x1="0" x2="100%" y1="${y(0)}" y2="${y(0)}"/>` : '';
  return `<svg width="100%" height="${height}" aria-hidden="true">${zero}${q.points.map((p, i) => `${p.error ? `<line x1="${x(p.time)}" x2="${x(p.time)}" y1="${y(p.value - p.error)}" y2="${y(p.value + p.error)}" stroke="${color}" opacity=".45"/>` : ''}<circle data-i="${i}" cx="${x(p.time)}" cy="${y(p.value)}" r="3" fill="${color}"/>`).join('')}</svg>`;
}

const clean = (t) => String(t).replace(/ dimensionless.*$/, '').replace(/-(?=[\d.])/g, '−');
// "Rabi · f_Rabi" -> "Rabi, f_Rabi"; a T1 of a T1 run is only a T1
export const quantityName = (label) => { const [kind, ...what] = label.split(' · '); return what.length && what.join(' · ') !== kind ? `${kind}, ${what.join(' · ')}` : kind; };
export const show = (v, e, unit) => clean(displayValue(v, e ?? null, unit).withUnit);
export function rangeText(q) {
  const d = displayUnit(q.median, q.unit), f = (v) => fmt(v * d.scale, 3), u = clean(prettyUnit(d.unit || ''));
  return clean(`median ${f(q.median)}, from ${f(q.low)} to ${f(q.high)}${u && !/^dimensionless/.test(u) ? ` ${u}` : ''}`);
}

// One value of every run over the day, with its error bars and the median. scale: what the numbers are multiplied by to be shown.
export function valueFigure(q, breaks = []) {
  const d = displayUnit(q.median, q.unit), k = d.scale, u = clean(prettyUnit(d.unit || '')), state = (p) => (/FAIL/i.test(p.status) ? '#C0392B' : /WARN/i.test(p.status) ? '#C98A12' : '#1F5FBF');
  const at = (t) => new Date(t * 1000), xs = q.points.map((p) => at(p.time)), v = q.points.map((p) => p.value * k), e = q.points.map((p) => (p.error ?? 0) * k), spread = (q.high - q.low) * k || Math.abs(q.high * k) || 1;
  // One very long error bar does not set the scale of all.
  const lo = Math.min(...v.map((y, i) => y - Math.min(e[i], spread))), hi = Math.max(...v.map((y, i) => y + Math.min(e[i], spread))), pad = (hi - lo || 1) * 0.09;
  const data = [{ type: 'scatter', mode: 'lines', x: [xs[0], xs.at(-1)], y: [q.median * k, q.median * k], hoverinfo: 'skip', line: { color: '#6B7380', dash: 'dot', width: 1.4 }, meta: { role: 'zero' } },
    { type: 'scatter', mode: 'markers', x: xs, y: v, customdata: q.points.map((p) => p.path), text: q.points.map((p) => `${p.name.replace(/\.mat$/i, '')}<br>${show(p.value, p.error, q.unit)}`), hovertemplate: '%{text}<extra></extra>', error_y: { type: 'data', array: e, thickness: 1.2, width: 4, color: '#1D2330' },
      marker: { size: 10, color: q.points.map(state), line: { color: q.points.map(state), width: 1 } }, meta: { role: 'points', own: q.points.map((p) => (/FAIL|WARN/i.test(p.status) ? state(p) : null)) } }];
  // Pauses are folded away, unless single runs lie so far apart that hardly any time would be left between them.
  const whole = (xs.at(-1) - xs[0]) / 1000, folds = breaks.reduce((sum, [a, b]) => sum + b - a, 0) < 0.8 * whole ? breaks : [];
  const frame = { showline: true, mirror: true, ticks: 'outside', gridcolor: '#ECEEF2', exponentformat: 'none', zeroline: false };
  return { data, layout: { separators: '.', showlegend: false, font: { family: 'Arial', size: 13, color: '#1D2330' }, paper_bgcolor: '#fff', plot_bgcolor: '#fff', margin: { l: 80, r: 20, t: 20, b: 60 },
    xaxis: { ...frame, type: 'date', ...(xs.at(-1) - xs[0] < 6e5 ? { range: [+xs[0] - 18e5, +xs.at(-1) + 18e5] } : {}), title: { text: 'Start of the run' }, rangebreaks: folds.map(([a, b]) => ({ bounds: [at(a), at(b)] })) }, yaxis: { ...frame, range: [lo - pad, hi + pad], title: { text: `${quantityName(q.label)}${u && !/^dimensionless/.test(u) ? ` [${u}]` : ''}` } } } };
}
