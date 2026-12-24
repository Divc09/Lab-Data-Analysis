// How far a particle moved between the re-hones (Rehone_* folders) that found it again: the drift of sample against stage.
import { h, fmt, fmtDate, fmtTime } from './util.js';
import { REACH_UM } from './places.js';
import { chartModal, chartAxis, chartLayout } from './chartmodal.js';

const GAPS = [[0, 900, 'under 15 min'], [900, 1800, '15–30 min'], [1800, 3600, '30–60 min'], [3600, 10800, '1–3 h'], [10800, Infinity, 'over 3 h']];
const COLOR = { x: '#2E9E4F', y: '#B0489E', z: '#1F5FBF' };
const found = (g) => Array.isArray(g.result?.final) && g.result.final.every(Number.isFinite);

// Each particle with the positions its re-hones ended at, oldest first. A place is followed from one re-hone to the next (places.js).
export function rehonedPlaces(groups) {
  const places = [];
  for (const g of groups.filter(found).sort((a, b) => a.start - b.start)) {
    const [x, y, z] = g.result.final;
    let best = null, near = REACH_UM;
    for (const p of places) { const last = p[p.length - 1], d = Math.hypot(last.x - x, last.y - y); if (d <= near) { near = d; best = p; } }
    if (!best) places.push(best = []);
    best.push({ t: g.start, x, y, z, name: g.name });
  }
  return places;
}

const quantile = (v, q) => { const s = [...v].sort((a, b) => a - b), i = q * (s.length - 1), k = Math.floor(i); return s[k] + (i - k) * ((s[k + 1] ?? s[k]) - s[k]); };
// Change from one re-hone to the next of the same particle, by the time between them: median, and what 9 of 10 stay below.
export function driftByGap(places) {
  const steps = places.flatMap((p) => p.slice(1).map((b, i) => ({ dt: b.t - p[i].t, xy: Math.hypot(b.x - p[i].x, b.y - p[i].y), z: Math.abs(b.z - p[i].z) })));
  return GAPS.map(([lo, hi, label]) => {
    const own = steps.filter((s) => s.dt >= lo && s.dt < hi), of = (k) => own.map((s) => s[k]);
    return own.length ? { label, n: own.length, xy: quantile(of('xy'), 0.5), xy90: quantile(of('xy'), 0.9), z: quantile(of('z'), 0.5), z90: quantile(of('z'), 0.9) } : null;
  }).filter(Boolean);
}

export function driftFigure(place) {
  const a = place[0];
  return { data: ['x', 'y', 'z'].map((k) => ({ type: 'scatter', mode: 'lines+markers', name: k, x: place.map((p) => new Date(p.t * 1000)), y: place.map((p) => p[k] - a[k]), text: place.map((p) => p.name),
    line: { color: COLOR[k], width: 2 }, marker: { size: 7, symbol: { x: 'circle', y: 'square', z: 'diamond' }[k] }, hovertemplate: `%{text}<br>${k} %{y:+.3f} µm<extra></extra>` })),
  layout: { ...chartLayout, margin: { ...chartLayout.margin, t: 30 }, legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom' },
    xaxis: { ...chartAxis, title: { text: 'Start of the re-hone' } }, yaxis: { ...chartAxis, zeroline: true, zerolinecolor: '#B9C2D0', title: { text: 'Moved since the first re-hone [µm]' } } } };
}

// null when no particle was re-honed twice.
export function driftOf(groups) {
  const places = rehonedPlaces(groups), again = places.filter((p) => p.length > 1).sort((a, b) => b.length - a.length);
  return again.length ? { again, gaps: driftByGap(again), runs: groups.length, lost: groups.filter((g) => g.result && !found(g)).length } : null;
}

const placeName = (p) => `x ${p[0].x.toFixed(1)}, y ${p[0].y.toFixed(1)} µm`.replaceAll('-', '−') + ` · ${p.length} re-hones · ${fmtDate(p[0].t)} ${fmtTime(p[0].t)}`;
export function openDrift(d) {
  const two = (v) => fmt(v, 2);
  chartModal({ title: 'Drift between re-hones', height: 3.7, choices: d.again.map(placeName), choiceLabel: 'Particle',
    build: (i) => ({ fig: driftFigure(d.again[i]), table: [['rehone', 'start', 'x_um', 'y_um', 'z_um'], ...d.again[i].map((p) => [p.name, new Date(p.t * 1000).toLocaleString(), p.x, p.y, p.z])] }),
    note: [h('table', { class: 'tbl', style: 'margin-bottom:8px' },
      h('tr', {}, ['Time since the last re-hone', 'Times', 'xy change [µm]', '9 of 10 below', 'z change [µm]', '9 of 10 below'].map((t) => h('th', {}, t))),
      d.gaps.map((g) => h('tr', {}, h('td', { class: 'txt' }, g.label), h('td', {}, g.n), [g.xy, g.xy90, g.z, g.z90].map((v) => h('td', {}, two(v)))))),
    `Median change of all ${d.again.length} particles that were re-honed more than once.${d.lost ? ` ${d.lost} of ${d.runs} re-hones found no particle and are left out.` : ''} Positions are the commanded stage coordinates each re-hone ended at, so the change also contains any coarse-stage move or trip to another particle in between.`] });
}
