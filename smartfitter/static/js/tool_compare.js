// Compare: the runs laid over each other, one row each, and what they gave.
import { S, commit, emit, currentResult, detLabel, removeOverlay } from './state.js';
import { h, icon } from './util.js';
import { btn, iconBtn, pick, list, line, switchLine, typed, note, care, row, gap, more, part, head, table, doing, pop, actions } from './ui.js';
import { SERIES_SCALES, resultLines, openRange } from './plotstyle.js';
import { displayValue, unitOptions } from './unitdisplay.js';
import { mainLine } from './headline.js';
import { modelName } from './modelinfo.js';
import { copyText } from './export.js';
import { runPicker } from './overlaypicker.js';
import { comparisonFiles, comparisonRows, comparisonCSV, downloadComparison, filePresentation, updateFilePresentation, setFileVisible, seriesDetector, fileKeys, fitPlan, fitSeries, fitAllSeries, makePrimary, moveFile, sortSeriesByTime, procDiffers, defaultLegendKeys } from './seriescontrol.js';

const ROW = 'application/x-sf-series', open = new Map(); // main file -> path whose settings are open
const DASHES = [['solid', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted'], ['dashdot', 'Dash-dot'], ['longdash', 'Long dashes']], MARKS = [['circle', 'Circle'], ['square', 'Square'], ['diamond', 'Diamond'], ['triangle-up', 'Triangle'], ['cross', 'Plus'], ['x', 'Cross']];

export function compareTool(f) {
  const files = comparisonFiles(f), many = files.length > 1, busy = f.compareFitting || files.some((o) => o.fitting), graded = !!SERIES_SCALES[f.style.palette];
  const draw = () => emit('insp');
  if (!many) return [note('Lay other runs over this one. Click a picture, or drag runs from the list onto the plot.'), runPicker(f, draw), more('own-legend', 'Name and colour of this run', settings(f, f))];
  return [
    part(head(`${files.length} runs`, doing(`Fit all ${files.length}`, busy && 'Fitting…', () => fitAllSeries(f), { kind: 'main', title: 'Fits each run with the curve named in its row' }), iconBtn('dots', 'More for all of them', (e) => pop(e.currentTarget, 'all-runs', () => actions([
      { label: 'Oldest first', on: !f.style.fileOrder, run: () => sortSeriesByTime(f) }, { label: 'Newest first', run: () => sortSeriesByTime(f, true) }, null,
      { label: 'Colours along one scale', on: graded, title: 'For a series, such as a dose or a temperature. Colours set by hand stay.', run: () => { commit('palette'); f.style.palette = graded ? 'lab' : 'viridis'; emit(); } }, null,
      { label: 'Copy the values', run: () => copyText(comparisonCSV(f, '\t'), 'All values copied') }, { label: 'Save the values as CSV', run: () => downloadComparison(f) }, null,
      { label: 'Show only this run', risk: true, run: () => { commit('compare runs'); S.overlays = []; emit(); } }]), { end: true }))),
    h('div', { class: 't-series' }, files.map((o, i) => seriesRow(f, o, i, files)))),
    results(f, files), more('add-runs', 'Add runs', runPicker(f, draw)),
  ];
}
function seriesRow(f, o, i, files) {
  const cfg = filePresentation(f, o), det = seriesDetector(f, o), fit = currentResult(o, det), stale = !fit && o.fit?.[det], plan = fitPlan(f, o), mine = o === f, shown = open.get(f.path) === o.path, lead = fit && mainLine(fit, o.info);
  const value = lead ? displayValue(lead.value, lead.err, lead.unit === '-' ? '' : lead.unit, cfg).withUnit : fit?.nothing_found ? `no ${fit.nothing_found} found` : o.fitting ? 'fitting…' : stale ? 'settings changed' : 'not fitted';
  const state = fit?.status === 'FAIL' ? 'bad' : fit?.status === 'WARN' || stale ? 'warn' : '';
  const drop = { ondragover: (e) => { if (!e.dataTransfer.types.includes(ROW)) return; e.preventDefault(); e.currentTarget.classList.add('into'); }, ondragleave: (e) => e.currentTarget.classList.remove('into'),
    ondrop: (e) => { const from = e.dataTransfer.getData(ROW); e.currentTarget.classList.remove('into'); if (!from || from === o.path) return; e.preventDefault(); e.stopPropagation(); const order = files.map((x) => x.path).filter((p) => p !== from); order.splice(order.indexOf(o.path), 0, from); commit('order of the runs'); f.style.fileOrder = order; delete f.style.seriesOrder; emit(); } };
  return h('div', { class: `t-serie ${shown ? 'open' : ''}`, 'data-path': o.path, style: `--series:${cfg.color}`, ...drop },
    h('div', { class: 't-serie-top' },
      h('span', { class: 't-grip', draggable: 'true', title: 'Drag to change the order (Alt+Up, Alt+Down)', tabindex: '0', role: 'button', 'aria-label': `Move ${cfg.label}`, ondragstart: (e) => { e.dataTransfer.setData(ROW, o.path); e.dataTransfer.effectAllowed = 'move'; }, onkeydown: (e) => { if (!e.altKey && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); moveFile(f, o, e.key === 'ArrowUp' ? -1 : 1); } } }, icon('drag', 13)),
      h('label', { class: 't-colour', title: 'Colour' }, h('input', { type: 'color', value: cfg.color, 'aria-label': `Colour of ${cfg.label}`, onchange: (e) => updateFilePresentation(f, o, { color: e.target.value }) })),
      typed(cfg.label, (label) => updateFilePresentation(f, o, { label }), { 'aria-label': 'Name in the legend', title: o.path }),
      h('button', { type: 'button', class: `t-see dots ${cfg.data ? 'on' : ''}`, 'aria-pressed': String(cfg.data), 'aria-label': 'Points', title: cfg.data ? 'Hide its points' : 'Show its points', onclick: () => setFileVisible(f, o, 'data', !cfg.data) }, h('i')),
      h('button', { type: 'button', class: `t-see curve ${cfg.fit ? 'on' : ''}`, disabled: !fit, 'aria-pressed': String(cfg.fit), 'aria-label': 'Curve', title: cfg.fit ? 'Hide its curve' : 'Show its curve', onclick: () => setFileVisible(f, o, 'fit', !cfg.fit) }, h('i')),
      iconBtn('dots', 'Settings of this run', () => { open.set(f.path, shown ? '' : o.path); emit('insp'); }, { on: shown, size: 15 })),
    h('div', { class: 't-serie-sub' }, h('b', { class: state, title: fit?.reason || '' }, value), h('small', { title: `Fit uses: ${plan.model}` }, mine ? 'the open run' : fit ? modelName(fit.model, fit.params) : plan.model), gap(), stale || !fit ? btn('Fit', () => fitSeries(f, o), { disabled: o.fitting || f.compareFitting }) : null),
    shown ? h('div', { class: 't-serie-more' }, settings(f, o)) : null);
}
function settings(f, o) {
  const cfg = filePresentation(f, o), set = (patch) => updateFilePresentation(f, o, patch), other = o !== f, det = seriesDetector(f, o), fit = currentResult(o, det), lines = resultLines(fit, o.info), keys = cfg.params ?? defaultLegendKeys(lines, o);
  const units = [['auto', 'Fitting size'], ['native', 'As recorded'], ...new Map((lines.length ? lines : [{ unit: o.info.x_unit }]).flatMap((l) => unitOptions(l.unit)).filter(([u]) => u !== 'auto' && u !== 'native').map((v) => [v[0], v])).values()];
  const own = (patch) => set({ display: 'own', err: cfg.err, smooth: cfg.smooth, iter: cfg.iter, ...patch }), legend = (v) => { commit('legend'); const k = fileKeys(f, o.path)[0]; f.style.series ||= {}; f.style.series[k] = { ...(f.style.series[k] || {}), legend: v }; emit(); };
  return [
    other ? row(btn('Make it the main run', () => makePrimary(f, o), { kind: 'line', title: 'This run takes the tools on the right; the other stays in the comparison' }), gap(), btn('Take off', () => { commit('compare runs'); open.delete(f.path); removeOverlay(o.path); }, { kind: 'risk' })) : null,
    line('Points', pick([['lines+markers', 'Both'], ['markers', 'Points'], ['lines', 'Line']], cfg.mode, (mode) => set({ mode }))),
    line('Marker', list(MARKS, cfg.marker, (marker) => set({ marker }), { label: 'Marker' })), line('Line between points', list(DASHES, cfg.dash, (dash) => set({ dash }), { label: 'Line between points' })), line('Fitted curve', list(DASHES, cfg.fitDash, (fitDash) => set({ fitDash }), { label: 'Fitted curve' })),
    other ? [line('Fit it with', list([['current', 'the open run’s settings'], ['own', 'its own settings']], cfg.fitSettings || 'current', (fitSettings) => set({ fitSettings }), { label: 'Fit settings' }), { title: 'Which curve, range and start values are used for this run' }),
      cfg.fitSettings === 'own' ? row(gap(), btn('Its settings…', () => import('./side.js').then((m) => m.openFitSettings(o)), { kind: 'line' })) : null,
      procDiffers(f, o) ? care('Its points are binned, smoothed, cut or transformed differently from the open run.') : null,
      switchLine('Own scale on the right', cfg.axis === 'right', (v) => set({ axis: v ? 'right' : 'left' })),
      cfg.axis === 'right' ? line('Title of that scale', typed(f.style.yRight?.title || '', (v) => { commit('right axis title'); f.style.yRight = { ...(f.style.yRight || {}), title: v || undefined }; emit(); }, { placeholder: 'automatic', width: 130 })) : null,
      switchLine('Errors, smoothing and iterations like the open run', cfg.display === 'follow', (v) => set({ display: v ? 'follow' : 'own', err: cfg.err, smooth: cfg.smooth, iter: cfg.iter })),
      cfg.display === 'own' ? [line('Errors', pick([['none', 'None'], ['band', 'Band'], ['bars', 'Bars']], cfg.err, (err) => own({ err })), { title: '±1 standard error of this run' }), switchLine('Smoothed', cfg.smooth, (smooth) => own({ smooth })), switchLine('Iterations', cfg.iter, (iter) => own({ iter }))] : null] : null,
    head('In the legend', h('span', { class: `u-switch ${cfg.legend ? 'on' : ''}`, role: 'switch', tabindex: '0', 'aria-checked': String(cfg.legend), 'aria-label': 'In the legend', onclick: () => legend(!cfg.legend), onkeydown: (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); legend(!cfg.legend); } } }, h('i'))),
    cfg.legend ? [lines.length ? h('div', { class: 't-tags', role: 'group', 'aria-label': 'Values in the legend' }, lines.map((l) => { const on = cfg.result && keys.includes(l.key); return h('button', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), title: openRange(l, cfg.units) || '', onclick: () => set({ result: true, params: on ? keys.filter((k) => k !== l.key) : [...(cfg.result ? keys : []), l.key] }) }, l.label); })) : note('Fit first to choose the values shown.'),
      line('Unit', list(units, cfg.units, (u) => set({ units: u }), { label: 'Unit' })), line('Digits of the error', typed(cfg.precision, (v) => set({ precision: Math.max(1, Math.min(8, Number(v) || 2)) }), { numeric: true, width: 56 })),
      line('Text', typed(cfg.template || '{label}{results}', (template) => set({ template }), { width: 158, title: 'Words in braces are filled in: {label}, {results}, {model}, {detector}' }))] : null,
  ];
}
function results(f, files) {
  const rows = files.map((o) => ({ o, cfg: filePresentation(f, o), fit: currentResult(o, seriesDetector(f, o)) })).filter((r) => r.fit?.params?.length);
  if (!rows.length) return null;
  const names = new Map();
  rows.forEach((r) => { r.lines = resultLines(r.fit, r.o.info).filter((l) => l.key !== 'r2'); r.lines.filter((l) => !l.defaultOff).forEach((l) => { if (!names.has(l.key)) names.set(l.key, l.label); }); });
  const cols = [...names].slice(0, 4), dets = new Set(rows.map((r) => r.o.detector)).size > 1;
  return part(head('What they gave', btn('Copy', () => copyText(comparisonCSV(f, '\t'), 'All values copied'), { ic: 'copy', title: 'Every value with its error, unit and state' })),
    table(['', ...cols.map(([, l]) => l)], rows.map((r) => [h('span', { class: 't-key', style: `--series:${r.cfg.color}`, title: r.o.info.name }, h('i'), dets ? `${r.cfg.label}, ${detLabel(r.o, r.o.detector)}` : r.cfg.label), ...cols.map(([k]) => { const l = r.lines.find((x) => x.key === k); return l ? displayValue(l.value, l.err, l.unit === '-' ? '' : l.unit, r.cfg).withUnit : '–'; })]), { label: 'What each run gave' }),
    more('all-values', `Every value (${comparisonRows(f).length})`, table(['Run', 'Value', 'Result', 'Unit'], comparisonRows(f).map((r) => ({ cells: [r.label, r.parameter || '–', r.formatted || 'not fitted', r.unit || ''], title: `${r.detector}, ${r.status}${r.stale ? ', settings changed since' : ''}` })), { cls: 'words' })));
}
