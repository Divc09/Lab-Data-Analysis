// Draws the pulse sequence a file saved: one row per channel, the reference and the signal half below each other.
// Widths grow with the logarithm of the duration, because one sequence mixes 10 ns buffers with ms waits.
import { call } from './api.js';
import { emit } from './state.js';
import { h, fmt, stem, download } from './util.js';
import { btn, note, table } from './ui.js';
import { dialog } from './dialogs.js';
import { copyText } from './export.js';
import { runName } from './names.js';

const ORDER = ['AOM', 'Data', 'RF', 'I', 'Q', 'RF2'];
const PRINTED = { AOM: '#2E9E4F', Data: '#6B7280', RF: '#1F5FBF', I: '#7A4FD6', Q: '#B0489E', RF2: '#C2571A' };
// On the window itself the picture takes the colours of the theme; a saved one is drawn on white.
const THEMED = { AOM: 'var(--d3)', Data: 'var(--mute)', RF: 'var(--d1)', I: '#9a7be8', Q: '#cf74bd', RF2: 'var(--d2)' };
const NAMES = { AOM: '532 AOM', Data: 'Counting' };
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const duration = (ns) => (ns >= 1e6 ? `${fmt(ns / 1e6, 4)} ms` : ns >= 1e3 ? `${fmt(ns / 1e3, 4)} µs` : `${fmt(ns, 4)} ns`);
const isRf = (p) => p.channels.some((c) => /^RF/.test(c));
const width = (p) => Math.max(isRf(p) ? 30 : 7, 7 + 12 * Math.log10(Math.max(p.duration_ns, 10) / 10));

// The reference half has the "Signal" gate off, the signal half has it on.
export function halves(pulses) {
  const first = pulses.findIndex((p) => p.channels.includes('Signal'));
  if (first <= 0) return [['Sequence', pulses]];
  return [['Reference half', pulses.slice(0, first)], ['Signal half', pulses.slice(first)]];
}

export function sequenceSVG(pulses, { row = 20, fill = 0, themed = false } = {}) {
  const COLORS = themed ? THEMED : PRINTED, ink = themed ? 'currentColor' : '#1D2330';
  const used = new Set(pulses.flatMap((p) => p.channels));
  const channels = [...ORDER.filter((c) => used.has(c)), ...[...used].filter((c) => !ORDER.includes(c) && c !== 'Signal')];
  const left = 66, top = 34, step = row + 8, parts = [];
  // `fill` widens a short sequence to that many pixels (at most three times); a long one keeps its size and scrolls.
  const natural = Math.max(...halves(pulses).map(([, list]) => list.reduce((sum, p) => sum + width(p), 0)));
  const grow = fill ? Math.min(3, Math.max(1, (fill - left - 10) / natural)) : 1;
  let y0 = 0, wide = 0;
  for (const [title, list] of halves(pulses)) {
    const base = (k) => y0 + top + k * step + row;
    let x = left;
    const levels = channels.map((c, k) => ({ c, k, d: `M${left - 6} ${base(k)}`, on: false }));
    const marks = [];
    for (const p of list) {
      const w = width(p) * grow;
      if (p.swept) marks.push(`<rect x="${x.toFixed(1)}" y="${y0 + top - 6}" width="${w.toFixed(1)}" height="${channels.length * step + 4}" fill="#F0A93C" opacity="0.28"/>`);
      for (const L of levels) {
        const on = p.channels.includes(L.c);
        if (on !== L.on) L.d += `H${x.toFixed(1)}V${base(L.k) - (on ? row : 0)}`;
        L.d += `H${(x + w).toFixed(1)}`;
        L.on = on;
      }
      if (isRf(p)) marks.push(`<text x="${(x + w / 2).toFixed(1)}" y="${y0 + top - 10}" text-anchor="middle" font-size="10" fill="${ink}">${esc(fmt(p.duration_ns, 4))}</text>`);
      marks.push(`<rect x="${x.toFixed(1)}" y="${y0 + top - 6}" width="${w.toFixed(1)}" height="${channels.length * step + 4}" fill="transparent"><title>${esc(`${p.label || 'pulse'}: ${duration(p.duration_ns)}${p.swept ? ' (swept)' : ''}${p.channels.length ? `\n${p.channels.filter((c) => c !== 'Signal').map((c) => NAMES[c] || c).join(', ') || 'all off'}` : '\nall off'}`)}</title></rect>`);
      x += w;
    }
    parts.push(`<text x="0" y="${y0 + 12}" font-size="11" font-weight="bold" fill="${ink}">${esc(title)}</text>`);
    for (const L of levels) {
      if (L.on) L.d += `V${base(L.k)}`;
      parts.push(`<text x="0" y="${base(L.k) - 5}" font-size="10.5" fill="${COLORS[L.c] || '#374151'}">${esc(NAMES[L.c] || L.c)}</text>`,
        `<path d="${L.d}H${(x + 6).toFixed(1)}" fill="none" stroke="${COLORS[L.c] || '#374151'}" stroke-width="1.5"/>`);
    }
    parts.push(...marks);
    wide = Math.max(wide, x + 10);
    y0 += top + channels.length * step + 12;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(wide)}" height="${y0}" viewBox="0 0 ${Math.ceil(wide)} ${y0}" font-family="Arial, Helvetica, sans-serif">${themed ? '' : '<rect width="100%" height="100%" fill="#fff"/>'}${parts.join('')}</svg>`;
}

export const sequenceWords = (s) => {
  const n = s.rf_pulses, same = new Set(s.rf_ns.map((v) => Math.round(v)));
  return [n ? `${n} RF pulse${n > 1 ? 's' : ''}${same.size === 1 ? ` of ${duration(s.rf_ns[0])}` : ''} in the signal half` : 'No RF pulse in the signal half',
    s.swept_label ? `swept: ${s.swept_label}` : s.swept ? 'swept pulses shaded' : 'no pulse swept'].join(', ');
};
export const sequencePicture = (s, o = {}) => h('div', { class: 't-pulses', html: sequenceSVG(s.pulses, { themed: true, ...o }) });

export function openSequence(f) {
  const s = sequenceOf(f); if (!s) return;
  const on = (p) => p.channels.filter((c) => c !== 'Signal').map((c) => NAMES[c] || c).join(', ') || 'all off', copy = () => copyText([['#', 'Pulse', 'Channels on', 'Duration (ns)'], ...s.pulses.map((p, i) => [i + 1, p.label, on(p), p.duration_ns])].map((r) => r.join('\t')).join('\n'), 'Pulses copied');
  dialog({ title: 'Pulse sequence', sub: runName(f.path, f.info), name: 'sequence', free: true, of: f, width: 1080, height: 620, cls: 'is-sequence',
    tools: () => [btn('Copy data', copy), btn('Save as SVG', () => download(`${stem(f.info.name)}_sequence.svg`, sequenceSVG(s.pulses, { row: 26, fill: 1040 }), 'image/svg+xml'))],
    content: () => [sequencePicture(s, { row: 26, fill: 1040 }), note(`${sequenceWords(s)}. Widths are not to scale; the numbers over the RF pulses are ns. Swept pulses show the last point measured.`),
      table([['#'], ['Pulse'], ['Channels on'], ['Duration']], s.pulses.map((p, i) => ({ class: p.swept ? 'care' : '', cells: [String(i + 1), [p.label, p.swept ? h('small', {}, 'swept') : null], on(p), duration(p.duration_ns)] })), { label: 'Pulses in order' })] });
}

// The pulses the file saved, or null while they are read or when there are none.
export function sequenceOf(f) {
  if (f.path.startsWith('combined:') || f.info.dim === 'scan2d' || f.info.type === 'TimeTrace') return null;
  const st = (f.sequence ||= {});
  if (!st.data && !st.loading && !st.error) {
    st.loading = true;
    call('pulse_sequence', { path: f.path }, { quiet: true }).then((r) => { st.data = r; }, (e) => { st.error = e.message; }).finally(() => { st.loading = false; emit('insp'); });
  }
  return st.data?.pulses?.length ? st.data : null;
}
