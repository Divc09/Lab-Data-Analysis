// The Figure page: several plots on one slide or paper figure, at true size. What stands on the page is what is saved.
import { S, emit, active, commitFigure, openFile, acquisitionTime } from './state.js';
import { h, basename, fmtDate, fmtTime } from './util.js';
import { btn, iconBtn, pick, list, line, cards, typed, note, care, row, more, actions, menuAt, pop } from './ui.js';
import { pageSide, sheet, nothing, showTool } from './pageframe.js';
import { big } from './resultcard.js';
import { runPicker } from './overlaypicker.js';
import { runName } from './names.js';
import { follow } from './dock.js';
import * as F from './figureset.js';
export { addCurrentPlot, exportFigure } from './figureset.js';

const fig = () => S.figure, hosts = new Map(); // plot on the page -> the element it is drawn in
let page = null, room = null, seen = null, scale = 1, chosen = null, dragged = null;
const nameOf = (p) => p.title || p.name || (S.ui.fileNames === 'file' ? basename(p.path).replace(/\.mat$/i, '') : runName(p.path, S.files[p.path]?.info || S.library.peeks[p.path] || {}));
const set = (patch) => { commitFigure('figure layout'); Object.assign(fig(), patch); emit(); };
const remove = (i) => { commitFigure('remove figure panel'); fig().panels.splice(i, 1); emit(); };
const toAnalyze = async (p) => { await openFile(p.path); S.view = 'analyze'; emit(); };
const choose = (id) => { chosen = chosen === id ? null : id; emit(); };
function move(from, to) {
  const list_ = fig().panels; if (from == null || from === to || to < 0 || to >= list_.length) return;
  commitFigure('reorder figure panels'); const [m] = list_.splice(from, 1); list_.splice(to, 0, m); dragged = null; emit();
}
function widen(i, span) { const all = fig().panels; commitFigure('panel width'); all[i].span = Math.max(1, span); if (all.every((q) => (q.span || 1) === 1)) all.forEach((q) => { delete q.span; }); emit(); }

export function renderFigure({ main, side, dock }) {
  const f = fig(), n = f.panels.length, g = F.geometry();
  dock.replaceChildren();
  if (!f.panels.some((p) => p.id === chosen)) chosen = null;
  for (const [id] of hosts) if (!f.panels.some((p) => p.id === id)) { const el = hosts.get(id); hosts.delete(id); Plotly.purge(el.firstChild); el.remove(); }
  if (!n) { page = null; main.replaceChildren(sheet({ title: 'Figure', body: empty(), drop: 'figure' })); side.replaceChildren(); return; }
  else {
    page ??= h('div', { class: 'f-page' }); room ??= h('div', { class: 'f-room', onclick: (e) => { if (e.target === e.currentTarget && chosen) choose(chosen); } });
    if (page.parentElement !== room) room.replaceChildren(page);
    main.replaceChildren(sheet({ title: `Figure, ${n} plot${n === 1 ? '' : 's'}`, about: `${g.W} × ${g.H.toFixed(2)} in · ${f.dpi} dpi · ${f.font} ${F.basePt()} pt`, cls: 'f-sheet', drop: 'figure',
      right: pick(Object.entries(F.SIZES).map(([k, s]) => [k, s.label, s.about]), f.size, resize, { label: 'Size' }), body: room,
      bar: [h('label', { class: 'c-say' }, 'Columns', pick([[0, 'auto'], 1, 2, 3, 4], f.cols, (v) => set({ cols: v }), { label: 'Columns' })), h('label', { class: 'c-say' }, 'Letters', pick([['a', 'a'], ['(a)', '(a)'], ['A', 'A'], ['off', 'none']], f.labels, (v) => set({ labels: v }), { label: 'Letters of the plots' })), h('span', { class: 'u-gap' }),
        btn('Add plots', () => showTool('figure', 'add'), { ic: 'plus' })] }));
    if (!seen) { seen = new ResizeObserver(() => fit()); seen.observe(room); }
  }
  pageSide(side, 'figure', [
    ['plots', 'Plots', 'figure', plotsTool, { hint: 'The plots on this page', badge: n, quiet: true }],
    ['add', 'Add', 'plus', () => addTool(), { hint: 'Put more plots on the page' }],
    ['page', 'Page', 'process', () => pageTool(), { hint: 'Size, columns, letters and font' }],
  ], { above: saveCard(g) });
  draw(g);
}
const resize = (v) => set({ size: v, preset: v === 'slide' ? 'presentation' : 'paper', base: v === 'slide' ? 14 : 8, ...(v === 'custom' ? { w: +F.geometry().W.toFixed(2), h: +F.geometry().H.toFixed(2) } : {}) });
function fit() {
  if (!page?.isConnected) return;
  const g = F.geometry(); scale = Math.max(0.05, Math.min(1.6, (room.clientWidth - 28) / g.Wpx, (room.clientHeight - 28) / g.Hpx));
  Object.assign(page.style, { width: `${g.Wpx}px`, height: `${g.Hpx}px`, transform: `translate(${(room.clientWidth - g.Wpx * scale) / 2}px, ${(room.clientHeight - g.Hpx * scale) / 2}px) scale(${scale})` });
  page.style.setProperty('--px', `${1 / scale}px`);
}

// ---------------------------------------------------------------- the page itself
function draw(g) {
  const cells = F.cells(g), px = F.fontPixels();
  requestAnimationFrame(async () => {
    if (!page?.isConnected) return;
    fit();
    const figs = F.panelFigures(cells, px), { fitColorbars } = await import('./plot2d.js');
    for (const [i, c] of cells.entries()) {
      let el = hosts.get(c.p.id); if (!el) { el = h('div', { class: 'f-plot comes' }, h('div')); hosts.set(c.p.id, el); }
      if (el.parentElement !== page) page.append(el);
      Object.assign(el.style, { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w}px`, height: `${c.h}px` });
      el.className = `f-plot ${el.classList.contains('comes') ? 'comes' : ''} ${c.p.id === chosen ? 'on' : ''}`; el.dataset.i = i;
      const text = F.label(i); el.querySelector('.f-letter')?.remove(); if (text) el.append(h('b', { class: 'f-letter', style: `font:bold ${Math.round(px * 1.15)}px ${fig().font}` }, text));
      el.querySelector('.f-over')?.remove(); el.append(over(c, i, g));
      Plotly.react(el.firstChild, figs[i].data, { ...figs[i].layout, width: c.w, height: c.h, uirevision: undefined }, { staticPlot: true }).then(() => fitColorbars(el.firstChild));
    }
    F.refreshLinked(fig().panels);
  });
}
// Over each plot: click chooses it, dragging moves it, the bar on its right edge makes it wider.
const over = (c, i, g) => h('div', { class: 'f-over', draggable: 'true',  onclick: () => choose(c.p.id), ondblclick: () => things(c.p, i)[0].run(), oncontextmenu: (e) => { e.preventDefault(); menuAt(e, 'f-menu', things(c.p, i)); }, ...drag(i) },
    g.cols > 1 ? h('i', { class: 'f-wide', title: 'Pull to make it wider or narrower', draggable: 'false', onclick: (e) => e.stopPropagation(), onpointerdown: (e) => pull(e, c, i, g) }) : null);
function pull(e, c, i, g) {
  const el = hosts.get(c.p.id), x0 = e.clientX, one = (g.Wpx - 8) / g.cols, col = Math.round((c.x - 8) / one); let span = g.spans[i];
  el.classList.add('pulled');
  follow(e, (q) => { const w = Math.max(one * .5, c.w + (q.clientX - x0) / scale); el.style.setProperty('--w', `${w}px`); span = Math.max(1, Math.min(g.cols - col, Math.round((w + 8) / one))); }, () => { el.classList.remove('pulled'); el.style.removeProperty('--w'); if (span !== g.spans[i]) widen(i, span); });
}
const drag = (i) => ({
  ondragstart: (e) => { dragged = i; e.currentTarget.classList.add('is-moved'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-sf-series', String(i)); }, ondragend: (e) => { dragged = null; e.currentTarget.classList.remove('is-moved'); },
  ondragover: (e) => { if (dragged === null) return; e.preventDefault(); if (dragged !== i) e.currentTarget.dataset.into = dragged < i ? 'after' : 'before'; }, ondragleave: (e) => { delete e.currentTarget.dataset.into; },
  ondrop: (e) => { if (dragged === null) return; e.preventDefault(); e.stopPropagation(); delete e.currentTarget.dataset.into; move(dragged, i); } });
const kept = (p) => p.kind === 'kept'; // a comparison: no single run to follow
const isOld = (p) => !kept(p) && !!S.files[p.path] && p.frozen && p.sig && p.sig !== F.signature(p);
const things = (p, i) => [kept(p) ? { label: 'Open Compare', run: () => { S.view = 'compare'; emit(); } } : { label: 'Open it in Analyze', run: () => toAnalyze(p) }, !kept(p) && { label: 'Keep it as it is now', on: !!p.frozen, disabled: !S.files[p.path], title: 'Later changes to the run no longer change this plot', run: () => F.setFrozen(p, !p.frozen) },
  { label: 'Copy of it', run: () => { commitFigure('copy figure panel'); fig().panels.splice(i + 1, 0, { ...p, id: Math.max(...fig().panels.map((q) => q.id)) + 1 }); emit(); } }, null,
  { label: 'Move forward', disabled: !i, run: () => move(i, i - 1) }, { label: 'Move back', disabled: i === fig().panels.length - 1, run: () => move(i, i + 1) }, null, { label: 'Take it off the page', risk: true, run: () => remove(i) }];

// ---------------------------------------------------------------- right side
function saveCard(g) {
  const f = fig(), big_ = F.tooLarge(g), [w, t] = [g.W * f.dpi, g.H * f.dpi].map(Math.round), save = (kind) => () => F.exportFigure(kind).catch((e) => import('./util.js').then((m) => m.toast(e.message, 'err')));
  return h('section', { class: 'rc', 'aria-label': 'Save the figure' }, big('As an image', `${w} × ${t}`, 'px', '', { right: [btn('Copy', save('copy'), { kind: 'main', disabled: big_, title: 'Copy the whole page as PNG (Ctrl+Shift+C)' })] }),
    big_ ? care('That is too large to draw. Lower the resolution or the size, or save SVG.') : null,
    row(btn('Save PNG', save('png'), { disabled: big_ }), btn('Save PDF', save('pdf'), { disabled: big_ }), btn('Save SVG', save('svg'), { title: 'Drawn as lines and text, for editing in Illustrator or Inkscape' })));
}
function plotsTool() {
  const f = fig(), g = F.geometry();
  return [h('div', { class: 'c-runs' }, f.panels.map((p, i) => plotLine(p, i, g))),
    note(f.panels.length > 1 ? 'Drag to change the order, here or on the page; double-click one there to open it. A plot follows its run: change the fit or the look in Analyze and it changes here.' : 'The plot follows its run: change the fit or the look in Analyze and it changes here.'),
    row(btn('Add plots', () => showTool('figure', 'add'), { kind: 'line', ic: 'plus' }), btn('Empty the page', () => { commitFigure('clear figure panels'); f.panels = []; emit(); }, { kind: 'risk' }))];
}
const started = (p) => { const t = acquisitionTime(S.files[p.path].info, p.path); return Number.isFinite(t) ? `${fmtDate(t / 1000)}, ${fmtTime(t / 1000)}` : 'follows its run'; };
function plotLine(p, i, g) {
  const open = p.id === chosen, live = !!S.files[p.path], old = isOld(p), state = kept(p) ? 'from Compare, kept as it was' : !live ? 'the run is closed, kept as it was' : !p.frozen ? started(p) : old ? 'kept; the run has changed since' : 'kept as it was';
  const edge = (on) => () => hosts.get(p.id)?.classList.toggle('lit', on);
  return h('div', { class: `f-line ${open ? 'open' : ''}`, onmouseenter: edge(true), onmouseleave: edge(false) },
    h('div', { class: 'c-run', draggable: 'true', ...drag(i) }, h('button', { type: 'button', class: 'c-text f-pick', 'aria-expanded': String(open), title: p.path, onclick: () => choose(p.id) }, h('img', { 'data-panel': p.id, src: p.thumb, alt: '' }), h('span', {}, h('b', {}, F.label(i) ? h('i', { class: 'f-abc' }, F.label(i)) : null, nameOf(p)), h('small', { class: old ? 'warn' : '' }, state))),
      iconBtn('dots', `More for ${nameOf(p)}`, (e) => pop(e.currentTarget, `f:${p.id}`, () => actions(things(p, i)), { end: true }), { size: 15 })),
    open ? h('div', { class: 'e-set' }, line('Title', typed(p.title, (v) => { commitFigure('panel title'); p.title = v; emit(); }, { placeholder: 'none', width: 190, 'aria-label': 'Title above the plot' })),
      g.cols > 1 ? line('Width', pick(Array.from({ length: g.cols }, (_q, k) => [k + 1, k ? `${k + 1} columns` : '1 column']), g.spans[i], (v) => widen(i, v)), { title: p.span ? '' : 'Chosen by itself so that the page has no hole' }) : null,
      live && !kept(p) ? line('Changes', pick([[false, 'follow the run'], [true, 'keep as it is']], !!p.frozen, (v) => F.setFrozen(p, v))) : null,
      old ? row(btn('Take the newest', () => F.setFrozen(p, false), { kind: 'line' })) : null) : null);
}
// Any run that is on the disk: open ones come with the look they have now.
function addTool() {
  const f = active(), ref = { path: f?.path || `${S.library.folder || ''}\\`, info: { dim: 'line', type: '' } }, on = (p) => fig().panels.some((q) => q.path === p), rest = Object.keys(S.files).filter((p) => !on(p));
  const compared = S.overlays.length || S.compare.set.length > 1, from = (what) => () => import('./compare.js').then((m) => m.toFigure(what));
  return [row(f ? btn('The plot open in Analyze', () => F.addCurrentPlot(), { kind: 'main', title: basename(f.path) }) : null, compared ? btn('The comparison', from('runs'), { kind: 'line', title: 'The runs of the Compare page in one plot' }) : null, compared ? btn('Its trend', from('trend'), { kind: 'line', title: 'The value plotted on the Compare page' }) : null, rest.length > 1 ? btn(`All ${rest.length} open runs`, () => F.addPlots(rest), { kind: 'line' }) : null),
    ...runPicker(ref, () => emit(), { has: on, maps: true, add: F.addPlots, remove: (p) => { const i = fig().panels.findIndex((q) => q.path === p); if (i >= 0) remove(i); } })];
}
function pageTool() {
  const f = fig(), sheetPic = (w, t) => { const k = 34 / Math.max(w, t * 1.5); return h('span', { class: 'f-size' }, h('i', { style: `width:${w * k}px;height:${t * k}px` })); };
  return [cards(Object.entries(F.SIZES).map(([k, s]) => [k, s.label, sheetPic(k === 'custom' ? f.w || 7 : s.w, k === 'custom' ? f.h || 4 : s.h || 2.6), k === 'custom' ? `${f.w} × ${f.h} in` : s.about]), f.size, resize, { label: 'Size' }),
    f.size === 'custom' ? line('Width and height', h('span', { class: 'u-row nowrap' }, typed(f.w, (v) => set({ w: F.within(v, 1, 60, 7, 'Width') }), { numeric: true, unit: 'in', width: 76, 'aria-label': 'Width' }), typed(f.h, (v) => set({ h: F.within(v, 1, 60, 4, 'Height') }), { numeric: true, unit: 'in', width: 76, 'aria-label': 'Height' }))) : null,
    line('Columns', pick([[0, 'auto'], 1, 2, 3, 4], f.cols, (v) => set({ cols: v }))), line('Letters', pick([['a', 'a'], ['(a)', '(a)'], ['A', 'A'], ['off', 'none']], f.labels, (v) => set({ labels: v }))),
    line('Font', list(['Arial', 'Helvetica', 'Times New Roman', 'Calibri'], f.font, (v) => set({ font: v }), { label: 'Font' })),
    line('Text size', typed(F.basePt(), (v) => set({ base: F.within(v, 4, 48, 9, 'Text size') }), { numeric: true, unit: 'pt', width: 76 }), { title: 'Of the axis titles; numbers and legends go with it' }),
    line('Resolution', typed(f.dpi, (v) => set({ dpi: F.within(v, 72, 1200, 300, 'Resolution') }), { numeric: true, unit: 'dpi', width: 86 }), { title: 'Of PNG and PDF' }),
    more('f-more', 'What is saved with it', note('Beside the figure goes a .figure.json with every run, detector, fit and setting in it. Open that file to get this page back.'))];
}
const empty = () => nothing('Several plots on one page', 'A slide or a paper figure at its true size. What you see is what is saved.', ...addTool());
