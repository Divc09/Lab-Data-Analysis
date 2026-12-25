import { spotQualityFields } from './spotquality.js';
// Save: what is written to disk, and where. And the report picture.
import { S, emit, commit, detLabel, currentResult, envelopeFor } from './state.js';
import { runName } from './names.js';
import { sourcePath } from './analysisidentity.js';
import { call } from './api.js';
import { h, fmt, clone, toast, dirname, stem, basename } from './util.js';
import { btn, line, switchLine, typed, row, gap, part, head, doing } from './ui.js';
import { kindOf } from './fitting.js';
import { baseStyle, resultLines, openRange, MODE_LABEL } from './plotstyle.js';
import { displayValue, parameterUnit } from './unitdisplay.js';
import { comparisonCSV, comparisonFiles, comparisonRows, filePresentation } from './seriescontrol.js';
import { fitTargetLabel, iterationCSV } from './iterations.js';
import { visibleSpots } from './plot2d.js';
import { modelName } from './modelinfo.js';
import { renderImage } from './export.js';
import { copyData, copyFigure, currentFigure, shownOverlay, ensureOverlay } from './analyze.js';

const chosen = (f) => { const k = kindOf(f); return (f.exp ||= { png: true, pdf: false, svg: false, json: true, csv: k === '1d', origin: false, report: false, detectors_raw: false, time_trace: k === 'tt', spots_csv: k === '2d', map_csv: false, session: false }); };
const folderOf = (f) => f.expDir || `${dirname(f.path)}\\SmartFitter results`;
// Files as [key, name, what it holds, can it be made now?]
function files(f) {
  const k = kindOf(f), two = f.info.detectors.length > 1, fit = !!f.fit[f.detector];
  return [['json', 'Results', 'JSON: settings, fit and where they came from'], ...(k === '2d' ? [['spots_csv', 'Spots', 'CSV: every fitted spot', !!f.info.detectors.some((d) => f.spots[d]?.spots?.length)], ['map_csv', 'Overlay', 'CSV: cells and colours of both maps', !!shownOverlay(f)]] : [['csv', 'Fitted values', 'CSV: value, error and unit', fit]]),
    ...(k === '1d' ? [['origin', 'Points and curve', 'CSV for Origin: x, y, smoothed, fit, residual']] : []), ...(k === 'tt' ? [['time_trace', 'The trace', 'CSV: both detectors with their times']] : []),
    ...(two ? [['detectors_raw', 'Counts as recorded', 'CSV: both detectors, nothing done to them']] : []), ...(k === '1d' ? [['report', 'Report as PNG', 'The figure with every number beside it', fit], ['report_pdf', 'Report as PDF', 'The same as a page', fit]] : []), ['session', 'Session', 'Everything open now, to go on later']];
}
export function saveTool(f) {
  const e = chosen(f), s = baseStyle(f.style), k = kindOf(f), n = ['png', 'svg', 'pdf'].filter((x) => e[x]).length, det = f.info.detectors.length > 1 ? `__${f.detector}` : '', set = (key, v) => { e[key] = v; emit('insp'); };
  const list = files(f), count = n + list.filter(([key, , , can]) => e[key] && can !== false).length;
  return [
    part(head('Picture', h('small', { class: 't-unit' }, `${s.width_in} × ${s.height_in} in, ${s.dpi} dpi`)), h('div', { class: 't-tags big', role: 'group', 'aria-label': 'Kinds of picture' }, [['png', 'PNG', 'For slides and notes'], ['svg', 'SVG', 'Lines and text stay editable'], ['pdf', 'PDF', 'For LaTeX and print']].map(([key, name, says]) => h('button', { type: 'button', class: e[key] ? 'on' : '', 'aria-pressed': String(!!e[key]), title: says, onclick: () => set(key, !e[key]) }, name)))),
    part('Data files', list.map(([key, name, says, can]) => switchLine(name, !!e[key] && can !== false, (v) => set(key, v), { hint: says, disabled: can === false }))),
    k === '1d' && f.fit[f.detector] && (e.report || e.report_pdf) ? reportParts(f) : null,
    part('Where', line('Name', typed(f.expStem || stem(f.path), (v) => { f.expStem = v.trim(); emit('insp'); }, { width: 210, title: `${f.expStem || stem(f.path)}${det}` }), { hint: det ? `ends in ${det}` : '' }),
      line('Folder', h('button', { type: 'button', class: 't-folder', title: `${folderOf(f)}\nClick to choose another`, onclick: async () => { const p = await call('dialog', { kind: 'open_folder', directory: dirname(f.path) }); if (p) { f.expDir = p; emit('insp'); } } }, basename(folderOf(f))), { hint: basename(dirname(folderOf(f))) }), f.expDir ? row(gap(), btn('Back beside the data', () => { f.expDir = ''; emit('insp'); })) : null),
    h('div', { class: 't-save' }, doing(count ? `Save ${count} file${count > 1 ? 's' : ''}` : 'Nothing chosen', f.saving && 'Saving…', () => saveResults(f), { kind: 'main', disabled: !count, title: 'Ctrl+S' })),
    part('Without saving', row(btn('Copy the figure', () => copyFigure(f), { kind: 'line', ic: 'copy', title: 'Ctrl+Shift+C' }), k === '2d' ? null : btn('Copy the data', () => copyData(f), { kind: 'line', title: 'Columns: x, y, error, smoothed, fit, residual' }), btn('Add to Figure', () => import('./figure.js').then((m) => m.addCurrentPlot()), { kind: 'line', title: 'Puts this plot on the Figure page' }))),
  ];
}
const reportKeys = (f, fit) => [['model', 'Curve'], ...resultLines(fit, f.info).map((l) => [l.key, l.label]), ['rmse', 'Scatter'], ['aicbic', 'AIC and BIC'], ['params', 'Every parameter']];
function reportParts(f) {
  const all = reportKeys(f, f.fit[f.detector]), on = new Set(f.reportKeys || all.map(([k]) => k));
  return part('In the report', h('div', { class: 't-tags', role: 'group', 'aria-label': 'Contents of the report' }, all.map(([k, label]) => h('button', { type: 'button', class: on.has(k) ? 'on' : '', 'aria-pressed': String(on.has(k)), onclick: () => { on.has(k) ? on.delete(k) : on.add(k); commit('contents of the report'); f.reportKeys = all.map(([q]) => q).filter((q) => on.has(q)); emit('insp'); } }, label))));
}

export async function saveResults(f) {
  if (!f || f.saving) return;
  f.saving = true; emit('insp');
  try { return await write(f); } finally { f.saving = false; emit('insp'); }
}
async function write(f) {
  const k = kindOf(f), e = chosen(f), st = baseStyle(f.style);
  if (k === '2d' && f.map.layout.includes('overlay') && !shownOverlay(f)) { await ensureOverlay(f); if (!shownOverlay(f)) throw new Error('The overlay could not be drawn. Show it again before saving.'); }
  const fig = currentFigure(f), images = {}, size = { width_in: st.width_in, height_in: st.height_in, dpi: st.dpi }, fit = currentResult(f);
  if (e.png || e.pdf) { const png = await renderImage(fig, size); if (e.png) images.png = png; if (e.pdf) images.pdf_png = png; }
  if (e.svg || e.pdf) { const svg = await renderImage(fig, { ...size, format: 'svg' }); if (e.svg) images.svg = svg; if (e.pdf) images.pdf_svg = svg; }
  let page = null;
  if ((e.report || e.report_pdf) && fit) {
    const wide = { ...size, width_in: st.width_in + 3.2 }, sheet = reportFigure(f, fig, fit), png = await renderImage(sheet, wide);
    if (e.report) images.report_png = png;
    if (e.report_pdf) page = { pdf_png: png, pdf_svg: await renderImage(sheet, { ...wide, format: 'svg' }) };
  }
  const dir = folderOf(f), name = (f.expStem || stem(f.path)) + (f.info.detectors.length > 1 ? `__${f.detector}` : ''), overlay = k === '2d' ? shownOverlay(f) : null;
  const spots = k === '2d' ? f.info.detectors.flatMap((d) => visibleSpots(f, d).map((s) => ({ ...s, detector_label: detLabel(f, d), ...spotQualityFields(f, s) }))) : null, axes = f.data[f.detector]?.map;
  const res = await call('export', { req: {
    output_dir: dir, stem: name, images, dpi: st.dpi, source: f.path, detector: f.detector, mode: f.mode, processing: f.proc, fit_spec: f.fitSpec,
    fit: fit ? { ...fit, raw: undefined, dense: undefined } : null, json: e.json, csv: e.csv && !!fit, origin: e.origin, detectors_raw: e.detectors_raw, time_trace: e.time_trace,
    provenance: f.data[f.detector]?.provenance, iteration_fits: f.iterationFits, iteration_sensitivity: f.iterationSensitivity, combined_recipe: f.combinedRecipe,
    spots, spot_axes: spots ? [axes?.x_label, axes?.y_label] : undefined, spots_csv: e.spots_csv && spots?.length,
    extra_csv: k === '1d' && e.csv ? { '_comparison.csv': comparisonCSV(f), ...(f.iterationFits?.[f.detector] ? { '_iterations.csv': iterationCSV(f) } : {}) } : undefined,
    analysis: envelopeFor(f), historical_results: Object.values(S.results).filter((r) => r.analysis.descriptor.source === sourcePath(f.path)), map_comparison: overlay,
    plot_state: { map: k === '2d' ? clone(f.map) : undefined, style: f.style, layers: f.layers, sample: f.sample, display: f.display, xrange: f.xrange, yrange: f.yrange, comparison: k === '1d' ? comparisonRows(f) : undefined,
      series: k === '1d' ? comparisonFiles(f).map((o) => ({ path: o.path, mode: o.mode, detector: o.detector, processing: o.proc, fit_spec: o.fitSpec, fit: Object.fromEntries(Object.entries(o.fit).map(([d, r]) => [d, { ...r, raw: undefined }])) })) : undefined },
    map_comparison_csv: !!e.map_csv && !!overlay,
  } }, { label: `Saving ${runName(f.path, f.info)}`, retry: () => saveResults(f) });
  const more = page ? await call('export', { req: { output_dir: dir, stem: `${name}_report`, images: page, dpi: st.dpi, json: false } }, { label: 'Saving the report' }) : null;
  [...(res.warnings || []), ...(more?.warnings || [])].forEach((w) => toast(w, 'err', 9000));
  if (e.session) { const { saveSession } = await import('./library.js'); await saveSession(`${dir}\\${name}.sfsession.json`); }
  const n = res.written.length + (more?.written?.length || 0);
  toast(`${n} file${n === 1 ? '' : 's'} saved in ${res.folder}`, 'ok');
  return res;
}
// The figure with every number in a column beside it.
export function reportFigure(f, fig, fit) {
  const has = (k) => !f.reportKeys || f.reportKeys.includes(k), show = filePresentation(f, f), sam = f.sample || {};
  const lines = resultLines(fit, f.info).filter((l) => has(l.key)).map((l) => openRange(l, show.units) || `${l.label} = ${displayValue(l.value, l.err, l.unit, show).withUnit}`), params = fit.params.map((p) => `${p.name} = ${displayValue(p.value, p.error, parameterUnit(p, f.info), show).withUnit}`);
  const text = [`<b>${f.info.name}</b>`, [sam.id, sam.condition, sam.power, sam.date].filter(Boolean).join(' · ') || null, fitTargetLabel(fit) || null, fit.provenance?.uncertainty_note ? 'Smoothed: ordinary errors underestimated; no correction.' : null,
    has('model') ? `${modelName(fit.model, fit.params)} · ${MODE_LABEL[f.mode]}` : null, has('model') ? `Status ${fit.status}` : null, '', ...lines, has('params') ? '<br><b>Parameters</b>' : null, ...(has('params') ? params : []),
    has('rmse') || has('aicbic') ? '' : null, has('rmse') ? `RMSE ${fmt(fit.rmse, 4)} · DW ${fmt(fit.dw, 3)}` : null, has('aicbic') ? `AIC ${fmt(fit.aic, 5)} · BIC ${fmt(fit.bic, 5)}` : null].filter((t) => t !== null).join('<br>');
  const layout = clone(fig.layout);
  layout.margin = { ...(layout.margin || {}), r: 320 };
  layout.annotations = [...(layout.annotations || []).filter((a) => a.name !== 'results'), { xref: 'paper', yref: 'paper', x: 1.03, y: 1, xanchor: 'left', yanchor: 'top', align: 'left', showarrow: false, text, font: { family: 'Consolas, monospace', size: 11 } }];
  return { data: fig.data, layout };
}
