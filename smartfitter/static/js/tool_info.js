import { acquisitionQuality, acquisitionRows, acquisitionWarning } from './acquisitionquality.js';
// Info: everything recorded with the run, in the words of the file.
import { commit, emit, detLabel } from './state.js';
import { call } from './api.js';
import { h, icon, fmt, fmtDate, fmtTime, typeName, basename, dirname } from './util.js';
import { btn, line, facts, note, care, wrong, waits, row, gap, part, head, more, typed, table } from './ui.js';
import { copyText } from './export.js';
import { markOf, markable, remarkPop } from './marks.js';
import { historyOf, slipText, openRunHistory, historyFacts } from './runhistory.js';
import { doseOf, doseFacts } from './lightdose.js';
import { hasColour, loadColour, colourText, openColour } from './colourshift.js';
import { sequenceOf, sequenceWords, sequencePicture, openSequence } from './sequence.js';

export function infoTool(f) {
  const i = f.info, meta = i.metadata || {}, notes = meta.scan_notes || meta.notes || '', made = Number.isFinite(i.started) ? `${fmtDate(i.started)} ${fmtTime(i.started)}` : '', broken = Object.entries(i.detector_errors || {});
  return [
    part(null, h('div', { class: 't-path', title: f.path }, h('b', {}, i.name), h('span', {}, dirname(i.path))), row(btn('Show in folder', () => call('reveal', { path: f.path }), { kind: 'line', ic: 'folder' }), btn('Copy the path', () => copyText(f.path, 'Path copied'))),
      facts([['Measured', made], ['Kind', typeName(i.type)], ['Along', (i.axes || []).join(', ')], ['Counts in', i.unit || ''], ['Detectors', i.detectors.length > 1 ? '' : detLabel(f, i.detectors[0])]])),
    broken.length ? wrong(broken.map(([k, v]) => `${k}: ${v}`).join('. ')) : null,
    notes ? part('Notes from the run', h('blockquote', { class: 't-quote' }, notes)) : null,
    acquisition(f), during(f), light(f), colour(f), pulses(f), sample(f),
    i.detectors.length > 1 ? part('Detectors', i.detectors.map((d, n) => line(h('span', { class: 't-key', style: `--series:var(--d${n + 1})` }, h('i'), `Detector ${n + 1}`), typed(detLabel(f, d), (v) => { commit('detector name'); f.labels[d] = v; emit(); }, { width: 160, 'aria-label': `Name of detector ${n + 1}` })))) : null,
    log(f), saved(f),
    more('metadata', `As read from the file (${Object.keys(meta).length})`, h('div', { class: 't-params' }, h('dl', { class: 'u-facts' }, Object.entries(meta).map(([k, v]) => said(k, v))))),
  ];
}
function acquisition(f) {
  const q = acquisitionQuality(f), warning = acquisitionWarning(q);
  return part('Acquisition quality', facts(acquisitionRows(q)), warning ? care(warning) : null,
    note('Finite grid pixels and raw acquired points use different denominators. Missing metadata is not a zero or proof of successful completion.'));
}
function during(f) {
  const d = historyOf(f); if (!d) return null;
  return part(head('During the run', btn('Draw it', () => openRunHistory(f), { ic: 'zoom' })), [...historyFacts(d, (k) => detLabel(f, k)), slipText(f.info.metadata)].filter(Boolean).map((t) => note(t)));
}
function light(f) {
  const d = doseOf(f), says = doseFacts(d); if (!says.length) return null;
  return part('488 light before this run', says.map((t) => note(t)), d.exposures.length ? more('exposures', `Each exposure (${d.exposures.length})`, table(['Start', 's', 'mW', 'Filter'], d.exposures.map((e) => ({ cells: [`${fmtDate(e.started)} ${fmtTime(e.started)}`, fmt(e.seconds, 3), fmt(e.mW, 3), e.note || '–'], title: `${basename(e.path)}${e.own ? '\nat the start of this run' : ''}` })), { cls: 'values' }), note('From the runs of this folder within 1 µm of this place, followed from run to run.')) : null);
}
function colour(f) { const d = hasColour(f) && loadColour(f); return d ? part(head('Colour shift', btn('Draw it', () => openColour(f), { ic: 'zoom', title: '(D2/D1 of the signal) / (D2/D1 of the reference) at each point' })), note(colourText(d))) : null; }
function pulses(f) { const s = sequenceOf(f); return s ? part(head('Pulse sequence', btn('Larger', () => openSequence(f), { ic: 'zoom' })), sequencePicture(s), note(`${sequenceWords(s)}. Widths are not to scale; point at a pulse for its name and length.`)) : null; }
function sample(f) {
  const s = (f.sample ||= {}), field = (key, label, o = {}) => line(label, typed(s[key] ?? '', (v) => { commit('sample'); s[key] = v; emit('insp'); }, { width: 190, ...o }));
  const words = h('textarea', { class: 'u-area', rows: 3, placeholder: 'Your notes', 'aria-label': 'Your notes', onchange: (e) => { commit('sample'); s.notes = e.target.value; }, onkeydown: (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); } }, s.notes || '');
  return part('Sample', field('id', 'Name'), field('condition', 'Condition'), field('power', 'Power'), field('date', 'Date', { placeholder: 'YYYY-MM-DD' }), words, note('Kept in the session and written into saved results. The data file is not changed.'),
    markable(f.path) ? row(h('span', { class: 'u-label' }, markOf(f.path).remark ? `Remark: ${markOf(f.path).remark}` : 'A remark stays with the run, also without a session.'), gap(), btn(markOf(f.path).remark ? 'Change' : 'Write one', (e) => remarkPop(e.currentTarget, [f.path]), { title: 'Shown in the run list and found by the search (R)' })) : null);
}
// One saved value: long texts and paths get a line of their own, numbers lose the noise behind their last real digit.
function said(k, v) {
  const raw = String(v), n = Number(raw), text = raw.trim() && Number.isFinite(n) && raw.length > 9 ? String(+n.toPrecision(9)) : raw.replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(\.\d+)?$/, '$1 $2'), cls = text.length > 24 ? 'long' : '';
  return [h('dt', { class: cls }, k), h('dd', { class: cls, title: text === raw ? null : raw }, text)];
}
// Read when opened: kept is { open, data, error, loading }
function onOpen(key, label, kept, ask, show) {
  const box = more(key, label, h('div', {}, kept.error ? [wrong(kept.error), btn('Try again', () => { kept.error = null; emit('insp'); }, { kind: 'line' })] : kept.data ? show(kept.data) : waits('Reading…')));
  const need = () => { if (!box.classList.contains('open') || kept.data || kept.loading || kept.error) return; kept.loading = true; ask().then((r) => { kept.data = r; }, (e) => { kept.error = e.message; }).finally(() => { kept.loading = false; emit('insp'); }); };
  box.firstChild.addEventListener('click', need); need();
  return box;
}
function log(f) {
  if (f.path.startsWith('combined:')) return null;
  return onOpen('run-log', 'Run log', (f.runLog ||= {}), () => call('run_log', { path: f.path }, { quiet: true }), (d) => (!d.text ? note('No console output was saved with this run.')
    : [row(note(d.short === d.text ? 'What MATLAB printed during the run.' : 'What MATLAB printed, without the call stacks of warnings. Copy has them.'), gap(), btn('Copy', () => copyText(d.text, 'Run log copied'), { ic: 'copy' })), h('pre', { class: 't-log', tabindex: '0' }, d.short)]));
}
// Acquisition settings exactly as saved in the .mat; no interpretation.
function saved(f) {
  const st = (f.matParams ||= {});
  return onOpen('mat-params', 'All saved settings', st, () => call('mat_params', { path: f.path }, { quiet: true }), (d) => {
    const list = h('div', { class: 't-params' }, d.sections.map((s) => h('section', {}, h('h4', {}, s.name), h('dl', { class: 'u-facts' }, s.rows.map(([k, v]) => h('div', { 'data-words': `${k} ${v}`.toLowerCase() }, said(k.slice(s.name.length + 1) || k, v)))))));
    const look = () => { const q = (st.filter || '').trim().toLowerCase(); list.querySelectorAll('[data-words]').forEach((el) => { el.hidden = !!q && !el.dataset.words.includes(q); }); list.querySelectorAll('section').forEach((s) => { s.hidden = !s.querySelector('[data-words]:not([hidden])'); }); };
    const find = h('label', { class: 'u-find-in' }, icon('search', 14), h('input', { type: 'search', value: st.filter || '', placeholder: 'piTime, RF, duration…', 'aria-label': 'Find a saved setting', oninput: (e) => { st.filter = e.target.value; look(); }, onkeydown: (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); } }));
    look();
    return [row(find, btn('Copy', () => copyText(d.sections.flatMap((s) => s.rows.map(([k, v]) => `${k}\t${v}`)).join('\n'), 'Settings copied'), { ic: 'copy' })), list, note('As the acquisition program stored them, without converting units. Values only MATLAB can read are marked.')];
  });
}
