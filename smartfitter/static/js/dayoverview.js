// The day at a glance, beside the file list: time spent per experiment type, every measured quantity over the day, and
// the files that need a look. It only gathers what the list already says; it fits nothing.
import { h, fmt, tag } from './util.js';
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
export function dots(q, from, to, color, height = 58) {
  const spread = q.high - q.low || Math.abs(q.high) || 1;
  const reach = q.points.map((p) => Math.min(p.error ?? 0, spread));
  const lo = Math.min(...q.points.map((p, i) => p.value - reach[i])), hi = Math.max(...q.points.map((p, i) => p.value + reach[i]));
  const y = (v) => (5 + (height - 10) * (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo || 1))).toFixed(1);
  const x = (t) => `${(2 + 96 * (to > from ? (t - from) / (to - from) : 0.5)).toFixed(2)}%`;
  const zero = lo < 0 && hi > 0 ? `<line class="zero" x1="0" x2="100%" y1="${y(0)}" y2="${y(0)}"/>` : '';
  return `<svg width="100%" height="${height}" role="img">${zero}${q.points.map((p, i) => `${p.error ? `<line x1="${x(p.time)}" x2="${x(p.time)}" y1="${y(p.value - p.error)}" y2="${y(p.value + p.error)}" stroke="${color}" opacity=".45"/>` : ''}<circle data-i="${i}" cx="${x(p.time)}" cy="${y(p.value)}" r="3.5" fill="${color}"/>`).join('')}</svg>`;
}

const clean = (t) => String(t).replace(/ dimensionless.*$/, '').replace(/-(?=[\d.])/g, '−');
const show = (v, e, unit) => clean(displayValue(v, e ?? null, unit).withUnit);
export function rangeText(q) {
  const d = displayUnit(q.median, q.unit), f = (v) => fmt(v * d.scale, 3), u = clean(prettyUnit(d.unit || ''));
  return clean(`median ${f(q.median)}, from ${f(q.low)} to ${f(q.high)}${u && !/^dimensionless/.test(u) ? ` ${u}` : ''}`);
}

export function overviewPanel(sums, { open, clock, span }) {
  const o = overview(sums), from = Math.min(...sums.map((s) => s.time)), to = Math.max(...sums.map((s) => s.time));
  const file = (p, extra) => h('button', { class: 'look-row', title: p.path, onclick: () => open(p.path) }, h('span', { class: 'ellip' }, p.name.replace(/\.mat$/i, '')), h('span', { class: 'dim' }, extra));
  return h('div', { class: 'day-over' },
    h('div', { class: 'over-types' }, o.types.map((t) => h('div', { class: 'row' }, t.tag ? tag(t.tag) : null, h('span', { class: 'ellip', style: 'flex:1' }, t.type), h('span', { class: 'mono' }, String(t.n)),
      h('span', { class: 'mono dim', style: 'min-width:62px;text-align:right', title: 'From each start to its last save, added up' }, t.seconds ? span(Math.round(t.seconds)) : '')))),
    o.quantities.map((q) => {
      const color = 'var(--accent)', one = q.points.length === 1;
      return h('div', { class: 'over-q' }, h('div', { class: 'row' }, h('b', { class: 'ellip', style: 'flex:1', title: q.label }, q.label), h('span', { class: 'dim' }, `${q.points.length} ${one ? 'run' : 'runs'}`)),
        one ? h('button', { class: 'link-btn mono', title: q.points[0].path, onclick: () => open(q.points[0].path) }, show(q.points[0].value, q.points[0].error, q.unit))
          : [h('div', { class: 'over-dots', html: dots(q, from, to, color), onclick: (e) => { const i = e.target.dataset?.i; if (i !== undefined) open(q.points[+i].path); },
            onmouseover: (e) => { const i = e.target.dataset?.i; if (i === undefined) return; const p = q.points[+i]; e.currentTarget.title = `${p.name}\n${clock(p.time)} · ${show(p.value, p.error, q.unit)}`; } }), h('div', { class: 'sub' }, rangeText(q))]);
    }),
    o.look.length ? h('details', { class: 'over-look', open: o.look.length <= 6 }, h('summary', {}, `Worth a look (${o.look.length})`), o.look.map((p) => file(p, p.why))) : null);
}
