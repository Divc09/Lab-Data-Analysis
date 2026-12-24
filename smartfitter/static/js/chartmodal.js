// A plot in a window of its own, with its data and picture to copy. With `choices`, a menu picks what build(index) draws;
// it may give its own note. `controls(redraw)` returns further controls, in a row with the menu.
import { h, modal } from './util.js';
import { copyImage, copyText, renderImage } from './export.js';

export function chartModal({ title, fig, note, table, height = 5, choices = null, choiceLabel = '', build = null, controls = null }) {
  let shown = 0, noteEl = null;
  const draw = () => { const b = build(shown); ({ fig, table } = b); if (b.note) note = b.note; };
  const noted = () => h('div', { class: 'note' }, note);
  if (choices) draw();
  const plot = h('div', { style: `height:min(${height * 104}px,62vh);background:#fff;border-radius:6px` });
  const redraw = () => { draw(); Plotly.react(plot, fig.data, fig.layout); const next = noted(); noteEl.replaceWith(next); noteEl = next; };
  const menu = choices ? h('select', { class: 'field', style: 'min-width:0;max-width:420px', 'aria-label': choiceLabel, onchange: (e) => { shown = +e.target.value; redraw(); } }, choices.map((c, i) => h('option', { value: i }, c))) : null;
  const m = modal(h('div', { style: 'padding:14px;display:flex;flex-direction:column;gap:10px' },
    h('div', { class: 'row' }, h('span', { style: 'font-weight:600' }, title), h('span', { class: 'sp' }), controls ? null : menu,
      h('button', { class: 'btn sm', onclick: () => copyText(table.map((r) => r.join('\t')).join('\n'), 'Data copied') }, 'Copy data'),
      h('button', { class: 'btn sm', onclick: () => renderImage(fig, { width_in: 8.5, height_in: height, dpi: 300 }).then(copyImage) }, 'Copy plot')),
    controls ? h('div', { class: 'row', style: 'flex-wrap:wrap' }, menu, controls(redraw)) : null,
    plot, noteEl = noted()), { onClose: () => Plotly.purge(plot) });
  m.box.style.width = 'min(1000px,95vw)';
  m.redraw = redraw;
  Plotly.newPlot(plot, fig.data, fig.layout, { responsive: true, displaylogo: false });
  return m;
}
export const chartAxis = { showline: true, mirror: true, ticks: 'outside', gridcolor: '#ECEEF2', exponentformat: 'none', zeroline: false };
export const chartLayout = { font: { family: 'Arial', size: 13, color: '#1D2330' }, paper_bgcolor: '#fff', plot_bgcolor: '#fff', margin: { l: 80, r: 20, t: 40, b: 66 } };
