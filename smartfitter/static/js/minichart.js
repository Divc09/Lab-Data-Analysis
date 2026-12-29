// Small charts inside a tool, drawn in the colours of the window.
import { h } from './util.js';
import { ink } from './screenlook.js';
import { onColours } from './spring.js';

const open = new Set();
onColours(() => { for (const c of open) c.el.isConnected ? c.draw() : open.delete(c); });
// data: Plotly traces with color: a name like '--d1'; x, y: axis names; band: [low, high] of y; lines: [{ y, color }]
export function chart(height, data, { x = '', y = '', legend = false, yrange = null, xlog = false, ylog = false, band = null, lines = [] } = {}) {
  const el = h('div', { class: 't-chart plots', style: `height:${height}px` });
  const draw = () => {
    const quiet = ink('--mute'), axis = { showline: false, zeroline: false, gridcolor: ink('--grid'), tickfont: { size: 11, color: quiet }, title: { font: { size: 11.5, color: quiet }, standoff: 6 }, automargin: true, nticks: 5, exponentformat: 'power' };
    const traces = data.map(({ color, soft, ...t }) => { const c = ink(color || '--d1'); return { hoverinfo: 'x+y', ...t, line: { ...(t.line || {}), color: t.line?.width === 0 ? 'rgba(0,0,0,0)' : c }, marker: { ...(t.marker || {}), color: c }, ...(t.error_y ? { error_y: { ...t.error_y, color: ink(color || '--d1', .45) } } : {}), ...(t.fill ? { fillcolor: ink(color || '--d1', .2) } : {}) }; });
    Plotly.react(el, traces, { margin: { l: 44, r: 8, t: legend ? 22 : 6, b: 36 }, paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)', font: { family: 'IBM Plex Sans, sans-serif', size: 11, color: quiet }, showlegend: legend, legend: { orientation: 'h', x: 0, y: 1, yanchor: 'bottom', font: { size: 11, color: quiet } }, hoverlabel: { bgcolor: ink('--card'), bordercolor: ink('--rule2'), font: { color: ink('--ink') } },
      xaxis: { ...axis, title: { ...axis.title, text: x }, type: xlog ? 'log' : 'linear' }, yaxis: { ...axis, title: { ...axis.title, text: y }, type: ylog ? 'log' : 'linear', ...(yrange ? { range: yrange } : {}) },
      shapes: [...(band ? [{ type: 'rect', xref: 'paper', x0: 0, x1: 1, y0: band[0], y1: band[1], fillcolor: ink('--mute', .18), line: { width: 0 }, layer: 'below' }] : []), ...lines.map((l) => ({ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: l.y, y1: l.y, line: { color: ink(l.color || '--dfit'), width: 1.2, dash: 'dash' } }))] }, { displayModeBar: false, responsive: true });
  };
  open.add({ el, draw });
  requestAnimationFrame(() => { if (el.isConnected) draw(); });
  return el;
}
