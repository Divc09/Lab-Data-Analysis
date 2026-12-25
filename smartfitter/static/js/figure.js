// Figure composer: multi-panel figures at true physical size (WYSIWYG), exported as SVG/PNG/PDF.
import { call } from './api.js';
import { S, emit, active, commitFigure, openFile, sessionDoc } from './state.js';
import { h, mount, icon, seg, select, input, field, toast, num, basename, dirname, stem, clone, fileLabel } from './util.js';
import { currentFigure } from './analyze.js';
import { kindOf } from './fitting.js';
import { composeSvg, svgToPng, copyImage, renderImage } from './export.js';
import { autoPlace } from './placement.js';
import { placePanels } from './plot2d.js';

const SIZES = {
  slide: { w: 13.33, h: 7.5, label: 'Slide 16:9' },
  two: { w: 7.0, h: 2.8, label: 'Paper, two-column' },
  one: { w: 3.4, h: null, label: 'Paper, one-column' },
  custom: { w: null, h: null, label: 'Custom' },
};
const FONT_PT = { presentation: 14, paper: 8, dense: 9 };
let pageEl, pageInner;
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
  if (!quiet) toast(`Added to Figure composer (${S.figure.panels.length} panel${S.figure.panels.length > 1 ? 's' : ''}).`, 'ok');
  emit();
}

const thumbnail = (fig) => Plotly.toImage({ data: fig.data, layout: { ...fig.layout, width: 320, height: 210 } }, { format: 'png', width: 320, height: 210 });

// The panel's file as it is analysed now, or null when that file is not open.
function livePanel(p) {
  const f = S.files[p.path];
  if (!f || !f.data[p.det]) return null;
  const saved = f.detector; f.detector = p.det;
  try { return withOverlays(p.overlays ?? S.overlays.filter((q) => q !== p.path), () => currentFigure(f)) || null; } finally { f.detector = saved; }
}
// Everything that changes what a panel shows, for its own file and the files compared on it.
const signature = (p) => JSON.stringify([p.path, ...(p.overlays || [])].map((path) => {
  const f = S.files[path], fit = f?.fit?.[p.det];
  return f ? [f.mode, f.proc, f.style, f.layers, f.display, f.styleMode, f.errorMode, f.errorSource, f.map, f.pins, fit?.model, fit?.params?.map((q) => q.value)] : null;
}));

function setFrozen(p, frozen) {
  commitFigure(frozen ? 'freeze figure panel' : 'link figure panel');
  const live = frozen && livePanel(p);
  if (live) { p.snapshot = clone({ data: live.data, layout: live.layout }); p.sig = signature(p); }
  p.frozen = frozen;
  emit();
}

// Linked panels keep their thumbnail and saved copy up to date, so closing the file leaves the panel as last seen.
async function refreshLinked(panels) {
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

// One panel per open file, each with its own current fit/style (the primary is restored afterwards).
async function addOpenPlots() {
  const prev = S.primary;
  commitFigure('add figure panels');
  try {
    for (const path of Object.keys(S.files)) { S.primary = path; await addCurrentPlot({ quiet: true, overlays: path === prev ? S.overlays.filter((q) => q !== path) : [] }); }
    toast(`Added ${Object.keys(S.files).length} panels (${S.figure.panels.length} in the figure).`, 'ok');
  } finally { S.primary = prev; emit(); }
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
  return autoPlace(fig, w, hgt);
}

// Panels in one row start their axes at the same height: the one that needs the most room above sets it for the row.
function panelFigures(list, fontPx) {
  const figs = list.map((c) => panelFigure(c.p, fontPx, c.w, c.h));
  for (const y of new Set(list.map((c) => c.y))) {
    const row = list.map((c, i) => ({ c, fig: figs[i] })).filter(({ c, fig }) => c.y === y && fig.layout.meta?.auto);
    const top = Math.max(...row.map(({ fig }) => fig.layout.margin.t));
    for (const { c, fig } of row) if (fig.layout.margin.t < top) { fig.layout.meta.auto.marginTop = top; autoPlace(fig, c.w, c.h); }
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

function geometry() {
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
function within(text, lo, hi, fallback, name) {
  const v = num(text), used = v === null ? fallback : Math.min(hi, Math.max(lo, v));
  if (v !== used) toast(`${name} must be ${lo} to ${hi}; using ${used}.`);
  return used;
}
// Browsers refuse canvases above about 2.7e8 pixels (Chromium limit: 16384 × 16384).
const tooLarge = (g) => g.W * g.H * S.figure.dpi ** 2 > 16384 ** 2 || Math.max(g.W, g.H) * S.figure.dpi > 65535;

function cells(g) {
  const pad = 8;
  const cw = (g.Wpx - pad * (g.cols + 1)) / g.cols, ch = (g.Hpx - pad * (g.rows + 1)) / g.rows;
  const { at } = flow(g.spans, g.cols);
  return S.figure.panels.map((p, i) => ({ p, x: pad + at[i].col * (cw + pad), y: pad + at[i].row * (ch + pad), w: at[i].span * cw + (at[i].span - 1) * pad, h: ch }));
}

// Panel letters a..z, then aa, ab, ... (no limit on panel count).
const letters = (i) => (i < 26 ? String.fromCharCode(97 + i) : letters(Math.floor(i / 26) - 1) + String.fromCharCode(97 + (i % 26)));
const label = (i) => ({ a: letters(i), '(a)': `(${letters(i)})`, A: letters(i).toUpperCase(), off: '' })[S.figure.labels] || '';

export function renderFigure(root) {
  const F = S.figure;
  const g = geometry();
  const fontPx = Math.round(((F.base || FONT_PT[F.preset] || 9) * 96) / 72);
  pageInner?.querySelectorAll('.js-plotly-plot').forEach((el) => Plotly.purge(el));  // the page is rebuilt on every change
  const inner = pageInner = h('div', { style: `position:relative;width:${g.Wpx}px;height:${g.Hpx}px;background:#fff;transform-origin:top left` });
  pageEl = h('div', { class: 'figpage', style: 'position:relative;overflow:hidden' }, pageInner);
  const preview = h('main', { class: 'main', 'data-drop': 'figure', style: 'align-items:center;justify-content:center;background:var(--well)' },
    h('div', { class: 'mono dim', style: 'font-size:11.5px' }, `${(SIZES[F.size] || {}).label} · ${g.W} × ${g.H.toFixed(2)} in · ${F.dpi} dpi · ${F.font} ${F.base || FONT_PT[F.preset]} pt`),
    F.panels.length ? pageEl : h('div', { class: 'fig-empty' }, icon('figure', 34), h('b', {}, 'An empty page'),
      h('div', {}, 'Put several plots on one slide or paper figure, at their true size.'),
      h('div', { class: 'row', style: 'justify-content:center;margin-top:6px' }, active() ? h('button', { class: 'btn primary', onclick: addCurrentPlot }, 'Add the current plot') : h('button', { class: 'btn primary', onclick: () => { S.view = 'analyze'; emit(); } }, 'Open a file in Analyze'))),
    h('div', { class: 'note' }, F.panels.length ? 'What you see is what is exported: same layout, fonts and sizes. Panels follow their file\'s current fit and plot edits.' : 'Add panels with "Add the current plot", from the plot\'s right-click menu, or the Export tab.'));
  const list = h('div', { style: 'display:flex;flex-direction:column;gap:6px' });
  let dragIdx = null;
  const move = (from, to) => { if (from === null || from === to || to < 0 || to >= F.panels.length) return; commitFigure('reorder figure panels'); const [m] = F.panels.splice(from, 1); F.panels.splice(to, 0, m); dragIdx = null; emit(); };
  const toAnalyze = async (p) => { await openFile(p.path); S.view = 'analyze'; emit(); };
  // The list and the page show the same panels: pointing at one marks the other, and both can be dragged.
  const wire = (el, i) => {
    const both = () => [list.children[i], ...inner.querySelectorAll(`.fig-hit[data-i="${i}"]`)];
    el.addEventListener('mouseenter', () => both().forEach((x) => x?.classList.add('lit')));
    el.addEventListener('mouseleave', () => both().forEach((x) => x?.classList.remove('lit')));
    el.addEventListener('dragstart', (e) => { dragIdx = i; el.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-sf-series', String(i)); });
    el.addEventListener('dragend', () => { dragIdx = null; el.classList.remove('drag'); });
    el.addEventListener('dragover', (e) => { if (dragIdx === null) return; e.preventDefault(); if (dragIdx !== i) el.classList.add(dragIdx < i ? 'drop-after' : 'drop-before'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop-after', 'drop-before'));
    el.addEventListener('drop', (e) => { if (dragIdx === null) return; e.preventDefault(); e.stopPropagation(); el.classList.remove('drop-after', 'drop-before'); move(dragIdx, i); });
  };
  F.panels.forEach((p, i) => {
    const open = !!S.files[p.path], stale = open && p.frozen && p.sig && p.sig !== signature(p);
    const row = h('div', { class: 'prow', draggable: 'true' },
      h('span', { class: 'mono dim', style: 'min-width:10px' }, label(i) || i + 1),
      h('button', { class: 'thumb-btn', title: `Open in Analyze\n${p.path}`, 'aria-label': `Open panel ${i + 1} in Analyze`,
        onclick: () => toAnalyze(p) }, h('img', { class: 'thumb', 'data-panel': p.id, src: p.thumb, alt: '' })),
      h('div', { style: 'min-width:0;flex:1' }, h('div', { class: 'row', style: 'gap:2px;margin-bottom:3px' }, fileLabel(basename(p.path).replace(/\.mat$/i, ''), { style: 'font-size:12px;flex:1;min-width:0', title: p.path }),
      F.panels.length > 1 && F.size !== 'one' ? h('button', { class: `ibtn sm span ${p.span > 1 ? 'on' : ''}`, 'aria-label': `Width of panel ${i + 1}`,
        title: `${g.spans[i] > 1 ? `Spans ${g.spans[i]} columns` : 'One column wide'}${p.span ? '' : ' (automatic)'}. Click for ${g.spans[i] >= Math.max(2, g.cols) ? 'one column' : 'one more column'}.`,
        onclick: () => { commitFigure('panel width'); p.span = g.spans[i] >= Math.max(2, g.cols) ? 1 : g.spans[i] + 1; if (F.panels.every((q) => (q.span || 1) === 1)) F.panels.forEach((q) => { delete q.span; }); emit(); } }, `${g.spans[i]}×`) : null,
      h('button', { class: 'ibtn sm', title: 'Remove panel (Ctrl+Z brings it back)', 'aria-label': `Remove panel ${i + 1}`, onclick: () => { commitFigure('remove figure panel'); F.panels.splice(i, 1); emit(); } }, icon('trash', 14))),
        input(p.title, (v) => { commitFigure('panel title'); p.title = v; emit(); },
        { placeholder: 'Panel title (none)', title: `Title printed above panel ${i + 1}\n${basename(p.path)}`, 'aria-label': `Title of panel ${i + 1}`, style: 'height:26px' }),
        open ? h('button', { class: `link-btn ${stale ? 'warn' : ''}`, 'aria-pressed': String(!!p.frozen), onclick: () => setFrozen(p, !p.frozen),
          title: p.frozen ? 'Frozen: this panel keeps the plot as it was. Click to follow the file’s current fit and style again.' : 'Linked: this panel follows the file’s current fit and style. Click to freeze it as it is now.' },
        !p.frozen ? 'Linked · follows edits' : stale ? 'Frozen · analysis has changed since' : 'Frozen')
          : h('span', { class: 'dim', style: 'font-size:11px', title: 'The file is not open, so this panel shows its saved copy.' }, 'Saved copy · file closed')));
    wire(row, i);
    list.append(row);
  });
  const left = h('aside', { class: 'library side', 'data-drop': 'figure' }, h('div', { class: 'row' }, h('h2', { class: 'side-title' }, 'Panels'), h('span', { class: 'dim' }, F.panels.length || ''), h('span', { class: 'sp' }),
      F.panels.length ? h('button', { class: 'link-btn', onclick: () => { commitFigure('clear figure panels'); F.panels = []; emit(); } }, 'Clear all') : null), list,
    h('div', { class: 'note' }, F.panels.length > 1 ? 'Drag to reorder, here or on the page. Drop files from the Library to add them.' : 'Drop files from the Library here to add them.'),
    h('button', { class: 'btn block', disabled: !active(), onclick: addCurrentPlot }, 'Add the current plot'),
    Object.keys(S.files).length > 1 ? h('button', { class: 'btn block', onclick: addOpenPlots }, `Add all ${Object.keys(S.files).length} open plots`) : null);
  const set = (patch) => { commitFigure('figure layout'); Object.assign(F, patch); emit(); };
  const px = [g.W * F.dpi, g.H * F.dpi].map(Math.round), noImage = !F.panels.length || tooLarge(g);
  const right = h('aside', { class: 'inspector' }, h('div', { class: 'insp-body' },
    field('Size', seg([['slide', 'Slide 16:9'], ['two', 'Paper 2-col'], ['one', 'Paper 1-col'], ['custom', 'Custom']], F.size, (v) => set({ size: v, preset: v === 'slide' ? 'presentation' : 'paper', base: v === 'slide' ? 14 : 8 }))),
    F.size === 'custom' ? h('div', { class: 'g2' }, field('Width (in)', input(F.w, (v) => set({ w: within(v, 1, 60, 7, 'Width') }), { numeric: true })), field('Height (in)', input(F.h, (v) => set({ h: within(v, 1, 60, 4, 'Height') }), { numeric: true }))) : null,
    h('div', { class: 'g3' }, field('Columns', select([[0, 'Auto'], [1, '1'], [2, '2'], [3, '3'], [4, '4']], F.cols, (v) => set({ cols: Number(v) }))), field('DPI', input(F.dpi, (v) => set({ dpi: within(v, 72, 1200, 300, 'DPI') }), { numeric: true })),
      field('Base (pt)', input(F.base || FONT_PT[F.preset], (v) => set({ base: within(v, 4, 48, 9, 'Base size') }), { numeric: true, title: 'Axis-title text size; tick labels and legends scale with it' }))),
    h('div', { class: `note ${tooLarge(g) ? 'warn' : ''}` }, `PNG: ${px[0]} × ${px[1]} px${tooLarge(g) ? '. That is too large to draw; lower the DPI or the size, or save SVG.' : ''}`),
    field('Panel labels', seg([['a', 'a'], ['(a)', '(a)'], ['A', 'A'], ['off', 'Off']], F.labels, (v) => set({ labels: v }))),
    field('Font', select(['Arial', 'Helvetica', 'Times New Roman', 'Calibri'], F.font, (v) => set({ font: v }))),
    h('div', { class: 'card pad note' }, 'Every panel keeps its source file, detector, fit and processing; the exported JSON records them so the figure can be rebuilt.'),
    h('button', { class: 'btn primary block', disabled: noImage, onclick: () => exportFigure('copy') }, 'Copy figure', h('span', { class: 'kbd' }, 'PNG')),
    h('div', { class: 'row' }, h('button', { class: 'btn', style: 'flex:1;justify-content:center;padding:0 4px', disabled: !F.panels.length, onclick: () => exportFigure('svg') }, 'Save SVG'),
      h('button', { class: 'btn', style: 'flex:1;justify-content:center;padding:0 4px', disabled: noImage, onclick: () => exportFigure('png') }, 'Save PNG'),
      h('button', { class: 'btn', style: 'flex:1;justify-content:center;padding:0 4px', disabled: noImage, onclick: () => exportFigure('pdf') }, 'Save PDF'))));
  mount(root, left, preview, right);
  // fit the true-size page into the preview area
  const fit = () => {
    const avail = preview.getBoundingClientRect(), scale = Math.max(0.05, Math.min(1, (avail.width - 40) / g.Wpx, (avail.height - 80) / g.Hpx));
    pageEl.style.width = `${g.Wpx * scale}px`; pageEl.style.height = `${g.Hpx * scale}px`;
    inner.style.transform = `scale(${scale})`; inner.style.setProperty('--k', `${1 / scale}px`);
  };
  requestAnimationFrame(async () => {
    if (inner !== pageInner) return;  // a newer render has replaced this page
    fit();
    new ResizeObserver((_, seen) => (inner === pageInner && preview.isConnected ? fit() : seen.disconnect())).observe(preview);
    const list = cells(g), figs = panelFigures(list, fontPx);
    for (const [i, c] of list.entries()) {
      const div = h('div', { style: `position:absolute;left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px` });
      inner.append(div);
      const hit = h('div', { class: 'fig-hit', draggable: 'true', 'data-i': i, title: `${basename(c.p.path)}\nDrag onto another panel to reorder · double-click to open in Analyze`, ondblclick: () => toAnalyze(c.p),
        style: `left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px` });
      wire(hit, i); inner.append(hit);
      if (label(i)) inner.append(h('div', { style: `position:absolute;left:${c.x + 2}px;top:${c.y}px;font:bold ${Math.round(fontPx * 1.15)}px ${F.font};color:#111;z-index:2` }, label(i)));
      const fig = figs[i];
      Plotly.newPlot(div, fig.data, { ...fig.layout, width: c.w, height: c.h, uirevision: undefined }, { staticPlot: true }).then(() => import('./plot2d.js').then((m) => m.fitColorbars(div)));
    }
    refreshLinked(F.panels);
  });
}

export async function exportFigure(kind) {
  const F = S.figure;
  const g = geometry();
  if (kind !== 'svg' && tooLarge(g)) throw new Error('The figure is too large to draw as an image. Lower the DPI or the size, or save SVG.');
  const fontPx = Math.round(((F.base || FONT_PT[F.preset] || 9) * 96) / 72);
  const parts = [];
  const list = cells(g), figs = panelFigures(list, fontPx);
  for (const [i, c] of list.entries()) {
    const fig = figs[i];
    const svg = await renderImage(fig, { width_in: c.w / 96, height_in: c.h / 96, format: 'svg' });
    parts.push({ svg, x: c.x, y: c.y, w: c.w, h: c.h, label: label(i), labelSize: Math.round(fontPx * 1.15) });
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
