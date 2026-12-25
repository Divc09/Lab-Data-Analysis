// The Day page: everything measured on one day, along a time line and as pictures, and how its values changed over the day.
import { S, emit, openFile } from './state.js';
import { call } from './api.js';
import { h, icon, fmt, fmtDate, fmtTime, basename } from './util.js';
import { btn, iconBtn, pick, list, line, over, switchLine, note, row, gap, table, doing, finding } from './ui.js';
import { largeCards, pageSide, pageDock, sheet, nothing, plotHost, drawPlot, toolShown, showTool } from './pageframe.js';
import { big } from './resultcard.js';
import { picture } from './previews.js';
import { copyText, renderImage, copyImage } from './export.js';
import { displayValue } from './unitdisplay.js';
import { followPlaces, placeNames, runLabel } from './places.js';
import { span } from './runhistory.js';
import { runMenu, peeks, hidePeek, nameOf, mark } from './runs.js';
import * as lib from './library.js';
import { overview, dots, show, rangeText as valueRange, valueFigure, quantityName } from './dayoverview.js';
import { driftOf, driftFigure, driftName, driftTable, COLOR } from './drift.js';
import { AGAINST, RUN_COLORS, comparableKinds, repeatsOf, repeatChoices, againstFirst, repeatsFigure, seriesFigure, repeatsTable, filterNote } from './repeats.js';
import * as A from './dayset.js';
import { panelOpen } from './layout.js';
import { markSign } from './marks.js';

const { D } = A;
export const hasDaySummary = () => !!A.daySummaryRows().length;
export const saveDaySummary = () => A.saveCsv(A.daySummaryRows());
export const copyDaySummary = () => copyText(A.tableText(A.daySummaryRows()), 'Day summary copied');

let chart = null, room = null, scrolled = 0, shownKey = '', roomSays = '';
let sorted = ['time', 1]; // of the table
const R = { id: '', against: 'run', share: false, light: null, asked: '' }, F = { place: 0 }; // what the repeats and the drift show
const open = (p) => { hidePeek(); openFile(p).catch(() => {}); };
const pm = (t) => String(t).replace(/(^|[\s(])-(?=[\d.])/g, '$1−');
// A run pointed at anywhere stands out everywhere.
function point(path) {
  document.querySelectorAll('[data-day-run]').forEach((e) => e.classList.toggle('is-pointed', path != null && e.dataset.dayRun === path));
  if (!chart?.isConnected || !chart._fullLayout) return;
  const hits = path == null ? [] : (chart.data || []).flatMap((t, c) => { const i = t.customdata?.indexOf?.(path) ?? -1; return i < 0 ? [] : [{ curveNumber: c, pointNumber: i }]; });
  try { hits.length ? Plotly.Fx.hover(chart, hits.slice(0, 1)) : Plotly.Fx.unhover(chart); } catch { /* not drawn yet */ }
}
const pointed = (p) => { const card = peeks(p); return { 'data-day-run': p, onpointerenter: (e) => { point(p); card.onpointerenter(e); }, onpointerleave: (e) => { point(null); card.onpointerleave(e); } }; };

export function renderDay({ main, side, dock }) {
  const all = A.folderFiles(), here = S.library.listing;
  if (!all.length) return welcome(main, side, dock, here);
  const days = A.daysOf(all), day = A.currentDay(days), ofDay = A.shownDay(all), files = A.visible(ofDay), steps = ofDay.filter(A.isStep).length, sums = files.map(A.summaryOf), rows = sums.filter((s) => !D.onlyFitted || s.value !== null);
  // Followed through the whole folder, so a particle keeps its number and its place from day to day.
  const places = followPlaces(all), called = placeNames(places, new Map(all.map((r) => [r.path, runLabel(r.info, r.name)]))), groups = grouped(rows, places, called);
  const o = overview(sums), repeats = repeatChoices(comparableKinds(repeatsOf(sums, places, called))), drift = driftOf((here?.groups || []).filter((g) => day === 'all' || A.dayKey(g.start) === day)), scale = A.timeline(sums);
  const tools = [
    ['values', 'Values', 'result', () => valuesTool(o, scale), { hint: 'What every run gave, over the day' }],
    ['time', 'Time', 'clock', () => timeTool(o, sums), { hint: 'How long was spent on what' }],
    ['check', 'To check', 'checks', () => checkTool(o), { hint: 'Failed fits, stopped and unreadable runs', badge: o.look.length || null }],
    repeats.length ? ['repeats', 'Repeats', 'iters', () => repeatsTool(repeats), { hint: 'Each particle that was measured more than once: its first run next to the later ones' }] : null,
    drift ? ['drift', 'Drift', 'measure', () => driftTool(drift), { hint: 'How far each particle moved between the re-hones that found it again' }] : null,
  ].filter(Boolean);
  const tool = S.ui.panel === 'stack' ? null : toolShown('day', tools), charts = [['values', 'Values'], repeats.length && ['repeats', 'Repeats'], drift && ['drift', 'Drift']].filter(Boolean);
  if (charts.some(([id]) => id === tool)) D.chart = tool;
  if (!charts.some(([id]) => id === D.chart)) D.chart = 'values';
  const key = `${S.library.folder}|${day}|${D.by}|${D.look}`, at = days.findIndex((d) => d.key === day), first = sums[0];
  if (room?.isConnected && shownKey) scrolled = shownKey === key ? room.scrollTop : 0;
  shownKey = key;
  // Hundreds of cards are only built again when something on them changed.
  const now = JSON.stringify([key, D.onlyFitted, S.primary, S.ui.fileNames, sorted, rows.map((s) => [s.path, s.status, s.value, s.lines.length, !!s.info.type, S.files[s.path]?.fitStale, S.library.newSince[s.path], s.out, s.star, s.remark])]);
  if (now !== roomSays) room = h('div', { class: 'd-room' }, D.look === 'table' ? dayTable(rows, places, called) : groups.map((g) => section(g, day === 'all')), rows.length ? null : note(D.onlyFitted ? 'No run of this day has a fit yet.' : 'No runs on this day.'));
  roomSays = now;
  main.replaceChildren(sheet({
    title: day === 'all' ? `All ${days.length} days` : new Date(first.time * 1000).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    about: [here.name, `${files.length} run${files.length === 1 ? '' : 's'}`, A.rangeText(first.time, Math.max(...sums.map(A.endOf)), day === 'all'), files.some((r) => !r.info) ? `reading ${files.filter((r) => r.info).length} of ${files.length}` : ''].filter(Boolean).join(' · '),
    right: [days.length > 1 ? dayPicker(days, at, day, all) : null, pick([['cards', 'Pictures'], ['table', 'Table']], D.look, (v) => { D.look = v; emit(); }, { label: 'Shown as' })],
    body: [D.lanes && sums.length > 1 ? lanes(grouped(sums, places, called), scale, main.clientWidth - 190) : null, room],
    bar: [h('div', { class: 'pc-layers' }, layer('Time line', D.lanes, () => { D.lanes = !D.lanes; }), layer('Only fitted runs', D.onlyFitted, () => { D.onlyFitted = !D.onlyFitted; }),
      steps && steps < ofDay.length ? layer(`${steps} re-hone scans`, D.steps, () => { D.steps = !D.steps; }, 'The XY and Z scans each re-hone took to find its particle again. While they are hidden they are not fitted either.') : null),
    h('span', { class: 'c-say' }, 'Sorted', pick([['type', 'by kind'], ['place', 'by particle', 'Runs within 1 µm of the one before count as the same particle']], D.by, (v) => { D.by = v; emit(); }))] }));
  largeCards(room); room.scrollTop = scrolled;
  pageSide(side, 'day', tools, { above: summary(files, sums) });
  const fig = D.chart === 'repeats' ? repeatFigure(repeats) : D.chart === 'drift' ? driftFigure(drift.again[F.place] || drift.again[0]) : (() => { const q = quantity(o); return q && valueFigure(q, A.pauses(sums)); })();
  if (!fig) { dock.replaceChildren(); return; }
  chart ??= plotHost();
  const go = (v) => { D.chart = v; if (panelOpen() && S.ui.showTools && S.ui.panel !== 'stack') showTool('day', v); else emit(); };
  pageDock(dock, 'day', [['chart', h('div', { class: 'c-axes' }, charts.length > 1 ? pick(charts, D.chart, go, { label: 'Picture' }) : null, chartHead(o, repeats, drift)), h('section', { class: 'plotcard' }, chart),
    { right: iconBtn('copy', 'Copy the picture', () => renderImage(structuredClone(chart.figure), { width_in: 8.5, height_in: 4, dpi: 300 }).then(copyImage)) }]]);
  drawPlot(chart, fig, { view: JSON.stringify([key, D.chart, D.quantity, R.id, R.against, R.share, F.place]), bottom: 34, top: 8, left: 52 });
  if (!chart._clicks) {
    chart._clicks = true;
    chart.on('plotly_click', (e) => { const p = e.points?.[0]?.customdata; if (typeof p === 'string') open(p); });
    chart.on('plotly_hover', (e) => { const p = e.points?.[0]?.customdata; document.querySelectorAll('[data-day-run]').forEach((q) => q.classList.toggle('is-pointed', q.dataset.dayRun === p)); });
    chart.on('plotly_unhover', () => document.querySelectorAll('[data-day-run].is-pointed').forEach((q) => q.classList.remove('is-pointed')));
  }
}
const layer = (words, on, flip, title) => h('button', { type: 'button', class: `pc-layer ${on ? 'on' : ''}`, 'aria-pressed': String(!!on), title, onclick: () => { flip(); emit(); } }, words);

function dayPicker(days, i, day, all) {
  const go = (key) => { D.day = key; emit(); lib.requestPeeks(A.shownDay(all).map((r) => r.path)); }; // the chosen day before the rest of the folder
  const step = (by, words) => iconBtn('up', words, () => go(days[i + by].key), { cls: by < 0 ? 'd-back' : 'd-next', disabled: day === 'all' || !days[i + by] || !!D.fitting });
  return h('div', { class: 'd-days' }, step(-1, 'The day before'), list([...days.slice().reverse().map((d) => [d.key, `${fmtDate(d.t)}, ${d.n} run${d.n === 1 ? '' : 's'}`]), ['all', `All ${days.length} days`]], day, go, { label: 'Day', disabled: !!D.fitting }), step(1, 'The day after'));
}

// ---------------------------------------------------------------- runs by kind or by particle
function grouped(sums, places, called) {
  const out = [];
  for (const s of sums) {
    const p = D.by === 'place' ? places.get(s.path) : null, key = D.by !== 'place' ? s.type : p ? `p${p.n}` : 'rest';
    let g = out.find((x) => x.key === key);
    if (!g) out.push(g = { key, place: p, name: D.by !== 'place' ? s.type : p ? called.get(p) || `Particle ${p.n}` : 'Maps and scans', rows: [] });
    g.rows.push(s);
  }
  return D.by === 'place' ? out.sort((a, b) => !a.place - !b.place) : out; // the maps between the runs last
}
const stateOf = (s) => (/FAIL/i.test(s.status) || ['unreadable', 'no data'].includes(s.status) ? 'bad' : /WARN/i.test(s.status) || s.stopped ? 'warn' : s.value !== null ? 'fit' : '');

// One line per group, a block from the start of each run to its last save.
function lanes(groups, scale, width) {
  const flat = groups.length > 14, marks = A.ticks(scale, 100, Math.max(5, 5400 / Math.max(300, width)));
  return h('div', { class: `d-lanes ${flat ? 'is-flat' : ''}`, role: 'group', 'aria-label': 'Time line' },
    h('div', { class: 'd-names' }, groups.map((g) => h('button', { type: 'button', title: `${g.name}\nGo to its ${g.rows.length} run${g.rows.length === 1 ? '' : 's'}`, onclick: () => room.querySelector(`[data-group="${CSS.escape(g.key)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, g.name))),
    h('div', { class: 'd-time' },
      scale.folds.map((f) => h('i', { class: 'd-fold', style: `left:${f.x}%;width:${f.w}%`, title: `${span(Math.round(f.seconds))} without a run` })), marks.map((t) => h('i', { class: 'd-rule', style: `left:${t.x}%` })),
      groups.map((g) => h('div', { class: 'd-lane' }, g.rows.map((s) => { const x = scale.at(s.time), w = scale.at(A.endOf(s)) - x;
        return h('button', { type: 'button', class: `d-run ${stateOf(s)} ${s.out ? 'left-out' : ''}`, style: `left:${x.toFixed(3)}%;width:max(6px, ${w.toFixed(3)}%)`, 'aria-label': `${nameOf(s.path, s.info)}, ${fmtTime(s.time)}`, ...pointed(s.path), onclick: () => open(s.path), oncontextmenu: (e) => { e.preventDefault(); hidePeek(); runMenu(e, s.path); } }); }))),
      h('div', { class: 'd-ticks' }, marks.map((t) => h('span', { class: t.x < 4 ? 'at-start' : '', style: `left:${t.x}%` }, t.day ? h('b', {}, `${t.day} `) : null, t.text)))));
}

function section(g, long) {
  const runs = A.comparableRuns(g.rows), many = g.rows.length > 1;
  return h('section', { class: 'd-group', 'data-group': g.key },
    h('header', {}, h('h2', {}, g.name), h('span', {}, [many ? `${g.rows.length} runs` : '', g.place ? `x ${g.place.x.toFixed(2)}, y ${g.place.y.toFixed(2)} µm`.replaceAll('-', '−') : ''].filter(Boolean).join(' · ')), h('i'),
      runs.length > 1 && runs.length <= A.COMPARE_AT_ONCE ? btn(`Compare ${runs.length === g.rows.length ? 'all ' : ''}${runs.length}`, () => lib.compareRuns(runs), { ic: 'compare', title: 'Lay these runs over each other in Analyze' }) : null),
    h('div', { class: `d-cards ${g.rows.every((s) => s.info.dim === 'scan2d') ? 'is-maps' : ''}` }, g.rows.map((s) => card(s, long))));
}
// What a run says about itself: its result first, else what can be told without a fit.
const words = (s) => (s.lines.length ? s.lines.map(A.lineText) : [(s.info.grid ? s.nothing.split(' · ').pop() : s.nothing) || A.levelText(s) || (['not fitted', 'plot-only'].includes(s.status) ? '' : s.status)]).filter(Boolean).map(pm);
function card(s, long) {
  const [says, ...more] = words(s), dot = s.info.type ? mark(s.path, s.info) : null, name = nameOf(s.path, s.info), kind = `${s.type} · `;
  return h('button', { type: 'button', class: `d-card ${S.primary === s.path ? 'on' : ''} ${s.out ? 'left-out' : ''}`, ...pointed(s.path), onclick: () => open(s.path), oncontextmenu: (e) => { e.preventDefault(); hidePeek(); runMenu(e, s.path); } },
    h('span', { class: 'd-pic' }, picture(s.path, 'day'), dot ? h('i', { class: `run-dot ${dot[0]}` }) : null, markSign(s.path)), h('b', {}, D.by === 'type' && name.startsWith(kind) ? name.slice(kind.length) : name),
    says ? h('span', { class: `d-says ${stateOf(s)}` }, says) : null, more.length ? h('small', {}, more.slice(0, 2).join(' · ')) : null, s.remark ? h('small', { class: 'run-remark' }, s.remark) : null,
    h('small', { class: 'd-when', title: A.timeTitle(s) }, `${s.from ? '' : '≈ '}${long ? `${fmtDate(s.time)}, ` : ''}${fmtTime(s.time)}`, A.endOf(s) > s.time ? h('span', {}, span(Math.round(A.endOf(s) - s.time))) : null, s.light && s.info.type !== 'TimeTrace' ? h('span', { title: s.light }, '488 before') : null));
}
const ORDER = { time: (s) => s.time, name: (s) => nameOf(s.path, s.info).toLowerCase(), kind: (s) => s.type, long: (s) => A.endOf(s) - s.time, value: (s) => `${s.qty}`.padEnd(12) + String(1e15 + (s.value ?? -1e14) * 1e3).padStart(24), r2: (s) => s.r2 ?? -9 };
function dayTable(rows, places, called) {
  const by = ORDER[sorted[0]], list_ = [...rows].sort((a, b) => { const [x, y] = [by(a), by(b)]; return (x < y ? -1 : x > y ? 1 : a.time - b.time) * sorted[1]; });
  const head = (id, text, title) => [sorted[0] === id ? `${text} ${sorted[1] > 0 ? '↑' : '↓'}` : text, title, () => { sorted = [id, sorted[0] === id ? -sorted[1] : 1]; emit(); }];
  const where = (s) => { const p = places.get(s.path); return p ? called.get(p) || String(p.n) : ''; }, some = rows.some(where);
  return table([' ', head('time', 'Start', 'Recorded in the file, or from its name; ≈ is the time it was saved'), head('name', 'Run'), head('kind', 'Kind'), some ? ['Particle', 'By the recorded stage position'] : null, head('long', 'Took', 'From the start to the last save'), head('value', 'Result'), head('r2', 'R²'), ['Also', 'Contrast or change without a fit, light before the run, and why it stopped']].filter(Boolean),
    list_.map((s) => { const [first, ...more] = s.lines.map(A.lineText).map(pm);
      return { cells: [h('span', { class: 'd-small' }, picture(s.path, 'dayrow'), markSign(s.path)), `${s.from ? '' : '≈ '}${fmtTime(s.time)}`, nameOf(s.path, s.info), s.type, ...(some ? [where(s)] : []), A.endOf(s) > s.time ? span(Math.round(A.endOf(s) - s.time)) : '', h('span', { class: `d-says ${stateOf(s)}` }, first || s.nothing || ''), s.r2 === null ? '' : fmt(s.r2, 3), pm([...more, A.levelText(s), s.light, s.stopped && `stopped early: ${s.stopped}`, s.out && 'left out', s.remark].filter(Boolean).join(' · '))], class: s.out ? 'left-out' : null, title: s.path, run: () => open(s.path), ...pointed(s.path) }; }), { label: 'Runs of the day', cls: 'words d-table' });
}

// ---------------------------------------------------------------- the card on top
function summary(files, sums) {
  const can = files.filter(A.fittable), left = A.unfitted(files), done = sums.filter((s) => s.value !== null), rest = can.length - left.length;
  const run = D.fitting ? btn(`Stop, at ${D.fitting}`, () => { D.stop = true; }, { kind: 'line', title: 'Stops after the run that is being fitted' }) : can.length ? btn(left.length ? `Fit ${left.length === can.length ? 'all ' : 'the other '}${left.length}` : 'Fit all again', () => A.fitAll(files), { kind: left.length ? 'main' : '', title: 'Each run with its own settings, or the usual curve of its kind. Maps are left out.' }) : null;
  return h('section', { class: 'rc', role: 'status', 'aria-label': 'The day' }, big('Fitted', can.length ? String(rest) : '–', can.length ? `of ${can.length}` : '', can.length === 1 ? 'run' : 'runs', { right: [run] }),
    row(btn('Save as CSV', () => saveDaySummary().catch(() => {}), { title: 'One line per run, with every value (Ctrl+S)' }), btn('Copy the table', copyDaySummary, { title: 'Ctrl+Shift+C' }), done.length ? doing(done.length === 1 ? 'Put it on a page' : `Put ${done.length} plots on a page`, D.adding && 'Adding…', () => A.addAllPlots(done), { title: 'Adds the fitted plots to the Figure page' }) : null));
}

// ---------------------------------------------------------------- Values
const idOf = (q) => `${q.label}|${q.unit}`;
const quantity = (o) => o.quantities.find((q) => idOf(q) === D.quantity) || o.quantities[0] || null;
const kindFirst = (label) => { const [kind, ...what] = label.split(' · '); const own = what.join(' · ') || label; return [own.charAt(0).toUpperCase() + own.slice(1), what.length ? kind : '']; };
function valuesTool(o, scale) {
  const now = quantity(o);
  if (!now) return note('Nothing to show yet. Fit the runs, or open a folder with time traces, whose change is known without a fit.');
  const choose = (q) => { D.quantity = idOf(q); D.chart = 'values'; emit(); };
  const out = A.daySummaryRows().filter((s) => s.out).length;
  return h('div', { class: 'd-values' }, out ? note(`${out} run${out > 1 ? 's' : ''} left out by hand ${out > 1 ? 'do' : 'does'} not count here.`) : null, o.quantities.map((q) => { const one = q.points.length === 1, [what, kind] = kindFirst(q.label);
    return h('button', { type: 'button', class: q === now ? 'on' : '', 'aria-pressed': String(q === now), title: one ? q.points[0].name : 'Shown below the runs', onclick: () => choose(q) }, h('span', {}, h('b', {}, what), h('small', {}, [kind, one ? '' : `${q.points.length} runs`].filter(Boolean).join(', '))),
      one ? h('em', {}, show(q.points[0].value, q.points[0].error, q.unit)) : [h('em', {}, valueRange(q)), h('i', { html: dots(q, scale.at, 'var(--key)') })]); }));
}
function chartHead(o, repeats, drift) {
  if (D.chart === 'values') { const now = quantity(o); return [list(o.quantities.map((q) => [idOf(q), quantityName(q.label)]), idOf(now), (v) => { D.quantity = v; emit(); }, { label: 'Value', cls: 'strong' }), now.points.length > 1 ? h('span', {}, valueRange(now)) : null]; }
  if (D.chart === 'drift') return [h('span', {}, driftName(drift.again[F.place] || drift.again[0])), h('span', { class: 'd-key' }, Object.entries(COLOR).map(([k, c]) => h('span', { style: `--series:${c}` }, h('i'), k)))];
  const { k, q } = repeatNow(repeats), most = Math.max(...k.particles.map((p) => p.runs.length));
  return [h('span', {}, q.name), R.against === 'run' ? h('span', { class: 'd-key' }, RUN_COLORS.slice(0, most).map((c, i) => h('span', { style: `--series:${c}` }, h('i'), i ? String(i + 1) : 'run 1'))) : null];
}

// ---------------------------------------------------------------- Time and what needs a look
function timeTool(o, sums) {
  const most = Math.max(...o.types.map((t) => t.seconds), 1), all = o.types.reduce((s, t) => s + t.seconds, 0), idle = A.pauses(sums, 0, 900).reduce((s, [a, b]) => s + b - a, 0), unknown = sums.filter((s) => !s.from).length;
  return [h('div', { class: 'd-times' }, o.types.map((t) => h('div', {}, h('b', {}, t.type), h('small', {}, `${t.n} run${t.n === 1 ? '' : 's'}`), h('em', {}, t.seconds ? span(Math.round(t.seconds)) : '–'), h('i', { style: `--part:${(100 * t.seconds) / most}%` })))),
    all ? note(`${span(Math.round(all))} of measuring in all${idle ? `; ${span(Math.round(idle))} in pauses of more than 15 min` : ''}. Counted from the start of each run to its last save.`) : null,
    unknown ? note(`${unknown} run${unknown === 1 ? ' has' : 's have'} no recorded start, so ${unknown === 1 ? 'its' : 'their'} save time is used (marked ≈).`) : null];
}
function checkTool(o) {
  if (!o.look.length) return finding('good', 'Nothing stands out', 'No failed fit, no run that stopped early, no file that cannot be read.');
  return h('div', { class: 'c-runs' }, o.look.map((p) => h('div', { class: 'c-run', ...pointed(p.path) }, h('span', { class: 'c-pic' }, picture(p.path, 'cmp')), h('button', { type: 'button', class: 'c-text', title: p.path, onclick: () => open(p.path) }, h('b', {}, nameOf(p.path)), h('small', {}, h('span', { class: 'warn' }, p.why))))));
}

// ---------------------------------------------------------------- Repeats
const repeatNow = (choices) => choices.find((c) => c.id === R.id) || choices[0];
function repeatFigure(choices) {
  const { k, q } = repeatNow(choices);
  askLight(choices);
  return R.against === 'run' ? repeatsFigure(k.particles, q, R.share) : seriesFigure(k.particles, q, R.against, R.share, R.light);
}
// The 488 light every run had received before, once per set of runs.
function askLight(choices) {
  const paths = [...new Set(choices.flatMap(({ k }) => k.particles.flatMap((p) => p.runs.map((s) => s.path))))], key = paths.join('|');
  if (R.asked === key) return;
  Object.assign(R, { asked: key, light: null });
  call('light_dose', { paths }, { quiet: true }).then((r) => { R.light = new Map(Object.entries(r)); }, () => { R.light = new Map(); }).finally(() => { if (S.view === 'day') emit(); });
}
function repeatsTool(choices) {
  const now = repeatNow(choices), { k, q } = now, { rows, skipped } = againstFirst(k.particles, q), set = (patch) => { Object.assign(R, patch); D.chart = 'repeats'; emit(); };
  const say = (v, e, u) => pm(displayValue(v, e, u).withUnit), mean = (v) => say(Number(v.toPrecision(3)), null, q.unit), signed = (r) => `${r.d > 0 ? '+' : ''}${say(r.d, r.e, q.relative ? '%' : q.unit)}`, dose = ['joules', 'seconds'].includes(R.against), split = rows.some((r) => r.group !== 'All');
  return [
    line('Value', list(choices.map((c) => [c.id, c.name]), now.id, (v) => set({ id: v }), { label: 'Value' })), line('Against', list(Object.entries(AGAINST).map(([id, a]) => [id, a.label]), R.against, (v) => set({ against: v }), { label: 'Against' })),
    switchLine('In % of the first run', R.share, (v) => set({ share: v })),
    rows.length ? [h('h3', { class: 'd-title' }, `${q.relative ? 'Change' : 'Difference'} from the first run`), table([split ? 'Particles' : null, 'Run', ['Pairs', 'Particles with both runs'], q.relative ? 'Change' : 'Difference', ['↑ / ↓', 'Particles where it was higher / lower']].filter((t) => t !== null),
      rows.map((r) => ({ cells: [...(split ? [r.group] : []), r.run, r.n, h('b', {}, signed(r)), `${r.up} / ${r.n - r.up}`], title: `First run: ${mean(r.first)} on average. This run: ${mean(r.later)}.` })), { label: 'Later runs against the first' }), note('The errors come from the scatter between particles, so they say how well the average is known.')] : note('No later run can be compared with a first one.'),
    skipped.length ? note(`Left out, because ${k.kind === 'TimeTrace' ? 'the 488 power or filter' : 'the scan or its pulses'} differed from the first run: ${skipped.join(', ')}.`) : null,
    dose ? note(R.light ? `Light is counted from the exposures recorded in this folder. ${filterNote(k.particles, R.light)}` : 'Reading the 488 exposures of the folder…') : null,
    k.kind === 'TimeTrace' ? note('Levels and changes are above the level with the 488 off, where that was measured.') : null,
    row(btn('Copy the numbers', () => copyText(repeatsTable(k, q, R.light).map((r) => r.join('\t')).join('\n'), 'Data copied'), { ic: 'copy', title: 'One line per run, with the 488 light it had received before' })),
  ];
}

// ---------------------------------------------------------------- Drift
function driftTool(d) {
  const two = (v) => fmt(v, 2), place = d.again[F.place] || d.again[0];
  return [
    over('Particle', list(d.again.map((p, i) => [i, driftName(p)]), F.place, (v) => { F.place = +v; D.chart = 'drift'; emit(); }, { label: 'Particle' })),
    h('h3', { class: 'd-title' }, `All ${d.again.length} particles found again`),
    table([['After', 'Time since the last re-hone'], ['Times', 'How often'], ['xy (µm)', 'Median, and what 9 of 10 stay below'], ['z (µm)', 'Median, and what 9 of 10 stay below']], d.gaps.map((g) => [g.label, g.n, [h('b', {}, two(g.xy)), h('small', { class: 'below' }, `to ${two(g.xy90)}`)], [h('b', {}, two(g.z)), h('small', { class: 'below' }, `to ${two(g.z90)}`)]]), { label: 'Drift by the time between two re-hones' }),
    note(`The median change, and below it what 9 of 10 stay under, from where each re-hone ended in commanded stage coordinates: a coarse move or a trip to another particle in between counts too.${d.lost ? ` ${d.lost} of ${d.runs} re-hones found no particle and are left out.` : ''}`),
    row(btn('Copy the positions', () => copyText(driftTable(place).map((r) => r.join('\t')).join('\n'), 'Data copied'), { ic: 'copy' })),
  ];
}

// ---------------------------------------------------------------- nothing to show
function welcome(main, side, dock, here) {
  const folders = here?.folders || [], recent = (S.settings.recent_folders || []).filter((p) => p !== S.library.folder).slice(0, 8), tile = (p, name) => h('button', { type: 'button', title: p, onclick: () => lib.openFolder(p).catch(() => {}) }, icon('folder', 17), h('span', {}, name));
  main.replaceChildren(sheet({ title: 'Day', body: nothing('What was measured, in order', here ? `${here.name} holds no runs itself.${folders.length ? ' Open one of its folders:' : ''}` : 'Open the folder of a day or of a sample: every run along a time line, with what it gave.',
    row(btn('Choose folder…', lib.chooseFolder, { kind: 'main', ic: 'folder' }), gap()), h('div', { class: 'd-folders' }, folders.length ? folders.slice(0, 60).map((d) => tile(d.path, d.name)) : recent.map((p) => tile(p, basename(p))))) }));
  dock.replaceChildren(); side.replaceChildren();
}
