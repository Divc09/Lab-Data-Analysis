// How a figure looks inside the window: no frame, quiet axes, names in the corners, colours of the theme. What is saved,
// copied or put on the Figure page never passes through here, so it keeps the style chosen for the figure.
import { S } from './state.js';
import { onColours } from './spring.js';
import { runName } from './names.js';
import { baseStyle } from './plotstyle.js';
import { logTicks } from './numeric.js';
import { fontNow } from './layout.js';


// ---- colours: the plot library knows neither variables nor oklch, so every colour is resolved to rgb first
let known = {}, probe = null, pen = null;
if (typeof MutationObserver !== 'undefined') onColours(() => { known = {}; });
function rgb(css) {
  pen ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#888'; pen.fillStyle = css; pen.fillRect(0, 0, 1, 1);
  return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3);
}
function token(name) {
  if (known[name]) return known[name];
  if (!probe) { probe = document.createElement('i'); probe.hidden = true; document.body.append(probe); }
  probe.style.color = `var(${name})`;
  return (known[name] = rgb(getComputedStyle(probe).color));
}
export const ink = (name, a = 1) => `rgba(${token(name).join(',')},${a})`;
const dark = () => document.documentElement.dataset.theme !== 'light';
// Colours chosen for white paper stay recognisable on a dark card: same hue, light enough to read.
export function onCard(c) {
  if (!c || typeof c !== 'string' || !dark()) return c;
  const key = `c:${c}`; if (known[key]) return known[key];
  const m = /^rgba?\(([^)]*)\)$/.exec(c), parts = m ? m[1].split(',').map(Number) : null, a = parts?.length === 4 ? parts[3] : 1;
  return (known[key] = `rgba(${rgb(`oklch(from ${parts ? `rgb(${parts.slice(0, 3).join(' ')})` : c} max(l, .74, 1 - .55*l) c h)`).join(',')},${a})`);
}
const faded = (c, a) => { const m = /^rgba?\(([^)]*)\)$/.exec(c) || [0, rgb(c).join(',')]; return `rgba(${m[1].split(',').slice(0, 3).join(',')},${a})`; };

// "Wait time τ [ms]" -> "Wait time τ (ms)"; a contrast says what it is the ratio of.
function plain(text) {
  const t = String(text || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '');
  if (t === 'Contrast [dimensionless]') return 'Contrast, (reference − signal) / reference';
  return t.replace(/\[dimensionless\]|\[1\]/g, '').replace(/\[([^\]]+)\]/g, '($1)').trim();
}
const LINES = new Set(['fit', 'smooth', 'conf']);

export const asSaved = () => S.ui.plotLook === 'saved' || S.editor.open;

// Changes the figure in place and returns the words that are written over the plot instead of inside it:
// { names: [{ axis, text, full, right?, bottom?, y }], notes: [text] }
export function onScreen(fig, f, { map = false, alone = true } = {}) {
  const L = fig.layout, st = baseStyle(f.style), own = st.series || {}, lab = st.palette === 'lab', names = [], notes = [], hasRes = fig.data.some((t) => t.meta?.key === 'res');
  Object.assign(L, { paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)', font: { family: fontNow(), size: 12, color: ink('--ink2') } });
  L.hoverlabel = { bgcolor: dark() ? 'rgb(58,65,75)' : 'rgb(38,44,52)', bordercolor: 'rgba(0,0,0,0)', font: { family: fontNow(), size: 12, color: '#f2f4f6' }, align: 'left' };
  if (L.title) L.title.font = { size: 14, color: ink('--ink') };

  // axes
  const quiet = ink('--mute'), light = ink('--grid');
  for (const key of Object.keys(L)) if (/^[xy]axis\d*$/.test(key)) {
    const a = L[key], y = key[0] === 'y', strip = key === 'yaxis3' && hasRes, tall = strip && L[key].domain[1] > .6, inset = /4$/.test(key);
    Object.assign(a, { showline: false, mirror: false, ticks: '', gridcolor: light, tickfont: { size: inset ? 10.5 : 12, color: quiet }, zerolinecolor: ink('--axis', .5) });
    if (!S.ui.gridlines) a.showgrid = false;
    if (a.minor) a.minor.ticks = '';
    if (a.type === 'log' && !y && !map && !a.tickvals && !a.dtick) { const id = key.replace('axis', ''); Object.assign(a, logTicks(fig.data.filter((t) => (t.xaxis || 'x') === id && !/^(?:fit|conf)/.test(t.meta?.key || '')).flatMap((t) => Array.from(t.x || [])))); }
    if (strip) Object.assign(a, { showgrid: tall, zeroline: true, zerolinecolor: ink('--axis', .55), nticks: tall ? 8 : 3, tickfont: { size: 10.5, color: quiet } });
    if (inset) { a.showline = true; a.linecolor = light; a.mirror = true; continue; }
    if (map) { a.showgrid = false; if (a.title) a.title = { ...a.title, font: { size: 12, color: quiet } }; continue; }
    const text = a.title?.text; if (!text) continue;
    const dom = a.domain || [0, 1], right = a.side === 'right';
    names.push({ axis: key, text: strip ? 'Residuals' : plain(text), full: String(text).replace(/<br\s*\/?>/gi, ' '), side: y ? (right ? 'right' : 'left') : 'bottom', at: y ? dom[1] : 0, strip });
    a.title = { text: '' };
  }
  if (!map && names.some((n) => n.side !== 'bottom') && L.meta?.auto) L.meta = { ...L.meta, auto: { ...L.meta.auto, above: 20 } }; // a legend above the plot leaves room for the names there
  if (!map) L.margin = { l: 40, r: L.yaxis9 || L.yaxis2?.side === 'right' ? 46 : 16, t: 34 + (st.title ? 22 : 0), b: 44, pad: 4 };
  else {
    L.margin = { ...L.margin, l: Math.max(20, L.margin.l - 12), b: Math.max(14, L.margin.b - 10), t: fig.panels?.length > 1 || st.title ? L.margin.t - 8 : Math.min(L.margin.t, 14) }; if (L.meta) L.meta = { ...L.meta, base: 12, under: true };
    if (fig.panels?.length === 1) L.annotations = L.annotations.filter((a) => a.name !== 'panel-title' || fig.panels[0].kind !== 'map');
  }

  // curves
  const names4 = S.ui.fileNames === 'file' ? null : [f.path, ...S.overlays].filter((p) => S.files[p]).map((p) => [S.files[p].info.name.replace(/\.mat$/i, ''), runName(p, S.files[p].info)]);
  const two = fig.data.filter((t) => /^(?:data|ov:)/.test(t.meta?.key || '')).length > 1;
  for (const t of fig.data) {
    const key = t.meta?.key || '', mine = own[key] || {}, det = { 'tt:detector1': '--d1', 'tt:detector2': '--d2' }[key];
    if (t.colorbar) t.colorbar = { ...t.colorbar, outlinewidth: 0, thickness: 9, ticks: '', tickfont: { size: 11.5, color: quiet }, title: { ...t.colorbar.title, font: { size: 11.5, color: quiet } } };
    if (map) { if (t.type === 'heatmap') { t.hoverinfo = 'none'; t.hovertemplate = undefined; } continue; } // its values are written in the corner
    if (t.marker?.colorbar) t.marker = { ...t.marker, colorbar: { ...t.marker.colorbar, outlinewidth: 0, thickness: 8, tickfont: { size: 11, color: quiet }, title: { ...t.marker.colorbar.title, font: { size: 11, color: quiet } } } };
    let to = null; // the theme's colour for what still has its standard colour
    if (lab && !mine.color) to = (key === 'data' && alone) || key === 'band' || key === 'meanSd' ? '--d1' : (key === 'fit' && alone) || key === 'conf' || key.startsWith('fit:') ? '--dfit' : key.startsWith('det:') ? '--d2' : det && alone ? det : null;
    const c = to ? ink(to) : null;
    if (t.line?.color) t.line = { ...t.line, color: c || onCard(t.line.color) };
    if (typeof t.marker?.color === 'string') t.marker = { ...t.marker, color: c || onCard(t.marker.color), ...(t.marker.line?.color ? { line: { ...t.marker.line, color: onCard(t.marker.line.color) } } : {}) };
    if (t.fillcolor) t.fillcolor = c ? faded(c, key === 'band' ? .17 : .15) : onCard(t.fillcolor);
    if (t.error_y?.color) t.error_y = { ...t.error_y, color: c ? faded(c, .55) : onCard(t.error_y.color), width: 0, thickness: 1.4 };
    if (/^(?:data|ov:|det:|signal|reference)/.test(key) && /lines\+markers/.test(t.mode)) { // the points are the measurement; the line between them only guides the eye
      const joined = t.line?.color || t.marker.color; t.line = { ...t.line, color: faded(joined, two ? .35 : .3), width: 1.4 * S.ui.lines };
      t.marker = { ...t.marker, color: t.marker.color || joined, size: Math.max(6.5, t.marker.size || 6) * S.ui.points };
      if (!S.ui.joined) t.mode = 'markers';
    }
    if (key === 'iter' && t.mode === 'lines') { t.opacity = Math.min(t.opacity ?? 1, .5); t.line = { ...t.line, width: 1.1 }; }
    if (/^(?:fit$|ovfit:)/.test(key) && !mine.dash) t.line = { ...t.line, dash: 'solid', width: 2.3 * S.ui.lines };
    const of = key === 'fit' ? f : S.files[key.slice(6)], bad = /^(?:fit$|ovfit:)/.test(key) && of?.fit?.[of.detector]; // a curve that is not to be used steps back
    if (bad && (bad.nothing_found || bad.status === 'FAIL')) Object.assign(t, { opacity: .5, line: { ...t.line, dash: mine.dash || 'dash', width: 1.8 } });
    if (t.name && names4) for (const [raw, nice] of names4) t.name = t.name.replace(raw, nice);
    if (LINES.has(key) && t.line) t.line = { ...t.line, shape: t.line.shape };
    if (key === 'res') stems(t);
  }

  // a legend only where there is something to tell apart
  const shown = new Set(fig.data.filter((t) => t.visible !== false && t.name && /^(?:data|ov|ovfit|det|tt|signal|reference)(?::|$)/.test(t.meta?.key || '')).map((t) => (t.meta.key === 'data' ? f.path : t.legendgroup || t.name)));
  if (!alone && !map) for (const t of fig.data) if (/^(?:data|fit|band|conf|smooth|iter|meanSd)$|^ov[a-z]*:|^tt:/i.test(t.meta?.key || '')) t.showlegend = false; // the runs have their keys over the plot
  if (L.showlegend !== false) L.showlegend = !alone && !map ? fig.data.some((t) => t.name && t.showlegend !== false && t.visible !== false && !/^(?:res|iters|fitlines)/.test(t.meta?.key || '')) : shown.size > 1 && !(alone && L.yaxis3 && !hasRes); // panels of a trace carry the name on their axis
  if (L.legend) L.legend = { ...L.legend, bgcolor: ink('--sheet', .82), borderwidth: 0, font: { size: 12, color: ink('--ink2') } };

  // texts: the results have their own card, remarks go into the corner
  L.annotations = (L.annotations || []).filter((a) => {
    const user = /^u\d/.test(a.name || '');
    if (a.name === 'results') return false;
    if (!map && !user && a.xref === 'paper' && a.yref === 'paper' && a.y === 1.02) { notes.push(plain(a.text)); return false; }
    if (/^[AB]$/.test(a.text)) { a.yanchor = 'top'; a.y = .995; }
    return true;
  }).map((a) => (a.font?.color && !(map && a.xref !== 'paper' && !/title|note/.test(a.name || '')) ? { ...a, font: { ...a.font, color: /^(?:panel-title|blend-note)$/.test(a.name) ? ink('--ink2') : onCard(a.font.color), ...(a.name === 'panel-title' ? { size: 12.5 } : a.name === 'blend-note' ? { size: 11.5 } : {}) } } : a));
  if (map) L.annotations = L.annotations.map((a) => (a.name === 'panel-title' ? { ...a, font: { size: 12.5, color: ink('--ink2') }, text: a.text.replace(/<\/?b>/g, '') } : a));
  else L.shapes = (L.shapes || []).map((s) => ({ ...s, ...(s.fillcolor ? { fillcolor: s.fillcolor === '#FFFFFF' ? ink('--sheet') : onCard(s.fillcolor) } : {}), ...(s.line?.color ? { line: { ...s.line, color: onCard(s.line.color) } } : {}) }));
  if (names.some((n) => n.strip)) L.shapes = [{ type: 'rect', name: 'strip', xref: 'paper', yref: 'paper', x0: 0, x1: 1, y0: L.yaxis3.domain[0], y1: L.yaxis3.domain[1], fillcolor: ink('--d1', dark() ? .1 : .075), line: { width: 0 }, layer: 'below' }, ...L.shapes];
  return { names, notes };
}

// Residuals stand on their zero line. A point more than 2.5 times the typical distance away stands out.
function stems(t) {
  const y = t.y, ok = y.filter(Number.isFinite), rms = Math.sqrt(ok.reduce((s, v) => s + v * v, 0) / (ok.length || 1)), far = y.map((v) => Math.abs(v) > 2.5 * rms);
  const c = ink('--d1');
  t.marker = { ...t.marker, size: 5, color: y.map((v, i) => (far[i] ? ink('--care') : c)) };
  t.error_y = { type: 'data', symmetric: false, array: y.map((v) => Math.max(0, -v) || 0), arrayminus: y.map((v) => Math.max(0, v) || 0), width: 0, thickness: 1.2, color: faded(c, .4) };
  t.customdata = far.map((on) => (on ? '<br>more than 2.5 × the typical distance' : '')); t.hovertemplate = 'residual %{y:.4g}%{customdata}<extra></extra>';
}

// The pictures of the other pages: same colours and quiet axes, their titles where they always are. meta.role says what
// a curve is: data, smooth, fit, together, points, line. Returns a dressed copy; the figure itself stays as it is saved.
export function dressed(fig, { left = 46, right = 14, top = 12, bottom = 40 } = {}) {
  const L = structuredClone(fig.layout), quiet = ink('--mute'), light = ink('--grid'), key = ink('--key'), several = fig.data.some((t) => t.meta?.role === 'together');
  Object.assign(L, { paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)', font: { family: fontNow(), size: 12, color: ink('--ink2') }, showlegend: false, margin: { l: left, r: right, t: top, b: bottom },
    hoverlabel: { bgcolor: dark() ? 'rgb(58,65,75)' : 'rgb(38,44,52)', bordercolor: 'rgba(0,0,0,0)', font: { family: fontNow(), size: 12, color: '#f2f4f6' }, align: 'left' } });
  for (const name of Object.keys(L)) if (/^[xy]axis\d*$/.test(name)) { const a = L[name];
    Object.assign(a, { showline: false, mirror: false, ticks: '', gridcolor: light, zerolinecolor: ink('--axis', .5), automargin: true, tickfont: { size: 11.5, color: quiet }, title: { ...a.title, text: plain(a.title?.text), font: { size: 12, color: quiet }, standoff: 8 } }); }
  for (const name of Object.keys(L)) if (/^coloraxis\d*$/.test(name) && L[name].colorbar) { const b = L[name].colorbar; L[name].colorbar = { ...b, outlinewidth: 0, thickness: 9, ticks: '', tickfont: { size: 11.5, color: quiet }, title: { ...b.title, font: { size: 11.5, color: quiet } } }; }
  L.annotations = (L.annotations || []).map((a) => ({ ...a, ...(a.arrowcolor ? { arrowcolor: onCard(a.arrowcolor) } : {}), font: { ...a.font, color: onCard(a.font?.color) || quiet } }));
  L.shapes = (L.shapes || []).map((s) => ({ ...s, ...(s.fillcolor ? { fillcolor: onCard(s.fillcolor) } : {}), ...(s.line?.color ? { line: { ...s.line, color: onCard(s.line.color) } } : {}) }));
  const data = fig.data.map((src) => {
    const t = { ...src }, role = t.meta?.role, own = t.line?.color || (typeof t.marker?.color === 'string' ? t.marker.color : null), c = own ? onCard(own) : null;
    if (t.colorbar) t.colorbar = { ...t.colorbar, outlinewidth: 0, thickness: 9, ticks: '', tickfont: { size: 11.5, color: quiet }, title: { ...t.colorbar.title, font: { size: 11.5, color: quiet } } };
    if (t.meta?.ring || t.meta?.pins) return t; // drawn on a map: made to be seen on any colour
    if (t.line) t.line = { ...t.line, color: c };
    if (t.marker) t.marker = { ...t.marker, color: Array.isArray(t.marker.color) ? t.marker.color.map(onCard) : c };
    if (t.fillcolor) t.fillcolor = onCard(t.fillcolor);
    if (t.error_y) t.error_y = { ...t.error_y, color: ink('--mute', .8), width: 0, thickness: 1.4 };
    if (role === 'data' && /lines\+markers/.test(t.mode)) { t.line = { ...t.line, color: faded(c, .32), width: 1.4 }; t.marker = { ...t.marker, size: 6 }; }
    if (role === 'fit') t.line = { ...t.line, width: several ? 1.5 : 2.3, dash: several ? 'dot' : 'solid' };
    if (role === 'together') t.line = { ...t.line, width: 2.4, dash: 'solid' };
    if (role === 'points') { const each = src.marker.color.map((_, i) => (t.meta.own?.[i] ? onCard(t.meta.own[i]) : key)); t.marker = { ...t.marker, size: 11, color: src.marker.color.map((v, i) => (v === '#FFFFFF' ? ink('--sheet') : each[i])), line: { width: 2, color: src.marker.line.color.map((v, i) => ({ '#C0392B': ink('--risk'), '#C98A12': ink('--care') }[v] || each[i])) } }; }
    if (role === 'line') t.line = { ...t.line, color: ink('--key', .55), width: 1.8 };
    if (role === 'zero') t.line = { ...t.line, color: quiet };
    return t;
  });
  return { data, layout: L };
}
