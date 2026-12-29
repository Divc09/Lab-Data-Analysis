// A plot in a window beside the page, in the colours of the window; what is copied is drawn on white, as in a figure.
import { h, fitToCard } from './util.js';
import { btn, iconBtn, note } from './ui.js';
import { dialog } from './dialogs.js';
import { drawPlot } from './pageframe.js';
import { onCard } from './screenlook.js';
import { onColours } from './spring.js';
import { copyImage, copyText, renderImage } from './export.js';

export const chartAxis = { showline: true, mirror: true, ticks: 'outside', gridcolor: '#ECEEF2', exponentformat: 'none', zeroline: false };
export const chartLayout = { font: { family: 'Arial', size: 13, color: '#1D2330' }, paper_bgcolor: '#fff', plot_bgcolor: '#fff', margin: { l: 80, r: 20, t: 40, b: 66 } };

// build() gives { figs: [figure…], bar: controls over the plots, words: [sentence…], below: anything, table: rows, room }.
export function plotWindow({ title, sub, name = title, of, width = 860, height = 560, build, foot, click, onClose }) {
  const hosts = [], hidden = new Set();
  let now = {};
  const host = (i) => (hosts[i] ||= (() => { const el = fitToCard(h('div', { class: 'w-plot' })); return { el, holder: h('div', { class: 'w-plotbox plots' }, el, iconBtn('copy', 'Copy this plot, on white', () => renderImage(now.figs[i], { width_in: 8.5, height_in: 5, dpi: 300 }).then(copyImage), { size: 15, cls: 'w-copy' })) }; })());
  const keyed = (fig) => { const seen = new Map(); fig.data.forEach((t) => { if (t.name && t.showlegend !== false) { const k = t.legendgroup || t.name; if (!seen.has(k)) seen.set(k, t); } }); return seen.size > 1 && fig.layout.showlegend !== false ? [...seen] : []; };
  const colourOf = (t) => onCard(t.line?.color || (typeof t.marker?.color === 'string' ? t.marker.color : '') || '#777777');
  const content = () => {
    now = build(w); const keys = now.figs.flatMap(keyed);
    return [now.bar || keys.length ? h('div', { class: 'w-bar' }, now.bar, keys.map(([k, t]) => h('button', { type: 'button', class: `w-key ${hidden.has(k) ? 'off' : ''}`, title: hidden.has(k) ? 'Show it again' : 'Hide it', 'aria-pressed': String(!hidden.has(k)), onclick: () => { hidden.has(k) ? hidden.delete(k) : hidden.add(k); w.redraw(); draw(); } }, h('i', { class: /lines/.test(t.mode || '') ? 'line' : '', style: `--own:${colourOf(t)}` }), t.name))) : null,
      h('div', { class: `w-plots ${now.side ? 'side' : ''}` }, now.figs.map((_, i) => host(i).holder)), (now.words || []).filter(Boolean).length ? h('div', { class: 'w-words' }, now.words.filter(Boolean).map((s) => (s instanceof Node ? s : note(s)))) : null, now.below];
  };
  const draw = () => now.figs.forEach((fig, i) => { const el = host(i).el; if (!el.clientHeight) return; const seen = { ...fig, data: fig.data.map((t) => (hidden.has(t.legendgroup || t.name) ? { ...t, visible: false } : t)) }; drawPlot(el, { ...seen, layout: { ...seen.layout, title: undefined } }, { view: `${name}:${i}`, left: 58, right: 16, bottom: 44, top: 14 }); if (click && !el.clicks) { el.clicks = true; el.on('plotly_click', (e) => click(e.points[0], i)); } });
  let w = { redraw() {} };
  w = dialog({ title, sub, name, free: true, of, width, height, cls: 'has-plot', foot, content, tools: () => (now.table ? btn('Copy data', () => copyText(now.table.map((r) => r.join('\t')).join('\n'), 'Data copied'), { title: 'All numbers, to paste into a spreadsheet' }) : null), onClose: () => { colours(); hosts.forEach((p) => p && Plotly.purge(p.el)); onClose?.(); } });
  const colours = onColours(() => requestAnimationFrame(() => { if (!w.closed) w.redraw(); }));
  requestAnimationFrame(draw); const again = w.redraw; w.redraw = () => { again(); requestAnimationFrame(() => { if (!w.closed) draw(); }); };
  return w;
}
