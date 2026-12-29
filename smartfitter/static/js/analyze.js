// The plot of the open run: drawing it, and what is done on it with the pointer.
import { call } from './api.js';
import { finiteExtent } from './numeric.js';
import { canonical, sourcePath } from './analysisidentity.js';
import { S, emit, active, commit, detLabel, recordResult, resultFreshness, currentResult, openFile } from './state.js';
import { h, mount, fmt, toast } from './util.js';
import { figure1D, figureTT, xTitle, fftAvailability } from './plot1d.js';
import { figureMaps, linecuts, peakCell, displayMap, mapPanels, nearest, fitColorbars, placePanels, forgetConstraints, swapStyle, mapRelayoutView, rememberMapRanges, mapValueLabel } from './plot2d.js';
// Readout suffix for map values: contrast of the selected observable is dimensionless; raw sources keep their unit.
export const mapUnitSuffix = (f) => ((f.map?.source || 'value') === 'value' && f.mode === 'contrast' ? '' : f.info.unit ? ` ${f.info.unit}` : '');
import { plotConfig, baseStyle, MODE_LABEL, friendlyAxis } from './plotstyle.js';
import { renderImage, copyImage, copyText } from './export.js';
import { autoPlace } from './placement.js';
import { applyPlotlyEdit, inlinePlotEditor } from './ploteditor.js';
import { openSeriesEditor } from './editpanel.js';
import { comparisonFiles } from './seriescontrol.js';
import { xDisplay } from './unitdisplay.js';
import { iterationProvenance, fitTargetLabel, setIterationSelection } from './iterations.js';
import { connect, refreshViews } from './views.js';
import { land } from './fly.js';
import { snapshot, glide, stopGlide, showGhost } from './morph.js';
import { besideCuts, dressMap, drawEdges, bindEdges } from './mapedges.js';
import { measuredHere, tagName, sinceMap } from './mapmarks.js';
import { btn, menuAt } from './ui.js';
import { kindOf, runFit, setProc } from './fitting.js';
import { renderSide } from './side.js';
import { setUi } from './layout.js';
import { plotHead, plotBar, writeOver, sayLive, runKeys } from './plotcard.js';
import { onScreen, asSaved } from './screenlook.js';
import { placeRange } from './rangebar.js';

let legendTimer = null, resizeTimer = null;
let lastMapHover = null; // last heatmap cell under the mouse (for the right-click menu)
let plotEl = null, plotBound = false, cutEl = null, plotPending = false, drawToken = 0;
const roomy = (el) => el.clientWidth >= 40 && el.clientHeight >= 40;
const overlayCache = {};

// The plot keeps up with its card while a panel moves: as often as drawing it allows, and at most every other frame's worth of time.
let sizing = 0, lastCost = 0;
function followSize() {
  if (sizing) return;
  sizing = requestAnimationFrame(() => {
    const go = () => { sizing = 0; const f = active(); if (!f || !plotEl.isConnected || !roomy(plotEl) || !plotEl.data) return; const t = performance.now(); if (kindOf(f) === '2d') drawPlot(f, true); else { stopGlide(plotEl); Plotly.relayout(plotEl, { width: plotEl.clientWidth, height: plotEl.clientHeight }); } lastCost = performance.now() - t; };
    lastCost > 14 ? setTimeout(go, lastCost) : go();
  });
}
export function plotDiv() {
  if (!plotEl) {
    plotEl = h('div', { class: 'plot' });
    // Plotly emits SVG attributes of -Infinity (console errors) when laid out in a near-zero box, so wait until it has room.
    new ResizeObserver(() => {
      if (!roomy(plotEl)) return;
      if (plotPending) { plotPending = false; const f = active(); if (f) drawPlot(f); }
      else if (plotEl.data) {
        followSize();
        // Once the size settles, place the legend and results box again for the new shape.
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { const f = active(); if (f && plotEl.isConnected && S.view === 'analyze') drawPlot(f); }, 180);
      }
    }).observe(plotEl);
  }
  return plotEl;
}

export function excludePins(f) {
  const d = f.data[f.detector];
  const idx = new Set(f.proc.excluded);
  f.pins.forEach((p) => (d.proc.groups[p.i] || []).forEach((r) => idx.add(r)));
  f.pins = [];
  setProc(f, { excluded: [...idx] }, 'exclude points');
}

export function copyFigure(f) {
  const fig = currentFigure(f);
  if (!fig) return;
  const st = baseStyle(f.style);
  return renderImage(fig, { width_in: st.width_in, height_in: st.height_in, dpi: st.dpi }).then(copyImage);
}

export function currentFigure(f) {
  if (!f) return null;
  const k = kindOf(f);
  if (k === '1d') return figure1D(f, { forExport: true });
  if (k === 'tt') return figureTT(f);
  return figureMaps(f, shownOverlay(f));
}

export function resetView(f) {
  f.xrange = null; f.yrange = null;
  if (f.map) f.map.bounds = null; // a map is then drawn with its whole extent again
  if (kindOf(f) !== '2d') { const has = ['xaxis', 'yaxis'].filter((a) => plotEl?._fullLayout?.[a]); if (has.length) Plotly.relayout(plotEl, Object.fromEntries(has.map((a) => [`${a}.autorange`, true]))); } // with only the FFT shown there is no such axis
  else if (f.map.link === false && plotEl?.data) { // maps zoomed each on its own: put every one back
    const full = figureMaps(f, shownOverlay(f)).layout;
    Plotly.relayout(plotEl, Object.fromEntries(Object.keys(full).filter((k) => /^[xy]axis\d+$/.test(k) && full[k].range).map((k) => [`${k}.range`, [...full[k].range]])));
  }
  emit();
}

// What the live pictures may change: which iterations count, and where a map is cut.
let settle = null;
connect({
  iterations: (f, list) => setIterationSelection(f, list),
  // The iteration pointed at in the picture, over its mean on the plot. Only while the plot shows the values as measured.
  highlight: (f, i) => {
    const it = f?.data[f.detector]?.iterations, p = f?.proc, plain = it && kindOf(f) === '1d' && !p.steps?.length && !p.roi_min && !p.roi_max && !f.display.invert && f.fitSpec && !plotEl?._fullLayout?.yaxis2;
    showGhost(plotEl, i === null || !plain ? null : { x: xDisplay(f, comparisonFiles(f)).transform(f.data[f.detector].raw.x || []), y: it.values[i], color: '#E0851B' });
  },
  cross: (f, at) => { f.map.cursor = at; refreshViews(); clearTimeout(settle); settle = setTimeout(() => emit(), 120); },
});

// ---------------------------------------------------------------- main view
export function renderAnalyze(main, insp) {
  const f = active();
  if (!f) { mount(main, h('div', { class: 'empty' }, 'Open a file from the Library, or press Ctrl+O.')); mount(insp); return; }
  const k = kindOf(f);
  f.fitStale=Object.entries(f.fit || {}).some(([det,r])=>!resultFreshness(f,r,det).fresh);
  if(k==='2d' && f.map.layout.includes('overlay') && mapRequest(f) && !shownOverlay(f) && !f.overlayLoading && f.overlayErrorKey!==canonical(mapRequest(f))) {
    f.overlayLoading=true;
    ensureOverlay(f).finally(()=>{f.overlayLoading=false;emit();});
  }
  const bar = plotBar(f), above = S.ui.strip === 'above';
  mount(main, h('section', { class: 'sheet plots' }, plotHead(f), above ? bar : null, runKeys(f), plotSection(f), above ? null : bar));
  drawPlot(f);
  renderSide(f, insp);
}

export function setTool(f, tool) {
  f.tool = tool;
  if (plotEl?.data) Plotly.relayout(plotEl, { dragmode: f.ttPick ? 'select' : tool === 'pan' ? 'pan' : tool === 'select' ? 'select' : 'zoom' });
  emit();
}

// Why the plot is empty, and the way back. Bare axes say nothing.
function emptyWords(f) {
  const d = f.data[f.detector], some = (v) => (v || []).some((e) => Number.isFinite(e));
  if (kindOf(f) === '2d' || !d?.proc || some(d.proc.y)) return null;
  const p = f.proc, cut = p.excluded?.length || p.exclusion_ranges?.length || p.roi_min != null || p.roi_max != null || p.bin > 1 || p.steps?.length || p.baseline;
  return h('div', { class: 'pc-empty' }, h('b', {}, some(d.raw?.y) && cut ? 'These settings leave no point' : 'Nothing measured here yet'),
    h('p', { class: 'u-note' }, some(d.raw?.y) && cut ? 'The run has values, but the range, the points left out or a transform take all of them away.' : `${MODE_LABEL[f.mode] || 'This'} has no value in this file.`),
    some(d.raw?.y) && cut ? btn('Use every point again', () => setProc(f, { excluded: [], exclusion_ranges: [], roi_min: null, roi_max: null, bin: 1, steps: [], baseline: null }, 'use every point').catch(() => {}), { kind: 'main' }) : null);
}

function plotSection(f) {
  const card = h('section', { class: `plotcard ${asSaved() ? 'as-saved' : ''}`, 'aria-label': 'Plot', 'data-drop': kindOf(f) !== '2d' ? 'compare' : null }, plotDiv());
  const said = f.data[f.detector]?.baseline_note; if (said) card.append(h('span', { class: 'pc-remark' }, said));
  if (f.fitStale && !emptyWords(f)) card.append(h('div', { class: 'pc-stale' }, h('span', {}, 'The curve is from earlier settings'), btn('Fit again', () => runFit(f), { kind: 'main' })));
  const none = emptyWords(f); if (none) card.append(none);
  if (kindOf(f) === '2d') {
    const cuts = besideCuts(f) ? null : linecuts(f);
    // Maps keep their shape, so several side by side leave the height free: their cuts go below them, not beside them.
    const below = cuts && mapPanels(f).length > 1;
    const wrap = h('div', { class: `pc-maps ${below ? 'is-below' : ''}` }, card);
    if (cuts) {
      cutEl = cutEl || h('div', { class: 'plot' });
      wrap.append(h('section', { class: 'plotcard' }, cutEl));
    }
    return wrap;
  }
  return card;
}

function drawPlot(f, now = false) {
  const el = plotDiv();
  const k = kindOf(f), wide = el.clientWidth, high = el.clientHeight;
  let fig;
  if (k === '1d') fig = figure1D(f);
  else if (k === 'tt') fig = figureTT(f);
  else fig = dressMap(figureMaps(f, shownOverlay(f)), f, wide || 900, high || 700);
  if (!fig) return;
  const pk = fig.fftPeak, sampling = fftAvailability(f), spectrum = k !== '1d' || !f.layers.fft ? '' : !sampling.ok ? `No FFT: ${sampling.reason}` : pk && Number.isFinite(pk.f) ? `FFT peak at ${fmt(pk.f, 5)} ${pk.unit || ''}` : '';
  const words = asSaved() ? {} : onScreen(fig, f, { map: k === '2d', alone: comparisonFiles(f).length < 2 });
  fig.layout.dragmode = f.ttPick && k === 'tt' ? 'select' : f.tool === 'pan' ? 'pan' : f.tool === 'select' ? 'select' : 'zoom';
  // Only the newest request draws. If the box is not laid out yet, retry each frame: the plot div is reused, so the
  // ResizeObserver alone never fires when it settles at its previous size (the next file then stayed undrawn/stale).
  const token = ++drawToken;
  let tries = 0;
  const attempt = () => {
    if (token !== drawToken) return;
    if (!roomy(el)) {
      if (++tries < 90) requestAnimationFrame(attempt); else plotPending = true;
      return;
    }
    plotPending = false;
    if (k === '2d' && (el.clientWidth !== wide || el.clientHeight !== high)) { drawPlot(f, true); return; } // the maps were laid out for another size, or before the card had one
    Object.assign(fig.layout, { width: el.clientWidth, height: el.clientHeight }); // left out, Plotly may keep the size of an earlier draw
    if (k !== '2d') autoPlace(fig, el.clientWidth, el.clientHeight); else { placePanels(fig, el.clientWidth, el.clientHeight); forgetConstraints(el); }
    // The double-click editor owns all text: native editing steals its second click and prints hints on empty titles.
    const before = k === '2d' ? null : snapshot(el), lies = (data) => (data || []).find((t) => t.colorbar)?.colorbar.orientation || 'v';
    // A colour scale that is turned keeps the numbers of the upright one, and Plotly then takes that much room from the maps.
    if (k === '2d' && lies(el.data) !== lies(fig.data)) el.querySelectorAll('g.colorbar').forEach((g) => g.remove());
    Plotly.react(el, fig.data, fig.layout, plotConfig({ edits: { ...plotConfig().edits, titleText: false, axisTitleText: false, legendText: false } }));
    bindPlot(el);
    if (k === '2d') stopGlide(el); else if (land(el, f.path, { cards: true })) stopGlide(el); else glide(el, before); // within the list one curve runs into the next
    if (words.names?.length || k !== '2d') writeOver(f, el, words, spectrum); placeRange(f, el, !asSaved());
    if (k === '2d') { fitColorbars(el).then(() => { land(el, f.path); rememberMapRanges(el); drawEdges(f, el, fig.panels); writeOver(f, el, words); }); drawCuts(f); }
  };
  if (now) attempt(); else requestAnimationFrame(attempt);
}

function drawCuts(f) {
  const cuts = besideCuts(f) ? null : linecuts(f);
  if (!cuts || !cutEl) return;
  const colors = ['#D63384', '#11998C', '#1F5FBF'];
  const data = [], st = baseStyle(f.style);
  const norm = f.map.cutNorm !== false && cuts.length > 1;
  const nz = (arr) => { if (!norm) return arr; const m = finiteExtent(arr, [0, 0])[1]; return arr.map((v) => v / (m || 1)); };
  cuts.forEach((c, i) => {
    if (c.h) c.h = { ...c.h, y: nz(c.h.y) };
    if (c.v) c.v = { ...c.v, y: nz(c.v.y) };
    if (c.h) data.push({ type: 'scatter', mode: 'lines+markers', x: c.h.x, y: c.h.y, name: c.label, legendgroup: c.label, line: { color: colors[i], width: 1.6 }, marker: { size: 4 } });
    if (c.v) data.push({ type: 'scatter', mode: 'lines+markers', x: c.v.x, y: c.v.y, name: c.label, legendgroup: c.label, showlegend: !c.h, line: { color: colors[i], width: 1.6 }, marker: { size: 4 }, xaxis: c.h ? 'x2' : 'x', yaxis: c.h ? 'y2' : 'y' });
  });
  // Each cut has its own axis, named after what it runs along and where it lies. Wide box: side by side, else stacked.
  const hCut = cuts.find((c) => c.h)?.h, vCut = cuts.find((c) => c.v)?.v, both = hCut && vCut, wide = both && cutEl.clientWidth > 1.4 * cutEl.clientHeight;
  const axis = (cut, xTitle) => ({ title: { text: xTitle && cut.label ? `${xTitle}<br>${cut.label}` : cut.label, standoff: 6 }, showline: true, mirror: true, ticks: 'outside' });
  const value = { showline: true, mirror: true, ticks: 'outside', exponentformat: 'SI', title: { text: norm ? 'Normalized to max' : mapValueLabel(f) } };
  const layout = {
    margin: { l: 56, r: 12, t: 28, b: cuts[0].xTitle ? 58 : 46 }, font: { family: 'Arial', size: 11 }, showlegend: true, legend: { orientation: 'h', x: 0, y: 1.01, yanchor: 'bottom', font: { size: 11 } },
    xaxis: { ...axis(hCut || vCut, cuts[0].xTitle), domain: wide ? [0, 0.47] : [0, 1], anchor: 'y' },
    yaxis: { ...value, domain: both && !wide ? [0.58, 1] : [0, 1] },
    separators: '.',
  };
  if (both) { layout.xaxis2 = { ...axis(vCut), domain: wide ? [0.53, 1] : [0, 1], anchor: 'y2' }; layout.yaxis2 = { ...value, ...(wide ? { title: undefined } : {}), domain: wide ? [0, 1] : [0, 0.42], anchor: 'x2' }; }
  Plotly.react(cutEl, data, layout, { displayModeBar: false, responsive: true });
}

// A cut line dragged on a map: the cut follows, on the nearest row or column.
function dragCut(f, el, ev) {
  const key = Object.keys(ev).find((k) => /^shapes\[\d+\]\.x0$/.test(k)), i = key && Number(key.match(/\d+/)[0]), name = key && el.layout.shapes?.[i]?.name;
  if (name !== 'cut-h' && name !== 'cut-v') return false;
  const d = displayMap(f.data[f.detector].map, f.map.swap), [cx, cy] = f.map.cursor;
  f.map.cursor = name === 'cut-h' ? [cx, d.y[nearest(d.y, ev[`shapes[${i}].y0`])]] : [d.x[nearest(d.x, ev[key])], cy];
  emit();
  return true;
}

function bindPlot(el) {
  if (plotBound) return;
  plotBound = true;
  inlinePlotEditor(el, active, () => clearTimeout(legendTimer));
  bindEdges(el, () => { emit(); });
  // On a map only the user's marks and the cut lines can be dragged. The rest (fitted ellipses, headings, scale bar)
  // must let the pointer through to the pixels below.
  el.on('plotly_afterplot', () => {
    const f = active();
    if (!f || kindOf(f) !== '2d') return;
    const own = (name) => /^(u\d+|cut-[hv])$/.test(name || '');
    (el.layout.shapes || []).forEach((s, i) => { if (!own(s.name)) el.querySelectorAll(`.shapelayer [data-index="${i}"]`).forEach((n) => { n.style.pointerEvents = 'none'; }); });
    (el.layout.annotations || []).forEach((a, i) => { if (!own(a.name)) el.querySelectorAll(`.annotation[data-index="${i}"], .annotation[data-index="${i}"] *`).forEach((n) => { n.style.pointerEvents = 'none'; }); });
  });
  let mapClickTimer = null;
  const cancelMapClick = () => { if (mapClickTimer !== null) { clearTimeout(mapClickTimer); mapClickTimer = null; } };
  el.on('plotly_click', (ev) => {
    const f = active();
    if (!f || !ev.points?.length) return;
    const p = ev.points[0];
    if (kindOf(f) === '2d') {
      if (p.data.meta?.measured) { openMeasured(f, ev); return; }
      if (p.data.type !== 'heatmap') return;
      // Plotly emits a click before it recognizes a double-click reset. Defer the
      // cursor action so a reset cannot unexpectedly open the linecut panel.
      cancelMapClick();
      if (ev.event?.detail >= 2) return;
      const path = f.path, detector = f.detector, linecut = f.map.linecut, point = [p.x, p.y];
      mapClickTimer = setTimeout(() => {
        mapClickTimer = null;
        const current = active();
        if (!current || current.path !== path || current.detector !== detector || kindOf(current) !== '2d' || current.map.linecut !== linecut) return;
        if (linecut === 'line') {
          // Display coordinates (after swap); a third click starts a new line.
          const L = current.map.line;
          current.map.line = L && L.length === 1 ? [L[0], point] : [point];
        } else {
          current.map.cursor = point;
          if (linecut === 'none' && !current.map.inspect) current.map.linecut = 'h';
        }
        emit();
      }, 350);
      return;
    }
    if (f.tool === 'measure') {
      f.measure = [...(f.measure || []), { x: p.x, y: p.y }].slice(-2);
      emit(); return;
    }
    const key = p.data.meta?.key;
    if (key !== 'data' && !String(key || '').startsWith('tt:')) return;
    const pin = { x: p.x, y: p.y, i: p.pointIndex, key };
    const multi = ev.event.ctrlKey || ev.event.shiftKey || ev.event.metaKey;
    const exists = f.pins.findIndex((q) => q.i === pin.i && q.key === key);
    if (exists >= 0) f.pins.splice(exists, 1);
    else f.pins = multi ? [...f.pins, pin] : [pin];
    emit();
  });
  // Live hover readout: edit the readout text directly (no emit/re-render), throttled to one update per frame.
  let hoverEv = null, hoverRaf = 0;
  el.on('plotly_hover', (ev) => {
    hoverEv = ev;
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      const f = active(), p = hoverEv?.points?.[0];
      if (!f || p?.data.type !== 'heatmap') return; // a curve says its values beside the pointer
      const d0 = displayMap(f.data[f.detector].map, f.map.swap), name = (l) => friendlyAxis(l).split(' [')[0].replace(/^Stage /, '').toLowerCase();
      const values = f.info.detectors.filter((det) => f.data[det]?.map).map((det) => { const d = displayMap(f.data[det].map, f.map.swap, f.map.source || 'value'); return `${detLabel(f, det).replace(/^Detector /, 'D')} ${fmt(d.z[nearest(d.y, p.y)]?.[nearest(d.x, p.x)], 5)}${mapUnitSuffix(f)}`; });
      sayLive([`${name(d0.xl)} ${fmt(p.x, 5)}`, `${name(d0.yl)} ${fmt(p.y, 5)}`, ...values].join('   ').replaceAll('-', '−'));
    });
  });
  el.on('plotly_unhover', () => { hoverEv = null; sayLive(null); });
  el.on('plotly_doubleclick', cancelMapClick);
  el.on('plotly_relayout', (ev) => {
    const f = active();
    if (!f) return;
    if (kindOf(f) === '2d' && dragCut(f, el, ev)) return;
    if (applyPlotlyEdit(f, ev)) return;
    if (kindOf(f) === '2d') {
      // Zoom/pan/reset on any panel -> one shared view (linked panels follow on re-render; one-axis zooms made uniform).
      if (f.map.link === false && !Object.keys(ev).some((k) => /^[xy]axis\./.test(k))) return; // a panel zoomed on its own: the stored view is the first one's
      const view = mapRelayoutView(el, ev);
      if (view) { f.map.bounds = view.reset ? null : { x: view.x, y: view.y }; emit(); }
      return;
    }
    const ranges = Object.keys(ev).some((key) => /^(x|y)axis\.(range|autorange)/.test(key));
    if (ranges) commit('plot range');
    if (ev['xaxis.range[0]'] !== undefined) f.xrange = [ev['xaxis.range[0]'], ev['xaxis.range[1]']].map((v) => f.style.x?.log ? 10 ** v : v);
    if (ev['yaxis.range[0]'] !== undefined) f.yrange = [ev['yaxis.range[0]'], ev['yaxis.range[1]']].map((v) => f.style.y?.log ? 10 ** v : v);
    if (ev['xaxis.autorange']) f.xrange = null;
    if (ev['yaxis.autorange']) f.yrange = null;
    // Keep saved manual bounds in step with direct zoom/reset, including exports.
    for (const ax of ['x', 'y']) if (f.style[ax] && Object.keys(ev).some((k) => k.startsWith(`${ax}axis.range`) || k === `${ax}axis.autorange`)) {
      if (f.style[ax].min != null || f.style[ax].max != null) { f.style[ax].min = f[`${ax}range`]?.[0] ?? null; f.style[ax].max = f[`${ax}range`]?.[1] ?? null; }
    }
  });
  el.on('plotly_restyle', (ev) => { const f = active(); if (f) applyPlotlyEdit(f, ev, el, 'restyle'); });
  el.on('plotly_legendclick', (ev) => {
    const f = active(); if (!f) return true;
    const key = ev.data[ev.curveNumber]?.meta?.key;
    if (!key) return true;
    clearTimeout(legendTimer);
    if (ev.event?.altKey) { openSeriesEditor(f, key, ev.event.clientX, ev.event.clientY); return false; }
    if (ev.event?.detail >= 2) return false;
    legendTimer = setTimeout(() => {
      commit('legend visibility'); f.style.series = f.style.series || {};
      const cur = f.style.series[key]?.visible;
      f.style.series[key] = { ...(f.style.series[key] || {}), visible: cur === false ? true : false };
      emit();
    }, 350);
    return false;
  });
  el.on('plotly_legenddoubleclick', (ev) => {
    clearTimeout(legendTimer);
    const f = active(); if (!f) return false;
    const key = ev.data[ev.curveNumber]?.meta?.key;
    if (key) openSeriesEditor(f, key, ev.event?.clientX || 400, ev.event?.clientY || 200);
    return false;
  });
  el.on('plotly_selected', (ev) => {
    const f = active();
    if (f && kindOf(f) === 'tt') {
      const r = ev?.range?.x;
      if (!f.ttPick || !r) return;
      const k = f.tt.unit === 'min' ? 60 : 1;
      const w = [Math.min(r[0], r[1]) * k, Math.max(r[0], r[1]) * k];
      commit('window');
      f.tt.windows[f.ttPick] = w;
      toast(`Window ${f.ttPick.toUpperCase()} = ${fmt(w[0], 6)} to ${fmt(w[1], 6)} s`, 'ok');
      f.ttPick = null;
      if (plotEl?.data) Promise.resolve(Plotly.relayout(plotEl, { dragmode: f.tool === 'pan' ? 'pan' : 'zoom', selections: [] })).catch(() => {});
      emit();
      return;
    }
    if (!f || !ev?.points?.length || kindOf(f) !== '1d') return;
    const d = f.data[f.detector];
    const idx = new Set(f.proc.excluded);
    const picked = ev.points.filter((p) => p.data.meta?.key === 'data');
    picked.forEach((p) => (d.proc.groups[p.pointIndex] || []).forEach((r) => idx.add(r)));
    const interpolated = picked.some((p) => d.proc.derived?.[p.pointIndex]);
    toast(`${ev.points.length === 1 ? 'One point' : `${ev.points.length} points`} left out${interpolated ? '; interpolated points remove the measured points they were computed from' : ''}. Undo with Ctrl+Z.`);
    f.tool = 'zoom'; // one-shot: return to zoom after excluding
    setProc(f, { excluded: [...idx] }, 'exclude selection');
  });
  el.addEventListener('dblclick', (e) => {
    const f = active();
    if (!f) return;
    if (kindOf(f) === '2d') cancelMapClick();
    const t = e.target.closest('.scatterlayer .trace, .legendtext, .legendtoggle');
    if (t && e.target.closest('.legend')) return; // handled by legend events
  });
  el.addEventListener('mousedown', (e) => { if (e.button === 2) e.stopPropagation(); }, true);
  el.on('plotly_hover', (ev) => { const p = ev.points?.[0]; if (p?.data?.type === 'heatmap') lastMapHover = [p.x, p.y]; });
  el.addEventListener('contextmenu', (e) => {
    const f = active(); if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    const map = kindOf(f) === '2d';
    const cut = (pos, mode) => () => { if (!pos) return; f.map.cursor = pos; f.map.linecut = mode; emit(); }, now = map && f.map.linecut !== 'none' ? f.map.linecut : 'cross', here = lastMapHover;
    menuAt(e, 'plot-menu', [
      ...(map ? [...(here ? [{ label: 'Cut across here', run: cut(here, 'h') }, { label: 'Cut upwards here', run: cut(here, 'v') }, { label: 'Both cuts here', run: cut(here, 'cross') }] : []), { label: 'Cut at the brightest cell', run: () => cut(peakCell(f, f.detector), now)() }, { label: 'Cut at the darkest cell', run: () => cut(peakCell(f, f.detector, true), now)() }, ...(f.map.cursor ? [{ label: 'No cut', run: () => { f.map.cursor = null; f.map.linecut = 'none'; emit(); } }] : []), null] : []),
      ...(f.pins.length ? [{ label: f.pins.length > 1 ? `Leave these ${f.pins.length} points out` : 'Leave this point out', run: () => excludePins(f) }, { label: 'Unmark', key: 'Esc', run: () => { f.pins = []; emit(); } }, null] : []),
      { label: 'Whole plot', key: 'Ctrl Home', run: () => resetView(f) }, { label: 'Copy the figure', key: 'Ctrl Shift C', run: () => copyFigure(f) }, { label: 'Add to Figure', run: () => import('./figure.js').then((m) => m.addCurrentPlot()) }, null,
      { label: 'Edit the plot…', run: () => { S.editor.open = true; setUi({ showTools: true, panelOpen: true }); } },
    ]);
  });
}

// Tab-separated table of the processed data currently shown (active detector for 1D; every detector for time traces).
function dataTable(f) {
  const cell = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '' : String(v));
  const cols = [], head = [];
  const tt = kindOf(f) === 'tt';
  const dets = tt ? f.info.detectors : [f.detector];
  const xt = tt ? 'Elapsed time [s]' : xTitle(f);
  for (const det of dets) {
    const d = f.data[det];
    if (!d?.proc) continue;
    const fit = currentResult(f,det);
    const tag = dets.length > 1 ? ` · ${detLabel(f, det)}` : '';
    const x = d.proc.x || [];
    cols.push(tt ? x : xDisplay(f, comparisonFiles(f)).transform(x)); head.push(`x${tag} (${xt})`);
    cols.push(d.proc.y || []); head.push(`y${tag} (${tt ? `${detLabel(f, det)}${f.info.unit ? ` [${f.info.unit}]` : ''}` : `${MODE_LABEL[f.mode]} [${f.mode === 'contrast' ? 'dimensionless' : f.info.unit || 'a.u.'}] · processed, not normalized · ${iterationProvenance(f)}`})`);
    if (d.proc.sem) { cols.push(d.proc.sem); head.push(`sem${tag}`); }
    if (d.proc.shot) { cols.push(d.proc.shot); head.push(`shot_noise${tag}`); }
    if (d.proc.smooth) { cols.push(d.proc.smooth); head.push(`smoothed${tag} (${d.proc.smoothing_window ?? f.proc.smooth} pt)`); }
    if (fit?.x && fit.y_fit) {
      const same = fit.x.length === x.length && fit.x.every((v, i) => Math.abs(v - x[i]) <= 1e-9 * Math.max(1, Math.abs(v)));
      const fy = x.map((xv, i) => { const j = same ? i : fit.x.findIndex((v) => Math.abs(v - xv) <= 1e-9 * Math.max(1, Math.abs(v))); return j >= 0 ? fit.y_fit[j] : null; });
      const aligned = (values) => x.map((xv) => { const j = fit.x.findIndex((v) => Math.abs(v - xv) <= 1e-9 * Math.max(1, Math.abs(v))); return j >= 0 ? values?.[j] : null; });
      cols.push(fy); head.push(`fit${tag} (${fit.plot_y_label || f.mode} · ${fitTargetLabel(fit)})`);
      cols.push(aligned(fit.plot_y)); head.push(`fit_target_y${tag} (${fit.plot_y_label || f.mode})`);
      cols.push(aligned(fit.residuals)); head.push(`residual${tag} (stored fit-space target − fit)`);
    }
  }
  const n = Math.max(0, ...cols.map((c) => c.length));
  const lines = [head.join('\t')];
  for (let i = 0; i < n; i++) lines.push(cols.map((c) => cell(c[i])).join('\t'));
  return lines.join('\n');
}

export function copyData(f) {
  if (!f.data[f.detector]?.proc) { toast('No processed data to copy yet.'); return; }
  const t = dataTable(f);
  copyText(t, `Data copied (${t.split('\n').length - 1} rows, tab-separated)`);
}

// Time traces: drag a box on the plot to set window A or B.
export function setWindowByDrag(f, which) {
  f.ttPick = f.ttPick === which ? null : which;
  if (plotEl?.data) Plotly.relayout(plotEl, { dragmode: f.ttPick ? 'select' : (f.tool === 'pan' ? 'pan' : 'zoom') });
  if (f.ttPick) toast(`Drag a box on the plot to set window ${which.toUpperCase()}.`);
  emit();
}

// ---------------------------------------------------------------- 2D toolbar
// Choosing "No cut" is respected by later clicks, which then only read out a cell. Until it is chosen, the first
// click on a map opens a horizontal cut.
export function setCut(f, v) {
  const M = f.map;
  if (v !== 'none' && v !== 'line' && !M.cursor) M.cursor = peakCell(f, f.detector);
  Object.assign(M, { linecut: v, inspect: v === 'none' }); emit();
}
// The scans taken at a clicked marker: open the only one, or choose.
function openMeasured(f, ev) {
  const p = ev.points[0], src = S.files[p.data.meta.path] || f, place = measuredHere(src)[p.pointIndex];
  if (!place) return;
  const open = (path) => openFile(path).then(() => emit()).catch((e) => toast(e.message));
  if (place.scans.length === 1) { open(place.scans[0].path); return; }
  setTimeout(() => menuAt(ev.event, 'scans-here', place.scans.map((s) => ({ label: `${tagName(s.tag)} · ${s.name}`, note: sinceMap(s.dt), run: () => open(s.path) }))));
}
// Which axis runs across: the look, the view, the cut and the overlay turn with it.
export function swapAxes(f) {
  const M = f.map; commit('swap axes');
  M.swap = !M.swap; M.bounds = null; f.style = swapStyle(f.style); M.cursorAuto = null; M.cursor = M.cursor ? [M.cursor[1], M.cursor[0]] : null; if (M.line) M.line = M.line.map((q) => [q[1], q[0]]);
  if (overlayCache[f.path]) ensureOverlay(f).then(emit);
  emit();
}
export const redrawPlot = (f) => drawPlot(f);

export function mapRequest(f) {
  const M = f.map;
  let second = M.compareWith;
  if (!second && f.info.detectors.length > 1) second = { path: f.path, detector: f.info.detectors.find((d) => d !== f.detector) };
  if (!second) return null;
  return {
    first: { path: f.path, detector: f.detector, mode: f.mode, source: M.source || 'value' },
    second: { ...second, mode: f.mode, source: M.source || 'value' },
    opts: { shared: M.overlayScale === 'shared', background: M.background, palette: M.palette, swap: M.swap },
  };
}
export function shownOverlay(f) {
  const overlay = overlayCache[f.path];
  if (!overlay || canonical(overlay.request) !== canonical(mapRequest(f))) return null;
  for (const env of overlay.analyses || []) {
    const owner = Object.values(S.files).find((o) => sourcePath(o.path) === env.descriptor.source);
    if (owner?.info.source_revision?.sha256 && owner.info.source_revision.sha256 !== env.source_revision?.sha256) return null;
  }
  return overlay;
}
export async function ensureOverlay(f) {
  const request = mapRequest(f);
  if (!request) {
    toast('Open another map of the same plane first.');
    return;
  }
  delete f.overlayErrorKey;
  try {
    const result = await call('map_overlay', request, { label: 'Building overlay' });
    recordResult(f, result, { kind: 'map_overlay' });
    if (canonical(request) === canonical(mapRequest(f))) {
      overlayCache[f.path] = result;
      return result;
    }
  } catch (e) {
    overlayCache[f.path] = null;
    f.overlayErrorKey = canonical(request);
  }
}
