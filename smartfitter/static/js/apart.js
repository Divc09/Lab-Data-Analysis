// "What differs": the settings that are not the same in all compared runs, as MATLAB saved them. Each value stands with
// the colours of the runs that have it; a click draws the trend against that setting.
import { S, emit } from './state.js';
import { call } from './api.js';
import { h } from './util.js';
import { note, finding, more } from './ui.js';
import { displayUnit, prettyUnit } from './unitdisplay.js';
import { canBeAxis } from './trendsettings.js';

// In this order; what is not named here follows, and what only says how the run was kept going comes last.
const NAMES = { scanBounds: ['Scan range', ''], scanSpacing: ['Points spaced', ''], scanNSteps: ['Points asked for', ''], scanAxes: ['Scanned along', ''], RFAmplitude: ['RF amplitude', 'dBm'], RFFrequency: ['RF frequency', 'GHz'], RFResonanceFrequency: ['RF frequency', 'GHz'], enableRF: ['RF on', '?'],
  piTime: ['π pulse', 'ns'], piHalfTime: ['π/2 pulse', 'ns'], RFPulseDuration: ['RF pulse', 'ns'], RF2Frequency: ['RF2 frequency', 'GHz'], RF2Duration: ['RF2 pulse', 'ns'], nRF2Pulses: ['RF2 pulses', ''], signalSequence: ['Signal sequence', ''], referenceSequence: ['Reference sequence', ''], useCompensatingPulses: ['Compensating pulses', '?'],
  pre488: ['488 light before the run', ''], between488: ['488 light during the run', ''], sequenceTimePerDataPoint: ['Time per point', 's'], nIterations: ['Iterations asked for', ''], collectionDuration: ['Collection window', 'ns'], readoutDuration: ['Readout', 'ns'], repolarizationDuration: ['Repolarization', 'ns'],
  darkBufferDuration: ['Dark time before the light', 'ns'], intermissionBufferDuration: ['Pause between the two halves', 'ns'], selfRefGapDuration: ['Gap before the own reference', 'ns'], postReferenceLaserDuration: ['Light after the reference', 'ns'], postSignalLaserDuration: ['Light after the signal', 'ns'],
  AOMCompensation: ['AOM delay taken into account', 'ns'], AOMDelayDuration: ['AOM delay', 'ns'], bufferDuration: ['Buffer', 'ns'], contrastVSReference: ['Shown as', ''], sequenceStyle: ['Sequence style', ''], detectorMode: ['Detectors', ''], equalTimePerPoint: ['Same time for every point', '?'], timeAllocation: ['Time shared out by', ''],
  scanMethod: ['Stage moves by', ''], flyDwell: ['Time per pixel of a fly scan', 's'], timeTraceDurationSeconds: ['Length of the trace', 's'], timeTraceCadenceSeconds: ['Time between points', 's'], notes: ['Notes', ''], scanNotes: ['Notes', ''],
  optimizationEnabled: ['Re-centring during the run', '?'], optimizationAxes: ['Re-centred along', ''], timeBetweenOptimizations: ['Time between re-centrings', 's'], timePerOpimizationPoint: ['Time per point of a re-centring', 's'] };
const ORDER = Object.keys(NAMES), KEPT_GOING = /^(?:nDataPoint|maxFailed|forcedDelay|dataOnBuffer|extraBuffer|dataLead|keepDAQ|allowCoarse|use(?:Optimization)|percentage|optimization(?:Steps|RFStatus)|\w*Config$|perSecond|boundsToUse|xOffset|scanType|timeTraceTiming|RFRampTime|IQBuffers)/;
const RANGE = { ODMR: 'GHz', DEERFrequency: 'GHz', Scan2D: 'µm', LineScan: 'µm', TimeTrace: 's' };
let kept = { key: '', rows: null, failed: false };
export const apartOf = (paths) => {
  const key = JSON.stringify(paths);
  if (kept.key !== key) {
    const now = kept = { key, rows: null, failed: false };
    if (paths.length > 1) call('settings_apart', { paths }, { quiet: true }).then((r) => { now.rows = r; }, () => { now.failed = true; }).finally(() => { if (kept === now && S.view === 'compare') emit('insp'); });
  }
  return kept;
};

const nameOf = (key) => NAMES[key] || [key, ''];
export function valueText(value, unit) {
  if (value === null || value === '' || value === '[]') return 'not set';
  if (Array.isArray(value)) { const both = value.map((v) => valueText(v, unit)); return value.length === 2 ? `${both[0]} to ${both[1]}` : both.join(', '); }
  if (typeof value === 'boolean' || (unit === '?' && (value === 0 || value === 1))) return value ? 'yes' : 'no';
  if (typeof value !== 'number') return String(value);
  const u = displayUnit(Math.abs(value), unit === '?' ? '' : unit); // in full: 2.294 and 2.2954 GHz are two settings
  return `${Number((value * u.scale).toPrecision(10))}${u.unit ? ` ${prettyUnit(u.unit)}` : ''}`.replace(/^-/, '−');
}
// One line per value, the most frequent first: which runs have it.
export function groupsOf(values) {
  const by = new Map(); values.forEach((v, i) => { const k = JSON.stringify(v ?? null); by.set(k, { value: v ?? null, runs: [...(by.get(k)?.runs || []), i] }); });
  return [...by.values()].sort((a, b) => b.runs.length - a.runs.length);
}
// runs: [{ path, name, color, on }] (on: what a pointed-at mark does); against(key): draws the trend over that setting.
export function apartTool(runs, kind, against) {
  if (runs.length < 2) return note('Add another run to see which settings differ.');
  const { rows, failed } = apartOf(runs.map((r) => r.path));
  if (!rows) return note(failed ? 'The settings of these files could not be read.' : 'Reading the settings…');
  if (!rows.length) return finding('good', 'Measured alike', `All ${runs.length} runs were taken with the same settings.`);
  const place = (k) => (ORDER.includes(k) ? ORDER.indexOf(k) : 99), sorted = rows.toSorted((a, b) => place(a.key) - place(b.key)), rest = sorted.filter((r) => KEPT_GOING.test(r.key)), first = sorted.filter((r) => !rest.includes(r));
  const one = ({ key, values }) => { const [name, unit] = nameOf(key), run = canBeAxis(key) && new Set(values.filter(Number.isFinite)).size > 1 && (() => against(key));
    return h('section', {}, h('header', {}, run ? h('button', { type: 'button', title: `${key}\nShow the values of the runs against this setting`, onclick: run }, name) : h('b', { title: key }, name)),
      groupsOf(values).map((g) => h('div', { class: 'c-have' }, h('span', {}, valueText(g.value, key === 'scanBounds' ? RANGE[kind] || 'ns' : unit)), h('em', {}, g.runs.map((i) => h('i', { class: 't-dot', style: `--series:${runs[i].color}`, title: runs[i].name, ...runs[i].on })))))); };
  return [first.length ? h('div', { class: 'c-apart' }, first.map(one)) : note('Only settings that do not touch the measurement itself differ.'), rest.length ? more('apart-rest', `How the run was kept going (${rest.length})`, h('div', { class: 'c-apart' }, rest.map(one))) : null];
}
