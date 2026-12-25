// "What differs": the settings that are not the same in all compared runs, as MATLAB saved them. Each value stands with
// the colours of the runs that have it; a click draws the trend against that setting.
import { S, emit } from './state.js';
import { call } from './api.js';
import { h, fmt, basename } from './util.js';
import { canonical } from './analysisidentity.js';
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
let kept = { key: '', report: null, failed: false };
export const apartOf = (runs) => {
  const paths = runs.map((r) => r.path);
  const key = canonical(runs.map((r) => [r.path, r.file?.info?.source_revision || null]));
  if (kept.key !== key) {
    const now = kept = { key, report: null, failed: false };
    if (paths.length > 1) call('settings_apart', { paths, detailed: true }, { quiet: true }).then((r) => { now.report = r; }, () => { now.failed = true; }).finally(() => { if (kept === now && S.view === 'compare') emit('insp'); });
  }
  return kept;
};

const nameOf = (key) => NAMES[key] || [key, ''];
export function valueText(value, unit) {
  if (value === null || value === '' || value === '[]') return 'not set';
  if (Array.isArray(value)) { const both = value.map((v) => valueText(v, unit)); return value.length === 2 ? `${both[0]} to ${both[1]}` : both.join(', '); }
  if (typeof value === 'boolean' || (unit === '?' && (value === 0 || value === 1))) return value ? 'yes' : 'no';
  if (typeof value === 'object') {
    if (Array.isArray(value.values) && Array.isArray(value.shape)) return valueText(value.values, unit);
    return JSON.stringify(value);
  }
  if (typeof value !== 'number') return String(value);
  const u = displayUnit(Math.abs(value), unit === '?' ? '' : unit); // in full: 2.294 and 2.2954 GHz are two settings
  return `${Number((value * u.scale).toPrecision(10))}${u.unit ? ` ${prettyUnit(u.unit)}` : ''}`.replace(/^-/, '−');
}
// One line per value, the most frequent first: which runs have it.
export function groupsOf(values) {
  const by = new Map(); values.forEach((v, i) => { const k = JSON.stringify(v ?? null); by.set(k, { value: v ?? null, runs: [...(by.get(k)?.runs || []), i] }); });
  return [...by.values()].sort((a, b) => b.runs.length - a.runs.length);
}
// Raw x is the measured sample grid; processed x reflects binning, exclusions and range.
const grid = (f, part) => {
  const d = f?.data?.[f.detector]?.[part], x = d?.x, y = d?.y;
  return Array.isArray(x) && x.some(Number.isFinite) ? { x, y: Array.isArray(y) && y.length === x.length ? y : null, unit: f.info?.x_unit || '' } : null;
};
const gridEqual = (a, b) => !!a && !!b && a.unit === b.unit && a.x.length === b.x.length && a.x.every((v, i) => v === b.x[i]);
const coverageSame = (a, b) => a?.y && b?.y && a.y.length === b.y.length ? a.y.every((v,i) => Number.isFinite(v) === Number.isFinite(b.y[i])) : null;
const coverageNote = (a, b) => coverageSame(a,b) === false ? ' · Different finite-value coverage' : '';
const gridText = (g) => {
  if (!g) return 'Unavailable';
  let lo = Infinity, hi = -Infinity, n = 0;
  for (const x of g.x) if (Number.isFinite(x)) { lo = Math.min(lo, x); hi = Math.max(hi, x); n++; }
  const valid = g.y ? g.y.reduce((n, y, i) => n + Number(Number.isFinite(y) && Number.isFinite(g.x[i])), 0) : null;
  return (n + ' / ' + g.x.length + ' coordinates, ' + fmt(lo, 6) + ' to ' + fmt(hi, 6) + ' ' + g.unit).trim() +
    (valid == null ? '' : ' · ' + valid + ' finite measured values');
};
const procText = (f) => {
  if (!f?.proc) return 'Unavailable';
  const p = f.proc, bits = ['bin ' + (p.bin ?? 1), 'smooth ' + (p.smooth ?? 1)];
  if (p.roi_min != null || p.roi_max != null) bits.push('range ' + (p.roi_min ?? 'start') + '–' + (p.roi_max ?? 'end'));
  if (p.excluded?.length) bits.push(p.excluded.length + ' excluded samples');
  if (p.exclusion_ranges?.length) bits.push(p.exclusion_ranges.length + ' excluded ranges');
  if (p.iterations != null) bits.push('selected iterations');
  if (p.steps?.length) bits.push(p.steps.length + ' processing steps');
  if (p.baseline?.path) bits.push('baseline: ' + basename(p.baseline.path));
  return bits.join(' · ');
};
export function samplingComparison(files) {
  const first = files[0], raw = grid(first, 'raw'), processed = grid(first, 'proc');
  return files.map((f, i) => {
    const r = grid(f, 'raw'), p = grid(f, 'proc');
    return {
      raw: gridText(r), processed: gridText(p),
      rawMatch: !r || !raw ? 'Unavailable' : i === 0 ? 'Reference' : gridEqual(raw, r) ? 'Same grid' + coverageNote(raw,r) : 'Different grid',
      processedMatch: !p || !processed ? 'Unavailable' : i === 0 ? 'Reference' : gridEqual(processed, p) ? 'Same grid' + coverageNote(processed,p) : 'Different grid',
      processing: procText(f),
      processingMatch: !f?.proc || !first?.proc ? 'Unavailable' : i === 0 ? 'Reference' :
        canonical(first.proc) === canonical(f.proc) ? 'Same processing' : 'Different processing',
      detector: f?.detector || 'Unavailable', observable: f?.mode || 'Unavailable',
    };
  });
}

function sampleFacts(runs) {
  const rows = samplingComparison(runs.map((r) => r.file));
  return [note('Actual raw and processed x coordinates, including count and range. Grid and processing comparisons are against the first run.'),
    ...runs.map((r, i) => {
      const q = rows[i];
      return h('section', {}, h('header', {}, h('em', {}, h('i', { class: 't-dot', style: '--series:' + r.color })), h('b', {}, r.name)),
        h('div', { class: 'c-have' }, h('span', {}, 'Raw: ' + q.raw + ' · ' + q.rawMatch)),
        h('div', { class: 'c-have' }, h('span', {}, 'Processed: ' + q.processed + ' · ' + q.processedMatch)),
        h('div', { class: 'c-have' }, h('span', { title: JSON.stringify(r.file?.proc || null) }, q.processing + ' · ' + q.processingMatch)),
        h('div', { class: 'c-have' }, h('span', {}, q.detector + ' · ' + q.observable)));
    })];
}

// runs: [{ path, file, name, color, on }] (on: what a pointed-at mark does).
export function apartTool(runs, kind, against) {
  if (runs.length < 2) return note('Add another run to see which settings differ.');
  const { report, failed } = apartOf(runs);
  const sampled = h('div', { class: 'c-apart' }, sampleFacts(runs));
  if (!report) return [sampled, note(failed ? 'The saved parameters could not be read.' : 'Reading saved parameters.')];
  const { rows, matched, total, coverage } = report;
  const place = (k) => (ORDER.includes(k) ? ORDER.indexOf(k) : 99), sorted = rows.toSorted((a, b) => place(a.key) - place(b.key)), rest = sorted.filter((r) => KEPT_GOING.test(r.key)), first = sorted.filter((r) => !rest.includes(r));
  const one = ({ key, values }) => { const [name, unit] = nameOf(key), run = canBeAxis(key) && new Set(values.filter(Number.isFinite)).size > 1 && (() => against(key));
    return h('section', {}, h('header', {}, run ? h('button', { type: 'button', title: `${key}\nShow the values of the runs against this setting`, onclick: run }, name) : h('b', { title: key }, name)),
      groupsOf(values).map((g) => h('div', { class: 'c-have' }, h('span', {}, g.value == null ? 'Unavailable' : valueText(g.value, key === 'scanBounds' ? RANGE[kind] || 'ns' : unit)), h('em', {}, g.runs.map((i) => h('i', { class: 't-dot', style: `--series:${runs[i].color}`, title: runs[i].name, ...runs[i].on })))))); };
  const unavailable = coverage.filter((q) => q.state !== 'available' || q.skipped).length;
  const summary = !total ? finding('care', 'Recorded settings unavailable', 'No comparable saved acquisition parameters were found. This is not evidence that the runs used identical settings.') :
    !rows.length ? finding('good', 'No differences in recorded parameters', matched + ' comparable recorded fields agree. Unrecorded settings are unknown; sampling and processing are shown above.') :
    note(matched + ' of ' + total + ' comparable recorded fields agree in every run. Other fields differ or are unavailable in at least one run.');
  return [sampled, summary,
    unavailable ? note(coverage.map((q, i) => runs[i].name + ': ' + q.known + ' fields (' + q.state + (q.skipped ? '; ' + q.skipped + ' uncomparable/not set' : '') + ')').join('; ')) : null,
    first.length ? h('div', { class: 'c-apart' }, first.map(one)) : null,
    rest.length ? more('apart-rest', 'How the run was kept going (' + rest.length + ')', h('div', { class: 'c-apart' }, rest.map(one))) : null];
}
