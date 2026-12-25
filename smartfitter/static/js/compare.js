// The Compare page: every run of a set in one plot, one of their values against time or a setting, and one fit through all.
import { S, emit, commit, compareFile, addCompareItem, active, removeOverlay, addOverlay, openFile } from './state.js';
import { call } from './api.js';
import { h, fmt, num, clone, basename, toast, typeName, typeWords, fmtStamp, tellApart, shortNames } from './util.js';
import { markItems, isOut } from './marks.js';
import { btn, iconBtn, pick, list, line, switchLine, typed, note, care, row, gap, more, part, table, doing, pop, actions, facts, finding } from './ui.js';
import { pageSide, pageDock, sheet, nothing, plotHost, drawPlot, pointOut, whenPointed } from './pageframe.js';
import { big } from './resultcard.js';
import { runPicker } from './overlaypicker.js';
import { picture } from './previews.js';
import { SERIES_SCALES, openRange } from './plotstyle.js';
import { displayValue } from './unitdisplay.js';
import { modelEquation } from './modelinfo.js';
import { settingName, settingTitle } from './trendsettings.js';
import { copyText, renderImage, copyImage } from './export.js';
import { fitAllSeries, updateFilePresentation, sortSeriesByTime, makePrimary, comparisonCSV, downloadComparison, moveFile, fewPoints } from './seriescontrol.js';
import { overlayFigure, trendFigure } from './compareplots.js';
import { addPicture } from './figureset.js';
import { apartTool } from './apart.js';
import * as K from './compareset.js';

let runsPlot = null, trendPlot = null, points = [];
const C = () => S.compare;
export const hasCompareTrend = () => !!trendPlot?.isConnected && K.countedTrendPoints(points).length > 0;
export const hasCompareOverlay = () => !!runsPlot?.isConnected && !!runsPlot.figure?.data.length;
export const saveCompareTrend = () => K.saveCsv(points);
// As it goes on paper: white, and each run under the name the window gives it.
function printed(fig, names) {
  const f = structuredClone(fig), fitted = new Set(f.data.filter((t) => t.meta?.role === 'fit').map((t) => t.meta.run)), pale = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? `${c}4D` : c);
  for (const t of f.data) {
    const { run, role } = t.meta || {}; if (run && names.has(run) && t.showlegend !== false) t.name = names.get(run);
    // As in the window: the fitted curve leads, the line between the points steps back.
    if (role === 'data' && fitted.has(run)) Object.assign(t, { line: { ...t.line, color: pale(t.line.color), width: 1 }, showlegend: false });
    if (role === 'fit') Object.assign(t, { line: { ...t.line, dash: 'solid', width: 2.2 }, showlegend: f.layout.showlegend !== false, name: names.get(run) || t.name });
  }
  return f;
}
const copyPlot = (el, w, height, names) => renderImage(printed(el.figure, names), { width_in: w, height_in: height, dpi: 300 }).then(copyImage);
const namesNow = (set) => { const whole = K.namesOf(set), { shared, own } = tellApart(set.map((p) => whole.get(p))); return { shared, names: new Map(set.map((p, i) => [p, own[i]])) }; };
export const copyCompareOverlay = () => copyPlot(runsPlot, 8.5, 5, namesNow(C().set.filter((p) => compareFile(p))).names);
// The comparison or its trend, put on the Figure page as it is now.
export async function toFigure(what) {
  const { c, set } = K.prepare(), { shared, names } = namesNow(set), t = K.trendNow(set), first = compareFile(set[0]); if (!first) return;
  const fig = what === 'trend' ? trendFigure(t.pts, t, names) : printed(overlayFigure(set), names), subject = shared.split(' · ').slice(1).join(' · ');
  await addPicture(fig, { path: first.path, det: first.detector, overlays: [...new Set(set.slice(1).map(K.itemPath))].filter((p) => p !== first.path), name: [subject, what === 'trend' ? `${K.valueName(c.param)}, trend` : `${set.length} runs`].filter(Boolean).join(', ') });
}

export function renderCompare({ main, side, dock }) {
  const { c, set, traces } = K.prepare(), f = active(), follow = K.following(), t = K.trendNow(set), { shared, names } = namesNow(set);
  points = t.pts;
  if (!set.length) return welcome(main, side, dock, f, follow);
  if (!runsPlot) { runsPlot = plotHost(); trendPlot = plotHost(); }
  if (c.viewFor && c.viewFor !== set.map(K.itemPath).sort().join('|')) Object.assign(c, { view: 'split', viewFor: null }); // only that sweep asked for it
  const swap = c.view === 'trend', fig = overlayFigure(set, names), runsBox = h('section', { class: 'plotcard' }, runsPlot), trendBox = h('section', { class: 'plotcard' }, trendPlot);
  const kind = [...new Set(set.map((p) => typeWords(compareFile(p).info.type)))], many = `${set.length} ${kind.length === 1 ? `${kind[0]} ` : ''}run${set.length === 1 ? '' : 's'}`;
  const subject = shared.split(' · ').slice(1).join(' · '); // what the runs have in common, without their kind
  const about = [h('span', {}, [subject ? many : '', span(set)].filter(Boolean).join(' · ')), ...[...fig.notes, ...(t.otherUnit.length ? [`Another unit, not in the trend: ${t.otherUnit.map((p) => names.get(p)).join(', ')}`] : [])].flatMap((w) => [' · ', h('em', { title: w }, w)])];
  const runsRight = [pick([['overlaid', 'Together', 'All in one plot'], ['waterfall', 'Stacked', 'Each above the one before'], ['grid', 'Side by side', 'One small plot each']], c.layout, (v) => { c.layout = v; emit(); }, { label: 'Arrangement' }), iconBtn('figure', 'Put it on the Figure page', () => toFigure('runs')), iconBtn('copy', 'Copy the picture (Ctrl+Shift+C)', copyCompareOverlay)];
  const trendRight = [iconBtn('figure', 'Put the trend on the Figure page', () => toFigure('trend')), iconBtn('copy', 'Copy the picture', () => copyPlot(trendPlot, 6, 3.6, names))], flip = iconBtn('swap', swap ? 'Put the runs in the large card' : 'Put the trend in the large card', () => { c.view = swap ? 'split' : 'trend'; c.viewFor = null; emit(); });
  main.replaceChildren(swap
    ? sheet({ title: subject || (c.param ? `${K.valueName(c.param)} of ${set.length} runs` : 'Trend'), about, right: [axes(c, t, traces, set), trendRight], body: trendBox, drop: 'compareset' })
    : sheet({ title: subject || many, about, right: runsRight, body: [keys(c, set, names), runsBox], bar: below(c, f, follow, traces, set), drop: 'compareset' }));
  pageDock(dock, 'compare', [swap ? ['runs', 'All runs', runsBox, { right: [runsRight[1], runsRight[2], flip] }] : ['trend', axes(c, t, traces, set), trendBox, { right: [trendRight, flip] }]]);
  const alike = set.filter((p, i) => !K.itemPath(p).startsWith('combined:') && set.findIndex((q) => K.itemPath(q) === K.itemPath(p)) === i);
  pageSide(side, 'compare', [
    ['runs', 'Runs', 'compare', () => runsTool(c, set, names, f, follow), { hint: 'Which runs are compared, their colours and fits', badge: set.length, quiet: true }],
    set.length > 1 ? ['apart', 'Differs', 'process', () => apartTool(alike.map((p) => ({ path: K.itemPath(p), file: compareFile(p), name: names.get(p), color: K.colorOf(p, set.indexOf(p)), on: pointed(p) })), compareFile(set[0]).info.type, (k) => K.trendAgainst(set, k)), { hint: 'The settings that are not the same in all runs' }] : null,
    ['values', 'Values', 'result', () => valuesTool(c, set, names, t, traces), { hint: 'One value of every run, its mean and trend' }],
    ['together', 'One fit', 'layers', () => togetherTool(c, names), { hint: 'One curve through all runs, with values they share' }],
  ], { above: summary(c, set, names, f, follow, t) });
  drawPlot(runsPlot, fig, { rename: names, move: !swap, view: JSON.stringify([c.norm, !!c.logx, c.align, c.layout, c.set, c.hidden]), bottom: 38, top: c.layout === 'grid' ? 24 : 12, edits: { axisTitleText: true } });
  drawPlot(trendPlot, trendFigure(t.pts, t, names), { view: JSON.stringify([c.param, c.against, c.metaKey, c.set]), bottom: 34, top: 8, left: 52, edits: { axisTitleText: true } });
  whenPointed(runsPlot, (run) => point(run)); whenPointed(trendPlot, (run, e) => point(e?.points?.[0]?.customdata ?? null));
  if (!trendPlot._clicks) { trendPlot._clicks = true; trendPlot.on('plotly_click', (e) => { const p = e.points?.[0]?.customdata; if (p) K.toggleSel(p, points); }); }
}
// A run pointed at anywhere (its key, its row, its points) stands out everywhere.
function point(run) { if (runsPlot?.isConnected) pointOut(runsPlot, run); document.querySelectorAll('[data-run-of]').forEach((e) => e.classList.toggle('is-pointed', run != null && e.dataset.runOf === run)); }
const pointed = (p) => ({ 'data-run-of': p, onmouseenter: () => point(p), onmouseleave: () => point(null) });

// "Oct 27 16:14 to Oct 28 15:17, detector 1, contrast"
function span(set) {
  const at = set.map((p) => K.fileTime(p).ms).filter(Number.isFinite).sort((a, b) => a - b), files = set.map(compareFile), one = (get) => { const v = new Set(files.map(get)); return v.size === 1 ? [...v][0] : ''; };
  const when = (ms) => fmtStamp(ms / 1000).slice(0, 16);
  const day = (ms) => when(ms).slice(0, 10), last = at.length > 1 && (day(at[0]) === day(at.at(-1)) ? when(at.at(-1)).slice(11) : when(at.at(-1)));
  return [at.length > 1 ? (when(at[0]) === when(at.at(-1)) ? when(at[0]) : `${when(at[0])} to ${last}`) : at.length ? when(at[0]) : '', one((f) => f.detector.replace('detector', 'detector ')), one((f) => f.mode)].filter(Boolean).join(' · ');
}
// The runs by colour, over the plot: point at one to see it alone, click to take it out of the picture.
function keys(c, set, names) {
  const words = shortNames(set.map((p) => names.get(p)), 36);
  return h('div', { class: 'c-keys', role: 'group', 'aria-label': 'Runs on the plot' }, set.map((p, i) => { const on = !c.hidden.includes(p);
    return h('button', { type: 'button', class: on ? '' : 'is-off', style: `--series:${K.colorOf(p, i)}`, 'aria-pressed': String(on), title: `${K.itemPath(p)}\n${on ? 'Click to hide it here' : 'Click to show it'}`, ...pointed(p), onclick: () => hide(c, p) }, h('i'), h('span', {}, words[i])); }));
}
const hide = (c, p) => { c.hidden = c.hidden.includes(p) ? c.hidden.filter((q) => q !== p) : [...c.hidden, p]; emit(); };
function below(c, f, follow, traces, set) {
  const layer = (key, label, title) => h('button', { type: 'button', class: `pc-layer ${c.show[key] !== false ? 'on' : ''}`, 'aria-pressed': String(c.show[key] !== false), title, onclick: () => { c.show = { ...c.show, [key]: c.show[key] === false }; emit(); } }, label);
  return [h('div', { class: 'pc-layers' }, layer('data', 'Data'), set.some(K.freshResult) ? layer('fit', 'Curves', 'The fit of each run by itself') : null, c.global ? layer('together', 'One fit', 'The curve of the fit through all runs') : null,
    follow && traces ? h('button', { type: 'button', class: `pc-layer ${f.tt.showRolling ? 'on' : ''}`, 'aria-pressed': String(!!f.tt.showRolling), title: 'The rolling mean over the pale raw traces, here and in Analyze', onclick: () => { f.tt.showRolling = !f.tt.showRolling; emit(); } }, `Rolling mean, ${f.tt.rolling} s`) : null),
    h('label', { class: 'c-say' }, 'Height', list([...K.NORMS, traces && ['start', '% of the start']], c.norm, (v) => { c.norm = v; c.normPicked = true; emit(); }, { label: 'Height', title: 'Brings runs of different height to one scale. Only the picture changes, no value.' })),
    K.logHelps(set) || c.logx ? h('label', { class: 'c-say' }, 'x', pick([['', 'Even'], ['log', 'Log', 'Spreads out the crowded short end']], c.logx ? 'log' : '', (v) => { c.logx = !!v; emit(); }, { label: 'x axis' })) : null,
    h('label', { class: 'c-say' }, 'Lined up', list([['none', 'as measured'], ['peak', 'at the peak'], ['fit', 'at the fitted centre']], c.align, (v) => { c.align = v; emit(); }, { label: 'Lined up', title: 'Moves the runs along x until their peaks stand on top of each other' })),
    iconBtn('home', 'Whole plot (double-click on it)', () => Plotly.relayout(runsPlot, Object.fromEntries(Object.keys(runsPlot.layout).filter((k) => /^[xy]axis/.test(k)).map((k) => [`${k}.autorange`, true]))))];
}
// What is plotted against what. The words are the controls.
function axes(c, t, traces, set, rows = false) {
  const set_ = (patch) => { Object.assign(c, patch); emit(); };
  const what = list(t.keys.length ? K.valueOptions(t.keys) : [['', 'Nothing fitted yet']], c.param, (v) => set_({ param: v, paramPicked: true, sel: null }), { label: 'Value', cls: 'strong' });
  const against = list([['time', 'time of the run'], ['meta', 'a saved setting'], ['order', 'order of the runs'], ['name', 'a number in the name']], c.against, (v) => set_({ against: v }), { label: 'Against' });
  const which = c.against === 'meta' ? list(t.settings.length ? t.settings.map((k) => [k, settingTitle(k)]) : [['', set.length > 1 ? 'none differ between these runs' : 'add another run']], c.metaKey, (v) => set_({ metaKey: v, metaPicked: true }), { label: 'Saved setting', title: 'Numbers saved in the files that are not the same in all of them' })
    : c.against === 'name' ? typed(c.namePrefix || '', (v) => set_({ namePrefix: v }), { placeholder: 'letters before it, like Z', width: 150, 'aria-label': 'Letters before the number' }) : null;
  const span_ = traces ? typed(c.traceWindow || '', (v) => set_({ traceWindow: Math.max(0, num(v) || 0) || null }), { numeric: true, unit: 's', placeholder: 'auto', width: 74, title: 'Averaged at the start and at the end of each trace, while the 488 was on. By itself: a quarter of that time, at most 60 s.', 'aria-label': 'Window length' }) : null;
  if (rows) return [line('Value', what), line('Against', against), which ? line(c.against === 'meta' ? 'Setting' : 'Letters before it', which) : null, span_ ? line('Averaged over', span_) : null];
  return h('div', { class: 'c-axes' }, what, h('span', {}, 'against'), against, which, span_ ? h('label', { class: 'c-say' }, 'over', span_) : null);
}

// ---------------------------------------------------------------- the card on top: what the runs say together
const pm = (v, e) => displayValue(v, e, '').text.replace(/^(\(?)-/, '$1−');
const perUnit = (c, t) => { if (c.against === 'time') { const xs = t.sel.map((q) => q.x); return K.slopeTimeUnit(Math.max(...xs) - Math.min(...xs)); } return [(c.against === 'meta' && settingName(c.metaKey || '')[1]) || (c.against === 'order' ? 'run' : 'step'), 1]; };
const unitNow = (c) => (c.trendUnit && c.trendUnit !== 'dimensionless' ? c.trendUnit : '');
function fitButton(c, set, f, follow) {
  const busy = follow ? f?.compareFitting : c.fitting, none = !set.some(K.freshResult);
  if (set.every((p) => fewPoints(compareFile(p)))) return null; // nothing to fit
  const n = none ? 0 : K.unfitted(set).length, how = { left: n > 0 };
  return doing(none ? `Fit all ${set.length}` : n ? `Fit the other ${n}` : 'Fit again', busy && (follow ? 'Fitting…' : `Fitting ${c.fitting}`), () => (follow ? fitAllSeries(f, how) : K.fitAll(how)), { kind: none || n ? 'main' : '', title: n ? 'Fits the runs that have no fit yet; the others stay as they are' : follow ? 'Fits each run as it would be in Analyze' : 'Fits each run of this set' });
}
function summary(c, set, names, f, follow, t) {
  const run = fitButton(c, set, f, follow), s = t.stats, u = unitNow(c), name = c.param && K.valueName(c.param);
  if (!s) { const q = t.sel[0], excluded = !q && t.pts.length > 0; return h('section', { class: 'rc' }, q ? big(name, pm(q.v, q.e).split(' ± ')[0], pm(q.v, q.e).split(' ± ')[1] ? `± ${pm(q.v, q.e).split(' ± ')[1]}` : '', u, { right: [run] }) : big('', excluded ? 'No runs included' : set.length > 1 ? 'Not fitted' : 'One run', '', '', { right: set.length ? [run] : [] }), excluded ? note('Select an eligible run, or count a run again from its run menu.') : set.length < 2 ? note('Add a second run to see how it changes.') : q && K.unfitted(set).length ? note(`Only ${names.get(q.p)} has this value so far.`) : null); }
  if (t.sat?.saturates) { const { A, p, eA, eP } = t.sat, top = Math.max(...t.sel.map((q) => q.x)), w = settingName(c.metaKey || '')[1] || '', [v, e] = pm(p, eP).split(' ± ');
    return h('section', { class: 'rc', role: 'status', 'aria-label': 'All runs together' }, big(`Saturation power, from ${s.n} runs`, v, e ? `± ${e}` : '', w, { right: [run] }),
      facts([['Highest level', `${pm(A, eA)} ${u}`, 'What the brightness tends to at very high power'], [`Reached at ${fmt(top, 4)} ${w}`, `${fmt(100 * top / (top + p), 2)} %`, 'Of the highest level']]),
      note(p > top ? 'The curve bends, but the saturation power lies above the highest power measured, so both numbers are reached by extending the curve.' : 'Half of the highest level is reached at the saturation power: level = A·P/(P + P sat).')); }
  if (t.peak?.found) { const { x0, e0, top, eTop, highest } = t.peak, [what, w = ''] = c.against === 'meta' ? settingName(c.metaKey || '') : [c.against === 'order' ? 'run' : 'number', ''], [v, e] = pm(x0, e0).split(' ± ');
    return h('section', { class: 'rc', role: 'status', 'aria-label': 'All runs together' }, big(`${name}, ${highest ? 'highest' : 'lowest'} at ${what}`, v, e ? `± ${e}` : '', w, { right: [run] }),
      facts([[highest ? 'Highest value' : 'Lowest value', `${pm(top, eTop)} ${u}`], t.peak.chi2r ? ['χ² per run', fmt(t.peak.chi2r, 3), 'About 1: the parabola describes the points within their error bars'] : null]),
      note(`From a parabola through ${t.peak.n} runs. Its place is good near the ${highest ? 'top' : 'bottom'}; far from it the true curve may differ.`)); }
  const [value, err] = pm(s.mean, s.mean_err).split(' ± '), [per, k] = perUnit(c, t), sigma = s.slope_err > 0 ? Math.abs(s.slope) / s.slope_err : null;
  return h('section', { class: 'rc', role: 'status', 'aria-label': 'All runs together' }, big(`${name}, ${s.weighted ? 'weighted mean' : 'mean'} of ${s.n} runs`, value, err ? `± ${err}` : '', u, { right: [run] }),
    facts([s.spread > 0 && s.mean_chi2r > 2 ? ['Spread between runs', `${fmt(s.spread, 2)} ${u}`, 'What their error bars do not explain'] : null,
      s.slope === null || t.zero ? null : ['Change', `${pm(s.slope * k, s.slope_err === null ? null : s.slope_err * k)} ${u} per ${per}`, sigma === null ? '' : `${fmt(sigma, 2)} times its error`],
      t.zero ? ['Per √power', `${pm(t.zero.slope, t.zero.err)} ${u} per √mW`] : null]),
    t.sat ? note('No saturation yet: up to the highest power the brightness grows in step with it.') : null,
    note(t.zero ? 'On resonance the Rabi frequency grows with √power (dotted line). Below it at high power, the amplifier saturates; above it at low power, the drive is off resonance.'
      : sigma === null ? '' : sigma < 2 ? `No clear trend: the change is ${fmt(sigma, 2)} times its error${s.mean_chi2r > 2 ? ', but the runs differ by more than their error bars' : ''}.` : `The change is ${fmt(sigma, 2)} times its error.`),
    t.left ? care(`${t.left} failed fit${t.left > 1 ? 's are' : ' is'} not counted (hollow). Click ${t.left > 1 ? 'one' : 'it'} to count it.`) : null,
    t.out ? note(`${t.out} run${t.out > 1 ? 's' : ''} you left out ${t.out > 1 ? 'do' : 'does'} not count (hollow).`) : null,
    t.twice ? note(`${t.twice > 1 ? `${t.twice} checkpoints do` : 'A checkpoint does'} not count: the finished run is here too.`) : null);
}

// ---------------------------------------------------------------- Runs
function runsTool(c, set, names, f, follow) {
  const draw = () => emit(), graded = !!SERIES_SCALES[f?.style?.palette];
  const all = (e) => pop(e.currentTarget, 'c-all', () => actions([
    ...(follow ? [{ label: 'Oldest first', on: !f.style.fileOrder, run: () => sortSeriesByTime(f) }, { label: 'Newest first', run: () => sortSeriesByTime(f, true) }, { label: 'Colours along one scale', on: graded, title: 'For a series, such as a dose or a temperature. Colours set by hand stay.', run: () => { commit('palette'); f.style.palette = graded ? 'lab' : 'viridis'; emit(); } }, null,
      { label: 'Copy every value', run: () => copyText(comparisonCSV(f, '\t'), 'All values copied') }, { label: 'Save every value as CSV', run: () => downloadComparison(f) }, null] : []),
    { label: 'Show all', disabled: !c.hidden.length, run: () => { c.hidden = []; emit(); } },
    follow ? { label: `Only the run open in Analyze`, risk: true, run: () => { commit('clear comparison'); S.overlays = []; emit(); } } : { label: 'Empty the set', risk: true, run: () => { c.set = []; emit(); } }]), { end: true });
  const waiting = follow && K.isPlot(f) ? Object.keys(S.files).filter((p) => p !== f.path && !S.overlays.includes(p) && K.isPlot(S.files[p]) && S.files[p].info.type === f.info.type) : [];
  return [
    h('div', { class: 'u-row nowrap' }, pick([['analyze', 'As in Analyze', 'The runs on the Analyze plot, with its colours, detector, processing and fits'], ['custom', 'A set of its own', 'Independent of Analyze: also both detectors of a run, or one run processed in two ways']], follow ? 'analyze' : 'custom', K.setSource, { cls: 'wide', label: 'Which runs' }), iconBtn('dots', 'More for all of them', all)),
    h('div', { class: 'c-runs' }, set.map((p, i) => runLine(c, p, i, names, f, follow))),
    waiting.length ? btn(waiting.length === 1 ? `Add the other open ${typeWords(f.info.type)} run` : `Add ${waiting.length} more open ${typeWords(f.info.type)} runs`, () => addOpen(waiting, f), { kind: 'line', ic: 'plus', title: waiting.map(basename).join('\n') }) : null,
    follow ? null : howFitted(c),
    more('c-add', 'Add runs', follow ? runPicker(f, draw) : runPicker(reference(), draw, intoSet(c))),
  ];
}
async function addOpen(paths, f) { commit('add open files'); for (const p of paths) { try { await addOverlay(p, f); } catch (e) { toast(`Cannot compare ${basename(p)}: ${e.message}`, 'err'); } } }
// The set of its own takes any run that is not a map; runs like the ones in it are offered first.
const reference = () => { const f = compareFile(C().set[0]) || active(); return f && K.isPlot(f) ? f : { path: `${S.library.folder || ''}\\`, info: { dim: 'line', type: '' } }; };
const intoSet = (c) => ({ has: (p) => c.set.some((id) => K.itemPath(id) === p), all: true,
  add: async (paths) => { for (const p of paths) { try { addCompareItem(await openFile(p, { primary: false })); } catch (e) { toast(`Cannot add ${basename(p)}: ${e.message}`, 'err'); } } emit(); },
  remove: (p) => { c.set = c.set.filter((id) => K.itemPath(id) !== p); emit(); } });
function howFitted(c) {
  const s = c.spec, set = (patch) => { Object.assign(s, patch); emit(); }, limit = (key, words) => typed(s[key] ?? '', (v) => set({ [key]: num(v) }), { numeric: true, width: 74, placeholder: words, 'aria-label': `Fit ${words}` });
  return part('How they are fitted', line('Curve', list([['Auto', 'by kind of run'], ['GaussianPeaks', 'Gaussian peaks'], ['useOwn', 'as set for each run']], s.model, (v) => set({ model: v }), { label: 'Curve' })),
    s.model === 'GaussianPeaks' ? line('Peaks', pick([1, 2, 3, 4], s.peaks, (v) => set({ peaks: v }))) : null, line('Range', h('span', { class: 'u-row nowrap' }, limit('range_min', 'start'), h('span', { class: 't-to' }, 'to'), limit('range_max', 'end')), { title: 'In the unit saved in the files' }));
}
function runLine(c, p, i, names, f, follow) {
  const o = compareFile(p), r = K.freshResult(p), q = K.trendValues(p)[c.param], on = !c.hidden.includes(p), mine = follow && o.path === f?.path, name = names.get(p), color = K.colorOf(p, i), unit = K.trendNativeUnit([p], c.param), sh = c.align === 'none' ? null : K.alignShift(p);
  const value = fewPoints(o) && !q ? 'too few points to fit' : q ? openRange({ label: '', value: q.v, ranges: q.r && [q.r], unit })?.replace(/^ = /, '') || displayValue(q.v, q.e, unit).withUnit : r ? '–' : c.results?.[p] ? 'settings changed' : o.info.fit_allowed === false ? 'no usual curve' : 'not fitted';
  const paint = (e) => { const v = e.target.value; if (follow) updateFilePresentation(f, S.files[o.path], { color: v }); else { c.items[p].color = v; emit(); } }, take = () => { if (follow) { commit('remove comparison'); removeOverlay(o.path); } else { c.set = c.set.filter((x) => x !== p); emit(); } };
  const other = !follow && o.info.detectors.find((d) => d !== o.detector), kept = c.items[p]?.linked === false;
  const menu = (e) => pop(e.currentTarget, `c-run:${p}`, () => actions([
    { label: 'Open it in Analyze', run: async () => { if (follow && !mine) makePrimary(f, S.files[o.path]); else await openFile(o.path); S.view = 'analyze'; emit(); } },
    ...(follow ? [{ label: 'Move up', disabled: !i, run: () => moveFile(f, S.files[o.path], -1) }, { label: 'Move down', disabled: i === c.set.length - 1, run: () => moveFile(f, S.files[o.path], 1) }] : [
      other ? { label: `Add its ${other.replace('detector', 'detector ')}`, run: () => { addCompareItem(S.files[o.path], { detector: other }); emit(); } } : false,
      { label: 'Keep its processing as it is now', on: kept, disabled: kept, title: 'Later changes in Analyze no longer touch this one, so the same run can stand here twice, processed in two ways', run: () => keep(c, p, o) }]),
    null, ...markItems([o.path], e.currentTarget), null,
    { label: 'Show the file in its folder', run: () => call('reveal', { path: o.path }) }, null, { label: 'Take it out', risk: true, disabled: mine, title: mine ? 'This is the run open in Analyze' : '', run: take }]), { end: true });
  return h('div', { class: `c-run ${on ? '' : 'is-off'} ${isOut(o.path) ? 'left-out' : ''}`, style: `--series:${color}`, ...pointed(p) },
    h('label', { class: 'c-pic', title: 'Colour' }, picture(o.path, 'cmp'), h('input', { type: 'color', value: color, 'aria-label': `Colour of ${name}`, onchange: paint })),
    h('button', { type: 'button', class: 'c-text', title: `${o.path}\n${on ? 'Click to hide it here' : 'Click to show it'}`, 'aria-pressed': String(on), onclick: () => hide(c, p) }, h('b', {}, name),
      h('small', { class: isOut(o.path) ? '' : r?.status === 'FAIL' ? 'bad' : r?.status === 'WARN' || (!r && c.results?.[p]) ? 'warn' : '' }, value, isOut(o.path) ? h('i', {}, 'left out') : null, mine ? h('i', {}, 'open in Analyze') : null, kept ? h('i', {}, 'processing kept') : null, sh ? h('i', {}, `moved by ${sh < 0 ? '−' : '+'}${fmt(Math.abs(sh), 4)}`) : null)),
    iconBtn('dots', `More for ${name}`, menu, { size: 15 }));
}
async function keep(c, id, f) {
  const item = c.items[id]; Object.assign(item, { linked: false, proc: clone(f.proc), spec: clone(f.fitSpec), mode: f.mode, data: {} });
  item.data[f.detector] = await call('load', { path: f.path, detector: f.detector, mode: f.mode, proc: f.proc }); emit();
}

// ---------------------------------------------------------------- Values
function valuesTool(c, set, names, t, traces) {
  const s = t.stats, u = unitNow(c), byTime = c.against === 'time', x = (q) => `${fmt(q.x, 5)}`, xName = c.against === 'meta' && c.metaKey ? settingName(c.metaKey) : null;
  const bare = byTime || t.pts.every((q) => names.get(q.p) === [x(q), xName?.[1]].filter(Boolean).join(' ')); // the name already says it
  const chi = (v) => (Number.isFinite(v) ? fmt(v, 3) : null);
  return [
    axes(c, t, traces, set, true),
    t.pts.length ? table(['', bare ? null : [xName ? xName[1] || 'setting' : c.against === 'order' ? 'no.' : 'number', xName?.[0]], u || 'value', '±'].filter((q) => q !== null), t.pts.map((q) => { const [v, e, why] = K.valueAndError(q), i = set.indexOf(q.p), counts = t.sel.includes(q);
      return { cells: [h('span', { class: 't-key', style: `--series:${K.colorOf(q.p, i)}` }, h('i'), names.get(q.p)), ...(bare ? [] : [x(q)]), v, h('span', { title: why }, e || '-')], on: counts && !!c.sel?.includes(q.p), class: counts ? 'runs-it' : 'runs-it is-left', title: `${K.itemPath(q.p)}\n${q.out ? 'Left out by hand; count it again from its run menu' : counts ? 'Click to leave it out of the mean' : 'Click to count it'}`, run: () => K.toggleSel(q.p, t.pts), ...pointed(q.p) }; }), { label: 'Value of every run', cls: 'c-values' })
      : note(set.some(K.freshResult) ? 'There is no number to plot against. Choose something else after “against”.' : 'Fit the runs to see how a value changes between them.'),
    set.length ? [row(btn('Copy', () => copyText(K.trendTable(t.pts), 'Counted table copied'), { ic: 'copy', disabled: !t.sel.length }),
      btn('Save as CSV', () => K.saveCsv(t.pts), { disabled: !t.sel.length, title: 'Only points counted in the displayed trend' }), gap(),
      c.sel ? btn('Count eligible runs', () => { c.sel = null; emit(); }) : null),
      row(btn('Save audit CSV', () => K.saveCsv(t.pts, { audit: true }), { title: 'All comparison runs, including missing values, exclusions and reasons' })),
      note(t.sel.length ? `Trend export: ${t.sel.length} counted of ${set.length} run${set.length === 1 ? '' : 's'}. Audit includes all runs and exclusion reasons.` :
        'No counted points to export. Save the audit CSV to inspect excluded or missing values.')] : null,
    c.param in K.TRACE_VALUES ? note(K.windowNote(t.pts)) : null,
    s ? part('Mean and trend', t.curved ? line('Curve', pick([['', 'Saturation', 'A·P/(P + P sat), through zero; every run counts the same'], ['line', 'Straight line']], c.trendCurve || '', (v) => { c.trendCurve = v; emit(); }, { label: 'Curve' })) : t.peak || c.trendCurve === 'line' ? line('Curve', pick([['', 'Peak if there is one', 'A parabola, when the values clearly bend and its top lies between the points'], ['line', 'Straight line']], c.trendCurve || '', (v) => { c.trendCurve = v; emit(); }, { label: 'Curve' })) : null, switchLine('Weigh by error bars', c.trendWeighted !== false, (v) => { c.trendWeighted = v; emit(); }),
      facts([['χ² per run, all equal', chi(s.mean_chi2r), 'About 1: the runs agree within their error bars. Well above 1: they differ.'], ['χ² per run, straight line', chi(s.chi2r)], t.zero ? ['χ² per run, through zero', chi(t.zero.chi2r)] : null]),
      note(s.weighted ? 'Each weight is 1/(error² + spread²), an uneven error taken on the side of the line. The spread is what the error bars do not explain.' : c.trendWeighted === false ? 'Every run counts the same; the errors come from the scatter.' : 'Some runs have no error bar, so every run counts the same; the errors come from the scatter.')) : null,
  ];
}

// ---------------------------------------------------------------- One fit through all runs
function togetherTool(c, names) {
  const g = c.gf, vis = K.fitSet(), res = c.global?.res, params = K.GF_MODELS[g.model], against = res?.sharing_p != null && res.sharing_p < 0.05, separate = res && /not supported/.test(res.verdict), file = (i) => names.get(c.global.ids[i]) || basename(res.datasets[i].path), own = res ? res.param_names.filter((n) => !res.shared_names.includes(n)).slice(0, 3) : [];
  const cell = (n, v, e) => { const [a, b] = K.gfText(res, n, v, e).split(' ± '); return b ? [a, h('small', { class: 'below' }, `± ${b}`)] : a; };
  return [
    line('Curve', list(Object.keys(K.GF_MODELS).map((m) => [m, K.gfLabel(m)]), g.model, (v) => { Object.assign(g, { model: v, userSet: true, shared: [K.GF_DEFAULT_SHARED[v]] }); c.global = null; emit(); }, { label: 'Curve' })),
    h('div', { class: 't-eq' }, modelEquation(K.gfModel(g.model)).replace(/^background \+ Σ\((.*)\)$/, 'background + $1').replaceAll('_i', '')),
    h('div', { class: 'u-over' }, h('span', { class: 'u-label' }, 'The same in all runs'), h('div', { class: 't-tags', role: 'group', 'aria-label': 'Shared values' }, params.map((n) => { const on = g.shared.includes(n); return h('button', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), onclick: () => { g.shared = on ? g.shared.filter((q) => q !== n) : [...g.shared, n]; emit('insp'); } }, n); }))),
    row(doing(vis.length > 1 ? `Fit ${vis.length} runs together` : 'Fit runs together', c.gfBusy && 'Fitting…', K.runGlobal, { kind: 'main', disabled: vis.length < 2, title: vis.length < 2 ? 'Needs at least two included runs' : 'Hidden and left-out runs are not fitted' })),
    K.visibleSet().length > vis.length ? note(K.visibleSet().some((p) => isOut(K.itemPath(p))) ? 'Runs you left out, and checkpoints of finished runs, are not fitted.' : 'A checkpoint is left out: the finished run is here too.') : null,
    !res ? note('Points are weighted by their error over 5 or more iterations, else by the photon counts. Without either, a run with more noise counts less.') : null,
    res ? part('Shared', res.shared_names.length ? facts(res.shared_names.map((n) => [n, K.gfText(res, n, res.shared[n].value, res.shared[n].error)])) : note('Nothing shared: every run has its own values.'),
      h('div', { class: 't-finds' }, finding(against || separate ? 'care' : 'good', against ? 'One shared value is misleading' : separate ? 'Better fitted one by one' : 'Sharing fits', [res.verdict, against ? 'The runs differ by more than their noise explains.' : ''].filter(Boolean).join(' ')),
        res.at_bound?.length ? finding('care', `At a limit: ${res.at_bound.join(', ')}`, 'That value and its error cannot be trusted.') : null, res.success ? null : finding('care', 'The fit did not settle', 'The search stopped before it converged.'))) : null,
    res && own.length ? part('Of each run', table(['', ...own, 'R²'], res.datasets.map((d, i) => ({ cells: [h('span', { class: 't-key', style: `--series:${K.colorOf(c.global.ids[i], c.set.indexOf(c.global.ids[i]))}` }, h('i'), file(i)), ...own.map((n) => cell(n, d.params[n], d.errors[n])), fmt(d.r2, 3)], title: d.path, ...pointed(c.global.ids[i]) })), { label: 'Values of each run', cls: 'c-values' })) : null,
    res ? more('c-gf', 'How sure, and compared with separate fits',
      res.shared_names.length ? table(['Fitted one by one', ...res.shared_names], res.independent.datasets.map((d, i) => ({ cells: [file(i), ...res.shared_names.map((n) => cell(n, d.params[n], d.errors[n]))], title: res.datasets[i].path }))) : null,
      facts([['ΔAIC', fmt(res.delta_aic, 4), 'Shared minus separate; below zero speaks for sharing'], ['ΔBIC', fmt(res.delta_bic, 4), 'Shared minus separate; below zero speaks for sharing'], res.sharing_p == null ? null : ['p', K.pText(res.sharing_p).replace(/^= /, ''), 'How often runs that truly share these values would differ at least this much (F test)'], ['sem', 'shot'].includes(res.weighting) ? ['χ² per free point', fmt(res.reduced_chi2, 4)] : null]),
      note({ sem: 'Points are weighted by their error over the iterations.', shot: 'Points are weighted by their shot noise, from the saved photon counts, because some runs have too few iterations.', scatter: `Each run is weighted by its own scatter (${(res.scatter || []).map((v) => fmt(v, 2)).join(', ')}), because their noise differs.`, equal: 'All points count the same.' }[res.weighting])) : null,
    res ? row(btn('Copy the results', () => copyText(K.globalTable(res), 'Results of the shared fit copied'), { ic: 'copy', title: `x in ${res.calculation_units?.x || 'the saved unit'}, y in ${res.calculation_units?.y || 'the saved unit'}` })) : null,
  ];
}

// ---------------------------------------------------------------- nothing to compare yet
function welcome(main, side, dock, f, follow) {
  const map = follow && f?.info.dim === 'scan2d', c = C(), draw = () => emit(), open = Object.keys(S.files).filter((p) => K.isPlot(S.files[p]));
  main.replaceChildren(sheet({ title: 'Compare', body: nothing(map ? 'The open run is a map' : 'Put runs over each other', map ? 'Two maps go on top of each other in Analyze, under Overlay. Lines and curves are compared here.' : 'See how a value changes between runs, or fit one curve through all of them.',
    row(map ? btn('Open the map overlay', () => import('./side.js').then((m) => m.openTool('mapcmp')), { kind: 'line' }) : null, open.length ? btn(`Compare the ${open.length > 1 ? `${open.length} ` : ''}open run${open.length > 1 ? 's' : ''}`, () => { if (follow) K.setSource('custom'); open.forEach((p) => addCompareItem(S.files[p])); emit(); }, { kind: 'main' }) : null),
    h('div', { class: 'p-choose' }, runPicker(reference(), draw, { ...intoSet(c), add: (paths) => { if (K.following()) K.setSource('custom'); return intoSet(c).add(paths); } }))), drop: 'compareset' }));
  dock.replaceChildren(); side.replaceChildren();
}
