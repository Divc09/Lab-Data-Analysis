import { shownSpots, assessSpot, qualityOptions } from './spotquality.js';
import { finiteExtent } from './numeric.js';
// 2D map figures: per-detector maps with colorbars, RGB overlay panel, spot shapes, cursor.
import { S, detLabel } from './state.js';
import { baseStyle, baseLayout, axisLayout, userDecorations, friendlyAxis, ITER_SCALES, rampColor } from './plotstyle.js';
import { measuredHere, markerTrace } from './mapmarks.js';
export { ITER_SCALES };

export const CMAPS = {
  viridis: 'Viridis', cividis: 'Cividis', magma: 'Magma', inferno: 'Inferno', plasma: 'Plasma', turbo: 'Turbo', RdBu: 'RdBu', gray: 'Greys',
  parula: [[0, '#352a87'], [0.111, '#1265a8'], [0.222, '#148ab4'], [0.333, '#12a7a2'], [0.444, '#3fbc73'], [0.556, '#86c94b'], [0.667, '#c6d63c'], [0.778, '#f1df3a'], [0.889, '#f9c932'], [1, '#f9a721']],
  coolwarm: [[0, '#3b4cc0'], [0.25, '#8db0fe'], [0.5, '#dddddd'], [0.75, '#f49a7b'], [1, '#b40426']],
};
export const CMAP_GRADIENT = {
  viridis: '#440154,#3b528b,#21918c,#5ec962,#fde725', magma: '#000004,#51127c,#b73779,#fc8961,#fcfdbf', cividis: '#00224e,#434e6c,#7c7b78,#bcaf6f,#fee838',
  inferno: '#000004,#56106e,#bb3754,#f98e09,#fcffa4', plasma: '#0d0887,#7e03a8,#cc4778,#f89540,#f0f921', turbo: '#30123b,#4686fb,#1ae4b6,#faba39,#7a0403',
  parula: '#352a87,#148ab4,#3fbc73,#c6d63c,#f9a721', coolwarm: '#3b4cc0,#8db0fe,#dddddd,#f49a7b,#b40426', RdBu: '#67001f,#f4a582,#f7f7f7,#92c5de,#053061', gray: '#000000,#ffffff',
};
// Green stays clear of the lab palette's blue data and orange fit lines.
export const DEFAULT_ITER_SCALE = 'greens';
export const cmapColor = (name, t) => rampColor(ITER_SCALES[name] || CMAP_GRADIENT[name] || CMAP_GRADIENT.viridis, t);
// Plotly's Greys runs white->black; flip so "gray" means black->white like Matplotlib.
const NEEDS_FLIP = { gray: true, RdBu: true };

// Sorted finite values per map array, reused across redraws (sorting a large map is the costly part of limits).
const sortedCache = new WeakMap();
function sortedFinite(values) {
  let v = sortedCache.get(values);
  if (!v) { v = Float64Array.from(values.filter(Number.isFinite)).sort(); sortedCache.set(values, v); }
  return v;
}
function percentile(values, p) {
  const v = sortedFinite(values);
  if (!v.length) return NaN;
  const idx = (p / 100) * (v.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return v[lo] + (v[hi] - v[lo]) * (idx - lo);
}

// Colorbar/hover label for what the map actually shows: raw signal/reference sources are recorded counts; the
// 'value' source is the selected observable (contrast is dimensionless, not counts/s).
export function mapValueLabel(f) {
  const src = f.map?.source || 'value', unit = f.info.unit || '';
  if (src === 'signal' || src === 'reference') return `${src === 'signal' ? 'Signal' : 'Reference'}${unit ? ` [${unit}]` : ''}`;
  if (f.mode === 'contrast') return 'Contrast [dimensionless]';
  const name = { signal: 'Signal', reference: 'Reference', difference: 'Reference − signal' }[f.mode] || f.data[f.detector]?.map?.label || 'Value';
  return `${name}${unit ? ` [${unit}]` : ''}`;
}

// Display arrays honoring axis swap. Returns {x, y, z, xl, yl}. Cached per loaded map (a reload brings a new map
// object), so redraws do not copy every cell again; callers treat the result as read-only.
const displayCache = new WeakMap();
export function displayMap(m, swap, source = 'value') {
  let byKey = displayCache.get(m);
  if (!byKey) { byKey = new Map(); displayCache.set(m, byKey); }
  const key = `${swap ? 1 : 0}|${m.z[source] ? source : 'value'}`;
  let out = byKey.get(key);
  if (out) return out;
  const z0 = m.z[source] || m.z.value;
  const z = z0.map((r) => r.map((v) => (v === null ? NaN : v)));
  out = !swap ? { x: m.x, y: m.y, z, xl: m.x_label, yl: m.y_label }
    : { x: m.y, y: m.x, z: m.x.map((_, c) => m.y.map((__, r) => z[r][c])), xl: m.y_label, yl: m.x_label };
  out.flat = out.z.flat();
  byKey.set(key, out);
  return out;
}

// flatValues: the cached displayMap(...).flat, so percentile limits reuse their sorted values across redraws.
export function mapLimits(f, det, z, flatValues) {
  const M = f.map;
  const flat = flatValues || z.flat();
  if (M.limits === 'manual' && M.manual[det] && M.manual[det][0] !== null) return M.manual[det];
  if (M.limits === 'auto') return finiteExtent(flat, [0, 1]);
  return [percentile(flat, M.plo), percentile(flat, M.phi)];
}

function ellipsePath(s, swap) {
  const a = s.fwhm_major / 2, b = s.fwhm_minor / 2, th = (s.angle_deg * Math.PI) / 180;
  const pts = [];
  for (let k = 0; k <= 48; k++) {
    const t = (2 * Math.PI * k) / 48;
    const px = s.center_x + a * Math.cos(t) * Math.cos(th) - b * Math.sin(t) * Math.sin(th);
    const py = s.center_y + a * Math.cos(t) * Math.sin(th) + b * Math.sin(t) * Math.cos(th);
    pts.push(swap ? [py, px] : [px, py]);
  }
  return 'M' + pts.map((p) => `${p[0]},${p[1]}`).join('L') + 'Z';
}

// The two axes of a map as they are reported: stage axes in the order X, Y, Z, whatever order the scan stored them in.
// Spots and offsets are fitted along the stored axes (center_x lies on the first one, which most scans make Y);
// flip says that the reported order is the other way round.
export function mapAxes(m) {
  const axes = [m?.x_label, m?.y_label].map((l, i) => {
    const [, name, unit] = /^(.*?)(?:\s*\[([^\]]*)\])?$/.exec(friendlyAxis(l || ''));
    return { name: name.replace(/^Stage /, '').trim() || ['X', 'Y'][i], unit: unit || '' };
  });
  const flip = axes.every((a) => /^[XYZ]$/.test(a.name)) && axes[0].name > axes[1].name;
  if (flip) axes.reverse();
  return { flip, names: axes.map((a) => a.name), units: axes.map((a) => a.unit) };
}
// A pair (or a pair of errors) along the stored axes, in the reported order.
export const reportPair = (axes, a, b) => (axes.flip ? [b, a] : [a, b]);
// Angle of the long axis of a spot, from the first reported axis towards the second, in (-90, 90].
export const reportAngle = (axes, deg) => { const t = ((((axes.flip ? 90 - deg : deg) % 180) + 180) % 180); return t > 90 ? t - 180 : t; };

export function visibleSpots(f, det) {
  return shownSpots(f, det);
}

// A map source is {path, det}: the open file that owns it and one of its detectors. A Compare-tab pairing with
// another open file adds that file's map, so cross-file comparisons show (and cut) both measured maps.
export const sourceFile = (f, src) => (src.path === f.path ? f : S.files[src.path]);
const axisName = (l) => friendlyAxis(l || '').split(' [')[0].trim().toLowerCase();

// Another file may store the same plane with the opposite axis order; show it in the primary's orientation.
export function sourceSwap(f, src) {
  const own = f.data[f.detector]?.map, m = sourceFile(f, src)?.data[src.det]?.map;
  const flipped = !!(own && m && src.path !== f.path && axisName(m.x_label) === axisName(own.y_label)
    && axisName(m.y_label) === axisName(own.x_label) && axisName(m.x_label) !== axisName(m.y_label));
  return !!f.map.swap !== flipped;
}

export function crossFileSource(f) {
  const c = f.map.compareWith;
  if (!c || c.path === f.path) return null;
  return S.files[c.path]?.data[c.detector]?.map ? { path: c.path, det: c.detector } : null;
}

export function sourceLabel(f, src) {
  const o = sourceFile(f, src);
  return src.path === f.path ? detLabel(f, src.det) : `${o?.info.name || src.path} · ${detLabel(o || f, src.det)}`;
}

// panels: [{kind:'map', path, det}, {kind:'overlay'}]
export function mapPanels(f) {
  const lay = f.map.layout;
  const own = f.info.detectors.map((d) => ({ kind: 'map', path: f.path, det: d }));
  const other = crossFileSource(f);
  const cross = other ? [{ kind: 'map', ...other }] : [];
  if (lay === 'overlay') return [{ kind: 'overlay' }];
  // Maps + overlay shows the two maps being blended, then the blend.
  if (lay === 'maps+overlay') return [...(other ? [{ kind: 'map', path: f.path, det: f.detector }, ...cross] : own), { kind: 'overlay' }];
  if (lay === 'side' && own.length + cross.length > 1) return [...own, ...cross];
  return [{ kind: 'map', path: f.path, det: f.detector }];
}

// Widths for the drawn size: every panel gets the same plot width, after the room (in pixels) that its colour bar and
// tick labels need. Fractions of the figure alone made them collide in a narrow one.
export function placePanels(fig, width, height = 0) {
  const room = fig.layout.meta?.panelRoom;
  if (!room) return fig;
  if (stackPanels(fig, width, height) || barsUnder(fig, width, height)) return fig;
  const cut = fig.layout.meta.cutRoom || 0;
  const avail = Math.max(width - fig.layout.margin.l - fig.layout.margin.r, 1), taken = room.reduce((s, r) => s + r.before + r.after + cut, 0);
  const w = Math.max((avail - taken) / room.length, 0.12 * avail), whole = Math.max(avail, taken + w * room.length);
  let at = 0;
  room.forEach((r, i) => {
    const ax = i ? String(i + 1) : '', from = at + r.before, to = from + w;
    at = to + r.after + cut;
    if (fig.layout[`xaxis${ax}`]) fig.layout[`xaxis${ax}`].domain = [from / whole, to / whole];
    for (const t of fig.data) if (t.type === 'heatmap' && t.xaxis === `x${ax}`) t.colorbar.x = (to + 2 + cut) / whole;
  });
  fitHeadings(fig, w * (avail / whole));
  return fig;
}
// On screen, maps that fill the width while height is left over get their colour scales underneath: they grow into the
// room the scales had. Saved pictures keep them beside the map (meta.under is only set for the window).
const BAR_ROOM = 46, mapScale = (spans, w, h) => (w > 0 && h > 0 ? Math.min(...spans.map(([x, y]) => Math.min(w / x, h / y))) : 0);
function underWidth(L, W) { const { panelRoom: room, cutRoom: cut = 0 } = L.meta; return (W - room.reduce((s, r, i) => s + r.before + cut + (i < room.length - 1 ? 18 : 0), 0)) / room.length; }
function barsUnder(fig, width, height) {
  const L = fig.layout, { panelRoom: room, spans, cutRoom: cut = 0, under } = L.meta, n = room.length, bars = fig.data.filter((t) => t.type === 'heatmap' && t.showscale !== false);
  if (!under || !height || !bars.length || spans?.length !== n || spans.some((s) => !s || !s.every((v) => v > 0))) return false;
  const W = Math.max(1, width - L.margin.l - L.margin.r), H = Math.max(1, height - L.margin.t - L.margin.b), w = underWidth(L, W), beside = (W - room.reduce((s, r) => s + r.before + r.after + cut, 0)) / n;
  if (w < 90 || mapScale(spans, w, H - BAR_ROOM) < 1.06 * mapScale(spans, beside, H)) return false;
  L.meta.barDrop = L.margin.b; L.margin = { ...L.margin, b: L.margin.b + BAR_ROOM };
  let at = 0;
  for (let i = 0; i < n; i++) {
    const from = at + room[i].before, to = from + w, ax = i ? String(i + 1) : ''; at = to + cut + 18;
    if (L[`xaxis${ax}`]) L[`xaxis${ax}`].domain = [from / W, Math.min(1, to / W)];
    for (const t of bars) if (t.xaxis === `x${ax}`) t.colorbar = { ...t.colorbar, orientation: 'h', x: (from + to) / 2 / W, xanchor: 'center', len: w / W, y: -L.meta.barDrop / (H - BAR_ROOM), yanchor: 'top', xpad: 0, ypad: 0, title: { ...t.colorbar.title, side: 'bottom' } };
  }
  const named = bars.map((t) => t.colorbar.title.text).filter(Boolean).at(-1); for (const t of bars) if (!t.colorbar.title.text && named) t.colorbar.title.text = named;
  fitHeadings(fig, w);
  return true;
}
function fitHeadings(fig, w) {
  // Headings and the blend note are centred on their panel: in a narrow one they shrink or wrap instead of being cut off.
  const base = fig.layout.meta.base, fits = w + 1.5 * base, wide = (text, size) => text.replace(/<[^>]*>/g, '').length * size * 0.56;
  for (const a of fig.layout.annotations || []) {
    if (a.name === 'panel-title') { const full = Math.round(base * 0.9); a.font = { ...a.font, size: Math.max(Math.min(full, Math.floor((full * fits) / wide(a.text, full))), Math.round(base * 0.6)) }; }
    if (a.name === 'blend-note') { const one = a.text.replace('<br>', ' · '); a.text = wide(one, a.font.size) > fits ? one.replace(' · ', '<br>') : one; }
  }
}
// Several maps go on top of each other when that draws them clearly larger (wide maps in a tall space).
function stackPanels(fig, width, height) {
  const L = fig.layout, { panelRoom: room, spans, arrange = 'auto', cutRoom: cut = 0, cutTop = 0, base, linked } = L.meta, n = room.length, axis = (k, i) => L[`${k}axis${i ? i + 1 : ''}`];
  if (n < 2 || !height || arrange === 'row' || spans?.length !== n || spans.some((s) => !s || !s.every((v) => v > 0))) return false;
  const W = Math.max(1, width - L.margin.l - L.margin.r), H = Math.max(1, height - L.margin.t - L.margin.b), size = (w, h) => Math.min(...spans.map(([x, y]) => Math.min(w / x, h / y)));
  const side = Math.max(...room.map((r, i) => (i === n - 1 ? r.after : Math.max(r.after, room[n - 1].after)))) + cut, gap = cutTop + Math.round(1.9 * base) + (linked ? 6 : Math.round(3.2 * base));
  const wide = W - side, high = (H - gap * (n - 1)) / n;
  if (wide < 60 || high < 36 || (arrange !== 'column' && size(wide, high) < 1.12 * Math.max(size((W - room.reduce((s, r) => s + r.before + r.after + cut, 0)) / n, H), L.meta.under ? mapScale(spans, underWidth(L, W), H - BAR_ROOM) : 0))) return false;
  const bars = fig.data.filter((t) => t.type === 'heatmap'), named = bars.map((t) => t.colorbar.title.text).filter(Boolean).at(-1);
  bars.forEach((t) => { t.colorbar.x = (wide + 2 + cut) / W; if (!t.colorbar.title.text && named) t.colorbar.title.text = named; });
  for (let i = 0; i < n; i++) {
    const top = 1 - i * (high + gap) / H, x = axis('x', i), y = axis('y', i);
    x.domain = [0, wide / W]; y.domain = [Math.max(0, top - high / H), top];
    y.title.text = axis('y', 0).title.text; if (L.meta.axes) y.showticklabels = true;
    if (linked && i < n - 1) { x.title.text = ''; x.showticklabels = false; }
  }
  L.meta.stacked = true;
  fitHeadings(fig, wide);
  return true;
}

// Length for a scale bar: the largest 1, 2 or 5 × 10ⁿ within a quarter of the shown width.
export function niceLength(span) {
  const target = span / 4, p = 10 ** Math.floor(Math.log10(target));
  return [5, 2, 1].map((k) => k * p).find((v) => v <= target * (1 + 1e-9)) ?? p;
}
const unitOf = (label) => (label || '').match(/\[([^\]]+)\]/)?.[1] || '';

// One edge of the shown range (null = the map's own edge). False when the edges would cross.
export function setViewBound(f, ax, i, v) {
  const M = f.map, d = displayMap(f.data[f.detector].map, M.swap), full = { x: axisExtent(d.x), y: axisExtent(d.y) };
  const next = { x: M.bounds?.x ? [...M.bounds.x] : full.x, y: M.bounds?.y ? [...M.bounds.y] : full.y };
  next[ax] = next[ax].map((o, k) => (k === i ? v ?? full[ax][i] : o ?? full[ax][k]));
  if (!(next[ax][0] < next[ax][1])) return false;
  M.bounds = ['x', 'y'].every((a) => next[a].every((e, k) => e === full[a][k])) ? null : next;
  return true;
}

// Swapping the axes takes the axis settings and the added items along.
export function swapStyle(style) {
  const KIND = { vline: 'hline', hline: 'vline', region: 'hregion', hregion: 'region' };
  const next = { ...style, x: style.y || {}, y: style.x || {} };
  if (style.shapes) next.shapes = style.shapes.map(({ x, y, x0, x1, y0, y1, ...d }) => Object.fromEntries(Object.entries({ ...d, kind: KIND[d.kind] || d.kind, x: y, y: x, x0: y0, x1: y1, y0: x0, y1: x1 }).filter(([, v]) => v !== undefined)));
  return next;
}

export function figureMaps(f, overlay) {
  const st = baseStyle(f.style);
  const M = f.map;
  const panels = mapPanels(f);
  const n = panels.length;
  const panelRoom = panels.map(() => ({ before: 0, after: 16 })), spans = [];
  const traces = [], shapes = [], annotations = [], images = [];
  const axes = M.axes !== false, bar = M.bar || {};
  const ticksFor = (ax) => Object.fromEntries(Object.entries(axisLayout(st, ax, '')).filter(([k]) => ['ticks', 'tickformat', 'dtick', 'tickmode', 'tickvals', 'ticktext', 'tick0', 'minor'].includes(k)));
  const layout = baseLayout(st, { showlegend: false, margin: { l: axes ? 64 : 16, r: 16, t: 34 + (st.title ? Math.round(1.7 * st.base) : 0), b: axes ? 52 : 16 }, uirevision: f.path + M.layout + M.swap, separators: '.' });
  let shared = null, yShown = null;
  // Shared limits only pool maps that show the same quantity in the same unit; others keep their own limits.
  const sameQuantity = (p) => mapValueLabel(sourceFile(f, p)) === mapValueLabel(f);
  if (M.scale === 'shared') {
    const all = panels.filter((p) => p.kind === 'map' && sameQuantity(p))
      .flatMap((p) => { const m = sourceFile(f, p)?.data[p.det]?.map; return m ? displayMap(m, M.swap, M.source).z.flat() : []; });
    shared = M.limits === 'manual' && M.manual.shared ? M.manual.shared : [percentile(all, M.plo), percentile(all, M.phi)];
  }
  panels.forEach((p, i) => {
    const ax = i === 0 ? '' : String(i + 1);
    const dom = [i / n, (i + 0.8) / n]; // placePanels sets the drawn widths
    let disp, title;
    if (p.kind === 'map') {
      const o = sourceFile(f, p), m = o?.data[p.det]?.map;
      if (!m) return;
      disp = displayMap(m, sourceSwap(f, p), M.source || 'value');
      const raw = disp.z;
      let z = raw;
      const [lo, hi] = (sameQuantity(p) && shared) || mapLimits(f, p.det, z, disp.flat);
      let zmin = lo, zmax = hi, tickvals, ticktext;
      if (M.log) {
        z = z.map((r) => r.map((v) => (v > 0 ? Math.log10(v) : NaN)));
        zmin = Math.log10(Math.max(lo, 1e-12)); zmax = Math.log10(Math.max(hi, 1e-12));
        tickvals = []; ticktext = [];
        for (let e = Math.ceil(zmin); e <= Math.floor(zmax); e++) { tickvals.push(e); ticktext.push(`1e${e}`); }
      }
      const cs = CMAPS[M.cmap] || 'Viridis';
      title = sourceLabel(f, p);
      const vlabel = mapValueLabel(o);
      // In log mode the colour coordinate is log10(value); the hover still reports the recorded value.
      const zText = M.log ? `%{customdata:.6g} · ${vlabel} (log₁₀ %{z:.4g})` : `%{z:.6g} · ${vlabel}`;
      traces.push({
        type: 'heatmap', x: disp.x, y: disp.y, z, zmin, zmax, colorscale: cs, reversescale: !!(M.reverse ^ !!NEEDS_FLIP[M.cmap]),
        xaxis: `x${ax}`, yaxis: `y${ax}`, zsmooth: false, hoverongaps: false,
        showscale: bar.show !== false,
        colorbar: { x: dom[1] + 0.012, len: 0.9, thickness: 12, outlinewidth: 1, outlinecolor: '#2A2F3A', tickfont: { size: Math.round(st.base * 0.75) },
          // Neighbouring maps of the same quantity: name it once, on the last colour bar.
          title: { text: panels[i + 1]?.kind === 'map' && mapValueLabel(sourceFile(f, panels[i + 1])) === vlabel ? '' : bar.title || vlabel, side: 'right', font: { size: Math.round(st.base * 0.72) } }, tickvals, ticktext, exponentformat: 'SI' },
        ...(M.log ? { customdata: raw } : {}),
        hovertemplate: `${disp.xl} %{x:.6g}<br>${disp.yl} %{y:.6g}<br>${zText}<extra>${title}</extra>`, meta: { det: p.det, path: p.path },
      });
      if (M.showMeasured) {
        const places = measuredHere(o);
        if (places.length) traces.push(markerTrace(places, sourceSwap(f, p), p.path, { xaxis: `x${ax}`, yaxis: `y${ax}` }));
      }
      if (M.showShapes || M.showCenters || M.showNumbers) {
        for (const s of visibleSpots(o, p.det)) {
          const sel = o === f && f.spotSel.includes(`${p.det}:${s.spot_id}`);
          const hov = o === f && f.spotHover === `${p.det}:${s.spot_id}`;
          const flagged = !assessSpot(s, qualityOptions(o)).accepted;
          const color = sel ? '#E0A400' : flagged ? '#FF9C30' : '#FFFFFF';
          if (![s.center_x, s.center_y].every(Number.isFinite)) continue;
          if (M.showShapes && [s.fwhm_major, s.fwhm_minor, s.angle_deg].every(Number.isFinite) && s.fwhm_major > 0 && s.fwhm_minor > 0) shapes.push({ type: 'path', path: ellipsePath(s, M.swap), xref: `x${ax}`, yref: `y${ax}`, line: { color: hov ? '#FFD400' : color, width: hov ? 4 : sel ? 2.2 : 1.4, dash: flagged ? 'dash' : 'solid' } });
          const [cx, cy] = M.swap ? [s.center_y, s.center_x] : [s.center_x, s.center_y];
          if (M.showCenters) traces.push({ type: 'scatter', mode: 'markers', x: [cx], y: [cy], xaxis: `x${ax}`, yaxis: `y${ax}`, marker: { symbol: 'cross-thin', size: 12, line: { color, width: 2 } }, hoverinfo: 'skip', showlegend: false });
          if (M.showNumbers) annotations.push({ x: cx, y: cy, xref: `x${ax}`, yref: `y${ax}`, text: String(s.spot_id) + (flagged ? '?' : ''), showarrow: false, xshift: 10, yshift: 10, font: { color, size: 12 } });
        }
      }
    } else {
      if (!overlay) { annotations.push({ xref: 'paper', yref: 'paper', x: (dom[0] + dom[1]) / 2, y: 0.5, text: 'Choose a second map in Compare', showarrow: false }); return; }
      const swap = M.swap;
      const xe = swap ? overlay.y_edges : overlay.x_edges, ye = swap ? overlay.x_edges : overlay.y_edges;
      disp = { x: [xe[0], xe[xe.length - 1]], y: [ye[0], ye[ye.length - 1]], xl: swap ? overlay.y_label : overlay.x_label, yl: swap ? overlay.x_label : overlay.y_label };
      images.push({ source: overlay.png, xref: `x${ax}`, yref: `y${ax}`, x: xe[0], y: ye[ye.length - 1], sizex: xe[xe.length - 1] - xe[0], sizey: ye[ye.length - 1] - ye[0], sizing: 'stretch', layer: 'below' });
      traces.push({ type: 'scatter', x: [xe[0], xe[xe.length - 1]], y: [ye[0], ye[ye.length - 1]], mode: 'markers', marker: { opacity: 0 }, xaxis: `x${ax}`, yaxis: `y${ax}`, hoverinfo: 'skip', showlegend: false });
      const [c1, c2] = { 'Pink / teal': ['#FF0099', '#00CC99'], 'Green / magenta': ['#00C000', '#E000E0'], 'Red / cyan': ['#E00000', '#00C8C8'] }[M.palette] || ['#FF0099', '#00CC99'];
      const others = M.compareWith && M.compareWith.path !== f.path ? sourceLabel(f, { path: M.compareWith.path, det: M.compareWith.detector }) : detLabel(f, f.info.detectors.find((d) => d !== f.detector) || f.detector);
      title = `<span style="color:${c1}">■</span> ${detLabel(f, f.detector)}  <span style="color:${c2}">■</span> ${others}`;
      annotations.push({ name: 'blend-note', xref: `x${ax} domain`, yref: `y${ax} domain`, x: 0.5, y: 0, yshift: -Math.round(axes ? 14 + 2.7 * st.base : 6), yanchor: "top", showarrow: false, font: { size: Math.round(st.base * 0.72), color: "#4A5262" }, text: `${M.overlayScale} scale · ${M.background}% background removed` });
    }
    const xs = disp.x, ys = disp.y;
    const dx = xs.length > 1 ? Math.abs(xs[1] - xs[0]) : 1, dy = ys.length > 1 ? Math.abs(ys[1] - ys[0]) : 1;
    const extent = p.kind === 'map' ? axisExtent(ys) : [Math.min(...ys), Math.max(...ys)];
    if (i === 0) yShown = extent;
    // Linked panels share y values: label them once (otherwise panel 2's ticks collide with panel 1's colour bar).
    const shareY = i > 0 && M.link !== false && !!yShown && (panels[0].kind === p.kind || extent.every((v, k) => Math.abs(v - yShown[k]) < 1e-6 * (yShown[1] - yShown[0])));
    const barTitle = p.kind === 'map' && bar.show !== false && traces.some((t) => t.xaxis === `x${ax}` && t.colorbar?.title.text);
    panelRoom[i] = { before: i > 0 && !shareY && axes ? Math.max(0, yLabelMargin(extent, st.base) - 1.4 * st.base) : 0,
      after: i === n - 1 && (p.kind !== 'map' || bar.show === false) ? 0 : p.kind === 'map' && bar.show !== false ? 24 + 2.5 * st.base * 0.75 + (barTitle ? 1.2 * st.base : 0) + (i === n - 1 ? 0 : 10) : 16 };
    // Never stretch: equal data units (physical) or equal pixel sizes (square).
    const ratio = M.geometry === 'square' ? dx / dy : 1;
    // Zoom linking goes through M.bounds (set from any panel's relayout), not Plotly `matches`: matching axes merges
    // every panel into one equal-scale constraint group, and a one-axis zoom then squeezes a panel's domain to a sliver.
    // Each panel keeps its own scaleanchor. Unlinked panels: the stored view applies to the first panel only.
    const own = M.bounds && (i === 0 || M.link !== false) ? M.bounds : null;
    // The whole map and nothing more: left to Plotly, the outline of a spot at the edge would widen the axes.
    const bounds = own || (p.kind === 'overlay' ? { x: [xs[0], xs[xs.length - 1]], y: [ys[0], ys[ys.length - 1]] } : { x: axisExtent(xs), y: axisExtent(ys) });
    spans[i] = [Math.abs(bounds.x?.[1] - bounds.x?.[0]), Math.abs(bounds.y?.[1] - bounds.y?.[0]) * ratio];
    const okRange = (r) => Array.isArray(r) && r.length === 2 && r.every(Number.isFinite) && r[0] !== r[1];
    layout[`xaxis${ax}`] = { domain: dom, anchor: `y${ax}`, title: { text: axes ? st.x.title || friendlyAxis(disp.xl) : '', standoff: 6 }, showline: true, mirror: true, linecolor: '#2A2F3A', tickangle: 0, nticks: 4, showgrid: false, zeroline: false, constrain: 'domain', ...ticksFor('x'), ...(axes ? {} : { ticks: '', showticklabels: false }),
      range: okRange(bounds.x) ? bounds.x : undefined, autorange: !okRange(bounds.x) };
    // explicit full domain: otherwise uirevision keeps a domain the equal-scale constraint shrank on an earlier view
    layout[`yaxis${ax}`] = { domain: [0, 1], anchor: `x${ax}`, scaleanchor: `x${ax}`, scaleratio: ratio, title: { text: i === 0 && axes ? st.y.title || friendlyAxis(disp.yl) : '', standoff: 6 }, showline: true, mirror: true, linecolor: '#2A2F3A', showgrid: false, zeroline: false, constrain: 'domain', ...ticksFor('y'), ...(axes ? {} : { ticks: '', showticklabels: false }),
      range: okRange(bounds.y) ? bounds.y : undefined, autorange: !okRange(bounds.y),
      ...(shareY ? { showticklabels: false } : {}) };
    // The user's own marks go on every panel, in the shown coordinates.
    const deco = userDecorations(st, { x: `x${ax}`, y: `y${ax}`, across: `x${ax} domain`, up: `y${ax} domain`, layer: 'above', shade: 0.25 });
    shapes.push(...deco.shapes); annotations.push(...deco.annotations);
    // Scale bar: only where a length on the screen is one length on the stage (equal units, physical pixels).
    const unit = unitOf(friendlyAxis(disp.xl));
    if (M.scaleBar?.show && unit && unit === unitOf(friendlyAxis(disp.yl)) && ratio === 1) {
      const [xr, yr] = [[bounds.x, xs], [bounds.y, ys]].map(([r, v]) => (okRange(r) ? r : p.kind === 'map' ? axisExtent(v) : v));
      const len = M.scaleBar.length || niceLength(xr[1] - xr[0]), color = M.scaleBar.color || '#FFFFFF', x1 = xr[1] - 0.05 * (xr[1] - xr[0]), y0 = yr[0] + 0.06 * (yr[1] - yr[0]);
      shapes.push({ type: 'line', xref: `x${ax}`, yref: `y${ax}`, x0: x1 - len, x1, y0, y1: y0, line: { color, width: Math.max(3, Math.round(st.base * 0.28)) } });
      annotations.push({ name: 'scale-bar', xref: `x${ax}`, yref: `y${ax}`, x: x1 - len / 2, y: y0, yanchor: 'bottom', yshift: 1, showarrow: false, text: `${len} ${unit}`, font: { size: Math.round(st.base * 0.9), color } });
    }
    if (M.titles !== false) annotations.push({ name: 'panel-title', xref: `x${ax} domain`, yref: `y${ax} domain`, x: 0.5, y: 1.02, yanchor: 'bottom', text: `<b>${title}</b>`, showarrow: false, font: { size: Math.round(st.base * 0.9) } });
    if (M.cursor && p.kind === 'map') {
      const [cx, cy] = M.cursor;
      if (M.linecut === 'h' || M.linecut === 'cross') shapes.push({ name: 'cut-h', type: 'line', xref: `x${ax}`, yref: `y${ax}`, x0: xs[0], x1: xs[xs.length - 1], y0: cy, y1: cy, line: { color: '#E0A400', width: 1.2, dash: 'dot' } });
      if (M.linecut === 'v' || M.linecut === 'cross') shapes.push({ name: 'cut-v', type: 'line', xref: `x${ax}`, yref: `y${ax}`, x0: cx, x1: cx, y0: ys[0], y1: ys[ys.length - 1], line: { color: '#E0A400', width: 1.2, dash: 'dot' } });
      traces.push({ name: 'cut-at', type: 'scatter', mode: 'markers', x: [cx], y: [cy], xaxis: `x${ax}`, yaxis: `y${ax}`, marker: { symbol: 'circle-open', size: 12, line: { color: '#E0A400', width: 2 } }, hoverinfo: 'skip', showlegend: false });
    }
    if (M.linecut === 'line' && M.line?.length) {
      if (M.line.length >= 2) shapes.push({ type: 'line', xref: `x${ax}`, yref: `y${ax}`, x0: M.line[0][0], y0: M.line[0][1], x1: M.line[1][0], y1: M.line[1][1], line: { color: '#E0A400', width: 1.6, dash: 'dot' } });
      traces.push({ type: 'scatter', mode: 'markers', x: M.line.map((q) => q[0]), y: M.line.map((q) => q[1]), xaxis: `x${ax}`, yaxis: `y${ax}`, marker: { symbol: 'circle-open', size: 10, line: { color: '#E0A400', width: 2 } }, hoverinfo: 'skip', showlegend: false });
    }
  });
  if (axes) layout.margin.l = Math.max(layout.margin.l, yLabelMargin(layout.yaxis?.range || yShown, st.base));
  if (panels.some((p) => p.kind === 'overlay')) layout.margin.b = Math.max(layout.margin.b, Math.round(axes ? 24 + 4.4 * st.base : 12 + 2 * st.base));
  layout.meta = { ...(layout.meta || {}), panelRoom, spans, arrange: M.arrange || 'auto', linked: M.link !== false, base: st.base, axes };
  if (layout.title) Object.assign(layout.title, { yref: 'container', y: 1, yanchor: 'top', pad: { t: 8 } });
  layout.shapes = shapes; layout.annotations = annotations; layout.images = images;
  return placePanels({ data: traces, layout, panels }, 900);
}

// Left margin that keeps the axis title clear of the tick labels: stage positions such as -1173.4 are wide.
export function yLabelMargin(range, base) {
  if (!range) return 0; // nothing measured in what is shown
  const [lo, hi] = [Math.min(...range), Math.max(...range)], step = (hi - lo) / 7;
  if (!(step > 0) || !Number.isFinite(step)) return 0;
  const digits = Math.min(6, Math.max(0, -Math.floor(Math.log10(step))));
  const chars = Math.max(lo.toFixed(digits).length, hi.toFixed(digits).length);
  return Math.ceil(chars * 0.56 * base + 1.4 * base + 18);
}

// Every map source a linecut covers: this file's detectors plus a paired map from another file.
export function cutSources(f) {
  const other = crossFileSource(f);
  return [...f.info.detectors.map((det) => ({ path: f.path, det })), ...(other ? [other] : [])];
}

// Measured extent of an axis: the outer cell edges, each half of that end cell's own spacing beyond its centre
// (cell edges sit midway between neighbouring centres), so uneven grids are not given an average-width edge.
export function axisExtent(a) {
  const v = a.filter(Number.isFinite).sort((p, q) => p - q);
  if (!v.length) return [NaN, NaN];
  if (v.length === 1) return [v[0], v[0]];
  return [v[0] - (v[1] - v[0]) / 2, v[v.length - 1] + (v[v.length - 1] - v[v.length - 2]) / 2];
}
const inside = (a, v) => { const [lo, hi] = axisExtent(a); return v >= lo && v <= hi; };

// Linecut data through the cursor for every map source. A source only contributes a cut whose position lies
// inside its own measured extent (no extrapolation onto the nearest edge row or column).
export function linecuts(f) {
  const M = f.map;
  if (M.linecut === 'line') return lineProfiles(f);
  if (!M.cursor || M.linecut === 'none') return null;
  const out = [];
  for (const src of cutSources(f)) {
    const m = sourceFile(f, src)?.data[src.det]?.map;
    if (!m) continue;
    const d = displayMap(m, sourceSwap(f, src), M.cutSource || M.source || 'value');
    const inX = inside(d.x, M.cursor[0]), inY = inside(d.y, M.cursor[1]);
    const ix = nearest(d.x, M.cursor[0]), iy = nearest(d.y, M.cursor[1]);
    const h = M.linecut !== 'v' && inY ? { x: d.x, y: d.z[iy], label: `${friendlyAxis(d.xl)} at ${friendlyAxis(d.yl).split(' [')[0]} = ${fmtc(d.y[iy])}` } : null;
    const v = (M.linecut === 'v' || M.linecut === 'cross') && inX ? { x: d.y, y: d.z.map((r) => r[ix]), label: `${friendlyAxis(d.yl)} at ${friendlyAxis(d.xl).split(' [')[0]} = ${fmtc(d.x[ix])}` } : null;
    if (!h && !v) continue;
    out.push({ det: src.det, path: src.path, label: sourceLabel(f, src), h, v, value: inX && inY ? d.z[iy]?.[ix] : NaN, at: [d.x[ix], d.y[iy]] });
  }
  return out;
}
// Length of the display-coordinate segment, in axis units (no rescaling between x and y).
export const lineLength = (line) => Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]);

// Arbitrary-line profile: N = 2*max(nx, ny) samples along the segment; each sample takes the measured value of
// the cell containing it (nearest cell centre). No interpolation; samples outside the map extent are dropped.
function lineProfiles(f) {
  const M = f.map;
  if (!M.line || M.line.length < 2) return null;
  const [[x0, y0], [x1, y1]] = M.line;
  const len = lineLength(M.line);
  const out = [];
  for (const src of cutSources(f)) {
    const m = sourceFile(f, src)?.data[src.det]?.map;
    if (!m) continue;
    const d = displayMap(m, sourceSwap(f, src), M.cutSource || M.source || 'value');
    const N = 2 * Math.max(d.x.length, d.y.length);
    const [exl, exh] = axisExtent(d.x), [eyl, eyh] = axisExtent(d.y);
    const xs = [], ys = [];
    for (let k = 0; k < N; k++) {
      const t = N > 1 ? k / (N - 1) : 0;
      const px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t;
      if (px < exl || px > exh || py < eyl || py > eyh) continue;
      xs.push(t * len);
      ys.push(d.z[nearest(d.y, py)][nearest(d.x, px)]);
    }
    const unit = (l) => (/\[(.*)\]/.exec(friendlyAxis(l)) || [])[1] || '';
    const ux = unit(d.xl), uy = unit(d.yl);
    const axisLabel = ux && ux === uy ? `Distance along line [${ux}]` : 'Distance along line (axis units; x and y units differ)';
    if (!xs.length) continue;
    out.push({ det: src.det, path: src.path, label: sourceLabel(f, src), h: { x: xs, y: ys, label: `Line profile: (${fmtc(x0)}, ${fmtc(y0)}) to (${fmtc(x1)}, ${fmtc(y1)})` }, v: null, line: true, xTitle: axisLabel });
  }
  return out;
}
const fmtc = (v) => Number(v.toPrecision(7)).toString();
export const nearest = (arr, v) => { let b = 0, bd = Infinity; arr.forEach((a, i) => { const dd = Math.abs(a - v); if (dd < bd) { bd = dd; b = i; } }); return b; };

export function peakCell(f, det, dip = false) {
  const m = f.data[det]?.map; if (!m) return null; // not read yet, after an undo
  const d = displayMap(m, f.map.swap, f.map.source || 'value');
  let best = dip ? Infinity : -Infinity, at = null;
  d.z.forEach((r, iy) => r.forEach((v, ix) => { if (Number.isFinite(v) && (dip ? v < best : v > best)) { best = v; at = [d.x[ix], d.y[iy]]; } }));
  return at;
}

// Plotly carries the ranges of the previous equal-scale draw over a redraw and puts them back over new limits.
export function forgetConstraints(gd) {
  for (const [k, ax] of Object.entries(gd._fullLayout || {})) if (/^[xy]axis\d*$/.test(k)) { delete ax._inputRange; delete ax._inputDomain; }
}

// Remember each map panel's drawn ranges; mapRelayoutView needs the pre-zoom view of a one-axis zoom.
export function rememberMapRanges(gd) {
  const fl = gd._fullLayout;
  if (!fl) return;
  const out = {};
  for (const k of Object.keys(fl)) {
    const m = /^xaxis(\d*)$/.exec(k);
    if (m && fl[`yaxis${m[1]}`]) out[m[1]] = { x: [...fl[k].range], y: [...fl[`yaxis${m[1]}`].range] };
  }
  gd._mapRanges = out;
}

// Map a plotly_relayout event from ANY map panel to a new shared view: {reset:true}, {x, y}, or null (not a zoom).
// Equal-scale maps cannot zoom one axis: Plotly would keep the other range and squeeze the panel's domain to a sliver
// (the "collapsed Detector 1" bug). A one-axis zoom becomes a uniform zoom by the same factor about the other axis's centre.
export function mapRelayoutView(gd, ev) {
  let panel = null, reset = false;
  const r = { x: [], y: [] };
  for (const [k, v] of Object.entries(ev || {})) {
    const m = /^([xy])axis(\d*)\.(range|range\[0\]|range\[1\]|autorange)$/.exec(k);
    if (!m) continue;
    panel = panel ?? m[2];
    if (m[2] !== panel) continue;
    if (m[3] === 'autorange') { if (v) reset = true; continue; }
    if (m[3] === 'range') r[m[1]] = [...v];
    else r[m[1]][m[3] === 'range[0]' ? 0 : 1] = v;
  }
  if (reset) return { reset: true };
  if (panel === null) return null;
  const ok = (a) => a.length === 2 && a.every(Number.isFinite) && a[0] !== a[1];
  const prev = gd._mapRanges?.[panel];
  if (ok(r.x) && ok(r.y)) return { x: r.x, y: r.y };
  if (!prev) return null;
  const scaled = (newR, oldR, other) => {
    const f = Math.abs(newR[1] - newR[0]) / Math.abs(oldR[1] - oldR[0]);
    const c = (other[0] + other[1]) / 2, h = ((other[1] - other[0]) * f) / 2;
    return [c - h, c + h];
  };
  if (ok(r.x)) return { x: r.x, y: scaled(r.x, prev.x, prev.y) };
  if (ok(r.y)) return { x: scaled(r.y, prev.y, prev.x), y: r.y };
  return null;
}

// Colorbars follow the drawn height and right edge of their (aspect-constrained) map.
export function fitColorbars(gd) {
  const fl = gd._fullLayout;
  if (!fl) return Promise.resolve();
  const idx = [], xs = [], ys = [], lens = [], few = [], cut = gd.layout?.meta?.cutRoom || 0, drop = gd.layout?.meta?.barDrop;
  gd.data.forEach((t, i) => {
    if (t.type !== 'heatmap') return;
    const ax = fl[`yaxis${(t.yaxis || 'y').slice(1)}`];
    const across = fl[`xaxis${(t.xaxis || 'x').slice(1)}`];
    if (!ax?.domain || !across?.domain) return;
    if (drop !== undefined) { // under the map: as wide as it is drawn
      const [x0, x1] = across.domain, letter = t.colorbar?.tickfont?.size || 12; idx.push(i); xs.push((x0 + x1) / 2); lens.push(x1 - x0); ys.push(ax.domain[0] - drop / Math.max(fl._size.h, 1)); few.push(Math.max(2, Math.min(7, Math.floor((x1 - x0) * fl._size.w / (4.2 * letter)))));
      return;
    }
    idx.push(i); xs.push(across.domain[1] + (2 + cut) / Math.max(fl._size.w, 1)); ys.push((ax.domain[0] + ax.domain[1]) / 2); lens.push(ax.domain[1] - ax.domain[0]);
    const px = (ax.domain[1] - ax.domain[0]) * fl._size.h, letter = t.colorbar?.tickfont?.size || fl.font?.size || 12;
    few.push(px < 8 * letter ? Math.max(2, Math.floor(px / (1.9 * letter)) + 1) : 0); // a short scale gets fewer numbers, or they lie on each other
  });
  if (!idx.length) return Promise.resolve();
  return Plotly.restyle(gd, { 'colorbar.x': xs, 'colorbar.y': ys, 'colorbar.len': lens, 'colorbar.nticks': few, 'colorbar.yanchor': idx.map(() => (drop === undefined ? 'middle' : 'top')) }, idx);
}
