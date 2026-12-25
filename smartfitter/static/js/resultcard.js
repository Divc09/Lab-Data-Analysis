import { acceptedSpots, spotSummary } from './spotquality.js';
import { acquisitionQuality, acquisitionWarning } from './acquisitionquality.js';
// The result of the open run, large: one number, how sure it is, and the few others that belong to it.
import { detLabel } from './state.js';
import { h, fmt, fmtCounts } from './util.js';
import { btn, facts, note, care } from './ui.js';
import { kindOf, runFitScoped, fitScopeAll } from './fitting.js';
import { resultLines, MODE_LABEL, lopsided, rangeText, unevenError, friendlyAxis } from './plotstyle.js';
import { displayValue, prettyUnit } from './unitdisplay.js';
import { filePresentation, comparisonFiles, fewPoints } from './seriescontrol.js';
import { sweepOf, openNamed } from './library.js';
import { rangeOf } from './series.js';
import { mainLine } from './headline.js';
import { chiOf } from './science.js';
import { modelName, modelEquation } from './modelinfo.js';
import { fitTargetLabel } from './iterations.js';
import { planOf, isLocation, iterationsFor } from './planning.js';
import { displayMap, peakCell, nearest, mapAxes, reportPair } from './plot2d.js';
import { mapUnitSuffix } from './analyze.js';
import { copyText } from './export.js';
import { traceStats, change } from './tool_trace.js';

// A result line as separate words: { label, value, err: '± 16', unit, title }.
export function wordsOf(l, f) {
  const show = filePresentation(f, f), d = displayValue(l.value, l.err, l.unit === '-' ? '' : l.unit, show), uneven = unevenError(l, show.units);
  const ten = /^\((.*) ± (.*)\) × 10\^(-?\d+)$/.exec(d.text), [value, err] = ten ? [`${ten[1]}e${ten[3]}`, `${ten[2]}e${ten[3]}`] : d.text.split(' ± '); // "(1.23 ± 0.12) × 10^6" is one number
  const unit = /^dimensionless/.test(d.unit) ? '' : prettyUnit(d.unit), range = l.ranges?.[0], open = lopsided(range, l.value);
  if (uneven) return { label: l.label, value: uneven.value, err: `+${uneven.up} −${uneven.down}`, unit, title: `68 % range: ${rangeText(range, l.unit, show.units, l.value)}` };
  if (open) return { label: l.label, value: rangeText(range, l.unit, show.units, l.value).replace(unit, '').trim(), err: '', unit, title: `Best value ${value}${err ? ` ± ${err}` : ''} ${unit}, but these data do not limit it on one side. Quote the range.` };
  return { label: l.label, value, err: d.error && err ? `± ${err}` : '', unit, title: l.note && !l.defaultOff ? l.note : '' };
}
export const shortWords = (l, f) => { const w = wordsOf(l, f); return [w.value, w.err, w.unit].filter(Boolean).join(' '); };

// How far the measurement is on its way to the wanted error, if more of the same follows 1/√N.
function gauge(f, fit, l) {
  const p = planOf(f), rel = 100 * Math.abs(l.err / l.value), name = l.key.replace(/^p:/, '').replace(/_ns$/, '');
  if (!(l.err > 0) || !Number.isFinite(rel) || isLocation(name) || /^(f0|center)/.test(name) || l.label === 'f0' || l.unit === '%') return null;
  const target = p.view.target, done = Math.min(1, (target / rel) ** 2), its = f.data[f.detector]?.iterations?.selected?.length, more = its ? iterationsFor({ name: 'T', relative: rel / 100 }, its, { target }) - its : 0;
  return h('button', { type: 'button', class: `rc-gauge ${done === 1 ? 'is-full' : ''}`, title: `The bar is full once the error is down to your target.${more > 0 ? ` That takes about ${more} more iteration${more > 1 ? 's' : ''} like these, if the error falls as 1/√N.` : ''}\nClick to plan the measurement.`, onclick: () => import('./side.js').then((m) => m.openTool('plan')) },
    h('i', {}, h('b', { style: `width:${(100 * done).toFixed(1)}%` })), h('span', {}, `${fmt(rel, 2)} % error`), h('span', {}, done === 1 ? `target ${fmt(target, 2)} % reached` : more > 0 ? `${more} more for ${fmt(target, 2)} %` : `target ${fmt(target, 2)} %`));
}
export const big = (label, value, err, unit, { title = '', right = [] } = {}) => h('div', { class: 'rc-top' }, h('div', { class: 'rc-big', title }, label ? h('span', { class: 'rc-name' }, label) : null, h('b', { class: `rc-num ${String(value).length > 9 ? 'long' : ''}` }, value), h('span', { class: 'rc-err' }, [err, unit].filter(Boolean).join(' '))), h('div', { class: 'rc-do' }, right));
const NAMES = { f_Rabi: 'Rabi frequency', delay: 'Dead time' };
const STATE = { WARN: 'Look again', FAIL: 'Do not use', STALE: 'Out of date' };

export function resultCard(f) {
  const card = resultBody(f), q = acquisitionQuality(f), warning = acquisitionWarning(q);
  if (q.pixelsExpected !== null) card.append(note(`Finite map pixels: ${q.pixelsFinite}/${q.pixelsExpected}${q.raw === null ? '' : ` · ${q.raw} raw points (includes repeats)`}`));
  else if (q.samplesExpected !== null) card.append(note('Finite plotted samples: ' + q.samplesFinite + '/' + q.samplesExpected + (q.raw === null ? '' : ' · ' + q.raw + ' acquired raw points (includes repeats)')));
  else if (q.raw !== null) card.append(note(`${q.raw} acquired raw points (includes repeats)`));
  if (warning) card.append(care(warning));
  return card;
}
function resultBody(f) {
  if (kindOf(f) === '2d') return mapCard(f);
  const fit = f.fit?.[f.detector], busy = f.fitting || f.compareFitting, all = fitScopeAll(f), n = comparisonFiles(f).length;
  const run = btn(busy ? 'Fitting…' : fit ? 'Fit again' : all ? `Fit all ${n}` : 'Fit', () => runFitScoped(f), { kind: !fit || f.fitStale ? 'main' : '', disabled: busy, title: `${all ? `Fit all ${n} runs` : 'Fit this run'} (Ctrl+F)\nCtrl+Shift+F tries many starts` });
  if (!fit) return kindOf(f) === 'tt' ? traceCard(f, run) : levelCard(f, run);
  const state = f.fitStale ? 'STALE' : fit.status, pill = STATE[state] ? h('span', { class: `rc-pill is-${state}`, title: f.fitStale ? 'The settings changed since this fit.' : fit.reason || '' }, STATE[state]) : null;
  if (fit.nothing_found) return h('section', { class: 'rc', role: 'status', 'aria-label': 'Result' }, big('', `No ${fit.nothing_found}`, 'found', '', { right: [run] }), note(fit.reason || ''));
  const lines = resultLines(fit, f.info).filter((l) => l.key !== 'r2'), lead = mainLine(fit, f.info) || lines[0];
  const w = lead ? wordsOf(lead, f) : { label: 'R²', value: fmt(fit.r2, 4), err: '', unit: '' };
  const centres = lines.filter((l) => l.key.startsWith('p:x0_') && l.key !== lead?.key), rest = [...centres, ...lines.filter((l) => l.key !== lead?.key && !centres.includes(l))].slice(0, Math.max(3, centres.length));
  const chi = chiOf(fit, f);
  return h('section', { class: `rc ${f.fitStale ? 'old' : ''}`, role: 'status', 'aria-label': 'Result' },
    big(w.label, w.value, w.err, w.unit, { title: w.title, right: [pill, run] }),
    lead ? gauge(f, fit, lead) : null,
    facts([...rest.map((l) => { const q = wordsOf(l, f); return [NAMES[l.label] || l.label, [q.value, q.err, q.unit].filter(Boolean).join(' '), q.title]; }),
      ['R²', fmt(fit.r2, 4), 'Share of the variation in the data the curve explains. A flat or noisy scan scores low even when the fit is right.'],
      Number.isFinite(chi) ? ['χ² per free point', fmt(chi, 3), 'About 1: the curve fits as well as the error bars allow. Well above 1: the curve misses something, or the errors are too small.'] : fit.shot_check ? ['Scatter / shot noise', fmt(fit.shot_check.ratio, 3), 'About 1: the fit leaves nothing but counting noise.'] : null]),
    h('div', { class: 'u-row' }, btn('Copy for slides', () => copyText(slidesTable(f, fit), 'Results copied as a table for slides'), { kind: 'line' }), btn('Copy to notebook', () => copyText(notebookText(f, fit), 'Results copied for your notebook'), { kind: 'line' })));
}

// A run of a sweep says little alone: one click brings the others.
function sweepRow(f) {
  const s = comparisonFiles(f).length < 2 && sweepOf(f.path);
  return s ? h('div', { class: 'u-row' }, btn(`Compare all ${s.n}, ${rangeOf(s.own)}`, () => openNamed(null, [...s.paths].reverse()), { kind: 'line', ic: 'compare', title: `${s.name}: ${s.n} runs that differ in one number` })) : null;
}
// Not fitted yet. A scan with one level (a π pulse check, a pulse train) shows its mean.
function levelCard(f, run) {
  const v = f.data[f.detector]?.level, can = !fewPoints(f) && (f.info.fit_allowed || f.fitSpec.experiment || /^(GaussianPeaks|CustomModel)$/.test(f.fitSpec.model));
  if (!v) return h('section', { class: 'rc', role: 'status' }, big('', 'Not fitted', '', '', { right: can ? [run] : [] }), can ? null : note('The saved sequence swept no known quantity, so there is no usual curve for it. Choose one under Model to fit it anyway.'));
  const d = displayValue(v.mean, v.sem, f.mode === 'contrast' ? '' : f.info.unit || '', filePresentation(f, f)), [value, err] = d.text.split(' ± ');
  return h('section', { class: 'rc', role: 'status' }, big(`Mean ${MODE_LABEL[f.mode].toLowerCase()}`, value, err ? `± ${err}` : '', /^dimensionless/.test(d.unit) ? '' : prettyUnit(d.unit), { right: can ? [run] : [] }),
    note(`Over ${v.points} point${v.points > 1 ? 's' : ''}${v.sem_from === 'iterations' ? `. The error is from ${v.iterations} iterations` : v.sem_from === 'shot' ? '. The error is the shot noise of the saved counts' : ''}.`), sweepRow(f));
}
function traceCard(f, run) {
  const s = traceStats(f)?.[f.detector];
  if (!s) return h('section', { class: 'rc', role: 'status' }, big('', '…', '', ''));
  const net = s.net_change ?? s.change;
  return h('section', { class: 'rc', role: 'status' }, big('A to B', net == null ? '–' : change(net), '', '', { title: s.net_change != null ? 'Change of the mean from window A to window B, after subtracting the level with the 488 off' : 'Change of the mean from window A to window B', right: [run] }),
    facts([['Mean in A', fmtCounts(s.a_mean)], ['Mean in B', fmtCounts(s.b_mean)], s.off ? ['488 off', fmtCounts(s.off.mean)] : null, ['Whole trace', `${fmtCounts(s.mean)}, SD ${(100 * s.cv).toFixed(1)} %`]]), sweepRow(f));
}
function mapCard(f) {
  const raw = f.data[f.detector]?.map, d = raw && displayMap(raw, f.map.swap, f.map.source || 'value'), at = d && peakCell(f, f.detector), spots = acceptedSpots(f, f.detector), screen = spotSummary(f);
  if (!at) return h('section', { class: 'rc', role: 'status' }, big('', 'Map', '', ''), care('No finite peak in this displayed map.'));
  const top = d.z[nearest(d.y, at[1])][nearest(d.x, at[0])], name = (l) => friendlyAxis(l).split(' [')[0].replace(/^Stage /, ''), unit = (/\[(.*)\]/.exec(friendlyAxis(d.xl)) || [])[1] || '';
  const ax = mapAxes(raw), best = [...spots].sort((a, b) => (b.snr || 0) - (a.snr || 0))[0], place = best && reportPair(ax, best.center_x, best.center_y), err = best && reportPair(ax, best.center_x_err, best.center_y_err);
  const peak = f.info.unit ? fmtCounts(top) : fmt(top, 4), minus = (v) => String(v).replace('-', '−');
  return h('section', { class: 'rc', role: 'status', 'aria-label': 'Result' }, big(screen.searched ? 'Accepted' : 'Peak', screen.searched ? screen.accepted : peak, '', screen.searched ? `of ${screen.candidates} candidates${f.info.detectors.length > 1 ? ` on ${detLabel(f, f.detector).toLowerCase()}` : ''}` : mapUnitSuffix(f).trim(), { right: [btn(screen.searched ? 'Find again' : 'Find spots', () => import('./tool_map.js').then((m) => m.findSpots(f)), { title: 'Find candidate spots and screen rotated Gaussian fits' })] }),
    screen.searched ? note(`${screen.flagged} flagged${screen.removed ? ` · ${screen.removed} manually hidden` : ''}. Acceptance means passing the current fit-quality screen, not confirmed NV identity.`) : null,
    facts([best ? [`Spot ${best.spot_id}, ${ax.names[0]}`, minus(displayValue(place[0], err[0], ax.units[0]).withUnit)] : [name(d.xl), `${minus(fmt(at[0], 5))} ${unit}`], best ? [`Spot ${best.spot_id}, ${ax.names[1]}`, minus(displayValue(place[1], err[1], ax.units[1]).withUnit)] : [name(d.yl), `${minus(fmt(at[1], 5))} ${unit}`],
      best ? ['Width (FWHM)', `${fmt(best.fwhm_major, 2)} × ${fmt(best.fwhm_minor, 2)} ${ax.units[0] === ax.units[1] ? ax.units[0] : ''}`] : null, screen.searched ? ['Peak', `${peak}${mapUnitSuffix(f)}`] : null]));
}

// ---- as text
export function slidesTable(f, fit) {
  const rows = [['Quantity', 'Value', 'Unit'], ['Fit target', fitTargetLabel(fit), '']];
  if (fit.provenance?.uncertainty_note) rows.push(['Uncertainty warning', fit.provenance.uncertainty_note, '']);
  resultLines(fit, f.info).forEach((l) => { const d = displayValue(l.value, l.err, l.unit, filePresentation(f, f)); rows.push([l.note && !l.defaultOff ? `${l.label} (${l.note})` : l.label, d.text, d.unit]); });
  return rows.map((r) => r.join('\t')).join('\n');
}
export function notebookText(f, fit) {
  const show = filePresentation(f, f), out = [`${f.info.name}${f.info.detectors.length > 1 ? ` (${detLabel(f, f.detector)})` : ''}`, `${modelName(fit.model, fit.params)}, ${MODE_LABEL[f.mode]}, R² = ${fmt(fit.r2, 4)} (${fit.status})`, modelEquation(fit.model), fitTargetLabel(fit), fit.provenance?.uncertainty_note || ''];
  resultLines(fit, f.info).filter((l) => l.key !== 'r2').forEach((l) => out.push(`  ${l.note && !l.defaultOff ? `${l.label} (${l.note})` : l.label} = ${displayValue(l.value, l.err, l.unit, show).withUnit}${lopsided(l.ranges?.[0], l.value) ? ` (68 % range: ${rangeText(l.ranges[0], l.unit, show.units, l.value)})` : ''}`));
  if (f.fitSpec.range_min !== null || f.fitSpec.range_max !== null) out.push(`  fit range ${f.fitSpec.range_min ?? 'start'} to ${f.fitSpec.range_max ?? 'end'} ${f.info.type === 'TimeTrace' ? 's' : f.info.x_unit || 'axis units'} (native)`);
  return [...out, `  ${f.path}`].join('\n');
}
