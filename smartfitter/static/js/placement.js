// Automatic placement of the legend and the results box: the emptiest part of the plot for the size being drawn
// (window, export or Figure panel). Only boxes the user has not positioned are moved; a figure opts in through
// layout.meta.auto = { legend: true, results: true }. Data, axis ranges and fits are never touched.
import { shortNames, dropShared } from './util.js';

let ctx = null;
export function textWidth(text, size, mono = false) {
  const plain = String(text).replace(/<[^>]*>/g, '').replace(/&[a-z]+;/g, 'x');
  if (typeof document !== 'undefined' && document.createElement) {
    ctx ||= document.createElement('canvas').getContext?.('2d') || null;
    if (ctx) { ctx.font = `${size}px ${mono ? "'IBM Plex Mono', Consolas, monospace" : 'Arial, Helvetica, sans-serif'}`; return ctx.measureText(plain).width; }
  }
  return plain.length * size * (mono ? 0.6 : 0.54);
}

const lines = (t) => String(t ?? '').split(/<br\s*\/?>/i);
export function legendSize(data, layout) {
  const L = layout.legend || {}, size = L.font?.size || layout.font?.size || 12;
  const shown = data.filter((t) => t.showlegend !== false && t.visible !== false && t.name);
  if (!shown.length) return null;
  const width = Math.max(...shown.flatMap((t) => lines(t.name).map((s) => textWidth(s, size)))) + 52;
  const height = shown.reduce((sum, t) => sum + Math.max(21, lines(t.name).length * size * 1.3 + 5), 0) + (L.title?.text ? size * 1.5 : 0) + 9;
  // The same entries side by side, for a strip above the axes.
  const row = { w: shown.reduce((sum, t) => sum + textWidth(lines(t.name)[0], size) + 58, 8), h: Math.max(21, size * 1.3 + 5) + 9 };
  const single = shown.length > 1 && !L.title?.text && shown.every((t) => lines(t.name).length === 1);
  return { w: width, h: height, row: single ? row : null, columns: single ? { w: width, h: row.h - 9, n: shown.length } : null };
}
// The entries in as many columns as fit, for the same strip.
function inColumns(c, pw) {
  const n = c ? Math.min(c.n, Math.floor(pw / c.w)) : 0;
  return n > 1 ? { w: n * c.w, h: Math.ceil(c.n / n) * c.h + 13 } : null;
}
export function annotationSize(a) {
  const size = a.font?.size || 12, rows = lines(a.text), pad = (a.borderpad ?? 1) * 2 + 2;
  return { w: Math.max(...rows.map((s) => textWidth(s, size, /mono/i.test(a.font?.family || '')))) + pad, h: rows.length * size * 1.3 + pad };
}

// Plot-area fractions of everything drawn on the main axes, sampled along the curves (not only at the points).
function occupancy(data, layout) {
  const dom = layout.yaxis?.domain || [0, 1];
  // A right-hand axis drawn over the main one has its own scale but shares the space.
  const over = Object.keys(layout).filter((k) => /^yaxis\d+$/.test(k) && layout[k]?.overlaying === 'y').map((k) => `y${k.slice(5)}`);
  return { points: ['y', ...over].flatMap((id) => occupied(data, layout, id, dom)), dom };
}
function occupied(data, layout, id, dom) {
  const X = layout.xaxis || {}, Y = layout[id === 'y' ? 'yaxis' : `yaxis${id.slice(1)}`] || {}, xdom = X.domain || [0, 1];
  const lx = X.type === 'log', ly = Y.type === 'log';
  const tx = (v) => (v === null ? NaN : lx ? Math.log10(v) : v), ty = (v) => (v === null ? NaN : ly ? Math.log10(v) : v);
  const main = data.filter((t) => (!t.xaxis || t.xaxis === 'x') && (t.yaxis || 'y') === id && t.visible !== false && t.visible !== 'legendonly' && t.x?.length && t.y?.length && t.type !== 'heatmap');
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const t of main) for (let i = 0; i < t.x.length; i++) {
    const a = tx(t.x[i]), b = ty(t.y[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (a < x0) x0 = a; if (a > x1) x1 = a; if (b < y0) y0 = b; if (b > y1) y1 = b;
  }
  if (!(x1 >= x0) || !(y1 >= y0)) return [];
  // Same padding Plotly's autorange gives marker traces, roughly.
  const pad = (lo, hi) => { const d = (hi - lo || Math.abs(hi) || 1) * 0.055; return [lo - d, hi + d]; };
  // A side of the range that is set holds; the other follows the data.
  const shown = (A, lo, hi) => { const auto = pad(lo, hi); return A.range && A.autorange !== true ? auto.map((v, i) => A.range[i] ?? v) : auto; };
  const [rx0, rx1] = shown(X, x0, x1), [ry0, ry1] = shown(Y, y0, y1);
  const points = [];
  const put = (a, b, w) => {
    const u = (a - rx0) / (rx1 - rx0), v = (b - ry0) / (ry1 - ry0);
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) points.push([xdom[0] + u * (xdom[1] - xdom[0]), dom[0] + v * (dom[1] - dom[0]), w]);
  };
  for (const t of main) {
    const w = t.fill ? 0.25 : t.opacity !== undefined && t.opacity < 0.5 ? 0.4 : 1, n = t.x.length, step = Math.max(1, Math.floor(n / 1500));
    const joined = t.fill || (t.mode || '').includes('lines');
    let prev = null;
    for (let i = 0; i < n; i += step) {
      const a = tx(t.x[i]), b = ty(t.y[i]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) { prev = null; continue; }
      put(a, b, w);
      if (joined && prev) {
        const k = Math.min(60, Math.floor(Math.hypot((a - prev[0]) / (rx1 - rx0), (b - prev[1]) / (ry1 - ry0)) / 0.015));
        for (let j = 1; j < k; j++) put(prev[0] + (a - prev[0]) * j / k, prev[1] + (b - prev[1]) * j / k, w * 0.6);
      }
      prev = [a, b];
    }
  }
  return points;
}

// Corner order each box prefers when several are equally clear.
const PREFERENCE = { legend: ['ur', 'ul', 'lr', 'll'], results: ['ul', 'ur', 'll', 'lr'] };
const STEPS = 7;
function candidates(kind, w, h, dom, points, mx, my) {
  const span = dom[1] - dom[0], out = [];
  if (w > 1 - 2 * mx || h > span - 2 * my) return out;
  for (let i = 0; i < STEPS; i++) for (let j = 0; j < STEPS; j++) {
    const x0 = mx + (1 - 2 * mx - w) * i / (STEPS - 1), y0 = dom[0] + my + (span - 2 * my - h) * j / (STEPS - 1);
    const ex = i === 0 ? 'l' : i === STEPS - 1 ? 'r' : '', ey = j === 0 ? 'l' : j === STEPS - 1 ? 'u' : '';
    // Corners read best, then the edges; the interior only when nothing else is clear.
    const penalty = ex && ey ? PREFERENCE[kind].indexOf(ey + ex) * 0.35 : ex || ey ? 2.5 : 6;
    let hits = 0;
    for (const [u, v, k] of points) if (u > x0 - mx / 2 && u < x0 + w + mx / 2 && v > y0 - my / 2 && v < y0 + h + my / 2) hits += k;
    out.push({ x0, y0, x1: x0 + w, y1: y0 + h, hits, cost: hits + penalty });
  }
  return out.sort((a, b) => a.cost - b.cost);
}
const overlap = (a, b, mx, my) => a.x0 < b.x1 + mx && b.x0 < a.x1 + mx && a.y0 < b.y1 + my && b.y0 < a.y1 + my;

// Legend entries wider than the axes would run over the panel letter and the axis title: shorten them in the middle,
// all to the same length and still different from each other. The full names are kept for the next size.
function fitNames(data, layout, auto, room) {
  if (auto.names?.length === data.length) data.forEach((t, i) => { if (auto.names[i] !== null) t.name = auto.names[i]; });
  delete auto.names;
  if (!(legendSize(data, layout)?.w > room)) return;
  const full = data.map((t) => t.name ?? null), plain = data.filter((t) => t.name && !/[<&]/.test(t.name));
  if (!plain.length) return;
  const names = plain.map((t) => labelParts(t.name)), labels = names.map(([label]) => label);
  auto.names = full;
  for (let max = Math.max(...labels.map((n) => n.length)) - 1; max >= 12; max--) {
    shortNames(labels, max).forEach((n, i) => { plain[i].name = n + names[i][1]; });
    if (legendSize(data, layout).w <= room) return;
  }
  // Still too wide: the results go on a line of their own, and R² goes last of all.
  if (!names.some(([, rest]) => rest.startsWith(' — '))) return;
  for (const keepR2 of [true, false]) {
    for (let max = Math.max(...labels.map((n) => n.length)); max >= 12; max--) {
      shortNames(labels, max).forEach((n, i) => { const rest = names[i][1].replace(/^ — /, '<br>'); plain[i].name = n + (keepR2 ? rest : rest.replace(/; R² = [^;<]*/, '')); });
      if (legendSize(data, layout).w <= room) return;
    }
  }
}
// A legend entry is the run's name, then perhaps its results or its detector. A readable name has dots of its own.
function labelParts(name) {
  let at = name.indexOf(' — ');
  if (at < 0) at = /_/.test(name) ? name.search(/ · /) : name.search(/ · D(etector)? ?\d/i);
  return at < 0 ? [name, ''] : [name.slice(0, at), name.slice(at)];
}
// Leaves out what every file name ends in; true when that changed anything.
function dropCommon(data, auto) {
  const plain = data.filter((t) => t.name && t.showlegend !== false && !/[<&]/.test(t.name) && !String(t.meta?.key).startsWith('detstyle:')), parts = plain.map((t) => labelParts(t.name));
  const short = plain.length > 1 ? dropShared(parts.map(([label]) => label)) : []; // readable names lose what they share on both ends
  if (!short.some((n, i) => n !== parts[i][0])) return false;
  auto.names ||= data.map((t) => t.name ?? null);
  short.forEach((n, i) => { plain[i].name = n + parts[i][1]; });
  return true;
}

// Every entry as the name of its run alone: whole again, then without what all of them share, then cut to the room there is.
function namesOnly(data, layout, auto, room) {
  const own = data.filter((t) => t.name && t.showlegend !== false && / — |<br>/.test(t.name)); if (!own.length) return false;
  auto.names ||= data.map((t) => t.name ?? null);
  for (const t of own) t.name = labelParts(auto.names[data.indexOf(t)])[0];
  dropCommon(own, { names: [] });
  const whole = own.map((t) => t.name);
  for (let max = Math.max(...whole.map((n) => n.length)) - 1; max >= 12 && legendSize(data, layout).w > room; max--) shortNames(whole, max).forEach((n, i) => { own[i].name = n; });
  return true;
}

// A box that cannot avoid the data inside the axes goes in a strip above them (results side by side, in as many rows as they need).
// In a small panel the strip may take more of the height than elsewhere, because the other choice is a box over the curves.
const CROWDED = 1.5, STRIP = 0.42;

export function autoPlace(fig, width, height) {
  const layout = fig?.layout, auto = layout?.meta?.auto;
  if (!auto || !(width > 0) || !(height > 0)) return fig;
  const results = auto.results ? layout.annotations?.find((a) => a.name === 'results') : null;
  // Placing the same figure again for another size starts from the multi-line text.
  if (results) { if (auto.text) results.text = auto.text; else auto.text = results.text; }
  if (auto.marginTop !== undefined) layout.margin = { ...layout.margin, t: auto.marginTop };
  else auto.marginTop = layout.margin?.t ?? 18;
  const m = layout.margin || {}, base = layout.font?.size || 12;
  // Plotly's automargin widens the left margin to fit the tick labels; allow for it.
  const pw = Math.max(80, width - Math.max(m.l ?? 70, base * 5.6) - Math.max(m.r ?? 24, layout.yaxis9 || layout.yaxis2?.overlaying ? 78 : 0)), ph = Math.max(60, height - (m.t ?? 18) - Math.max(m.b ?? 58, base * 4));
  const legendOn = auto.legend && layout.showlegend !== false;
  if (legendOn) fitNames(fig.data, layout, auto, pw - 16);
  let legend = legendOn ? legendSize(fig.data, layout) : null;
  if (legend && auto.row) { delete layout.legend.orientation; auto.row = false; }
  if (!results && !legend) return fig;
  const { points, dom } = occupancy(fig.data, layout), mx = 8 / pw, my = 8 / ph;
  const spots = () => legend && candidates('legend', legend.w / pw, legend.h / ph, dom, points, mx, my);
  let L = spots();
  const size = results && annotationSize(results);
  const R = results && candidates('results', size.w / pw, size.h / ph, dom, points, mx, my);
  let best = null;
  const crowded = (list) => !list.length || Math.min(...list.map((c) => c.hits)) > CROWDED;
  if (legend && crowded(L) && dropCommon(fig.data, auto)) { legend = legendSize(fig.data, layout); L = spots(); }
  const sideways = () => (legend?.row && legend.row.w < pw ? legend.row : legend && legend.h >= height * 0.3 ? inColumns(legend.columns, pw) : null);
  let flat = sideways();
  // No clear place inside and too tall to go above: names only, rather than a box of results over the data.
  if (legend && crowded(L) && (flat || legend).h >= height * 0.3 && namesOnly(fig.data, layout, auto, pw - 16)) { legend = legendSize(fig.data, layout); L = spots(); flat = sideways(); }
  const above = legend && crowded(L) && (flat || legend).h < height * STRIP;
  const oneLine = results && { ...results, text: sideBySideRows(results, pw) };
  const lineSize = results && annotationSize(oneLine), resultsAbove = results && crowded(R) && lineSize.w < pw && lineSize.h < height * 0.2;
  if (above || resultsAbove) {
    if (!above && legend) place(layout.legend, L[0]);
    if (!resultsAbove && results) place(results, R[0]);
    return strip(fig, { width, height, pw, m, base, points, legend: above ? flat || legend : null, flat: above && !!flat, results: resultsAbove ? results : null, oneLine, lineSize });
  }
  if (L?.length && R?.length) {
    for (const a of L.slice(0, 25)) for (const b of R.slice(0, 25)) {
      const cost = a.cost + b.cost + (overlap(a, b, mx / 2, my / 2) ? 1000 : 0);
      if (!best || cost < best.cost) best = { cost, legend: a, results: b };
    }
  } else best = { legend: L?.[0], results: R?.[0] };
  if (legend) place(layout.legend, best.legend);
  if (results) place(results, best.results);
  return fig;
}
// The lines of the results joined into rows no wider than the plot; a detector's heading starts a new row.
function sideBySideRows(results, pw) {
  const rows = [];
  for (const line of lines(results.text)) {
    const joined = rows.length ? `${rows.at(-1)}   ${line}` : line;
    if (rows.length && !line.startsWith('<b>') && annotationSize({ ...results, text: joined }).w < pw) rows[rows.length - 1] = joined;
    else rows.push(line);
  }
  return rows.join('<br>');
}
// Legend right-aligned and results left-aligned above the axes: side by side when they fit, otherwise stacked.
function strip(fig, { width, height, pw, m, base, legend, flat, results, oneLine, lineSize }) {
  const layout = fig.layout;
  const notes = (layout.annotations || []).filter((a) => a !== results && a.yref === 'paper' && a.y >= 1 && a.yanchor === 'bottom');
  const note = notes.length ? Math.max(...notes.map((a) => annotationSize(a).h)) + 8 : layout.meta.auto.above || 0; // the name of the axis stands there
  const sideBySide = legend && results && legend.w + lineSize.w + 12 < pw;
  const gap = 5, tall = (legend?.h || 0), row = results ? lineSize.h : 0;
  // Plotly keeps 12 px free above a legend and would widen the margin itself, after the row has been lined up.
  const total = sideBySide ? Math.max(tall, row) : tall + row + (legend && results ? gap : 0);
  layout.margin = { ...m, t: Math.round(Math.max(layout.meta.auto.marginTop, note + (layout.title?.text ? base * 2 : 0) + total + gap + (legend ? 13 : 6))) };
  const ph = Math.max(60, height - layout.margin.t - Math.max(m.b ?? 58, base * 4)), at = (px) => 1 + (note + gap + px) / ph;
  if (results) Object.assign(results, { text: oneLine.text, x: 0, xanchor: 'left', y: at(sideBySide ? (total - row) / 2 : 0), yanchor: 'bottom' });
  if (flat) { layout.legend.orientation = 'h'; layout.meta.auto.row = true; }
  if (legend) Object.assign(layout.legend, { x: 1, xanchor: 'right', y: at(sideBySide || !results ? 0 : row + gap), yanchor: 'bottom' });
  return fig;
}
// Anchor to the nearest edge, so a small size error moves the box away from the frame, never across it.
function place(target, box) {
  if (!box) return;
  const right = (box.x0 + box.x1) / 2 > 0.5, top = (box.y0 + box.y1) / 2 > 0.5;
  Object.assign(target, { x: right ? box.x1 : box.x0, xanchor: right ? 'right' : 'left', y: top ? box.y1 : box.y0, yanchor: top ? 'top' : 'bottom' });
}
