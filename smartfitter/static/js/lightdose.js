// The 488 light a scan's place had received before it, summed from the other files of its folder.
import { call } from './api.js';
import { emit } from './state.js';
import { h, fmt, fmtDate, fmtTime, basename } from './util.js';
import { span } from './runhistory.js';

// As numbers a trend can run along. A place without light is a true zero, the start of a dose series.
export const doseSettings = (d) => (!d ? {} : { light488_before_s: d.seconds, ...(d.exposures.every((e) => e.joules != null) ? { light488_before_J: d.joules } : {}), ...(d.since == null ? {} : { light488_since_min: d.since / 60 }) });

export function doseFacts(d) {
  if (!d || (!d.exposures.length && !d.uncounted.length)) return [];
  const notes = [...new Set(d.exposures.map((e) => e.note).filter(Boolean))], out = [], n = d.exposures.length;
  if (n) {
    out.push(`This place had received ${span(Math.round(d.seconds))} of 488 light before${d.exposures.every((e) => e.joules != null) ? `, ${fmt(d.joules, 3)} J at the laser head` : ''}, in ${n} exposure${n > 1 ? 's' : ''}${d.since == null ? '' : `; the last ended ${span(Math.round(d.since))} before this run`}.`);
    if (notes.length > 1) out.push(`The filter notes differ (${notes.slice(0, 4).join(', ')}${notes.length > 4 ? ', …' : ''}), so the energies do not simply add up on the sample.`);
    else if (notes.length) out.push(`Filter note: ${notes[0]}.`);
  }
  if (d.uncounted.length) out.push(`${d.uncounted.length} map${d.uncounted.length > 1 ? 's' : ''} here had the 488 on according to the notes. A map does not record the light, so it is not in the sum.`);
  return out;
}

export function doseCard(f) {
  if (f.path.startsWith('combined:') || !f.info.stage || !Number.isFinite(f.info.started) || /scan/.test(f.info.dim)) return null;
  const st = (f.lightDose ||= {});
  if (!('data' in st) && !st.loading) {
    st.loading = true;
    call('light_dose', { paths: [f.path] }, { quiet: true }).then((r) => { st.data = r[f.path] || null; }, () => { st.data = null; }).finally(() => { st.loading = false; emit('insp'); });
  }
  const facts = doseFacts(st.data);
  if (!facts.length) return null;
  return h('div', { class: 'f' }, h('span', { class: 'lbl' }, '488 light before this run'), facts.map((t) => h('div', { class: 'note' }, t)),
    st.data.exposures.length ? h('details', { open: st.open, ontoggle: (e) => { st.open = e.target.open; } }, h('summary', {}, 'Exposures'),
      h('table', { class: 'tbl', style: 'margin-top:6px' }, h('tr', {}, ['Start', 's', 'mW', 'Note'].map((t) => h('th', {}, t))),
        st.data.exposures.map((e) => h('tr', { title: `${basename(e.path)}${e.own ? '\nat the start of this run' : ''}` }, h('td', { class: 'txt' }, `${fmtDate(e.started)} ${fmtTime(e.started)}`), h('td', {}, fmt(e.seconds, 3)), h('td', {}, fmt(e.mW, 3)), h('td', { class: 'txt' }, e.note || '–'))))) : null,
    h('div', { class: 'note dim' }, 'From the files in this folder with a stage position within 1 µm, followed from file to file.'));
}
