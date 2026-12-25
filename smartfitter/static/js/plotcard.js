// The card around the plot: whose data it is and what is shown of it above, the layers and the pointer below,
// what is pointed at in the corner. The plot itself is drawn in analyze.js.
import { setMode } from './fitting.js';
import { h, fmt, toast, tellApart, shortNames } from './util.js';
import { S, emit, commit, detLabel, errorBars, currentResult } from './state.js';
import { btn, iconBtn, pick, list, toggle, line, switchLine, more, pop, actions } from './ui.js';
import { titleRunLabel } from './runlabels.js';
import { setUi, panelOpen, mapFocusActive, toggleMapFocus } from './layout.js';
import { headline } from './headline.js';
import { baseStyle, MODE_LABEL, friendlyAxis } from './plotstyle.js';
import { fftAvailability } from './plot1d.js';
import { unitOptions, xDisplay, prettyUnit } from './unitdisplay.js';
import { comparisonFiles, fileKeys, filePresentation, freezeFollowers, updateFilePresentation } from './seriescontrol.js';
import { isNormalizedT1, isDirectT1, t1Normalization, displaySpace } from './fitdisplay.js';
import { openOverlayPicker } from './overlaypicker.js';
import { lightOf, lightStart, lightSummary } from './ttlight.js';
import { displayMap, nearest, lineLength, linecuts, crossFileSource, CMAP_GRADIENT } from './plot2d.js';
import { measuredHere, kinds } from './mapmarks.js';
import { typeOver, applyPlotlyEdit } from './ploteditor.js';
import { editorEntries, openSeriesEditor } from './editpanel.js';
import { finiteExtent, crowdsAtStart } from './numeric.js';
import { asSaved } from './screenlook.js';
import { copyText } from './export.js';
import { outdatedTools } from './science.js';
import { shelf } from './dock.js';
import * as A from './analyze.js';
import { markOf, markable, toggleMark, remarkPop } from './marks.js';

const kindOf = (f) => (f.info.dim === 'scan2d' ? '2d' : f.info.type === 'TimeTrace' ? 'tt' : '1d');
const minus = (v) => String(v).replace('-', '−');

// ---------------------------------------------------------------- above the plot
const MODES = ['contrast', 'signal', 'reference', 'difference'];
export const titleOf = (f) => titleRunLabel(f.path, f.info);

function about(f) {
  const i = f.info, m = i.metadata || {}, out = [], say = (text, title, care) => text && out.push({ text, title, care });
  if (m.run_stopped || m.run_status === 'aborted') say('Stopped early', [m.run_stopped, m.acquisition_error_message].filter(Boolean).join('. ') || 'From the status and console output saved with the run', true);
  if (i.irregular && i.type !== 'TimeTrace') say('Uneven sampling', 'The points are not evenly spaced, so there is no FFT.', true);
  const its = f.data[f.detector]?.iterations, used = its && its.selected.length !== its.count;
  if (i.combined) say(`Pooled, ${its?.selected.length ?? 0} iterations`);
  else if (used) say(`Mean of ${its.selected.length} of ${its.count} iterations`, 'Left out by hand: Iterations', true);
  if ((m.save_type === 'checkpoint' || m.run_status === 'checkpoint') && m.target_iterations > 1) say(`${m.completed_iterations} of ${m.target_iterations} iterations so far`, 'A checkpoint of a run that had not finished');
  else if (m.target_iterations > 1) say(m.completed_iterations === m.target_iterations ? `${m.target_iterations} iterations` : `${m.completed_iterations} of ${m.target_iterations} iterations`);
  if (f.fit[f.detector]?.provenance?.fit_target === 'smoothed') say('Fitted to smoothed data', 'Neighbouring points are no longer independent: the errors come out too small.', true);
  const old = outdatedTools(f); if (old) say(`${old} check${old > 1 ? 's' : ''} from earlier settings`, 'Results of the tools that were made with other settings than the ones shown now. Run them again.', true);
  if (i.dim === 'scan2d') { const d = f.data[f.detector]?.map; if (d) mapSize(d).forEach((t) => say(t)); }
  else {
    const x = f.data[f.detector]?.raw?.x || [], [lo, hi] = finiteExtent(x);
    if (x.length && i.type === 'TimeTrace') { say(`${fmt(hi - lo, 4)} s`, `${x.length} samples`); say(lightSummary(f), 'From the switch log saved with the trace. The power is the setpoint at the laser head, before any filter.'); }
    else if (x.length) { const u = xDisplay(f, comparisonFiles(f)); say(`${x.length} points`, `${fmt(lo * u.scale, 5)} to ${fmt(hi * u.scale, 5)} ${prettyUnit(u.unit)}`); }
  }
  if (i.type === 'CustomSequence') say(m.scan_notes || m.notes, 'Notes saved with the scan');
  if (/^DEER/.test(i.type)) for (const [k, name, unit, factor, own] of [['tau_ns', 'τ', 'ns', 1, 'DEERDecay'], ['rf2_frequency_ghz', 'RF2', 'MHz', 1e3, 'DEERFrequency'], ['rf2_duration_ns', 'RF2 pulse', 'ns', 1, 'DEERDuration']])
    if (m[k] && i.type !== own) say(`${name} ${fmt(m[k] * factor, 5)} ${unit}`);
  if (i.settings?.rf) say(`RF ${i.settings.rf} GHz`);
  if (m.laser488_exposure_s) say(`488 for ${fmt(m.laser488_exposure_s, 3)} s${m.laser488_exposure_mW ? ` at ${fmt(m.laser488_exposure_mW, 3)} mW` : ''}`, 'Timed 488 exposure inside this run; the times are under Info');
  const moved = new Set((i.axes || []).map((a) => String(a).trim().toLowerCase())), stage = Object.entries(i.stage || {}).filter(([a]) => !moved.has(a));
  if (stage.length) say(`stage ${stage.map(([, v]) => minus(v.toFixed(2))).join(', ')} µm`, `Stage at the start: ${stage.map(([a, v]) => `${a} ${minus(v.toFixed(3))} µm`).join(', ')}${stage.length < 3 ? '. Axes this scan moved are left out.' : ''}`);
  if (i.reference_only) say('Reference only');
  return out;
}
// "21 × 11 pixels", "x 19 to 21, y −2.3 to −1.3 µm": x before y, whichever of them runs along the screen.
function mapSize(m) {
  const axes = [[m.x_label, m.x], [m.y_label, m.y]].map(([label, v]) => {
    const [name, unit = ''] = friendlyAxis(label).split(' ['), letter = /^(?:Stage )?([XYZ])$/i.exec(name)?.[1].toLowerCase(), [lo, hi] = finiteExtent(v);
    return { name: letter || name, letter, unit: unit.replace(']', ''), n: v.length, lo, hi };
  });
  const stage = axes.every((a) => a.letter && a.unit === axes[0].unit); if (stage) axes.sort((a, b) => (a.letter < b.letter ? -1 : 1));
  return [`${axes.map((a) => a.n).join(' × ')} pixels`, axes.map((a) => `${a.name} ${minus(fmt(a.lo, 5))} to ${minus(fmt(a.hi, 5))}${stage || !a.unit ? '' : ` ${a.unit}`}`).join(', ') + (stage ? ` ${axes[0].unit}` : '')];
}

// With the tools put away the fitted value stands beside the name, so it is never out of sight.
function valueHere(f) {
  const said = S.ui.showTools && panelOpen() ? '' : headline(f);
  return said ? h('button', { type: 'button', class: 'pc-value', title: 'Show the whole result', onclick: () => { S.editor.open = false; setUi({ showTools: true, panelOpen: true }); } }, said) : null;
}

// The star and the remark: they come up with the pointer, and stay once there is one.
function ownWords(f) {
  if (!markable(f.path)) return null;
  const m = markOf(f.path), star = m.mark === 'star', out = m.mark === 'out';
  return h('span', { class: `pc-own ${m.mark || m.remark ? 'has' : ''}` },
    out ? h('button', { type: 'button', class: 'pc-out', title: 'Does not count in averages and trends. Click to count it again.', onclick: () => toggleMark([f.path], 'out') }, 'Left out') : iconBtn(star ? 'starred' : 'star', star ? 'Take the star off' : 'Star this run', () => toggleMark([f.path], 'star'), { size: 15, cls: `star ${star ? 'on' : ''}` }),
    m.remark ? h('button', { type: 'button', class: 'pc-word', title: `${m.remark}\nClick to change it`, onclick: (e) => remarkPop(e.currentTarget, [f.path]) }, m.remark) : iconBtn('remark', 'Write a remark', (e) => remarkPop(e.currentTarget, [f.path]), { size: 15 }));
}

export function plotHead(f) {
  const i = f.info, bits = about(f), modes = MODES.filter((m) => i.observables.includes(m)), dets = i.detectors;
  const setDet = (d) => { commit('detector'); f.detector = d; emit(); };
  return h('header', { class: 'pc-head' },
    h('div', { class: 'pc-name' }, h('div', { class: 'pc-line' }, h('h1', { title: f.path }, titleOf(f)), valueHere(f), ownWords(f)),
      h('p', { title: bits.map((b) => (b.title ? `${b.text}: ${b.title}` : b.text)).join('\n') }, bits.map((b, n) => [n ? ' · ' : null, b.care ? h('em', {}, b.text) : b.text]))),
    h('div', { class: 'pc-shown' },
      dets.length > 1 ? pick(dets.map((d) => { const l = detLabel(f, d), short = /^Detector (\d)$/.exec(l)?.[1]; return [d, short || l, `Detector: ${l}`]; }), f.detector, setDet, { label: 'Detector' }) : null,
      modes.length > 1 ? [h('div', { class: 'if-wide' }, pick(modes.map((m) => [m, MODE_LABEL[m]]), f.mode, (m) => setMode(f, m), { label: 'What is plotted' })),
        h('div', { class: 'if-slim' }, list(modes.map((m) => [m, MODE_LABEL[m]]), f.mode, (m) => setMode(f, m), { label: 'What is plotted' }))] : null),
    h('div', { class: 'pc-do' },
      kindOf(f) === '2d' ? btn(mapFocusActive() ? 'Restore layout' : 'Focus map', toggleMapFocus,
        { kind: 'line', 'data-map-focus': 'true', on: mapFocusActive(), title: mapFocusActive() ? 'Restore the previous layout (Esc or Ctrl+.)' : 'Expand the map by temporarily hiding surrounding panels (Ctrl+.)' }) : null,
      iconBtn('edit', 'Edit plot: series, axes, text, style\nRight-click for its pages. Double-click a name on the plot to change it in place.', () => { S.editor.open = !S.editor.open; if (S.editor.open) setUi({ showTools: true, panelOpen: true }, { redraw: false }); emit(); },
        { on: S.editor.open, oncontextmenu: (e) => { e.preventDefault(); pop(e.currentTarget, 'editpages', () => actions(editorEntries(f).map(([tab, label]) => ({ label, run: () => { S.editor.open = true; S.editor.tab = tab; emit(); } }))), { cls: 'menu', end: true }); } }),
      iconBtn('table', 'Copy data\nProcessed data, fit and residuals as a table', () => A.copyData(f)),
      iconBtn('copy', 'Copy figure (Ctrl+Shift+C)\nAs it will be saved: white, 300 dots per inch', () => A.copyFigure(f))));
}

// Several runs: their colours and names over the plot. Point at one to see it alone; click hides it, double-click names it.
const traceRun = (key, f) => (/^(?:data|fit|band|conf|smooth|iter|meanSd)$|^tt:|^fit:/.test(key) ? f.path : /^ov[a-z]*:/i.test(key) ? key.slice(key.indexOf(':') + 1) : null);
export function pointAt(f, path) {
  document.querySelectorAll('.pc-keys [data-run-of]').forEach((e) => e.classList.toggle('is-pointed', path != null && e.dataset.runOf === path));
  const el = A.plotDiv(); for (const g of el.querySelectorAll('.scatterlayer .trace')) { const key = el._fullData?.[g.__data__?.[0]?.trace?.index]?.meta?.key || '', run = traceRun(key, f); g.style.transition = 'opacity .18s'; g.style.opacity = path == null || !run || run.startsWith(path) ? '' : .12; }
}
export const keyed = (f) => !asSaved() && kindOf(f) !== '2d' && comparisonFiles(f).length > 1;
export function runKeys(f) {
  if (!keyed(f)) return null;
  const files = comparisonFiles(f), looks = files.map((o) => filePresentation(f, o)), own = shortNames(tellApart(looks.map((l) => l.label)).own, 36);
  return h('div', { class: 'c-keys pc-keys', role: 'group', 'aria-label': 'Runs on the plot' }, files.map((o, i) => { const look = looks[i], [dk, fk] = fileKeys(f, o.path), on = f.style.series?.[dk]?.visible !== false;
    const hide = () => { commit(on ? 'hide a run' : 'show a run'); f.style.series ||= {}; for (const k of [dk, fk]) f.style.series[k] = { ...(f.style.series[k] || {}), visible: !on }; emit(); };
    return h('button', { type: 'button', class: on ? '' : 'is-off', style: `--series:${look.color}`, 'data-run-of': o.path, 'aria-pressed': String(on), title: `${look.label}\n${on ? 'Click to hide it' : 'Click to show it'}. Double-click to rename it, right-click for its look.`, onmouseenter: () => pointAt(f, o.path), onmouseleave: () => pointAt(f, null),
      onclick: hide, oncontextmenu: (e) => { e.preventDefault(); openSeriesEditor(f, dk, e.clientX, e.clientY); },
      ondblclick: (e) => typeOver(e.currentTarget.getBoundingClientRect(), look.label, (label) => updateFilePresentation(f, o, { label })) }, h('i'), h('span', {}, own[i])); }));
}

// ---------------------------------------------------------------- layers
// Each layer as a small drawing in the colour it has on the plot.
const CURVE = 'M1 12C6 6 11 4 25 3', svg = (body) => { const s = h('span', { class: 'u-sketch', html: `<svg viewBox="0 0 26 15" width="26" height="15" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>` }); return s; };
const dots = (pts, c = '--d1', r = 1.5) => pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="var(${c})"/>`).join('');
const path = (d, c, w = 1.5, more = '') => `<path d="${d}" stroke="var(${c})" stroke-width="${w}" ${more}/>`;
const ALONG = [[2, 11.6], [6, 7.6], [11, 5.6], [17, 3.2], [23.5, 3.6]];
const SKETCH = {
  data: path('M2 11.6 6 7.6 11 5.6 17 3.2 23.5 3.6', '--d1', 1, 'opacity=".45"') + dots(ALONG), fit: path(CURVE, '--dfit', 2), band: path(CURVE, '--d1', 7, 'opacity=".28"') + path(CURVE, '--d1', 1.1),
  logx: path('M2 13V9M9 13V9M14 13V9M18 13V9M21 13V9M23.5 13V9', '--mute', 1.2) + path('M1 13H25', '--mute', 1) + path('M2 7C8 6 12 1.5 25 1.5', '--d1', 1.4),
  res: path('M1 7.5H25', '--faint', .9) + path('M5 7.5V3.5M10 7.5V10.5M15 7.5V5M21 7.5V12', '--d1', .9) + dots([[5, 3.5], [10, 10.5], [15, 5], [21, 12]], '--d1', 1.35),
  iter: [['M1 13C5 5 12 7 25 2', .9], ['M1 11C6 9 9 3 25 5', .6], ['M1 12C8 4 14 8 25 1.5', .4]].map(([d, a]) => path(d, '--d3', 1, `opacity="${a}"`)).join(''),
  __both: path(CURVE, '--d1', 1.5) + path('M1 13.5C8 10 14 9 25 8', '--d2', 1.5), smooth: path('M1 11C5 13 7 4 12 6S19 2 25 4', '--ink2', 1.6), meanSd: path(CURVE, '--d1', 9, 'opacity=".2"') + path(CURVE, '--d1', 1),
  conf: path(CURVE, '--dfit', 7, 'opacity=".25"') + path(CURVE, '--dfit', 1.1), envelope: path('M1 2C8 6 14 7 25 7', '--d2', 1.2, 'stroke-dasharray="3 2"') + path('M1 13C4 0 6 15 9 4S14 11 17 6 21 9 25 7.4', '--d1', 1.1),
  sigref: path('M1 4C8 5 16 4 25 5', '--d2', 1.4) + path('M1 11C8 9 16 11 25 10', '--d3', 1.4), fft: path('M1 13H8L10.5 2 13 13H25', '--d1', 1.4), peaks: path('M1 3C8 3 9 12 13 12S18 3 25 3', '--d1', 1.3) + path('M13 1V14', '--d2', 1, 'stroke-dasharray="2 2"'),
  picked: path('M1 3C8 3 9 11 13 11S18 3 25 3', '--d1', 1.3) + path('M10.5 8.5 15.5 13.5M15.5 8.5 10.5 13.5', '--dfit', 1.4), rolling: path('M1 5 3 9 5 3 7 10 9 5 12 9 14 4 17 11 19 6 22 10 25 6', '--faint', .8) + path('M1 6C8 5 16 7 25 8', '--ink', 1.7),
  windows: '<rect x="3" y="1" width="6" height="13" rx="1.5" fill="#8a63e8" opacity=".3"/><rect x="16" y="1" width="6" height="13" rx="1.5" fill="#8a63e8" opacity=".3"/>' + path('M1 5C10 6 16 9 25 10', '--d1', 1.3),
  retries: path('M1 6C8 6 16 7 25 6', '--d1', 1.2) + path('M7 14V11M18 14V11', '--risk', 1.8), events: '<rect x="8" y="1" width="11" height="13" rx="1.5" fill="#2a8cff" opacity=".28"/>' + path('M1 4C8 4 9 9 25 10', '--d1', 1.3),
  align: path('M9 1V14', '--key', 1, 'stroke-dasharray="2 2"') + path('M1 4H9C12 9 18 10 25 10', '--d1', 1.3) + path('M4 7H9C13 12 18 12.5 25 13', '--d2', 1.3),
  measured: '<rect x="1" y="1" width="24" height="13" rx="2" fill="var(--soft)"/>' + dots([[7, 5], [14, 10], [20, 5]], '--dfit', 1.9),
};
// Layers that compared files follow; with Alt the main file goes its own way.
const FOLLOWED = new Set(['band', 'smooth', 'iter']);
function layersOf(f) {
  const d = f.data[f.detector], fit = f.fit[f.detector], kind = kindOf(f), out = [];
  const add = (key, label, { main = false, can = true, why = '', title = '', on = !!f.layers[key], flip } = {}) => out.push({ key, label, main, can, why, title, on: can && on, flip: flip || (() => { f.layers[key] = !f.layers[key]; f.layersTouched = true; }) });
  if (kind === '2d') {
    const places = measuredHere(f), n = places.reduce((s, p) => s + p.scans.length, 0);
    add('measured', 'Measured here', { main: true, can: n > 0, why: 'No other scan of this folder was taken on this map', on: !!f.map.showMeasured, flip: () => { f.map.showMeasured = !f.map.showMeasured; },
      title: n ? `Where ${n} other scan${n === 1 ? '' : 's'} of this folder ${n === 1 ? 'was' : 'were'} taken (${kinds(places.flatMap((p) => p.scans))}).\nFrom the stage position each file saved at its start; drift in between is not corrected.\nClick a mark to open its scan.` : '' });
    return out;
  }
  if (kind === 'tt') {
    const light = lightOf(f), T = f.tt, files = comparisonFiles(f), many = files.length > 1, own = (key, get) => ({ on: get(), flip: () => { T[key] = !get(); } });
    add('fit', 'Decay fit', { main: true, can: !!fit, why: 'Not fitted yet' });
    add('rolling', `Rolling mean, ${T.rolling} s`, { main: true, ...own('showRolling', () => !!T.showRolling) });
    add('windows', 'Windows A and B', { main: true, title: 'The two stretches that are averaged and compared', ...own('showWindows', () => !!T.showWindows) });
    add('events', [light?.intervals.length ? '488 on' : '', light?.tracking.length ? 're-centring' : ''].filter(Boolean).join(', ') || '488 on', { main: true, can: !!(light?.intervals.length || light?.tracking.length), why: 'No switch log saved with this trace',
      title: 'When the 488 was on (blue) and when the stage was being re-centred (amber), from the log saved with the trace', ...own('showEvents', () => !!T.showEvents) });
    add('align', 'Align where the 488 comes on', { main: many, can: many && files.every((o) => lightStart(o) !== null), why: many ? 'Not every trace has a switch log' : 'Only while comparing traces', title: 'Moves each compared trace so that its 488 comes on when the main one’s does. Off: every trace on its own clock.',
      on: T.align !== false, flip: () => { commit('align at 488 on'); T.align = T.align === false; } });
    add('retries', `Repeated reads${d?.time?.retries?.length ? `, ${d.time.retries.length}` : ''}`, { can: !!d?.time?.retries?.length, why: 'None in this trace', ...own('showRetries', () => !!T.showRetries) });
    return out;
  }
  const its = d?.iterations, bars = errorBars(d, f.errorSource), fft = fftAvailability(f), two = f.info.detectors.length > 1;
  add('data', 'Data', { main: true });
  add('fit', 'Fit', { main: true, can: !!fit, why: 'Not fitted yet' });
  add('band', `± ${bars?.name || 'SEM'}`, { main: true, can: !!bars, why: 'Needs two or more iterations, or counts', title: bars?.kind === 'shot' ? 'Shot noise of the counts saved with every point: the least error the measurement can have' : 'Standard error of the mean over the iterations' });
  const log = !!f.style.x?.log; if (log || crowdsAtStart(d?.proc?.x)) add('logx', 'Log x', { main: true, title: 'Spreads out the crowded short end. Only the display: the fit stays the same', on: log, flip: () => { commit('x axis scale'); f.style.x = { ...(f.style.x || {}), log: !log }; f.xrange = null; } });
  add('res', 'Residuals', { main: true, can: !!fit, why: 'Not fitted yet', title: 'Data minus fit, under the plot' });
  add('iter', 'Iterations', { main: true, can: its?.count > 1, why: 'Only the mean was saved', title: its ? `Every iteration that is used (${its.selected.length} of ${its.count})` : '' });
  add('__both', 'Both detectors', { main: true, can: two, why: 'One detector', on: !!f.compareDetectors, flip: () => { f.compareDetectors = !f.compareDetectors; } });
  add('smooth', 'Smoothed', { title: `Running mean over ${d?.proc?.smoothing_window ?? f.proc.smooth} points, over the data` });
  add('meanSd', 'Mean ± SD', { can: !!its, why: 'Only the mean was saved', title: 'How far single iterations scatter around their mean' });
  add('conf', 'Confidence of the fit', { can: !!fit?.dense?.band, why: fit ? 'Not available for this model' : 'Not fitted yet', title: '±1σ of the fitted curve' });
  add('envelope', 'Rabi envelope', { can: !!fit?.envelope, why: 'Only for Rabi fits', title: 'The decay through the peaks' });
  add('sigref', 'Signal and reference', { can: !f.info.reference_only, why: 'Reference only', title: 'The counts behind the contrast, on their own axis' });
  add('fft', 'FFT', { can: fft.ok, why: fft.reason, title: 'Spectrum of the processed data, under the plot' });
  add('peaks', 'Fitted centres', { can: !!fit?.params?.some((p) => /^(x0|center)/.test(p.name)), why: 'Only for peak fits' });
  add('picked', 'Picked peaks', { can: !!f.peakPick?.[f.detector], why: 'Pick peaks first (Model)', on: f.layers.picked !== false, flip: () => { f.layers.picked = f.layers.picked === false; } });
  return out;
}
const flip = (f, l, e) => { if (FOLLOWED.has(l.key) && e?.altKey && S.overlays.length) { commit('layer on main file only'); freezeFollowers(f); } l.flip(); emit(); };
const layerBtn = (f, l) => h('button', { type: 'button', class: `pc-layer ${l.on ? 'on' : ''}`, 'data-layer': l.key, 'aria-pressed': String(l.on), title: [l.title || l.label, FOLLOWED.has(l.key) && S.overlays.length ? 'Compared runs follow. With Alt: main run only.' : ''].filter(Boolean).join('\n'), onclick: (e) => flip(f, l, e) }, svg(SKETCH[l.key] || SKETCH.data), h('span', {}, l.label));

function setT1(f, v) { commit('T1 display units'); f.display = { ...f.display, t1: v }; f.yrange = null; if (f.style.y) { f.style.y.min = null; f.style.y.max = null; } emit(); }
// Everything that can be drawn, and how. Opens over the button.
function allLayers(f, anchor) {
  pop(anchor, 'layers', (redraw) => {
    const kind = kindOf(f), fit = f.fit[f.detector], after = (fn) => (v) => { fn(v); emit(); requestAnimationFrame(redraw); };
    const x = (f.data[f.detector]?.proc?.x || []).filter((v) => v !== null), log = !!f.style.x?.log, logOk = log || (x.length > 2 && x.every((v) => v > 0)), direct = isDirectT1(fit), n = direct || t1Normalization(fit);
    const comparing = comparisonFiles(f).length > 1, hidden = comparing && baseStyle(f.style).results?.whenComparing !== 'show', shown = asSaved();
    const all = layersOf(f), row = (l) => h('div', { class: `u-line flips ${l.can ? '' : 'cannot'}`, title: l.can ? l.title : l.why, onclick: (e) => { if (l.can && !e.target.closest('.u-switch')) { flip(f, l, e); requestAnimationFrame(redraw); } } }, svg(SKETCH[l.key] || SKETCH.data),
      h('span', { class: 'u-label' }, l.label, l.can ? null : h('small', {}, l.why)), l.can ? toggle(l.on, () => { flip(f, l); requestAnimationFrame(redraw); }, { label: l.label }) : null);
    return [
      h('div', { class: 'pc-all' }, all.filter((l) => l.can).map(row)),
      all.some((l) => !l.can) ? more('nolayers', `Not for this run (${all.filter((l) => !l.can).length})`, h('div', { class: 'pc-all' }, all.filter((l) => !l.can).map(row))) : null,
      kind === '2d' ? null : h('hr'),
      kind === '2d' ? null : line('Drawn as', pick([['both', 'Both'], ['pts', 'Points'], ['line', 'Line']], f.styleMode, after((v) => { f.styleMode = v; }), { label: 'Drawn as' })),
      kind === 'tt' ? line('Time in', pick(['s', 'min'], f.tt.unit, after((v) => { f.tt.unit = v; f.xrange = null; }))) : null,
      kind === '1d' && unitOptions(f.info.x_unit).length > 2 ? line('x in', list(unitOptions(f.info.x_unit), f.display.xunit || 'auto', after((v) => { commit('x display units'); f.display.xunit = v; }), { label: 'x in' }), { title: 'Only the display; fits stay in the units of the file' }) : null,
      kind === '1d' && !all.some((l) => l.key === 'logx') ? switchLine('Logarithmic x', log, after(() => { commit('x axis scale'); f.style.x = { ...(f.style.x || {}), log: !log }; f.xrange = null; }), { disabled: !logOk, title: logOk ? 'Only the display; the fit stays the same' : 'Needs x above zero' }) : null,
      kind === '1d' && (isNormalizedT1(fit) || direct) ? switchLine(direct ? 'Plot as decay' : 'Normalized, 1 − data', displaySpace(f) === 'normalized', after((v) => setT1(f, v ? 'normalized' : 'original')), { disabled: !n, title: 'Only the display: T1 stays the same' }) : null,
      kind === '2d' ? null : h('hr'), kind === '2d' ? null : h('h4', {}, 'In the saved figure'),
      kind === '2d' ? null : switchLine('Legend', !!f.layers.legend, after((v) => { f.layers.legend = v; f.layersTouched = true; })),
      kind === '2d' || !fit ? null : switchLine('Fitted values', !!f.layers.results, after((v) => { f.layers.results = v; f.layersTouched = true; }), { hint: f.layers.results && hidden ? 'left out while comparing' : '', title: 'A box with the results. While comparing it is left out unless Edit plot, Text says otherwise.' }),
      switchLine('Look at it now', S.ui.plotLook === 'saved', after((v) => setUi({ plotLook: v ? 'saved' : 'clean' }, { redraw: false })), { hint: 'as it is saved, here in the window', disabled: S.editor.open }),
    ];
  }, { side: 'above', cls: 'layers' });
}

// ---------------------------------------------------------------- below the plot
const tool = (f, name) => () => A.setTool(f, name);
function pointer(f) {
  const kind = kindOf(f);
  return h('div', { class: 'pc-tools' },
    kind === 'tt' ? ['a', 'b'].map((w) => btn(`Set ${w.toUpperCase()}`, () => A.setWindowByDrag(f, w), { on: f.ttPick === w, title: `Then drag over the plot: window ${w.toUpperCase()}` })) : null,
    iconBtn('home', 'Whole range (Ctrl+Home)', () => A.resetView(f)),
    iconBtn('zoom', 'Zoom: drag a box, or scroll', tool(f, 'zoom'), { on: f.tool === 'zoom' || !f.tool }), iconBtn('pan', 'Move', tool(f, 'pan'), { on: f.tool === 'pan' }),
    kind === '1d' ? iconBtn('exclude', f.tool === 'select' ? 'Leave out: drag a box around the points\nEsc to cancel' : 'Leave out points\nThen drag a box around them', tool(f, f.tool === 'select' ? 'zoom' : 'select'), { on: f.tool === 'select' }) : null,
    kind === '2d' ? null : iconBtn('measure', 'Measure: click two points', () => { f.measure = []; A.setTool(f, f.tool === 'measure' ? 'zoom' : 'measure'); }, { on: f.tool === 'measure' }));
}
function compare(f) {
  const n = comparisonFiles(f).length - 1;
  if (!n) return btn('Compare', () => openOverlayPicker(f), { ic: 'plus', title: 'Lay other runs over this one\nAlso: drag runs from the list onto the plot' });
  return h('div', { class: 'pc-pair' }, btn(`${n + 1} runs`, () => openOverlayPicker(f), { title: 'Choose the runs shown together' }),
    iconBtn('close', 'Only this run\nCtrl+Z brings the others back', () => { commit('clear comparison'); S.overlays = []; emit(); toast(`Removed ${n} compared run${n > 1 ? 's' : ''}. Ctrl+Z to bring them back.`); }, { size: 13 }));
}
const CUTS = [['none', 'Off', 'Clicks only read a cell'], ['h', '―', 'Cut along x'], ['v', '|', 'Cut along y'], ['cross', '┼', 'Both cuts'], ['line', '╱', 'Along a line between two clicked points']];
const COLORMAPS = ['viridis', 'parula', 'cividis', 'magma', 'inferno', 'plasma', 'turbo', 'coolwarm', 'RdBu', 'gray'];
const swatch = (name) => h('i', { class: 'pc-ramp', style: `background:linear-gradient(90deg,${CMAP_GRADIENT[name] || CMAP_GRADIENT.viridis})` });
function mapBar(f) {
  const M = f.map, two = f.info.detectors.length > 1 || crossFileSource(f);
  const layouts = [['single', 'One'], two ? ['side', 'Both'] : null, two ? ['overlay', 'Blend', 'Two maps in two colours'] : null, two ? ['maps+overlay', 'All'] : null].filter(Boolean);
  const choose = async (v) => { M.prevLayout = M.layout; M.layout = v; if (v.includes('overlay')) await A.ensureOverlay(f); emit(); };
  return [layouts.length > 1 ? pick(layouts, M.layout, choose, { label: 'Maps shown' }) : null,
    h('span', { class: 'pc-say' }, 'Cut'), pick(CUTS, M.linecut, (v) => A.setCut(f, v), { label: 'Cut', cls: 'signs' }),
    h('button', { type: 'button', class: 'u-btn pc-cmap', 'data-pop': 'cmap', title: `Colours: ${M.cmap}`, 'aria-label': 'Colours of the map', onclick: (e) => pop(e.currentTarget, 'cmap', (redraw) => h('div', { class: 'pc-ramps' }, COLORMAPS.map((c) => h('button', { type: 'button', class: c === M.cmap ? 'on' : '', 'aria-pressed': String(c === M.cmap), onclick: () => { M.cmap = c; emit(); redraw(); } }, swatch(c), c))), { side: 'above' }) }, swatch(M.cmap))];
}
const LAYOUTS = [['stacked', 'Stacked'], ['shared', 'Together', 'Both detectors on one axis'], ['right', 'Two axes', 'The second detector on an axis at the right'], ['percent', '% of A', 'Each as a share of its mean in window A'], ['single', 'One']];
function traceBar(f) {
  const two = f.info.detectors.length > 1, at = two ? f.tt.layout : f.tt.layout === 'percent' ? 'percent' : 'single', options = LAYOUTS.filter(([k]) => two || k === 'single' || k === 'percent'), run = (v) => { f.tt.layout = v; emit(); };
  return [h('div', { class: 'if-broad' }, pick(options, at, run, { label: 'Arrangement' })), h('div', { class: 'if-close' }, list(options, at, run, { label: 'Arrangement' }))];
}
export function plotBar(f) {
  const kind = kindOf(f), all = layersOf(f), extra = all.filter((l) => !l.main && l.on).length, above = S.ui.strip === 'above';
  const rest = h('button', { type: 'button', class: 'u-btn pc-more', 'data-pop': 'layers', title: 'All layers, axes, what the saved figure shows', onclick: (e) => allLayers(f, e.currentTarget) }, 'More', extra ? h('b', {}, extra) : null, h('i', { class: 'u-chev' }));
  const row = h('div', { class: 'pc-layers' }, all.filter((l) => l.main && l.can).map((l) => layerBtn(f, l)), kind === '2d' ? null : rest);
  const bar = h('div', { class: `pc-bar ${above ? 'above' : ''}` }, kind === '2d' ? mapBar(f) : kind === 'tt' ? traceBar(f) : null, row, shelf(), kind === '2d' ? null : compare(f), pointer(f));
  if (kind !== '2d') fold(row, rest);
  return bar;
}
// Buttons that do not fit are under More anyway, so they simply go: what is off first, from the end.
function fold(row, more) {
  const fit = () => {
    if (!row.isConnected || row.clientWidth < 40) return;
    const all = [...row.children].filter((c) => c !== more); all.forEach((c) => { c.hidden = false; });
    for (const c of [...all].reverse().sort((a, b) => a.classList.contains('on') - b.classList.contains('on'))) { if (row.scrollWidth <= row.clientWidth + 1) break; c.hidden = true; }
  };
  requestAnimationFrame(fit); new ResizeObserver(fit).observe(row);
}

// ---------------------------------------------------------------- written over the plot
let over = null, live = null; // where the hover text goes
export const sayLive = (text) => { if (live?.isConnected) { live.textContent = text ?? live.dataset.rest; live.classList.toggle('now', !!text); } };

// Names of the axes at their ends, remarks and values in the corner. Called after every draw.
export function writeOver(f, el, { names = [], notes = [] } = {}, spectrum = '') {
  const L = el._fullLayout, card = el.parentElement; if (!L || !card) return;
  over ??= h('div', { class: 'pc-over' }); if (over.parentElement !== card) card.append(over);
  const x = (n) => el.offsetLeft + n, y = (n) => el.offsetTop + n, size = L._size, tags = names.map((n) => {
    const a = L[n.axis]; if (!a?._length) return null;
    const edit = /^(?:xaxis|yaxis|yaxis2|yaxis9)$/.test(n.axis), tag = h('span', { class: `pc-axis ${n.side} ${n.strip ? 'low' : ''}`, title: edit ? `${n.full}\nDouble-click to change` : n.full, ondblclick: edit ? () => typeOver(tag.getBoundingClientRect(), n.full, (text) => { applyPlotlyEdit(f, { [`${n.axis}.title.text`]: text }, el); emit(); }) : null }, n.text);
    if (n.side === 'bottom') Object.assign(tag.style, { right: `${card.clientWidth - x(a._offset + a._length)}px`, top: `${y(size.t + size.h + 21)}px` });
    else if (n.side === 'right') Object.assign(tag.style, { right: `${card.clientWidth - x(size.l + size.w)}px`, top: `${y(a._offset - 21)}px` });
    else Object.assign(tag.style, { left: `${x(size.l)}px`, top: `${y(a._offset - (n.strip ? 17 : 23))}px` });
    return tag;
  });
  over.replaceChildren(...tags.filter(Boolean), corner(f, [...notes, spectrum].filter(Boolean)));
}
const val = (name, v) => h('span', {}, h('i', {}, name), v);
function corner(f, notes) {
  live = null;
  const kind = kindOf(f), box = (...parts) => h('div', { class: 'pc-corner card' }, parts), clear = (fn) => iconBtn('close', 'Clear (Esc)', () => { fn(); emit(); }, { size: 12 });
  if (f.tool === 'measure') {
    const m = f.measure || [];
    return m.length < 2 ? box(h('span', {}, m.length ? 'Click the second point' : 'Click two points')) : box(val('Δx', fmt(m[1].x - m[0].x, 6)), val('Δy', fmt(m[1].y - m[0].y, 6)), val('slope', fmt((m[1].y - m[0].y) / (m[1].x - m[0].x), 4)), clear(() => { f.measure = []; }));
  }
  if (f.tool === 'select') return box(h('span', {}, 'Drag a box around the points to leave out'), btn('Cancel', tool(f, 'zoom')));
  if (f.ttPick) return box(h('span', {}, `Drag over the plot: window ${f.ttPick.toUpperCase()}`));
  if (kind === '2d') {
    const M = f.map, gone = () => { M.cursor = null; M.line = null; M.linecut = 'none'; };
    if (M.linecut === 'line') { const P = M.line || []; return P.length < 2 ? box(h('span', {}, P.length ? 'Click the second point' : 'Click two points on the map')) : box(val('length', `${fmt(lineLength(P), 5)}`), clear(gone)); }
    if (!M.cursor) return h('div', { class: 'pc-corner' }, (live = h('span', { class: 'pc-live', 'data-rest': '' })));
    const d = displayMap(f.data[f.detector].map, M.swap), name = (l) => friendlyAxis(l).split(' [')[0].replace(/^Stage /, '').toLowerCase();
    const at = linecuts(f)?.map((c) => [c.label, c.value]) || f.info.detectors.map((det) => { const q = displayMap(f.data[det].map, M.swap); return [detLabel(f, det), q.z[nearest(q.y, M.cursor[1])][nearest(q.x, M.cursor[0])]]; });
    live = h('span', { class: 'pc-live', 'data-rest': '' });
    return h('div', { class: 'pc-corner card' }, live, val(name(d.xl), minus(fmt(M.cursor[0], 5))), val(name(d.yl), minus(fmt(M.cursor[1], 5))), at.map(([l, v]) => val(l.replace(/^Detector /, 'D'), `${fmt(v, 6)}${A.mapUnitSuffix(f)}`)), clear(gone));
  }
  if (!f.pins.length) { live = h('span', { class: 'pc-live', 'data-rest': '' }); return h('div', { class: 'pc-corner' }, live, notes.map((t) => h('span', { class: 'remark', title: t }, t))); }
  const p = f.pins.at(-1), d = f.data[f.detector], parts = [h('b', {}, f.pins.length > 1 ? `${f.pins.length} points` : 'Point'), val('x', fmt(p.x, 6)), val('y', fmt(p.y, 6))];
  if (kind === 'tt') {
    const t = f.data[String(p.key).split(':')[1] || f.detector]?.time, late = Number(t?.lateness?.[p.i]), again = t?.retries?.find((r) => r.index === p.i);
    parts.push(val('sample', p.i + 1)); if (Number.isFinite(late) && t?.lateness) parts.push(h('span', { title: `Scheduled at ${fmt(Number(t.scheduled?.[p.i]), 5)} s` }, h('i', {}, 'late'), `${fmt(late, 3)} s`)); if (again) parts.push(val('repeats', again.count));
  } else {
    const bars = errorBars(d, f.errorSource), err = bars?.values[p.i], fit = currentResult(f);
    if (err) parts.push(val('±', `${fmt(err, 3)} ${bars.name}`));
    if (fit) { const nx = xDisplay(f, comparisonFiles(f)).inverse(p.x), j = fit.x.findIndex((v) => Math.abs(v - nx) < 1e-9 * Math.max(1, Math.abs(v))); if (j >= 0) parts.push(val('fit', fmt(fit.y_fit[j], 5))); }
    if (f.pins.length > 1) { const q = f.pins.at(-2); parts.push(val('Δx', fmt(p.x - q.x, 5)), val('Δy', fmt(p.y - q.y, 4))); }
    parts.push(btn('Leave out', () => A.excludePins(f), { title: 'Leave out of the fit. Ctrl+Z brings it back.' }));
  }
  return box(...parts, iconBtn('copy', 'Copy the values', () => copyText(f.pins.map((q) => `${q.x}\t${q.y}`).join('\n'), 'Values copied'), { size: 14 }), clear(() => { f.pins = []; }));
}
