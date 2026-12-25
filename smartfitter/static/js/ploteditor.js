// Changing the plot: styles that travel between plots, edits made on the plot itself. The panel is editpanel.js.
import { S, emit, commit } from './state.js';
import { h, input, field, clone } from './util.js';
import { PRESETS } from './plotstyle.js';
import { currentFigure, plotDiv } from './analyze.js';
import { filePresentation, updateFilePresentation } from './seriescontrol.js';

export function seriesList(f) {
  const fig = currentFigure(f);
  const seen = new Map();
  for (const t of fig?.data || []) {
    const key = t.meta?.key;
    if (!key || seen.has(key) || key === 'pins' || key === 'res' || key === 'fft') continue;
    seen.set(key, { key, name: t.name, color: t.line?.color || t.marker?.color || t.fillcolor || '#888', type: t.mode || t.type });
  }
  return [...seen.values()];
}

export function updSeries(f, key, patch, label = 'series style') {
  commit(label);
  f.style.series = f.style.series || {};
  f.style.series[key] = { ...(f.style.series[key] || {}), ...patch };
  emit();
}

// Sync edits made directly on the plot (titles, legend text, dragged legend/annotations/shapes).
export function applyPlotlyEdit(f, ev, el, kind = 'relayout') {
  f.style = f.style || {};
  const st = f.style;
  const before = clone(st);
  const finish = (handled) => {
    if (handled && JSON.stringify(before) !== JSON.stringify(f.style)) {
      const after = f.style; f.style = before; commit('direct plot edit'); f.style = after;
      setTimeout(() => emit('insp'), 0);
    }
    return handled;
  };
  let handled = false;
  if (kind === 'restyle') {
    const [patch, idx] = ev;
    if (patch?.name && idx) {
      const t = el.data[idx[0]];
      const key = t?.meta?.key;
      if (key) { st.series = st.series || {}; st.series[key] = { ...(st.series[key] || {}), name: Array.isArray(patch.name) ? patch.name[0] : patch.name }; }
    }
    return finish(!!patch?.name);
  }
  const lay = (el || plotDiv()).layout || {};
  for (const [k, v] of Object.entries(ev)) {
    let m;
    if (k === 'title.text') { st.title = v; handled = true; }
    else if ((m = k.match(/^(x|y)axis(\d?)\.title\.text$/))) { const ax = m[1] === 'x' ? 'x' : m[2] === '2' ? 'y2' : m[2] === '9' ? 'yRight' : 'y'; st[ax] = { ...(st[ax] || {}), title: v }; handled = true; }
    else if (k === 'legend.x' || k === 'legend.y') {
      // Plotly reports the dragged position for the anchor active during the drag (e.g. 'right' for the upper-right
      // preset); keep that anchor so the redraw lands exactly where the legend was dropped.
      const fl = plotDiv()?._fullLayout?.legend || {};
      st.legend = { ...(st.legend || {}), [k.slice(7)]: v, xanchor: fl.xanchor || st.legend?.xanchor, yanchor: fl.yanchor || st.legend?.yanchor };
      handled = true;
    }
    else if ((m = k.match(/^annotations\[(\d+)\]\.(x|y|ax|ay)$/))) {
      const a = lay.annotations?.[Number(m[1])];
      if (a?.name === 'results') { st.results = { ...(st.results || {}), x: a.x, y: a.y, [m[2]]: v, xanchor: a.xanchor, yanchor: a.yanchor }; }
      else if (a?.name?.startsWith('u')) { const d = st.shapes[Number(a.name.slice(1))]; if (d) d[m[2]] = v; }
      handled = true;
    } else if ((m = k.match(/^shapes\[(\d+)\]\.(x0|x1|y0|y1)$/))) {
      const sh = lay.shapes?.[Number(m[1])];
      if (sh?.name?.startsWith('u')) {
        const d = st.shapes[Number(sh.name.slice(1))];
        if (d?.kind === 'vline' && m[2] === 'x0') d.x = v;
        if (d?.kind === 'hline' && m[2] === 'y0') d.y = v;
        if (d?.kind === 'region' && (m[2] === 'x0' || m[2] === 'x1')) d[m[2]] = v;
        if (d?.kind === 'hregion' && (m[2] === 'y0' || m[2] === 'y1')) d[m[2]] = v;
      }
      handled = true;
    }
  }
  return finish(handled);
}

// Double-click edits stay anchored to the element; Escape cancels, Enter/blur applies once.
// A text on the plot, changed where it stands.
export function typeOver(rect, value, apply) {
  const edit = h('input', { class: 'field plot-inline-edit', value, 'aria-label': 'Edit plot text', style: `position:fixed;z-index:65;left:${Math.max(8, Math.min(rect.left, innerWidth - 320))}px;top:${Math.max(8, rect.top - 4)}px;width:${Math.min(520, Math.max(300, rect.width + 30))}px` });
  let done = false;
  const finish = (save) => { if (done) return; done = true; if (save && edit.value !== value) apply(edit.value); edit.remove(); };
  edit.addEventListener('blur', () => finish(true));
  edit.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
  document.body.append(edit); edit.focus(); edit.select();
}

export function inlinePlotEditor(el, getFile, beforeEdit = () => {}) {
  const start = (e) => {
    const target = e.target.closest('.xtitle,.x2title,.x3title,.x4title,.ytitle,.y2title,.y9title,.gtitle,.legendtext') || e.target.closest('.legend .traces')?.querySelector('.legendtext');
    const f = getFile(); if (!target || !f) return;
    if (document.querySelector('.plot-inline-edit')) return;
    beforeEdit(); e.preventDefault(); e.stopImmediatePropagation();
    document.querySelectorAll('.plot-inline-edit').forEach((n) => n.remove());
    let value = target.textContent, apply;
    if (target.matches('.legendtext')) {
      const trace = target.closest('.traces')?.__data__?.[0]?.trace;
      const key = trace?.meta?.key;
      const path = key === 'data' || key === 'fit' ? f.path : key?.replace(/^ov(?:fit)?:/, '');
      const o = S.files[path];
      if (o) { value = filePresentation(f, o).label; apply = (label) => updateFilePresentation(f, o, { label }); }
      else if (key) apply = (name) => updSeries(f, key, { name });
    } else {
      const key = target.matches('.gtitle') ? 'title.text' : target.matches('.xtitle,.x2title,.x3title,.x4title') ? 'xaxis.title.text' : target.matches('.y2title') ? 'yaxis2.title.text' : target.matches('.y9title') ? 'yaxis9.title.text' : 'yaxis.title.text';
      apply = (text) => { applyPlotlyEdit(f, { [key]: text }, el); emit(); };
    }
    if (!apply) return;
    typeOver(target.getBoundingClientRect(), value, apply);
  };
  el.addEventListener('dblclick', start, true);
  // Plotly's draggable legend uses a dragcover and synthesizes click(detail=2), not dblclick.
  el.addEventListener('click', (e) => { if (e.detail >= 2) start(e); }, true);
}

export function applyPreset(f, name) {
  commit('style preset');
  const p = PRESETS[name];
  Object.assign(f.style, { preset: name, font: p.font, base: p.base, width_in: p.width_in, height_in: p.height_in, line: p.line, marker: p.marker });
  emit();
}

// ------------------------------------------------------------ portable styles (copy/paste, apply to all, templates)
// Only the "look" travels; plot-specific content (title, axis titles/limits/tick positions, annotations, series names,
// comparison set) stays with its plot.
const AXIS_LOCAL = ['min', 'max', 'title', 'ticks', 'tick0', 'dtick'];
export function portableStyle(style) {
  const s = clone(style || {});
  for (const k of ['title', 'series', 'shapes', 'comparison', 'fileOrder', 'inset', 'xbreak', 'legendFix']) delete s[k];
  for (const ax of ['x', 'y', 'y2']) if (s[ax]) for (const k of AXIS_LOCAL) delete s[ax][k];
  if (s.legend) { delete s.legend.x; delete s.legend.y; delete s.legend.xanchor; delete s.legend.yanchor; }
  if (s.results) { delete s.results.x; delete s.results.y; delete s.results.xanchor; delete s.results.yanchor; }
  return s;
}
export function applyStyle(files, style, label = 'paste style') {
  if (!style || !files.length) return;
  commit(label);
  const port = portableStyle(style);
  for (const f of files) {
    const keep = {};
    for (const ax of ['x', 'y', 'y2']) keep[ax] = Object.fromEntries(AXIS_LOCAL.filter((k) => f.style[ax]?.[k] !== undefined).map((k) => [k, f.style[ax][k]]));
    f.style = { ...f.style, ...clone(port), legend: { ...(f.style.legend || {}), ...clone(port.legend || {}) }, results: { ...(f.style.results || {}), ...clone(port.results || {}) } };
    for (const ax of ['x', 'y', 'y2']) f.style[ax] = { ...(port[ax] || {}), ...keep[ax] };
  }
  emit();
}
export function parseTickTable(text) {
  return text.split(/\r?\n/).filter((line) => line.trim()).map((line, i) => {
    const match = line.match(/^\s*([^,\t;]+)[,\t;](.*)$/);
    if (!match || !match[1].trim() || !Number.isFinite(Number(match[1])) || !match[2].trim()) throw new Error(`Tick row ${i + 1}: use position, label`);
    return { value: Number(match[1]), text: match[2].trim() };
  });
}
