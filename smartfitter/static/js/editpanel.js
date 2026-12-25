// The plot editor: a list of everything on the plot. Each entry opens to its own settings; one at a time.
import { call } from './api.js';
import { S, emit, commit, undo, currentResult, DEFAULT_LAYER_KEYS } from './state.js';
import { h, num, toast, clone, typeName } from './util.js';
import { btn, iconBtn, line, switchLine, pick, list, typed, note, row, gap, part, more, toggle, colour, pop, menuAt, actions } from './ui.js';
import { PALETTE_OPTIONS, paletteColors, baseStyle, resultLines, seriesStyle } from './plotstyle.js';
import { currentFigure, plotDiv } from './analyze.js';
import { motionOff, setUi } from './layout.js';
import { kindOf } from './fitting.js';
import { errorLines, presetCards } from './tool_look.js';
import { filePresentation, comparisonFiles, seriesDetector, defaultLegendKeys, updateAllPresentations } from './seriescontrol.js';
import { unitOptions, xDisplay, displayValue } from './unitdisplay.js';
import { setViewBound } from './plot2d.js';
import { applyStyle, parseTickTable, portableStyle, seriesList, updSeries } from './ploteditor.js';

const DASHES = [['solid', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted'], ['dashdot', 'Dash-dot'], ['longdash', 'Long dashes']], MARKS = [['circle', 'Circle'], ['square', 'Square'], ['diamond', 'Diamond'], ['triangle-up', 'Triangle'], ['cross', 'Plus'], ['x', 'Cross']];
const CORNERS = [['ul', 'upper left'], ['ur', 'upper right'], ['ll', 'lower left'], ['lr', 'lower right']];
const number = (value, run, o = {}) => typed(value ?? '', (v) => run(num(v)), { numeric: true, width: 84, ...o });
const words = (value, run, o = {}) => typed(value ?? '', run, { width: 190, ...o });

// ---- small drawings: what each thing on a plot looks like
const svg = (body, w = 26, H = 18) => h('span', { class: 'e-pic', html: `<svg viewBox="0 0 26 18" width="${w}" height="${H}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>` });
const PIC = {
  text: '<path d="M8 4h10M13 4v10"/>', arrow: '<path d="M20 4 7 14M7 8.500V14h5.500"/>', vline: '<path d="M13 2v14" stroke-dasharray="3 2.500"/>', hline: '<path d="M3 9h20" stroke-dasharray="3 2.500"/>',
  region: '<path d="M9 2v14M17 2v14"/><path d="M9 2h8v14H9z" fill="currentColor" opacity=".22" stroke="none"/>', hregion: '<path d="M3 6h20M3 12h20"/><path d="M3 6h20v6H3z" fill="currentColor" opacity=".22" stroke="none"/>',
  value: '<path d="M4 14c4-9 7-11 9-11s5 2 9 11"/><path d="M13 3v13" stroke-dasharray="2.500 2"/>', inset: '<rect x="3" y="2" width="20" height="14" rx="2"/><rect x="13" y="4.500" width="7.500" height="5.500" rx="1"/>',
  x: '<path d="M3 13h20M7 13v2.500M13 13v2.500M19 13v2.500"/>', y: '<path d="M10 2v14M10 4H7.500M10 9H7.500M10 14H7.500"/>', yr: '<path d="M16 2v14M16 4h2.500M16 9h2.500M16 14h2.500"/>', title: '<path d="M5 5h16M9 10h8" /><path d="M3 16h20" opacity=".35"/>',
  legend: '<rect x="3" y="2.500" width="20" height="13" rx="2"/><path d="M6.500 6.500h4M14 6.500h5.500M6.500 11.500h4M14 11.500h5.500"/>', results: '<rect x="3" y="2.500" width="20" height="13" rx="2"/><path d="M7 7h12M7 11h8"/>', gap: '<path d="M2 13h8M16 13h8M9 15.500l2-5M15 15.500l2-5"/>',
  bar: '<rect x="10" y="2" width="6" height="14" rx="1.500"/><path d="M16 5h3M16 13h3"/>', scale: '<path d="M5 9h16M5 6.500v5M21 6.500v5"/>', page: '<path d="M5 14 10 4l5 10M6.800 11h6.400M17 14l2.500-6L22 14"/>',
};
const KIND = { data: 'Data', fit: 'Fit', band: 'Error band', conf: 'Band of the fit', smooth: 'Smoothed', envelope: 'Envelope', iter: 'Iterations', iterFits: 'Curves of the iterations', meanSd: 'Mean ± SD', picked: 'Picked peaks', ov: 'Points', ovfit: 'Curve', ovband: 'Error band', oviter: 'Iterations' };

// ---- rows
// { id, name, sub, mark (left), on/flip (shown or not), build (its settings), menu }
function entry(f, e, drag) {
  const open = S.editor.tab === e.id && !!e.build, fill = () => h('div', { class: 'e-set' }, [e.build()].flat(Infinity).filter(Boolean));
  const box = h('div', { class: `e-row ${open ? 'open' : ''} ${e.on === false ? 'is-off' : ''}`, 'data-entry': e.id, ...(drag || {}) }, h('div', { class: 'e-head' },
    h('button', { type: 'button', class: 'e-name', 'aria-expanded': e.build ? String(open) : null, disabled: !e.build, onclick: () => unfold(box, e, fill) }, e.mark, h('span', {}, h('b', {}, e.name), e.sub ? h('small', {}, e.sub) : null)),
    e.gone ? iconBtn('trash', `Remove ${e.name}`, e.gone, { size: 14 }) : null, e.flip ? toggle(e.on, e.flip, { label: `Show ${e.name}` }) : null),
  h('div', { class: 'u-fold' }, h('div', {}, open ? fill() : null)));
  return box;
}
function unfold(box, e, fill) {
  const on = !box.classList.contains('open'), list = box.closest('.e-list')?.parentElement || box.parentElement;
  list.querySelectorAll('.e-row.open').forEach((r) => { r.classList.remove('open'); r.querySelector('.e-name').setAttribute('aria-expanded', 'false'); });
  S.editor.tab = on ? e.id : '';
  if (!on) return;
  box.querySelector('.u-fold > div').replaceChildren(fill()); box.offsetWidth;
  box.classList.add('open'); box.querySelector('.e-name').setAttribute('aria-expanded', 'true');
  setTimeout(() => box.scrollIntoView({ block: 'nearest', behavior: motionOff() ? 'auto' : 'smooth' }), 260);
}
export const editorEntries = (f) => [...(kindOf(f) === '2d' ? [] : [['legend', 'Legend'], ...(kindOf(f) === '1d' ? [['results', 'Results']] : [])]), ['x', kindOf(f) === '2d' ? 'Horizontal axis' : 'X axis'], ['y', kindOf(f) === '2d' ? 'Vertical axis' : 'Y axis'], ['title', 'Title'], ['page', 'Whole plot']];

export function editorPanel(f) {
  const map = kindOf(f) === '2d', one = kindOf(f) === '1d', group = (title, entries, drag) => (entries.length ? h('section', { class: 'e-list', 'aria-label': title }, h('h4', {}, title), entries.map((e, i) => entry(f, e, drag?.(e, i)))) : null);
  const add = [['text', 'Text'], ['arrow', 'Arrow'], ['vline', 'Vertical line'], ['hline', 'Horizontal'], ['region', 'x range'], ['hregion', 'y range'], ...(map ? [] : [['value', 'Fitted value']]), ...(one ? [['inset', 'Inset']] : [])];
  return [h('header', {}, h('h2', {}, 'Edit the plot'), gap(), iconBtn('undo', 'Undo (Ctrl+Z)', () => undo(), { size: 15, cls: 'stays' }), btn('Done', () => { S.editor.open = false; emit(); }, { kind: 'main', title: 'Esc' })),
    h('div', { class: 't-scroll' }, h('div', { class: 't-body', 'data-tool': 'editor' },
      h('div', { class: 'e-add', role: 'group', 'aria-label': 'Add to the plot' }, add.map(([k, l]) => h('button', { type: 'button', onclick: (e) => addMark(f, k, e) }, svg(PIC[k]), l))),
      group('Added', marks(f)), map ? null : group('Curves', curves(f), (e, i) => (e.key ? reorderable(f, e.key, i) : null)),
      group(map ? 'Around the map' : 'Around it', [title(f), ...axes(f), ...(map ? [colourBar(f), scaleBar(f)] : [legend(f), ...(one ? [results(f)] : []), ...(one ? [inset(f), axisGap(f)] : [])])]),
      group('Everything', [page(f)]), h('div', { class: 'u-row' }, lookMenu(f)), note('Double-click a name on the plot to change its words in place; drag the legend, the results and what you added.')))];
}

// ---- curves
function curves(f) {
  const main = comparisonFiles(f).length > 1;
  return seriesList(f).map((s) => { const o = f.style.series?.[s.key] || {}, kind = KIND[s.key.split(':')[0]] || 'Curve', name = o.name ?? s.name, path = s.key.includes(':') ? s.key.slice(s.key.indexOf(':') + 1) : f.path, run = S.files[path];
    return { id: `series:${s.key}`, key: s.key, name: main && run ? `${kind}, ${filePresentation(f, run).label}` : kind, sub: name && name !== kind && !main ? name : '', mark: h('i', { class: 'e-dot', style: `--series:${o.color || s.color}` }), on: o.visible !== false, flip: (v) => updSeries(f, s.key, { visible: v }), build: () => seriesSettings(f, s.key) }; });
}
function reorderable(f, key) {
  const TYPE = 'application/x-sf-curve', all = seriesList(f).map((s) => s.key), put = (order) => { commit('order of the curves'); f.style.seriesOrder = order; emit(); };
  return { draggable: 'true', title: 'Drag to draw it further back or in front (Alt+Up, Alt+Down)', ondragstart: (e) => { if (e.target.closest?.('.e-set')) { e.preventDefault(); return; } e.dataTransfer.setData(TYPE, key); e.dataTransfer.effectAllowed = 'move'; },
    ondragover: (e) => { if (!e.dataTransfer.types.includes(TYPE)) return; e.preventDefault(); e.currentTarget.classList.add('into'); }, ondragleave: (e) => e.currentTarget.classList.remove('into'),
    ondrop: (e) => { const from = e.dataTransfer.getData(TYPE); e.currentTarget.classList.remove('into'); if (!from || from === key) return; e.preventDefault(); const rest = all.filter((k) => k !== from); rest.splice(rest.indexOf(key), 0, from); put(rest); },
    onkeydown: (e) => { if (!e.altKey || !/^Arrow(Up|Down)$/.test(e.key) || e.target.closest('.e-set')) return; e.preventDefault(); e.stopPropagation(); const i = all.indexOf(key), j = i + (e.key === 'ArrowUp' ? -1 : 1); if (j < 0 || j >= all.length) return; [all[i], all[j]] = [all[j], all[i]]; put(all); } };
}
export function seriesSettings(f, key, after = () => {}) {
  const def = seriesList(f).find((s) => s.key === key) || { name: key, color: '#1F5FBF' }, st = baseStyle(f.style), s = { ...seriesStyle(st, key, { name: def.name, color: def.color }), ...(f.style.series?.[key] || {}) };
  const set = (patch) => { updSeries(f, key, patch); after(); }, mode = String(s.mode || def.type || 'lines+markers'), points = mode.includes('markers'), drawn = mode.includes('lines') || !points, plain = /^(band|conf|ovband|meanSd)/.test(key), own = typeof s.color === 'string' ? s.color : ''; // coloured point by point: none is marked
  return [
    line('Name', words(s.name, (name) => set({ name }), { 'aria-label': 'Name in the legend' })),
    h('div', { class: 'e-swatches', role: 'group', 'aria-label': 'Colour' }, paletteColors(st.palette).slice(0, 8).map((c) => h('button', { type: 'button', class: own.toLowerCase() === c.toLowerCase() ? 'on' : '', style: `--series:${c}`, 'aria-label': c, onclick: () => set({ color: c }) })), colour(own, (color) => set({ color }), { label: 'Any colour', text: false })),
    plain ? null : line('Drawn as', pick([['lines+markers', 'Both'], ['markers', 'Points'], ['lines', 'Line']], points && drawn ? 'lines+markers' : points ? 'markers' : 'lines', (v) => set({ mode: v }))),
    !plain && drawn ? line('Line', row(list(DASHES, s.dash, (dash) => set({ dash }), { label: 'Line' }), number(s.width, (v) => set({ width: v ?? 1.5 }), { unit: 'px', width: 66, 'aria-label': 'Line width' }))) : null,
    !plain && points ? line('Marker', row(list(MARKS, s.marker, (marker) => set({ marker }), { label: 'Marker' }), number(s.size, (v) => set({ size: v ?? 6 }), { unit: 'px', width: 66, 'aria-label': 'Marker size' }))) : null,
    line('Opacity', number(Math.round(100 * s.opacity), (v) => set({ opacity: Math.min(1, Math.max(0.05, (v ?? 100) / 100)) }), { unit: '%', width: 72 })),
    switchLine('In the legend', s.legend !== false, (legend_) => set({ legend: legend_ })), key === 'band' || key === 'data' ? errorLines(f) : null,
    f.style.series?.[key] ? row(gap(), btn('As before', () => { commit('reset series'); delete f.style.series[key]; emit(); after(); }, { title: 'Takes back every change to this curve' })) : null,
  ];
}
// The same settings beside the pointer, for a click on the legend. With the editor open its row opens instead.
export function openSeriesEditor(f, key, x, y) {
  if (S.editor.open) { S.editor.tab = `series:${key}`; emit('insp'); return; }
  pop({ left: x, right: x, top: y, bottom: y }, `series:${key}`, (draw) => [h('div', { class: 'u-head' }, h('b', {}, KIND[key.split(':')[0]] || 'Curve'), gap(), btn('Whole editor', () => { S.editor.open = true; S.editor.tab = `series:${key}`; setUi({ showTools: true, panelOpen: true }); })), ...seriesSettings(f, key, draw)].flat(Infinity).filter(Boolean), { cls: 'e-pop' });
}

// ---- title and axes
const title = (f) => ({ id: 'title', name: 'Title', sub: f.style.title || 'none', mark: svg(PIC.title), build: () => [line('Text', words(f.style.title || '', (v) => { commit('title'); f.style.title = v; emit(); }, { placeholder: 'none' }))] });
function axes(f) {
  const map = kindOf(f) === '2d', right = Object.entries(f.style.comparison || {}).some(([p, c]) => c?.axis === 'right' && S.overlays.includes(p)), a = (id, name, pic) => ({ id, name, sub: [f.style[id]?.title, f.style[id]?.log ? 'log' : ''].filter(Boolean).join(', '), mark: svg(PIC[pic]), build: () => axisSettings(f, id, map) });
  return [a('x', map ? 'Horizontal axis' : 'X axis', 'x'), a('y', map ? 'Vertical axis' : 'Y axis', 'y'), ...(!map && (f.layers.sigref || f.compareDetectors) ? [a('y2', 'Counts axis', 'yr')] : []), ...(right ? [a('yRight', 'Right axis', 'yr')] : [])];
}
function axisSettings(f, ax, map) {
  const a = f.style[ax] || {}, view = map && f.map.bounds?.[ax], name = { x: 'x', y: 'y', y2: 'counts', yRight: 'right' }[ax];
  const set = (patch) => { commit('axis'); f.style[ax] = { ...(f.style[ax] || {}), ...patch }; if ('min' in patch || 'max' in patch) { if (ax === 'x') f.xrange = null; if (ax === 'y') f.yrange = null; } emit(); };
  const end = (i) => number(map ? view?.[i] : a[i ? 'max' : 'min'], (v) => { if (!map) { set({ [i ? 'max' : 'min']: v }); return; } commit('map view'); if (setViewBound(f, ax, i, v)) emit(); else { toast('The first value must be below the second.', 'err'); emit('insp'); } }, { placeholder: 'auto', 'aria-label': `${name} axis ${i ? 'to' : 'from'}` });
  const own = h('textarea', { class: 'u-area mono', rows: 3, 'aria-label': 'Own ticks', placeholder: '0, zero\n1.5, label' }, (a.ticks || []).map((t) => `${t.value}, ${t.text}`).join('\n'));
  own.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); }); own.addEventListener('change', () => { try { set({ ticks: parseTickTable(own.value) }); } catch (e) { toast(e.message, 'err'); } });
  return [
    line('Title', words(a.title ?? '', (v) => set({ title: v === '' ? null : v }), { placeholder: 'automatic' })),
    ax === 'x' && kindOf(f) === '1d' ? line('Unit', list(unitOptions(f.info.x_unit), f.display.xunit || 'auto', (xunit) => { commit('x display units'); f.display.xunit = xunit; emit(); }, { label: 'Unit of the x axis' })) : null,
    row(h('span', { class: 'u-label' }, 'From'), gap(), end(0), h('span', { class: 't-to' }, 'to'), end(1)), map ? null : line('Scale', pick([[false, 'Even'], [true, 'Log']], !!a.log, (log) => set({ log }))),
    line('Numbers as', list([['auto', 'automatic'], ['fixed1', '0.0'], ['fixed2', '0.00'], ['fixed3', '0.000'], ['sci', '1.0 × 10³'], ['eng', '1k, 1M'], ['percent', 'percent']], a.format || 'auto', (format) => set({ format }), { label: 'Numbers as' })),
    line('A number every', number(a.dtick, (v) => set({ dtick: v }), { placeholder: 'auto' }), { title: a.log ? 'On a log axis in powers of ten' : 'In the unit shown on the axis' }), line('Starting at', number(a.tick0, (v) => set({ tick0: v }), { placeholder: 'auto' })), line('Small ticks between', number(a.minor, (v) => set({ minor: v }), { placeholder: 'none' })),
    more(`ticks-${ax}`, 'Own ticks', note('One position and its words per row, in the unit of the axis. Empty: automatic.'), own, a.ticks?.length ? row(btn('Automatic again', () => set({ ticks: [] }), { kind: 'line' })) : null),
  ];
}

// ---- legend and results
// Text, background and border of a box on the plot.
const boxLook = (c, set) => [line('Text size', row(number(c.size, (size) => set({ size }), { unit: 'px', width: 72, placeholder: 'auto', 'aria-label': 'Text size' }), colour(c.color || '#1D2330', (color) => set({ color }), { label: 'Text colour', text: false }))),
  line('Background', colour(c.bg || 'rgba(255,255,255,0.92)', (bg) => set({ bg }), { label: 'Background' })), switchLine('Frame', c.frame !== false, (frame) => set({ frame })), c.frame === false ? null : line('Its colour', colour(c.edge || '#D9DDE4', (edge) => set({ edge }), { label: 'Colour of the frame' }))];
function legend(f) {
  const L = baseStyle(f.style).legend, own = L.x != null, set = (patch) => { commit('legend'); f.style.legend = { ...(f.style.legend || {}), ...patch }; emit(); };
  return { id: 'legend', name: 'Legend', sub: !f.layers.legend ? 'hidden' : own ? 'where you put it' : '', mark: svg(PIC.legend), on: !!f.layers.legend, flip: (v) => { commit('legend'); f.layers.legend = v; emit(); }, build: () => [
    line('Place', list([['auto', 'where there is room'], ...CORNERS, ['outside', 'beside the plot'], ['below', 'below the plot'], ...(own ? [['own', 'where you put it']] : [])], own ? 'own' : L.pos || 'auto', (v) => v !== 'own' && set({ pos: v, x: null, y: null }), { label: 'Place of the legend' })),
    line('Heading', words(L.title || '', (t) => set({ title: t }), { placeholder: 'none' })), line('Columns', number(L.cols || 1, (v) => set({ cols: Math.max(1, v || 1) }), { width: 56 })), allEntries(f),
    more('legend-box', 'Box', boxLook(L, set), line('Thickness of the frame', number(L.borderwidth ?? 1, (v) => set({ borderwidth: Math.max(0, v ?? 1) }), { unit: 'px', width: 72 })),
      row(h('span', { class: 'u-label' }, 'Exactly at'), gap(), number(L.x, (x) => set({ x, y: L.y ?? 0.99 }), { placeholder: 'x', width: 64, 'aria-label': 'Legend x, 0 to 1' }), number(L.y, (y) => set({ x: L.x ?? 0.01, y }), { placeholder: 'y', width: 64, 'aria-label': 'Legend y, 0 to 1' })), note('From 0 to 1 across the plot. Dragging the legend sets it too.')),
    note('Alt-click an entry on the plot for that curve alone.')] };
}
// What the entries of all runs say. One run alone is set in Compare.
function allEntries(f) {
  const files = comparisonFiles(f), cfgs = files.map((o) => filePresentation(f, o)), first = cfgs[0], all = (patchFor, label) => updateAllPresentations(f, patchFor, label), same = (k) => cfgs.every((c) => c[k] === first[k]);
  const lines = files.map((o) => resultLines(currentResult(o, seriesDetector(f, o)), o.info)), chosen = files.map((o, i) => cfgs[i].params ?? defaultLegendKeys(lines[i], o)), params = [...new Map(lines.flat().map((l) => [l.key, l.label])).entries()], shown = cfgs.every((c) => c.result);
  const units = [...new Map(lines.flat().flatMap((l) => unitOptions(l.unit)).filter(([u]) => u !== 'auto' && u !== 'native').map((v) => [v[0], v])).values()];
  return part(null, switchLine('Fitted values', shown, (result) => all(() => ({ result }), 'values in the legend'), { hint: files.length > 1 ? 'for every run' : '' }),
    shown ? [params.length ? h('div', { class: 't-tags', role: 'group', 'aria-label': 'Values in the legend' }, params.map(([key, label]) => { const on = files.every((o, i) => !lines[i].some((l) => l.key === key) || chosen[i].includes(key));
      return h('button', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), onclick: () => all((o) => { const i = files.indexOf(o); return { params: on ? chosen[i].filter((k) => k !== key) : [...new Set([...chosen[i], key])] }; }, 'values in the legend') }, label); })) : note('Fit first to choose the values shown.'),
    line('Unit', list([['auto', 'fitting size'], ['native', 'as recorded'], ...units], same('units') ? first.units : 'auto', (u) => all(() => ({ units: u }), 'units in the legend'), { label: 'Unit' })), line('Digits of the error', number(same('precision') ? first.precision : '', (v) => all(() => ({ precision: Math.max(1, Math.min(8, v || 2)) }), 'digits in the legend'), { width: 72, placeholder: 'mixed' }))] : null,
    more('legend-words', 'Words', line('Text', words(same('template') && first.template ? first.template : '{label}{results}', (template) => all(() => ({ template }), 'words in the legend'), { width: 170, title: 'Words in braces are filled in: {label}, {results}, {model}, {detector}' })), files.length > 1 ? line('Fitted curves', list(DASHES, same('fitDash') ? first.fitDash : 'solid', (fitDash) => all(() => ({ fitDash }), 'fitted curves'), { label: 'Fitted curves' })) : null,
      row(btn('Forget typed names', () => all(() => ({}), 'names in the legend'), { title: 'Names typed on the plot; the entries follow the text above again' }), btn('Usual words', () => all(() => ({ params: undefined, precision: undefined, units: undefined, template: undefined, result: undefined }), 'usual legend')))));
}
function results(f) {
  const st = baseStyle(f.style), cfg = st.results, fit = f.fit[f.detector], set = (patch, label = 'results on the plot') => { commit(label); f.style.results = { ...(f.style.results || {}), ...patch }; emit(); };
  const rowSet = (key, patch) => set({ lines: { ...(cfg.lines || {}), [key]: { ...(cfg.lines?.[key] || {}), ...patch } } }), all = [...(fit ? resultLines(fit, f.info) : []), ...(cfg.static || []).map((l) => ({ ...l, static: true }))], order = cfg.order || [], place = new Map(all.map((l, i) => [l.key, order.includes(l.key) ? order.indexOf(l.key) : order.length + i]));
  all.sort((a, b) => place.get(a.key) - place.get(b.key));
  const hidden = comparisonFiles(f).length > 1 && (cfg.whenComparing || 'hide') === 'hide', keys = all.map((l) => l.key), swap = (i, j) => { const k = [...keys]; [k[i], k[j]] = [k[j], k[i]]; set({ order: k }); };
  const settings = (l, i) => { const o = cfg.lines?.[l.key] || {}; return more(`result-${l.key}`, h('span', { class: (o.plot ?? !l.defaultOff) ? '' : 'faint' }, o.label ?? l.label), switchLine('Shown', o.plot ?? !l.defaultOff, (plot) => rowSet(l.key, { plot })), line('Name', words(o.label ?? l.label, (label) => rowSet(l.key, { label }), { width: 150 })),
    l.static ? line('Text', words(o.text ?? l.text, (text) => rowSet(l.key, { text }), { width: 150 })) : [line('Unit', list(unitOptions(l.unit), o.units || 'auto', (units) => rowSet(l.key, { units }), { label: 'Unit' })), line('Digits of the error', number(o.precision || 2, (v) => rowSet(l.key, { precision: Math.max(1, Math.min(8, v || 2)) }), { width: 56 })),
      line('Shown as', list([['pm', 'value ± error'], ['sig4', 'four digits'], ['value', 'value only']], o.format || cfg.format || 'pm', (format) => rowSet(l.key, { format }), { label: 'Shown as' })), line('Text', words(o.template || '{label} = {value} {unit}', (template) => rowSet(l.key, { template }), { width: 170, title: 'Words in braces are filled in: {label}, {value}, {unit}' }))],
    row(btn('Up', () => swap(i, i - 1), { disabled: !i }), btn('Down', () => swap(i, i + 1), { disabled: i === all.length - 1 }), gap(), l.static ? btn('Remove', () => set({ static: cfg.static.filter((r) => r.key !== l.key) }), { kind: 'risk' }) : null)); };
  return { id: 'results', name: 'Results', sub: f.layers.results && hidden ? 'hidden while comparing' : '', mark: svg(PIC.results), on: !!f.layers.results, flip: (v) => { commit('results on the plot'); f.layers.results = v; emit(); }, build: () => [
    line('Place', list([['auto', 'where there is room'], ...CORNERS, ...(cfg.x != null ? [['own', 'where you put it']] : [])], cfg.x != null ? 'own' : cfg.pos, (pos) => pos !== 'own' && set({ pos, x: null, y: null }), { label: 'Place of the results' })), line('Values as', pick([['pm', 'With errors'], ['sig4', 'Four digits']], cfg.format, (format) => set({ format }))),
    switchLine('Also while comparing', (cfg.whenComparing || 'hide') === 'show', (v) => set({ whenComparing: v ? 'show' : 'hide' }), { title: 'Compared runs can list their values in the legend instead' }),
    part('Its lines', all.length ? h('div', { class: 'e-lines' }, all.map(settings)) : note('Fitted values are listed here after a fit.'), row(btn('Add your own line', () => set({ static: [...(cfg.static || []), { key: `static:${Date.now()}`, label: 'Note', text: 'your words' }] }), { kind: 'line' }))),
    more('results-box', 'Box', boxLook(cfg, set), line('Aligned', pick([['left', 'Left'], ['center', 'Middle'], ['right', 'Right']], cfg.align || 'left', (align) => set({ align }))), line('Room inside', number(cfg.padding ?? 6, (v) => set({ padding: v ?? 6 }), { unit: 'px', width: 72 })))] };
}

// ---- inset and gap in x
function inset(f) {
  const I = f.style.inset || {}, set = (patch) => { commit('inset'); f.style.inset = { pos: 'ur', size: 0.35, ...(f.style.inset || {}), ...patch }; emit(); };
  return { id: 'inset', name: 'Inset', sub: I.enabled ? '' : 'a part of the plot, larger', mark: svg(PIC.inset), on: !!I.enabled, flip: (v) => (v && I.x0 == null ? addMark(f, 'inset') : set({ enabled: v })), build: () => [
    row(h('span', { class: 'u-label' }, 'Shows x'), gap(), number(I.x0, (x0) => set({ x0 }), { 'aria-label': 'Inset from x' }), h('span', { class: 't-to' }, 'to'), number(I.x1, (x1) => set({ x1 }), { 'aria-label': 'Inset to x' })), line('Place', list(CORNERS, I.pos || 'ur', (pos) => set({ pos }), { label: 'Corner' })), line('Width', number(Math.round(100 * (I.size ?? 0.35)), (v) => set({ size: Math.min(0.7, Math.max(0.1, (v ?? 35) / 100)) }), { unit: '%', width: 72 }), { title: 'Of the width of the plot' }),
    switchLine('Height by itself', !I.y, (v) => set({ y: v ? null : { y0: 0, y1: 1 } })), I.y ? row(h('span', { class: 'u-label' }, 'Shows y'), gap(), number(I.y.y0, (y0) => set({ y: { ...I.y, y0 } }), { 'aria-label': 'Inset from y' }), h('span', { class: 't-to' }, 'to'), number(I.y.y1, (y1) => set({ y: { ...I.y, y1 } }), { 'aria-label': 'Inset to y' })) : null] };
}
function axisGap(f) {
  const B = f.style.xbreak || {}, stop = currentFigure(f)?.xbreakBlocked, set = (patch) => { commit('gap in x'); f.style.xbreak = { ...(f.style.xbreak || {}), ...patch }; emit(); };
  return { id: 'gap', name: 'Gap in x', sub: stop ? `not with the ${stop}` : B.enabled ? '' : 'leaves out an empty stretch', mark: svg(PIC.gap), on: !!B.enabled && !stop, flip: stop ? null : (enabled) => { set({ enabled }); if (enabled && B.from == null) toast('Enter where the gap starts and ends.'); }, build: () => [
    row(h('span', { class: 'u-label' }, 'Leave out x'), gap(), number(B.from, (from) => set({ from }), { 'aria-label': 'Gap from x' }), h('span', { class: 't-to' }, 'to'), number(B.to, (to) => set({ to }), { 'aria-label': 'Gap to x' })), note(stop ? `The axis is whole while the ${stop} is shown.` : 'Two panels with one y axis. Nothing is taken out of the data or the fit.')] };
}

// ---- maps: colour bar and scale bar
const onMap = (f, key, patch) => { commit('map frame'); f.map[key] = typeof patch === 'object' ? { ...(f.map[key] || {}), ...patch } : patch; emit(); };
const colourBar = (f) => { const b = f.map.bar || {}; return { id: 'bar', name: 'Colour bar and labels', mark: svg(PIC.bar), on: b.show !== false, flip: (show) => onMap(f, 'bar', { show }), build: () => [line('Title', words(b.title || '', (t) => onMap(f, 'bar', { title: t.trim() || null }), { placeholder: 'automatic' })), switchLine('Axis titles and ticks', f.map.axes !== false, (v) => onMap(f, 'axes', v)), switchLine('Name above each map', f.map.titles !== false, (v) => onMap(f, 'titles', v))] }; };
const scaleBar = (f) => { const b = f.map.scaleBar || {}, no = f.map.geometry === 'square'; return { id: 'scale', name: 'Scale bar', sub: no ? 'needs cells in true size' : '', mark: svg(PIC.scale), on: !!b.show && !no, flip: no ? null : (show) => onMap(f, 'scaleBar', { show }), build: () => [line('Length', number(b.length, (v) => onMap(f, 'scaleBar', { length: v > 0 ? v : null }), { placeholder: 'auto' }), { title: 'In the unit of the axes' }), line('Colour', colour(b.color || '#FFFFFF', (color) => onMap(f, 'scaleBar', { color }), { label: 'Colour of the scale bar' }))] }; };

// ---- what was added
const NAMES = { vline: 'Vertical line', hline: 'Horizontal line', region: 'x range', hregion: 'y range', text: 'Text', arrow: 'Arrow' };
function marks(f) {
  const map = kindOf(f) === '2d', all = f.style.shapes || [];
  return all.map((d, i) => { const set = (patch) => { commit('change what was added'); Object.assign(d, patch); emit(); }, at = (k, label) => number(d[k], (v) => set({ [k]: v }), { 'aria-label': label });
    return { id: `mark:${i}`, name: d.text || NAMES[d.kind], sub: d.text ? NAMES[d.kind] : '', mark: h('span', { style: `color:${d.color || '#7A4FD6'}` }, svg(PIC[d.kind])), gone: () => { commit('remove from the plot'); all.splice(i, 1); emit(); }, build: () => [
      line('Text', words(d.text || '', (text) => set({ text }), { placeholder: 'none' })), line('Colour', colour(d.color || '#7a4fd6', (color) => set({ color }), { label: 'Colour' })),
      /line$/.test(d.kind) ? line(d.kind === 'vline' ? 'At x' : 'At y', at(d.kind === 'vline' ? 'x' : 'y', 'Position')) : /region$/.test(d.kind) ? row(h('span', { class: 'u-label' }, 'From'), gap(), at(d.kind === 'region' ? 'x0' : 'y0', 'From'), h('span', { class: 't-to' }, 'to'), at(d.kind === 'region' ? 'x1' : 'y1', 'To')) : row(h('span', { class: 'u-label' }, 'At x, y'), gap(), at('x', 'x'), at('y', 'y')),
      /line$/.test(d.kind) ? line('Line', row(list(DASHES, d.dash || 'dash', (dash) => set({ dash }), { label: 'Line' }), number(d.width || 1.4, (v) => set({ width: v > 0 ? v : undefined }), { unit: 'px', width: 66, 'aria-label': 'Line width' }))) : /region$/.test(d.kind) ? line('Opacity', number(Math.round(100 * (d.opacity ?? (map ? 0.25 : 0.12))), (v) => set({ opacity: v === null ? undefined : Math.min(1, Math.max(0, v / 100)) }), { unit: '%', width: 72 })) : line('Text size', number(d.size, (v) => set({ size: v > 0 ? v : undefined }), { unit: 'px', width: 80, placeholder: 'auto' })),
      map ? note('Drawn on every map of the figure.') : null] }; });
}
function addMark(f, kind, ev) {
  const el = plotDiv(), real = (r, log) => (log ? r.map((v) => 10 ** v) : r), xa = el.layout?.xaxis?.range ? real(el.layout.xaxis.range, f.style.x?.log) : f.xrange || [0, 1], ya = el.layout?.yaxis?.range ? real(el.layout.yaxis.range, f.style.y?.log) : f.yrange || [0, 1], third = (r, n) => r[0] + n * (r[1] - r[0]) / 3;
  if (kind === 'inset') {
    commit('add inset'); const zoomed = f.xrange || el.layout?.xaxis?.autorange === false;
    f.style.inset = { pos: 'ur', size: 0.35, y: null, ...(f.style.inset || {}), enabled: true, x0: zoomed ? xa[0] : third(xa, 1), x1: zoomed ? xa[1] : third(xa, 2) }; S.editor.tab = 'inset'; emit(); return;
  }
  const map = kindOf(f) === '2d', at = map ? f.map.cursor : f.pins?.[0] && [f.pins[0].x, f.pins[0].y], mid = [(xa[0] + xa[1]) / 2, (ya[0] + ya[1]) / 2], color = map ? '#FFFFFF' : '#7A4FD6'; // starts where the plot was clicked last
  f.style.shapes ||= [];
  if (kind === 'value') {
    const fit = f.fit[f.detector], m = fit?.metrics || {}, X = xDisplay(f, comparisonFiles(f)); if (!fit) { toast('Fit first (Ctrl+F).'); return; }
    const values = [['programmed_pi_time_ns', 'π'], ['programmed_pi_over_2_time_ns', 'π/2'], ['first_peak_ns', 'First peak'], ['delay_ns', 'Dead time']].filter(([k]) => typeof m[k] === 'number').map(([k, l]) => ({ label: l, value: displayValue(m[k], null, 'ns').withUnit, x: X.transform([m[k]], 'ns')?.[0] }));
    fit.params.filter((p) => /^(x0|center|T1|T2|tau)/.test(p.name)).forEach((p) => { const unit = p.unit || f.info.x_unit, x = X.transform([p.value], unit)?.[0]; if (x != null) values.push({ label: p.symbol || p.name, value: displayValue(p.value, p.error, unit).withUnit, x }); });
    if (!values.length) { toast('This curve has no fitted value along x.'); return; }
    menuAt(ev, 'fitted-value', values.map((v) => ({ label: v.label, note: v.value, run: () => { commit('add fitted value'); f.style.shapes.push({ kind: 'vline', x: v.x, text: `${v.label} = ${v.value}`, color }); S.editor.tab = `mark:${f.style.shapes.length - 1}`; emit(); } }))); return;
  }
  commit('add to plot');
  const p = at || mid, d = { text: { x: p[0], y: p[1], text: 'Text' }, arrow: { x: p[0], y: p[1], text: 'Note', ax: -50, ay: -40 }, vline: { x: p[0], text: '' }, hline: { y: p[1], text: '' }, region: { x0: third(xa, 1), x1: third(xa, 2), text: '' }, hregion: { y0: third(ya, 1), y1: third(ya, 2), text: '' } }[kind];
  // Three digits below the shown range are plenty for a position that is dragged or typed next.
  const tidy = (v, [lo, hi]) => { const n = 3 - Math.ceil(Math.log10(Math.abs(hi - lo) || 1)); return n >= 0 && n < 15 ? Number(v.toFixed(n)) : v; };
  for (const [keys, r] of [[['x', 'x0', 'x1'], xa], [['y', 'y0', 'y1'], ya]]) for (const k of keys) if (Number.isFinite(d[k])) d[k] = tidy(d[k], r);
  f.style.shapes.push({ kind, color, ...d }); S.editor.tab = `mark:${f.style.shapes.length - 1}`; emit();
}

// ---- the whole plot
function page(f) {
  const st = baseStyle(f.style), set = (patch) => { commit('style'); Object.assign(f.style, patch); emit(); }, map = kindOf(f) === '2d';
  return { id: 'page', name: 'Text, lines and size', sub: `${st.font} ${st.base} px, ${st.width_in} × ${st.height_in} in`, mark: svg(PIC.page), build: () => [
    presetCards(f), line('Text size', row(list(['Arial', 'Helvetica', 'Times New Roman', 'Calibri', 'Segoe UI', 'Courier New'], st.font, (font) => set({ font }), { label: 'Font' }), number(st.base, (v) => set({ base: v || 14 }), { unit: 'px', width: 66, 'aria-label': 'Text size' }))),
    map ? null : [line('Colours', list(PALETTE_OPTIONS, st.palette, (palette) => set({ palette }), { label: 'Colours of the curves' })), line('Lines', number(st.line, (v) => set({ line: v ?? 1.6 }), { unit: 'px', width: 72 })), line('Markers', number(st.marker, (v) => set({ marker: v ?? 6 }), { unit: 'px', width: 72 }))],
    line('Ticks', pick([['outside', 'Outside'], ['inside', 'Inside'], ['none', 'None']], st.ticks, (ticks) => set({ ticks }))), map ? null : [switchLine('Ticks on all sides', st.mirror, (mirror) => set({ mirror })), switchLine('Grid', st.grid, (grid) => set({ grid }))],
    line('Background', pick([['white', 'White'], ['transparent', 'Transparent']], st.bg, (bg) => set({ bg }))), row(h('span', { class: 'u-label' }, 'Size when saved'), gap(), number(st.width_in, (v) => set({ width_in: v || 8.5 }), { width: 52, 'aria-label': 'Width in inches' }), h('span', { class: 't-to' }, '×'), number(st.height_in, (v) => set({ height_in: v || 5.5 }), { unit: 'in', width: 66, 'aria-label': 'Height in inches' })),
    line('Sharpness', number(st.dpi, (v) => set({ dpi: v || 300 }), { unit: 'dpi', width: 82 }))] };
}
const ONLY_LOOK = 'Text, colours, ticks, legend and results layout. Titles, limits, names and what you added stay with their plot.';
function lookMenu(f) {
  const same = Object.values(S.files).filter((o) => o !== f && o.info.type === f.info.type), type = typeName(f.info.type);
  const keep = async () => { S.settings = await call('settings_set', { patch: { plot_style: portableStyle(f.style), plot_layers: Object.fromEntries(DEFAULT_LAYER_KEYS.map((k) => [k, !!f.layers[k]])) } }); toast('New files are drawn like this from now on.', 'ok'); };
  const back = () => {
    commit('usual look'); const own = Object.fromEntries(['title', 'series', 'shapes', 'comparison', 'fileOrder', 'seriesOrder', 'inset', 'xbreak'].filter((k) => f.style[k] !== undefined).map((k) => [k, f.style[k]]));
    const ends = Object.fromEntries(['x', 'y', 'y2'].map((ax) => [ax, { ...(S.settings.plot_style?.[ax] || {}), ...Object.fromEntries(['min', 'max', 'title', 'ticks', 'tick0', 'dtick'].filter((k) => f.style[ax]?.[k] !== undefined).map((k) => [k, f.style[ax][k]])) }]));
    f.style = { ...clone(S.settings.plot_style || {}), ...own, ...ends }; for (const [k, v] of Object.entries(S.settings.plot_layers || {})) if (kindOf(f) !== 'tt') f.layers[k] = v; emit();
  };
  return btn('Use this look…', (e) => pop(e.currentTarget, 'look-for', () => [actions([{ label: 'For every new file', run: keep }, same.length ? { label: `For the ${same.length} other open ${type} run${same.length > 1 ? 's' : ''}`, run: () => { applyStyle(same, f.style, 'look for all'); toast(`Applied to ${same.length} ${type} run${same.length > 1 ? 's' : ''}.`, 'ok'); } } : null, null, { label: 'Back to my usual look', run: back }].filter((x, i) => x || i === 2)), note(ONLY_LOOK)], { side: 'above' }), { kind: 'line' });
}
