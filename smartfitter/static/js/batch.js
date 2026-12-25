// The Batch page: a whole folder fitted at once. Every fit is a small picture, the ones to look at stand out, the chosen one
// is shown in full below, next to how its value changed from run to run.
import { S, emit } from './state.js';
import { h, icon, num, fmt, basename, fmtDate, fmtTime, typeName, typeWords } from './util.js';
import { modelName } from './modelinfo.js';
import { btn, iconBtn, pick, list, line, switchLine, typed, note, care, row, gap, table, facts, doing, finding, more } from './ui.js';
import { largeCards, pageSide, pageDock, sheet, nothing, plotHost, drawPlot } from './pageframe.js';
import { big } from './resultcard.js';
import { picture } from './previews.js';
import { renderImage, copyImage, copyText } from './export.js';
import { nameOf } from './runs.js';
import { overview, valueFigure, quantityName, rangeText as valueRange } from './dayoverview.js';
import { displayValue, parameterUnit } from './unitdisplay.js';
import { fitPicture, fitFigure, goodness, theFolder } from './batchplots.js';
import { resultLines } from './plotstyle.js';
import { comparableBatchRow } from './batchstatus.js';
import * as K from './batchset.js';

const B = K.B;
export { saveBatchSummary, copyBatchSummary } from './batchset.js';
const minus = (t) => String(t).replace(/(^|[\s(±])-(?=[\d.])/g, '$1−'), many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const MODELS = [['', 'The one of its kind'], ['Rabi', 'Rabi'], ['Ramsey', 'Ramsey'], ['SpinEcho', 'Spin echo'], ['DynamicDecoupling', 'Dynamical decoupling'], ['T1', 'T1'], ['ODMR', 'ODMR'], ['DEERFrequency', 'DEER frequency'], ['DEERDuration', 'DEER duration'], ['DEERDecay', 'DEER decay'], ['DEERPosition', 'DEER position'], ['TimeTraceDecay', 'Decay of a time trace'], ['GaussianPeaks', 'Gaussian peak']];
let fitPlot = null, valuePlot = null, room = null, scrolled = 0, says = '';

export function renderBatch({ main, side, dock }) {
  const b = B(), o = K.options(), run = K.running(), rows = K.shownRows();
  if (!b.rows.length && !run && !b.status) return welcome(main, side, dock, o);
  K.askInfo(b.rows);
  if (!K.pickedRow() && b.rows.length) b.picked = K.idOf(b.rows.find((r) => K.stateOf(r) === 'bad' && r.manifest_path) || b.rows.find((r) => r.status !== 'PLOT_ONLY') || b.rows[0]);
  const now = K.pickedRow(), st = b.status, tally = K.counts(), trouble = b.rows.filter((r) => ['care', 'bad'].includes(K.stateOf(r)) || r.stopped_early), key = JSON.stringify([b.look, b.by, b.down, b.filter, b.text, b.picked, S.ui.fileNames, rows.map((r) => [K.idOf(r), r.status, r.value, r.run_id, K.infoOfRow(r).type || ''])]);
  if (room?.isConnected) scrolled = room.scrollTop;
  if (key !== says) room = h('div', { class: 'd-room' }, !rows.length ? note(run ? 'The first run is being fitted…' : b.rows.length ? 'No row fits these words.' : 'There was nothing to fit. Does the folder hold .mat files?') : b.look === 'table' ? asTable(rows) : asPictures(rows));
  says = key;
  main.replaceChildren(sheet({
    title: basename(theFolder()) || 'Batch', about: run ? `Fitting ${st?.done || 0} of ${st?.total || '…'}` : `${many(b.rows.length, 'row')}${st && st.state !== 'finished' ? `, ${st.state === 'failed' ? 'ended with an error' : 'stopped before the end'}` : ''}`,
    right: [h('label', { class: 'u-find-in b-find' }, icon('search', 14), h('input', { type: 'search', id: 'batch-find', placeholder: 'Any word', value: b.text || '', 'aria-label': 'Find rows', oninput: (e) => { b.text = e.target.value; emit(); } })), pick([['cards', 'Pictures'], ['table', 'Table']], b.look || 'cards', (v) => { b.look = v; emit(); }, { label: 'Shown as' })],
    body: [st?.error ? care(st.error) : null, room],
    bar: [h('div', { class: 'pc-layers' }, tally.length > 1 ? [['all', b.rows.length], ...tally].map(([k, n]) => h('button', { type: 'button', class: `pc-layer ${(b.filter || 'all') === k ? 'on' : ''}`, 'aria-pressed': String((b.filter || 'all') === k), onclick: () => { b.filter = b.filter === k ? 'all' : k; emit(); } }, k === 'all' ? null : h('i', { class: `b-dot is-${K.stateOf({ status: k })}` }), `${k === 'all' ? 'All' : K.WORDS[k] || 'Other'} ${n}`)) : null),
      h('span', { class: 'c-say' }, 'Sorted', list(Object.entries(K.SORTS).map(([k, [name]]) => [k, name]), b.by || 'order', (v) => { b.by = v; b.down = false; emit(); }, { label: 'Sorted' }))] }));
  largeCards(room); room.scrollTop = scrolled;
  pageSide(side, 'batch', [
    trouble.length ? ['check', 'To check', 'checks', () => checkTool(trouble), { hint: 'Fits to look at again, and why', badge: trouble.length }] : null,
    now ? ['fit', 'This fit', 'result', () => fitTool(now), { hint: 'The values of the chosen fit' }] : null,
    ['how', 'Settings', 'process', () => howTool(o), { hint: 'What is fitted, and how' }],
    ['use', 'Use', 'export', () => useTool(rows), { hint: 'Compare the fits, save or copy the table' }],
    st?.log?.length ? ['log', 'Log', 'table', () => h('pre', { class: 'a-text', tabindex: 0 }, st.log.slice(-300).join('\n')), { hint: 'What was done, line by line' }] : null,
  ], { above: summary(run, st) });
  below(dock, rows, now);
}
const choose = (r) => { B().picked = K.idOf(r); emit(); };
const nameRow = (r) => { const info = K.infoOfRow(r); return info.type ? nameOf(K.pathOf(r), info) : r.file.replace(/\.mat$/i, ''); };
const pic = (r, place) => (r.status === 'PLOT_ONLY' || !r.manifest_path ? picture(K.pathOf(r), `${place}${r.detector_id || ''}`) : fitPicture(r, K.stateOf(r), place));
const value = (r) => minus(K.resultOf(r).text?.replace(' = ', ' ') || (r.status === 'PLOT_ONLY' ? '' : K.WORDS[r.status] || r.status));
const several = () => new Set(B().rows.map((r) => r.detector_id).filter(Boolean)).size > 1, detName = (r) => (several() ? r.detector_label || '' : '');
const tip = (r) => [r.relative_path || r.file, K.reason(r), r.warnings, 'Double-click to open it in Analyze'].filter(Boolean).join('\n');
const when = (r) => { const t = K.startedAt(r); return t === null ? '' : `${fmtDate(t)}, ${fmtTime(t)}`; };

// ---------------------------------------------------------------- the fits
function asPictures(rows) {
  return h('div', { class: 'd-cards b-cards', role: 'listbox', 'aria-label': 'Fits', onkeydown: walk }, rows.map((r) => { const on = K.idOf(r) === B().picked, state = K.stateOf(r);
    return h('button', { type: 'button', role: 'option', class: `d-card ${on ? 'on' : ''}`, 'aria-selected': String(on), title: tip(r), onclick: () => choose(r), ondblclick: () => K.openRow(r) }, h('span', { class: 'd-pic' }, pic(r, 'card'), state === 'plain' ? null : h('i', { class: `b-dot is-${state}` })), h('b', {}, nameRow(r)),
      h('span', { class: `d-says ${state === 'bad' ? 'bad' : state === 'care' ? 'warn' : ''}` }, value(r)), h('small', {}, [detName(r), when(r)].filter(Boolean).join(' · '))); }));
}
function walk(e) {
  const rows = K.shownRows(), at = rows.findIndex((r) => K.idOf(r) === B().picked), cards = [...e.currentTarget.children], across = Math.max(1, cards.filter((c) => c.offsetTop === cards[0].offsetTop).length), by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across }[e.key];
  if (e.key === 'Enter' && rows[at]) { e.preventDefault(); K.openRow(rows[at]); return; }
  if (!by || !rows[at + by]) return; e.preventDefault(); e.stopPropagation(); choose(rows[at + by]); requestAnimationFrame(() => { const el = document.querySelector('.b-cards .on'); el?.focus(); el?.scrollIntoView({ block: 'nearest' }); });
}
function asTable(rows) {
  const b = B(), head = (id, text, title) => [b.by === id ? `${text} ${b.down ? '↓' : '↑'}` : text, title, () => { if (b.by !== id) Object.assign(b, { by: id, down: false }); else if (!b.down) b.down = true; else Object.assign(b, { by: 'order', down: false }); emit(); }];
  return table([' ', head('name', 'Run'), head('value', 'Result'), head('r2', 'R²'), head('kind', 'Kind'), head('time', 'Start'), head('worst', 'Verdict')], rows.map((r) => { const state = K.stateOf(r), line_ = K.resultOf(r).line;
    return { cells: [h('span', { class: 'd-small' }, pic(r, 'row')), [nameRow(r), detName(r) ? h('small', {}, detName(r)) : null], h('span', { class: `d-says ${state === 'bad' ? 'bad' : ''}`, title: line_?.ranges ? line_.ranges.map((q, i) => `${i ? 95 : 68} %: ${fmt(q.low)} to ${fmt(q.high)} ${line_.unit || ''}`).join('\n') : null }, minus(K.resultOf(r).text)), goodness(r), typeName(r.experiment_type), when(r), h('span', { class: 'b-says' }, state === 'plain' ? null : h('i', { class: `b-dot is-${state}` }), K.WORDS[r.status] || r.status, K.reason(r) ? h('small', {}, K.reason(r)) : null)],
      on: K.idOf(r) === b.picked, title: tip(r), run: () => choose(r), ondblclick: () => K.openRow(r) }; }), { label: 'Fits', cls: 'd-table b-table' });
}

// ---------------------------------------------------------------- the card on top
function summary(run, st) {
  const b = B(), fits = b.rows.filter((r) => r.status !== 'PLOT_ONLY' && r.status !== 'EXCLUDED'), good = fits.filter((r) => r.status === 'PASS').length, drawn = b.rows.length - fits.length, bad = K.troubled().length, left = K.unfinished(), did = st?.total ? st.done / st.total : 0;
  const stopping = b.stopping && b.stopping === b.job;
  return h('section', { class: 'rc', role: 'status', 'aria-label': 'Result' },
    run ? big('Fitted', String(st?.done || 0), st?.total ? `of ${st.total}` : '', '', { right: [btn(stopping ? 'Stopping…' : 'Stop', K.stop, { kind: 'line', disabled: stopping || !b.job, title: 'Stops after the run that is being fitted. What is done stays, and you can go on later.' })] })
      : big('Good fits', String(good), `of ${fits.length}`, '', { right: [left ? btn('Go on', K.goOn, { kind: 'main', title: 'Fits the runs that are not done yet, with the same settings' }) : K.changed() ? btn('Fit again', K.start, { kind: 'main', title: 'The settings changed since these fits were made' }) : null] }),
    run ? h('div', { class: 'b-bar' }, h('i', { style: `width:${100 * did}%` })) : fits.length ? h('div', { class: 'b-share', title: K.counts(fits).map(([k, n]) => `${K.WORDS[k] || 'Other'}: ${n}`).join('\n') }, ['good', 'care', 'bad'].map((s) => { const n = fits.filter((r) => K.stateOf(r) === s).length; return n ? h('i', { class: `is-${s}`, style: `flex:${n}` }) : null; })) : null,
    !run && drawn ? note(`${many(drawn, 'map or trace')} ${drawn === 1 ? 'was' : 'were'} only drawn.`.replace('map or traces', 'maps or traces')) : null,
    run ? null : row(bad ? btn(`Try ${many(bad, 'bad fit')} again`, K.again, { title: 'With the settings they were fitted with, from other start values' }) : null, btn('Earlier results', K.readSaved, { title: `What was saved in ${b.opts.output_dir || 'the results folder'}` })));
}

// ---------------------------------------------------------------- To check, This fit
function checkTool(rows) {
  const by = new Map(); for (const r of rows) { const why = K.reason(r) || K.WORDS[r.status]; by.set(why, [...(by.get(why) || []), r]); }
  return h('div', { class: 't-finds' }, [...by].sort((a, c) => (K.stateOf(a[1][0]) === 'bad' ? 0 : 1) - (K.stateOf(c[1][0]) === 'bad' ? 0 : 1)).map(([why, l]) => finding(K.stateOf(l[0]) === 'bad' ? 'bad' : 'care', l.length > 1 ? many(l.length, 'run') : nameRow(l[0]), minus(/^\w\b/.test(why) ? why : why.charAt(0).toUpperCase() + why.slice(1)),
    l.length > 1 ? h('div', { class: 'b-list' }, l.slice(0, 40).map((r) => h('button', { type: 'button', class: K.idOf(r) === B().picked ? 'on' : '', title: tip(r), onclick: () => choose(r) }, nameRow(r)))) : btn('Show', () => choose(l[0])))));
}
function fitTool(r) {
  const item = K.lookOf(r), f = item?.fit;
  return [facts([['Run', nameRow(r), r.relative_path || r.file], ['Kind', typeName(r.experiment_type)], detName(r) ? ['Detector', detName(r)] : null, r.model && r.model !== 'none' ? ['Curve', modelName(r.model)] : null, ['Start', when(r)], r.completed_iterations ? ['Iterations', r.target_iterations && r.target_iterations !== r.completed_iterations ? `${r.completed_iterations} of ${r.target_iterations}` : r.completed_iterations] : null, Number(r.residual_over_shot_noise) ? ['Scatter', `${fmt(Number(r.residual_over_shot_noise), 2)} × shot noise`, 'How far the points lie from the curve, compared with what the counted photons explain'] : null]),
    K.reason(r) ? care(minus(K.reason(r))) : null,
    f?.params?.length ? [facts(resultLines(f, item.data[item.detector].info).filter((l) => !l.defaultOff && l.key !== 'r2').map((l) => [l.label, minus(displayValue(l.value, l.err, l.unit === '-' ? '' : l.unit || '').withUnit)])),
      more('b-params', 'Every fitted value', table(null, f.params.map((p) => [p.name, minus(displayValue(p.value, p.error ?? null, parameterUnit(p, item.data[item.detector].info) || '').withUnit)]), { cls: 'values' }))] : item?.reading ? note('Reading…') : item?.error ? note(item.error) : null,
    f?.r2 != null ? facts([['R²', fmt(f.r2, 4)], ['Bounds reached', f.bound_hits || null]]) : null,
    row(btn('Open in Analyze', () => K.openRow(r), { kind: 'main' }), btn('Saved picture', () => K.openPicture(r), { title: 'The picture of this fit in the results folder' }))];
}

// ---------------------------------------------------------------- Settings
function folderLine(label, key) { const v = B().opts[key]; return line(label, h('button', { type: 'button', class: 't-folder', title: v ? `${v}\nClick to choose another` : 'Choose a folder', onclick: () => K.chooseFolder(key) }, icon('folder', 15), h('span', { class: 'ellip' }, v ? basename(v) : 'Choose…'))); }
function howTool(o, first = false) {
  const n = K.filesHere()?.length ?? null, set = K.setOptions, sorts = K.kindsHere(), whole = (key, lo, hi, def, title) => typed(o[key], (v) => set({ [key]: K.whole(v, lo, hi, def) }), { numeric: true, width: 74, title }), names = (d) => typed(o.detector_labels[d], (v) => set({ detector_labels: { ...o.detector_labels, [d]: v } }), { width: 150 });
  return [folderLine('Fit the runs in', 'input_dir'), n !== null && !first ? note(`${many(n, 'file')} in it.`) : null, switchLine('Folders inside it too', o.recursive, (v) => set({ recursive: v })), folderLine('Results go to', 'output_dir'),
    h('h3', { class: 'd-title' }, 'What is fitted'),
    !first && sorts.length > 1 ? h('div', { class: 'b-chips', role: 'group', 'aria-label': 'Kinds' }, sorts.map(([t, l]) => h('button', { type: 'button', class: `pc-layer ${K.takes(t) ? 'on' : ''}`, 'aria-pressed': String(K.takes(t)), title: K_HINT, onclick: () => K.flipKind(t) }, `${typeName(t)} ${l.length}`))) : null,
    line('Curve', list(MODELS, o.model, (v) => set({ model: v }), { label: 'Curve', title: 'Leave it, unless every file is the same experiment' })),
    line('Values', list([['contrast', 'Contrast'], ['signal', 'Signal'], ['reference', 'Reference'], ['difference', 'Reference − signal']], o.mode, (v) => set({ mode: v }), { label: 'Values' })),
    line('Detectors', pick([['all', 'Both'], ['detector1', '1'], ['detector2', '2']], o.detector, (v) => set({ detector: v }), { label: 'Detectors' })),
    line('Checkpoints', list([['finished', 'not of finished runs'], ['none', 'fit all'], ['all', 'leave all out']], o.skip_checkpoints === 'finished' ? 'finished' : o.skip_checkpoints ? 'all' : 'none', (v) => set({ skip_checkpoints: v === 'finished' ? v : v === 'all' }), { label: 'Checkpoints', title: 'A finished run holds the iterations of its checkpoints. Fitting both lists the same data twice.' })),
    more('b-how', 'How it is fitted', [line('Points taken together', whole('bin', 1, 10000, 1, 'Neighbouring points averaged into one. 1 keeps them all.')), line('Smoothed over', whole('smooth', 1, 10000, 1, 'Points. 1 is not smoothed.')),
      o.smooth > 1 ? care('The smoothed points are fitted. Smoothing links neighbours, so the errors come out too small. Use 1 for numbers you will quote.') : null,
      line('Start values tried', whole('multistart', 1, 200, 12, 'More find the best curve more surely, and take longer. 1 to 200.')), switchLine('Check against outliers', o.robust, (v) => set({ robust: v }), { hint: 'Fits parts of the points too and compares' })]),
    more('b-files', 'What is saved', [line('Pictures', h('span', { class: 'u-row nowrap' }, whole('dpi', 50, 1200, 180, '50 to 1200'), h('span', { class: 't-to' }, 'DPI'))), switchLine('Files for Origin', o.origin, (v) => set({ origin: v })), line('Detector 1 is called', names('detector1')), line('Detector 2 is called', names('detector2'))]),
    first ? null : row(doing(B().rows.length ? 'Fit everything again' : 'Fit', K.running() && 'Fitting…', K.start, { kind: K.changed() ? 'main' : 'line', disabled: !o.input_dir || !o.output_dir })),
    first ? null : row(btn('Copy as a command', () => K.copyCommand().catch(() => {}), { ic: 'copy', title: 'The same run from the command line. It gives the same results.' }))];
}

// ---------------------------------------------------------------- Use
function useTool(rows) {
  const n = K.canCompare(rows), traces = K.tracesOf(rows), all = rows.length === B().rows.length, out = B().ranOpts?.output_dir || B().opts.output_dir;
  // Curves of one kind share their axes and values, so a mixed folder is compared kind by kind.
  const kinds = new Map(); for (const r of rows) if (comparableBatchRow(r)) kinds.set(r.experiment_type, [...(kinds.get(r.experiment_type) || []), r]);
  const hint = 'Takes the saved curves and values to the Compare page. Nothing is fitted again.', mixed = kinds.size > 1;
  return [mixed ? [h('h3', { class: 'd-title' }, 'Compare'), [...kinds].sort((a, c) => c[1].length - a[1].length).map(([type, l]) => h('button', { type: 'button', class: 'b-kind', title: hint, onclick: () => K.toCompare(l) }, h('span', {}, pic(l[0], 'kind')), h('b', {}, typeName(type)), h('small', {}, many(l.length, 'fit'))))] : null,
    row(btn(mixed ? `All ${n} together` : `Compare ${many(n, 'fit')}`, () => K.toCompare(rows), { kind: mixed ? 'line' : 'main', disabled: !n, title: hint })), note(`${all ? 'All fits that are good or worth a second look' : 'Only of the rows shown now'}. Bad fits stay out.`),
    traces.length > 1 ? [row(btn(`Compare ${traces.length} time traces`, async () => (await import('./library.js')).compareRuns(traces), { kind: 'line', disabled: traces.length > K.TRACES_AT_ONCE })), traces.length > K.TRACES_AT_ONCE ? note(`At most ${K.TRACES_AT_ONCE} at once: choose fewer rows first.`) : null] : null,
    h('h3', { class: 'd-title' }, 'The table'), row(btn('Save as CSV', () => K.saveBatchSummary().catch(() => {}), { title: 'Ctrl+S' }), btn('Copy', K.copyBatchSummary, { ic: 'copy', title: 'Ctrl+Shift+C' })),
    h('h3', { class: 'd-title' }, 'What was saved'), row(btn('Open the folder', () => K.openPath(out), { ic: 'folder', disabled: !out, title: out }), btn('Open the table', () => K.openPath(`${out}\\batch_summary.csv`), { disabled: !out })), row(btn('Copy the path', () => copyText(out, 'Path copied'), { ic: 'copy' }), gap())];
}

// ---------------------------------------------------------------- below: the chosen fit, and its value from run to run
const quantityId = (q) => `${q.label}|${q.unit}`;
function valuesOf(rows) {
  return overview(rows.filter((r) => num(r.value) !== null && ['PASS', 'WARN'].includes(r.status)).map((r) => ({ path: K.idOf(r), name: `${nameRow(r)}${detName(r) ? `, ${detName(r)}` : ''}`, type: typeName(r.experiment_type), tag: '', time: K.startedAt(r) ?? 0, saved: 0, from: '', status: r.status, value: Number(r.value), err: num(r.error), unit: r.unit, qty: r.result, change: [] })).sort((a, b) => a.time - b.time)).quantities;
}
function below(dock, rows, now) {
  const b = B(), all = valuesOf(rows), mine = now && all.find((q) => q.points.some((p) => p.path === K.idOf(now))), q = all.find((c) => quantityId(c) === b.quantity) || (mine?.points.length > 1 ? mine : null) || all[0], item = now ? K.lookOf(now) : null, chart = q?.points.length > 1 && q.points.every((p) => p.time);
  if (!now) { dock.replaceChildren(); return; }
  fitPlot ??= plotHost(); valuePlot ??= plotHost();
  const copy = (el, w) => iconBtn('copy', 'Copy the picture', () => renderImage(structuredClone(el.figure), { width_in: w, height_in: 4, dpi: 300 }).then(copyImage));
  pageDock(dock, 'batch', [['fit', h('div', { class: 'c-axes b-now' }, h('b', { class: 'ellip' }, nameRow(now)), h('span', { class: `is-${K.stateOf(now)}` }, value(now))), item?.data ? h('section', { class: 'plotcard' }, fitPlot) : now.status === 'PLOT_ONLY' || !now.manifest_path ? h('div', { class: 'b-large' }, picture(K.pathOf(now), 'large')) : h('div', { class: 'a-none' }, note(item?.error || 'Reading…')), { weight: 1.2, right: [iconBtn('analyze', 'Open in Analyze', () => K.openRow(now)), item?.data ? copy(fitPlot, 6) : null] }],
    chart ? ['values', h('div', { class: 'c-axes' }, all.filter((c) => c.points.length > 1).length > 1 ? list(all.filter((c) => c.points.length > 1).map((c) => [quantityId(c), quantityName(c.label)]), quantityId(q), (v) => { b.quantity = v; emit(); }, { label: 'Value', cls: 'strong' }) : h('b', {}, quantityName(q.label)), h('span', {}, valueRange(q))), h('section', { class: 'plotcard' }, valuePlot), { right: copy(valuePlot, 7) }] : null]);
  if (item?.data) drawPlot(fitPlot, fitFigure(item), { view: b.picked, bottom: 36, top: 8, left: 52 });
  if (!chart) return;
  drawPlot(valuePlot, valueFigure(q), { view: quantityId(q), bottom: 34, top: 8, left: 52 });
  if (!valuePlot._clicks) { valuePlot._clicks = true; valuePlot.on('plotly_click', (e) => { const id = e.points?.[0]?.customdata; if (id) { B().picked = id; emit(); } }); }
}

// ---------------------------------------------------------------- nothing fitted yet
const K_HINT = 'Click to fit only this kind, click others to add them';
// One card per kind of run in the folder; the ones that will be fitted are ticked.
function kindCards(sorts) {
  const words = (t, l) => (t === 'Unreadable' ? many(l.length, 'file') : `${many(l.length, 'run')}${t === 'Scan2D' ? ', only drawn' : ''}`);
  return h('div', { class: 'b-kinds', role: 'group', 'aria-label': 'Kinds of runs' }, sorts.map(([t, l]) => { const on = K.takes(t), pics = [l[0], l[l.length >> 1], l[l.length - 1]].filter((p, i, a) => a.indexOf(p) === i);
    return h('button', { type: 'button', class: `b-sort ${on ? 'on' : ''}`, 'aria-pressed': String(on), disabled: sorts.length < 2, title: K_HINT, onclick: () => K.flipKind(t) }, h('span', { class: `s-pile ${t === 'Scan2D' ? '' : 'is-wide'}` }, t === 'Unreadable' ? h('span', { class: 'u-pic b-none' }, icon('info', 20)) : pics.map((p) => picture(p, 'kinds'))), h('b', {}, typeName(t)), h('small', {}, words(t, l)), h('i', { class: 'b-tick' }, icon('check', 13))); }));
}
function welcome(main, side, dock, o) {
  const here = K.filesHere(), sorts = K.kindsHere(), some = here && sorts.length ? sorts.filter(([t]) => K.takes(t)).reduce((a, [, l]) => a + l.length, 0) + here.length - sorts.reduce((a, [, l]) => a + l.length, 0) : here?.length, n = some, only = o.kinds?.length === 1 ? ` ${typeWords(o.kinds[0])}` : '', name = basename(o.input_dir);
  main.replaceChildren(sheet({ title: 'Batch', body: nothing('Fit a whole folder at once', 'Every run gets the curve of its kind. You see all fits next to each other, with the ones to look at marked, and get one table with every value.',
    row(btn(name ? `Fit ${n ? `${n}${only} run${n === 1 ? '' : 's'}` : 'the runs'} of ${name}` : 'Choose a folder…', name ? K.start : () => K.chooseFolder('input_dir'), { kind: 'main', disabled: !!name && !o.output_dir }), o.output_dir ? btn('Show earlier results', K.readSaved, { kind: 'line', title: `Reads what was saved in ${o.output_dir}` }) : null, gap()),
    h('div', { class: 'b-first' }, h('div', {}, howTool(o, true)), sorts.length ? kindCards(sorts) : null)) }));
  dock.replaceChildren(); side.replaceChildren();
}
