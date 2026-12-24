// Draws the pulse sequence a file saved: one row per channel, the reference and the signal half below each other.
// Widths grow with the logarithm of the duration, because one sequence mixes 10 ns buffers with ms waits.
import { call } from './api.js';
import { emit } from './state.js';
import { h, fmt, modal, stem, download } from './util.js';

const ORDER = ['AOM', 'Data', 'RF', 'I', 'Q', 'RF2'];
const COLORS = { AOM: '#2E9E4F', Data: '#6B7280', RF: '#1F5FBF', I: '#7A4FD6', Q: '#B0489E', RF2: '#C2571A' };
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

export function sequenceSVG(pulses, { row = 20, fill = 0 } = {}) {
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
      if (isRf(p)) marks.push(`<text x="${(x + w / 2).toFixed(1)}" y="${y0 + top - 10}" text-anchor="middle" font-size="10" fill="#1D2330">${esc(fmt(p.duration_ns, 4))}</text>`);
      marks.push(`<rect x="${x.toFixed(1)}" y="${y0 + top - 6}" width="${w.toFixed(1)}" height="${channels.length * step + 4}" fill="transparent"><title>${esc(`${p.label || 'pulse'}: ${duration(p.duration_ns)}${p.swept ? ' (swept)' : ''}${p.channels.length ? `\n${p.channels.filter((c) => c !== 'Signal').map((c) => NAMES[c] || c).join(', ') || 'all off'}` : '\nall off'}`)}</title></rect>`);
      x += w;
    }
    parts.push(`<text x="0" y="${y0 + 12}" font-size="11" font-weight="bold" fill="#1D2330">${esc(title)}</text>`);
    for (const L of levels) {
      if (L.on) L.d += `V${base(L.k)}`;
      parts.push(`<text x="0" y="${base(L.k) - 5}" font-size="10.5" fill="${COLORS[L.c] || '#374151'}">${esc(NAMES[L.c] || L.c)}</text>`,
        `<path d="${L.d}H${(x + 6).toFixed(1)}" fill="none" stroke="${COLORS[L.c] || '#374151'}" stroke-width="1.5"/>`);
    }
    parts.push(...marks);
    wide = Math.max(wide, x + 10);
    y0 += top + channels.length * step + 12;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(wide)}" height="${y0}" viewBox="0 0 ${Math.ceil(wide)} ${y0}" font-family="Arial, Helvetica, sans-serif"><rect width="100%" height="100%" fill="#fff"/>${parts.join('')}</svg>`;
}

const facts = (s) => {
  const n = s.rf_pulses, same = new Set(s.rf_ns.map((v) => Math.round(v)));
  return [n ? `${n} RF pulse${n > 1 ? 's' : ''}${same.size === 1 ? ` of ${duration(s.rf_ns[0])}` : ''} in the signal half` : 'No RF pulse in the signal half',
    s.swept_label ? `swept: ${s.swept_label}` : s.swept ? 'swept pulses shaded' : 'no pulse swept'].join(' · ');
};
const picture = (s, options) => h('div', { style: 'overflow-x:auto;background:#fff;border-radius:6px;padding:8px;flex:none', html: sequenceSVG(s.pulses, options) });

function openLarge(f, s) {
  const save = () => download(`${stem(f.info.name)}_sequence.svg`, sequenceSVG(s.pulses, { row: 26, fill: 1040 }), 'image/svg+xml');
  const m = modal(h('div', { style: 'padding:14px;display:flex;flex-direction:column;gap:10px;max-height:86vh;overflow-y:auto' },
    h('div', { class: 'row' }, h('span', { style: 'font-weight:600' }, `Pulse sequence · ${f.info.name.replace(/\.mat$/i, '')}`), h('span', { class: 'sp' }), h('button', { class: 'btn sm', onclick: save }, 'Save as SVG')),
    h('div', { class: 'note' }, `${facts(s)}. Widths are not to scale; numbers above the RF pulses are ns. Swept pulses show the last point measured.`),
    picture(s, { row: 26, fill: 1040 }),
    h('div', { style: 'flex:none' }, h('table', { class: 'tbl' }, h('tr', {}, ['#', 'Pulse', 'Channels on', 'Duration'].map((t, i) => h('th', i === 1 || i === 2 ? { style: 'text-align:left' } : {}, t))),
      s.pulses.map((p, i) => h('tr', {}, h('td', {}, String(i + 1)), h('td', { class: 'txt', style: 'text-align:left' }, `${p.label}${p.swept ? ' (swept)' : ''}`), h('td', { class: 'txt', style: 'text-align:left' }, p.channels.filter((c) => c !== 'Signal').map((c) => NAMES[c] || c).join(', ') || '–'), h('td', {}, duration(p.duration_ns))))))));
  m.box.style.width = 'min(1100px,95vw)';
}

export function sequenceCard(f) {
  if (f.path.startsWith('combined:') || f.info.dim === 'scan2d' || f.info.type === 'TimeTrace') return null;
  const st = (f.sequence ||= {});
  if (!st.data && !st.loading && !st.error) {
    st.loading = true;
    call('pulse_sequence', { path: f.path }, { quiet: true }).then((r) => { st.data = r; }, (e) => { st.error = e.message; }).finally(() => { st.loading = false; emit('insp'); });
  }
  if (!st.data?.pulses?.length) return null;
  return h('div', { class: 'f' }, h('div', { class: 'row' }, h('span', { class: 'lbl sec' }, 'Pulse sequence that ran'), h('span', { class: 'sp' }), h('button', { class: 'btn sm', onclick: () => openLarge(f, st.data) }, 'Enlarge')),
    picture(st.data), h('div', { class: 'note' }, `${facts(st.data)}. Not to scale; hover a pulse for its name and duration.`));
}
