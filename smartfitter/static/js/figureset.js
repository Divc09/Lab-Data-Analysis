// What the Figure page works with: the plots on the page (following their run, or kept as they were), where each stands at
// its true size, and saving the whole page. Nothing here draws the window.
import { call } from './api.js';
import { S, emit, active, commitFigure, openFile, sessionDoc } from './state.js';
import { toast, num, basename, dirname, stem, clone } from './util.js';
import { currentFigure } from './analyze.js';
import { kindOf } from './fitting.js';
import { composeSvg, svgToPng, copyImage, renderImage } from './export.js';
import { autoPlace, textWidth } from './placement.js';
import { placePanels } from './plot2d.js';

export const SIZES = {
  slide: { w: 13.33, h: 7.5, label: 'Slide', about: '16:9' },
  two: { w: 7.0, h: 2.8, label: 'Paper, two columns', about: '7 in wide' },
  one: { w: 3.4, h: null, label: 'Paper, one column', about: '3.4 in wide' },
  custom: { w: null, h: null, label: 'Own size', about: '' },
};
const FONT_PT = { presentation: 14, paper: 8, dense: 9 };
export const basePt = () => S.figure.base || FONT_PT[S.figure.preset] || 9;
export const fontPixels = () => Math.round((basePt() * 96) / 72);
let nextId = 1;

// Each panel keeps the comparison set it was added with (S.overlays is global and later belongs to other plots).
const withOverlays = (overlays, fn) => { const saved = S.overlays; S.overlays = overlays; try { return fn(); } finally { S.overlays = saved; } };
export async function addCurrentPlot({ quiet = false, overlays } = {}) {
  const f = active();
  if (!f) { toast('Open a plot first.'); return; }
  const own = Array.isArray(overlays) ? overlays : S.overlays.filter((q) => q !== f.path);
  const fig = withOverlays(own, () => currentFigure(f));
  const panel = { id: nextId++, path: f.path, det: f.detector, kind: kindOf(f), title: '', overlays: own, snapshot: clone({ data: fig.data, layout: fig.layout }) };
  panel.thumb = await thumbnail(fig);
  panel.sig = signature(panel);
  if (!quiet) commitFigure('add figure panel');
  S.figure.panels.push(panel);
  if (!quiet) toast(`On the Figure page now: ${S.figure.panels.length} plot${S.figure.panels.length > 1 ? 's' : ''}.`, 'ok');
  emit();
}

// A picture that belongs to no single run, such as a comparison: it stays as it was when it was put here.
export async function addPicture(fig, { path, det, overlays = [], name }) {
  const panel = { id: nextId++, path, det, kind: 'kept', frozen: true, title: '', name, overlays, snapshot: clone({ data: fig.data, layout: fig.layout }) };
  panel.thumb = await thumbnail(fig); commitFigure('add figure panel'); S.figure.panels.push(panel);
  toast(`On the Figure page now: ${S.figure.panels.length} plot${S.figure.panels.length > 1 ? 's' : ''}.`, 'ok'); emit();
}

const thumbnail = (fig) => Plotly.toImage({ data: fig.data, layout: { ...fig.layout, width: 320, height: 210 } }, { format: 'png', width: 320, height: 210 });

// The panel's file as it is analysed now, or null when that file is not open.
export function livePanel(p) {
  const f = S.files[p.path];
  if (!f || !f.data[p.det]) return null;
  const saved = f.detector; f.detector = p.det;
  try { return withOverlays(p.overlays ?? S.overlays.filter((q) => q !== p.path), () => currentFigure(f)) || null; } finally { f.detector = saved; }
}
// Everything that changes what a panel shows, for its own file and the files compared on it.
export const signature = (p) => JSON.stringify([p.path, ...(p.overlays || [])].map((path) => {
  const f = S.files[path], fit = f?.fit?.[p.det];
  return f ? [f.mode, f.proc, f.style, f.layers, f.display, f.styleMode, f.errorMode, f.errorSource, f.map, f.pins, fit?.model, fit?.params?.map((q) => q.value)] : null;
}));

export function setFrozen(p, frozen) {
  commitFigure(frozen ? 'freeze figure panel' : 'link figure panel');
  const live = frozen && livePanel(p);
  if (live) { p.snapshot = clone({ data: live.data, layout: live.layout }); p.sig = signature(p); }
  p.frozen = frozen;
  emit();
}

// Linked panels keep their thumbnail and saved copy up to date, so closing the file leaves the panel as last seen.
export async function refreshLinked(panels) {
  for (const p of panels) {
    const sig = signature(p);
    if (p.frozen || p.sig === sig) continue;
    const live = livePanel(p);
    if (!live) continue;
    p.sig = sig;
    p.snapshot = clone({ data: live.data, layout: live.layout });
    p.thumb = await thumbnail(live);
    document.querySelectorAll(`img[data-panel="${p.id}"]`).forEach((el) => { el.src = p.thumb; });
  }
}

// Puts plots of these runs on the page, each with its own fit and look; runs that are not open yet are opened beside.
export async function addPlots(paths) {
  const prev = S.primary, shared = S.overlays; let n = 0;
  commitFigure('add figure panels');
  try { for (const p of paths) { try { await openFile(p, { primary: false }); S.primary = p; await addCurrentPlot({ quiet: true, overlays: p === prev ? shared.filter((q) => q !== p) : [] }); n++; } catch (e) { toast(`Cannot add ${basename(p)}: ${e.message}`, 'err'); } } }
  finally { S.primary = prev; }
  toast(`${n} plot${n === 1 ? '' : 's'} added to the figure.`, 'ok'); emit();
}

function panelFigure(p, fontPx, w, hgt) {
  // Linked panels follow the current analysis of their file; frozen ones, and those of closed files, use the saved copy.
  const fig = clone((!p.frozen && livePanel(p)) || p.snapshot);
  const L = fig.layout;
  L.font = { ...(L.font || {}), family: S.figure.font, size: fontPx };
  L.margin = { l: Math.round(fontPx * 4.2), r: Math.round(fontPx * 1.2), t: Math.round(fontPx * (p.title ? 2.4 : 1.2)), b: Math.round(fontPx * 3.4) };
  if (p.title) L.title = { text: p.title, font: { size: Math.round(fontPx * 1.1) }, x: 0.5 };
  for (const k of Object.keys(L)) if (/^(x|y)axis\d*$/.test(k)) { L[k] = { ...L[k], tickfont: { size: Math.round(fontPx * 0.9) } }; }
  if (L.legend) L.legend = { ...L.legend, font: { size: Math.round(fontPx * 0.85) } };
  for (const t of fig.data) if (t.type === 'heatmap' && t.colorbar) t.colorbar = { ...t.colorbar, tickfont: { size: Math.round(fontPx * 0.8) }, title: { ...(t.colorbar.title || {}), font: { size: Math.round(fontPx * 0.8) } } };
  // Text boxes and marks were sized for the full plot; scale them to the panel, then place them for its shape.
  for (const a of L.annotations || []) a.font = { ...(a.font || {}), size: Math.round(fontPx * (a.name === 'results' ? 0.8 : 0.85)) };
  if (L.meta?.auto) { L.margin.t = Math.max(L.margin.t, (L.annotations || []).some((a) => a.name === 'fit-space') ? Math.round(fontPx * 2) : 0); delete L.meta.auto.marginTop; }
  if (L.meta?.panelRoom) { // maps: the room beside each one was measured for the full plot's font
    const k = fontPx / (L.meta.base || fontPx);
    L.meta = { ...L.meta, base: fontPx, panelRoom: L.meta.panelRoom.map((r) => ({ before: r.before * k, after: r.after * k })) };
    const axes = L.meta.axes !== false;
    if (!axes) { L.margin.l = Math.round(fontPx * 1.2); L.margin.b = Math.round(fontPx * 0.8); }
    const note = (L.annotations || []).find((a) => a.name === 'blend-note');
    if (note) { note.yshift = -Math.round(axes ? 14 + 2.7 * fontPx : 6); L.margin.b = Math.max(L.margin.b, Math.round(axes ? 24 + 4.4 * fontPx : 12 + 2 * fontPx)); }
    if (L.title?.text) L.margin.t = Math.round(fontPx * 3.4);
    return placePanels(fig, w, hgt);
  }
  // The names of the compared runs stand above the plot, in as many lines as they need.
  if (p.kind === 'kept' && L.showlegend) { const names = fig.data.filter((t) => t.showlegend !== false && t.name); L.margin.t += Math.round(fontPx * 1.25 * Math.ceil(names.reduce((s, t) => s + textWidth(t.name, fontPx * .85) + 44, 0) / Math.max(1, w - L.margin.l - L.margin.r))); }
  return axisTitleFits(autoPlace(fig, w, hgt), fontPx, hgt);
}
// A flat plot has no room for a long title along its side: smaller letters first, then without "[dimensionless]".
function axisTitleFits(fig, fontPx, hgt) {
  const L = fig.layout, room = hgt - (L.margin.t ?? 0) - (L.margin.b ?? 0) * 0.55, y = L.yaxis, text = y?.title?.text;
  if (text && room < 30) { y.title = { ...y.title, text: '' }; return fig; } // squeezed flat: no room for any title
  if (!text || Object.keys(L).some((k) => /^yaxis\d/.test(k) && L[k]?.domain)) return fig;
  const fits = (t) => Math.floor(Math.min(1, room / Math.max(1, textWidth(t, fontPx))) * fontPx);
  const shown = fits(text) < fontPx * 0.75 ? text.replace(/ \[dimensionless\]$/, '') : text;
  y.title = { ...y.title, text: shown, font: { ...(y.title.font || {}), size: Math.max(Math.round(fontPx * 0.7), fits(shown)) } };
  return fig;
}

// Panels in one row start their axes at the same height: the one that needs the most room above sets it for the row.
export function panelFigures(list, fontPx) {
  const figs = list.map((c) => panelFigure(c.p, fontPx, c.w, c.h));
  for (const y of new Set(list.map((c) => c.y))) {
    const row = list.map((c, i) => ({ c, fig: figs[i] })).filter(({ c, fig }) => c.y === y && fig.layout.meta?.auto);
    const top = Math.max(...row.map(({ fig }) => fig.layout.margin.t));
    for (const { c, fig } of row) if (fig.layout.margin.t < top) { fig.layout.meta.auto.marginTop = top; axisTitleFits(autoPlace(fig, c.w, c.h), fontPx, c.h); }
  }
  return figs;
}

// Maps keep their shape, so a row of maps in a narrow cell is drawn tiny. When a panel holds two or more maps, take
// the number of columns that draws them largest; otherwise the usual grid.
export function autoColumns(panels, usual, W, height) {
  const across = panels.map((p) => p.snapshot?.layout?.meta?.panelRoom?.length || 1);
  if (!across.some((k) => k > 1)) return usual;
  const drawn = (cols) => { const rows = Math.ceil(panels.length / cols), cw = W / cols, ch = height(rows) / rows; return Math.min(...across.map((k) => Math.min(cw / (k * 1.4), ch / 1.35))); };
  let best = usual;
  for (let c = 1; c <= Math.min(panels.length, 4); c++) if (drawn(c) > drawn(best) * 1.05) best = c;
  return best;
}

// Where each panel goes when some of them span several columns: left to right, on to the next row when it no longer fits.
export function flow(spans, cols) {
  let row = 0, col = 0;
  const at = spans.map((s) => {
    const span = Math.min(Math.max(1, s || 1), cols);
    if (col + span > cols) { row += 1; col = 0; }
    const place = { row, col, span };
    col += span;
    return place;
  });
  return { at, rows: row + 1 };
}
// With widths left automatic, a curve takes the columns that would stay empty, so the grid has no hole.
export function autoSpans(panels, cols) {
  const spans = panels.map((p) => p.span || 1), sum = (a) => a.reduce((x, y) => x + y, 0);
  if (cols < 2 || panels.some((p) => p.span)) return spans;
  const gap = Math.ceil(spans.length / cols) * cols - spans.length;
  if (!gap) return spans;
  for (const [i, p] of panels.entries()) {
    if (p.kind === '2d') continue;
    const wide = spans.map((s, j) => (j === i ? 1 + gap : s));
    if (flow(wide, cols).rows * cols === sum(wide)) return wide;
  }
  return spans;
}

export function geometry() {
  const F = S.figure;
  const n = Math.max(1, F.panels.length);
  const size = SIZES[F.size] || SIZES.slide;
  const usual = F.size === 'one' ? 1 : Math.min(n, F.size === 'slide' ? (n === 4 ? 2 : 3) : 3);
  const W = F.size === 'custom' ? F.w : size.w;
  const height = (rows) => (F.size === 'custom' ? F.h : F.size === 'two' && rows > 1 ? 2.5 * rows : (size.h ?? 2.6 * rows));
  const widest = Math.max(1, ...F.panels.map((p) => p.span || 1));
  const cols = F.cols || (F.size === 'one' ? 1 : widest > 1 ? Math.max(widest, Math.min(usual, 2)) : autoColumns(F.panels, usual, W, height));
  const spans = autoSpans(F.panels, cols), { rows } = flow(spans, cols);
  const H = height(rows);
  return { W, H, cols, rows, spans, Wpx: Math.round(W * 96), Hpx: Math.round(H * 96) };
}

// A typed number kept inside its usable range, saying so when it had to be changed.
export function within(text, lo, hi, fallback, name) {
  const v = num(text), used = v === null ? fallback : Math.min(hi, Math.max(lo, v));
  if (v !== used) toast(`${name} must be ${lo} to ${hi}; using ${used}.`);
  return used;
}
// Browsers refuse canvases above about 2.7e8 pixels (Chromium limit: 16384 × 16384).
export const tooLarge = (g) => g.W * g.H * S.figure.dpi ** 2 > 16384 ** 2 || Math.max(g.W, g.H) * S.figure.dpi > 65535;

export function cells(g) {
  const pad = 8;
  const cw = (g.Wpx - pad * (g.cols + 1)) / g.cols, ch = (g.Hpx - pad * (g.rows + 1)) / g.rows;
  const { at } = flow(g.spans, g.cols);
  return S.figure.panels.map((p, i) => ({ p, x: pad + at[i].col * (cw + pad), y: pad + at[i].row * (ch + pad), w: at[i].span * cw + (at[i].span - 1) * pad, h: ch }));
}

// Panel letters a..z, then aa, ab, ... (no limit on panel count).
const letters = (i) => (i < 26 ? String.fromCharCode(97 + i) : letters(Math.floor(i / 26) - 1) + String.fromCharCode(97 + (i % 26)));
export const label = (i) => ({ a: letters(i), '(a)': `(${letters(i)})`, A: letters(i).toUpperCase(), off: '' })[S.figure.labels] || '';

export async function exportFigure(kind) {
  const F = S.figure;
  const g = geometry();
  if (kind !== 'svg' && tooLarge(g)) throw new Error('The figure is too large to draw as an image. Lower the DPI or the size, or save SVG.');
  const fontPx = fontPixels();
  const parts = [];
  const list = cells(g), figs = panelFigures(list, fontPx);
  for (const [i, c] of list.entries()) {
    const fig = figs[i];
    const svg = await renderImage(fig, { width_in: c.w / 96, height_in: c.h / 96, format: 'svg' });
    parts.push({ svg, x: c.x, y: c.y, w: c.w, h: c.h, label: label(i), labelSize: Math.round(fontPx * 1.15), labelFont: F.font });
  }
  const svg = composeSvg(parts, g.Wpx, g.Hpx);
  if (kind === 'svg') return save(svg, 'svg');
  const png = await svgToPng(svg, g.Wpx, g.Hpx, F.dpi / 96);
  if (kind === 'copy') return copyImage(png);
  if (kind === 'png') return save(png, 'png');
  if (kind === 'pdf') return save(png, 'pdf', svg);
}

async function save(data, ext, vectorSvg) {
  const first = S.figure.panels[0];
  const p = await call('dialog', { kind: 'save', title: 'Save figure', filename: `figure.${ext}`, directory: first ? dirname(first.path) : '' });
  if (!p) return;
  const target = p.toLowerCase().endsWith(`.${ext}`) ? p : `${p}.${ext}`;
  if (ext === 'svg') await call('write_text', { path: target, text: data });
  else if (ext === 'png') await call('write_data_url', { path: target, data });
  else (await call('export', { req: { output_dir: dirname(target), stem: stem(target).replace(/_fit$/, ''), pdf_filename: basename(target), images: { pdf_png: data, pdf_svg: vectorSvg }, dpi: S.figure.dpi, json: false } })).warnings?.forEach((w) => toast(w, 'err', 9000));
  // The sidecar is a full analysis session (files, processing, fits, styles, figure panels + snapshots), so opening it
  // (Open session, or opening the .json from the Library) rebuilds the figure exactly; `figure_export` is a readable summary.
  const summary = { size: geometry(), labels: S.figure.labels, panels: S.figure.panels.map((p) => ({ path: p.path, detector: p.det, title: p.title, fit: S.files[p.path]?.fit?.[p.det] ? { model: S.files[p.path].fit[p.det].model, r2: S.files[p.path].fit[p.det].r2 } : null })) };
  await call('save_session', { path: target.replace(/\.[^.]+$/, '') + '.figure.json', doc: { ...sessionDoc(), figure_export: summary } }, { quiet: true });
  toast(`Saved ${basename(target)}`, 'ok');
}
