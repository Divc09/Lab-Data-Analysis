// Colour shift of a two-detector scan, (D2/D1 signal) / (D2/D1 reference). It varies along the scan when the detectors
// have different contrasts; only contrasts of different course (not a straight line in each other) need two processes.
import { call } from './api.js';
import { emit, detLabel } from './state.js';
import { h, fmt, stem } from './util.js';
import { displayValue, xDisplay } from './unitdisplay.js';
import { friendlyAxis } from './plotstyle.js';
import { chartModal, chartAxis, chartLayout } from './chartmodal.js';

export const hasColour = (f) => f.info.dim === 'time' && f.info.type !== 'TimeTrace' && f.info.type !== 'LineScan' && f.info.detectors.length > 1 && !f.info.reference_only;
const pm = (v, e) => displayValue(v, e, '').withUnit;
// 1e-3: with shot-noise errors a chance scatter reaches this in one scan of a thousand.
export const colourChanges = (d) => !!d && Number.isFinite(d.p) && d.p < 1e-3;

export const twoProcesses = (d) => !!d?.same_course && d.same_course.p < 1e-3;

export function loadColour(f) {
  const st = (f.colour ||= {});
  if (!('data' in st) && !st.loading) {
    st.loading = true;
    call('colour_shift', { path: f.path }, { quiet: true }).then((r) => { st.data = r; }, () => { st.data = null; }).finally(() => { st.loading = false; emit('insp'); });
  }
  return st.data;
}

// What a changing shift can mean, as far as this scan decides it.
function meaning(d) {
  const s = d.same_course;
  if (!colourChanges(d) || !s) return '';
  return twoProcesses(d)
    ? ` The contrasts of the two detectors do not follow the same course (${fmt(Math.sqrt(s.chi2), 3)}× shot noise from a straight line in each other), so more than one process is at work, e.g. charge-state changes besides spin relaxation.`
    : ' The contrasts of the two detectors still follow the same course, so one process with a different strength on each detector (e.g. more background on one) explains it.';
}

export function colourText(d) {
  if (!d.ends) return 'The file has no photon counts for an error bar.';
  const [[a, da], [b, db]] = d.ends;
  return colourChanges(d)
    ? `The shift changes along the scan by more than counting noise (scatter ${fmt(Math.sqrt(d.chi2), 3)}× shot noise): ${pm(a, da)} at the short end, ${pm(b, db)} at the long end.${meaning(d)}`
    : `The shift stays at ${pm(d.mean, d.mean_err)} within counting noise (scatter ${fmt(Math.sqrt(d.chi2), 3)}× shot noise).`;
}

export function openColour(f) {
  const d = loadColour(f);
  if (!d) return;
  const x = xDisplay(f), xs = x.transform(d.x), log = !!f.style?.x?.log && xs.every((v) => v > 0);
  const title = friendlyAxis(f.info.x_label, x.unit, f.info.type), [one, two] = ['detector1', 'detector2'].map((k) => detLabel(f, k));
  chartModal({ title: `Colour shift · ${stem(f.info.name)}`, height: 4.6, table: [[title, 'colour_shift', 'shot_noise_1sigma'], ...xs.map((v, i) => [v, d.shift[i] ?? '', d.sem?.[i] ?? ''])],
    fig: { data: [{ type: 'scatter', mode: 'markers+lines', x: xs, y: d.shift, line: { color: '#7A4FD6', width: 1.5 }, marker: { size: 7 }, ...(d.sem ? { error_y: { type: 'data', array: d.sem, color: '#7A4FD6', thickness: 1.2, width: 3 } } : {}), hovertemplate: '%{x:.5g}, %{y:.4g}<extra></extra>' }],
      layout: { ...chartLayout, showlegend: false, xaxis: { ...chartAxis, type: log ? 'log' : 'linear', title: { text: title } }, yaxis: { ...chartAxis, title: { text: 'Colour shift<br>(D2/D1 signal) / (D2/D1 reference)' } },
        shapes: [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 1, y1: 1, line: { color: '#5B6472', dash: 'dash', width: 1 }, layer: 'below' }] } },
    note: `${colourText(d)} 1 (dashed) means the same contrast on ${one} and ${two}; below 1, the signal gate has fewer photons on ${two} than the reference gate. It equals (1 − C2)/(1 − C1) for the contrasts of the detectors. Error bars: ±1σ shot noise. Background is not subtracted.` });
}

export function colourCard(f) {
  const d = hasColour(f) && loadColour(f);
  if (!d) return null;
  return h('div', { class: 'f' }, h('div', { class: 'row' }, h('span', { class: 'lbl', title: '(D2/D1 of the signal gate) / (D2/D1 of the reference gate)' }, 'Colour shift, D2/D1'), h('span', { class: 'sp' }), h('button', { class: 'btn sm', onclick: () => openColour(f) }, 'Plot…')),
    h('div', { class: 'note' }, colourText(d)));
}

// Next to a T1 fit: only when the two detectors show different courses.
export function colourNote(f) {
  const d = f.info.type === 'T1' && hasColour(f) ? loadColour(f) : null;
  if (!colourChanges(d) || !twoProcesses(d)) return null;
  return h('div', { class: 'note' }, `The contrasts of the two detectors do not follow the same course (${fmt(Math.sqrt(d.same_course.chi2), 3)}× shot noise), so this decay is not one process alone: charge-state changes may add to the spin relaxation. `,
    h('button', { class: 'btn sm', onclick: () => openColour(f) }, 'Plot…'));
}
