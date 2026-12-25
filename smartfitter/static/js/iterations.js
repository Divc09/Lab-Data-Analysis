import { maxAbs } from './numeric.js';
// Iteration controls, independent fits and source-preserving run pooling.
import { call } from './api.js';
import { S, emit, commit, loadData, openFile, active, detLabel, syncOverlay, acquisitionTime } from './state.js';
import { h, icon, toast, fmt, fmtDate, fmtTime, clone, basename, dirname, typeName } from './util.js';
import { btn, iconBtn, pick, list, switchLine, over, typed, note, care, wrong, waits, head, row, gap, more, doing, table } from './ui.js';
import { dialog } from './dialogs.js';
import { plotWindow } from './plotwindow.js';
import { picture } from './previews.js';
import { runName } from './names.js';
import { onSameParticle } from './library.js';
import { displayValue, parameterUnit, displayUnit, unitOptions, unitScale, prettyUnit } from './unitdisplay.js';
import { filePresentation } from './seriescontrol.js';
import { baseStyle, baseLayout, axisLayout } from './plotstyle.js';
import { numberPicker } from './tool_data.js';

export function parseIterationRange(text, count) {
  if (!text.trim()) return [];
  const selected = new Set();
  for (const part of text.split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) throw new Error('Use iteration numbers/ranges such as 1-5,8.');
    const lo = Number(m[1]), hi = Number(m[2] || m[1]);
    if (lo < 1 || hi < lo || hi > count) throw new Error(`Choose iteration numbers from 1 to ${count}.`);
    for (let n = lo; n <= hi; n++) selected.add(n - 1);
  }
  return [...selected].sort((a, b) => a - b);
}
export function formatIterationRange(indices) {
  const a = [...new Set(indices)].sort((x, y) => x - y), ranges = [];
  for (let i = 0; i < a.length; i++) {
    const start = a[i]; let end = start;
    while (a[i + 1] === end + 1) end = a[++i];
    ranges.push(start === end ? `${start + 1}` : `${start + 1}-${end + 1}`);
  }
  return ranges.join(',');
}
export const selectedIterations = (f) => f.data[f.detector]?.iterations?.selected ?? [];
export function fitTargetLabel(fit) {
  const p = fit?.provenance;
  if (!p) return '';
  return `${p.fit_target === 'smoothed' ? `SMOOTHED ${p.smoothing_window} pt` : 'Raw mean'}${p.lit_only ? ` · 488 on only, ${p.lit_only.left_out} samples left out` : ''}${p.iteration_count !== undefined && p.iteration_sources?.length ? ` · iterations ${formatIterationRange((p.selected_iterations || []).map((i) => i - 1))}` : ''}`;
}
export function iterationProvenance(f) {
  const d = f.data[f.detector], it = d?.iterations;
  if (!it) return '';
  const fit = f.fit[f.detector], target = fitTargetLabel(fit);
  return `${f.info.combined ? 'Pooled' : 'Selected'} mean: ${it.selected.length}/${it.count} iterations [${formatIterationRange(it.selected) || 'none'}] · SEM = sample SD/√n (n ≥ 2).${target ? ` Fit: ${target}.` : ''}${f.info.combined ? ` Grid: ${f.info.combined.grid}; ${f.info.combined.runs.length} runs; no interpolation.` : ''}`;
}
export async function setIterationSelection(f, selection) {
  if (f.fitting || f.iterationFitting || f.sensitivityFitting) { toast('Wait for the current fit before changing iterations.'); return; }
  commit('iteration selection');
  f.proc.iterations = selection;
  delete f.proc.iteration_review;
  if (Object.keys(f.fit).length) f.fitStale = true;
  f.iterationFitsStale = true;
  await loadData(f); emit();
}

export async function runIterationFits(f) {
  if (f.iterationFitting || f.fitting || f.sensitivityFitting) return;
  commit('fit individual iterations');
  const { prepareFitSpec } = await import('./fitting.js');
  const spec = prepareFitSpec(f), proc = clone(f.proc), det = f.detector, mode = f.mode;
  const signature = JSON.stringify([mode, proc, spec]);
  f.iterationFitting = true; emit('insp');
  try {
    const result = await call('fit_iterations', { path: f.path, detector: det, mode, proc, spec }, { label: 'Fitting selected iterations' });
    (f.iterationFits ||= {})[det] = result;
    f.iterationFitsStale = signature !== JSON.stringify([f.mode, f.proc, prepareFitSpec(f)]);
    f.iterationView ||= {}; f.iterationView.parameter ||= result.rows.find((r) => r.fit)?.fit.params.find((p) => /^(T1|T2|tau|f|omega)/i.test(p.name))?.name || result.rows.find((r) => r.fit)?.fit.params[0]?.name;
  } finally { f.iterationFitting = false; emit(); }
}
export function iterationRows(f, result = f.iterationFits?.[f.detector]) {
  const cfg = filePresentation(f, f);
  return (result?.rows || []).flatMap((r) => (r.fit?.params?.length ? r.fit.params : [{}]).map((p) => {
    const unit = parameterUnit(p, f.info), d = displayValue(p.value, p.error, unit, cfg);
    return { iteration: r.iteration, source: r.source?.path, source_iteration: r.source?.iteration, detector: result.detector, observable: result.mode,
      parameter: p.name || '', value: d.value, error: d.error, unit: d.unit, formatted: d.text, native_value: p.value, native_error: p.error, native_unit: unit,
      r2: r.fit?.r2, status: r.status, reason: r.reason, fit_target: r.fit?.provenance?.fit_target, smoothing_window: r.fit?.provenance?.smoothing_window,
      stale: !!f.iterationFitsStale };
  }));
}
export function iterationCSV(f) {
  const keys = ['iteration', 'source', 'source_iteration', 'detector', 'observable', 'parameter', 'value', 'error', 'unit', 'native_value', 'native_error', 'native_unit', 'r2', 'status', 'reason', 'fit_target', 'smoothing_window', 'stale'];
  const cell = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  return [keys.join(','), ...iterationRows(f).map((r) => keys.map((k) => cell(r[k])).join(','))].join('\r\n');
}
export function downloadIterationCSV(f) {
  const a = h('a', { download: `${f.info.name.replace(/\.mat$/i, '')}_iterations.csv`, href: URL.createObjectURL(new Blob([iterationCSV(f)], { type: 'text/csv;charset=utf-8' })) });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function iterationFigure(f) {
  const result = f.iterationFits?.[f.detector], parameter = f.iterationView?.parameter;
  const rows = (result?.rows || []).filter((r) => r.fit?.params.some((p) => p.name === parameter));
  const unit = parameterUnit(rows[0]?.fit.params.find((p) => p.name === parameter) || {}, f.info);
  const max = maxAbs(rows.map((r) => r.fit.params.find((p) => p.name === parameter).value));
  const chosen = f.iterationView?.unit || 'auto', shownUnit = chosen === 'auto' ? displayUnit(max, unit).unit : chosen === 'native' ? unit : chosen;
  const scale = unitScale(unit, shownUnit) ?? 1;
  const st = baseStyle({ ...f.style, title: `${parameter || 'Parameter'} vs iteration · ${result?.mode || f.mode}`, x: {}, y: {} });
  const p = (r) => r.fit.params.find((v) => v.name === parameter);
  return { data: [{ type: 'scatter', mode: 'lines+markers', x: rows.map((r) => r.iteration), y: rows.map((r) => p(r).value * scale),
    error_y: { type: 'data', array: rows.map((r) => Number.isFinite(p(r).error) ? p(r).error * scale : NaN), visible: true, thickness: 1, width: 3 },
    line: { color: '#2a78d6', width: 2 }, marker: { color: '#2a78d6', size: 9, symbol: rows.map((r) => r.status === 'PASS' ? 'circle' : r.status === 'WARN' ? 'diamond' : 'x'), line: { color: '#FFFFFF', width: 2 } },
    customdata: rows.map((r) => `${basename(r.source?.path || '')} · acquisition ${r.source?.iteration} · ${r.status} · R² ${fmt(r.fit.r2, 4)} · ${fitTargetLabel(r.fit)}`),
    hovertemplate: `Iteration %{x}<br>${parameter} = %{y:.6g} ${shownUnit}<br>%{customdata}<extra></extra>`, showlegend: false }],
    layout: baseLayout(st, { xaxis: { ...axisLayout(st, 'x', 'Iteration'), dtick: 1 }, yaxis: axisLayout(st, 'y', `${parameter || 'Parameter'}${shownUnit ? ` [${prettyUnit(shownUnit)}]` : ''}`),
      showlegend: false, hovermode: 'closest', margin: { l: 80, r: 24, b: 65, t: 55 } }) };
}
// Every fit of one iteration: one value drawn against the iteration, and all values in a table.
const LEAD = /^(T1|T2|tau|f|omega)/i;
export function openIterationResults(f) {
  const result = f.iterationFits?.[f.detector]; if (!result) return;
  const names = [...new Set(result.rows.flatMap((r) => (r.fit?.params || []).map((p) => p.name)))], view = (f.iterationView ||= {}), sources = new Set(result.rows.map((r) => r.source?.path));
  if (!names.includes(view.parameter)) view.parameter = names.find((n) => LEAD.test(n)) || names[0];
  const valueOf = (r, name) => { const p = r.fit?.params.find((q) => q.name === name); return p ? displayValue(p.value, p.error, parameterUnit(p, f.info), filePresentation(f, f)).withUnit.replace(/ dimensionless.*$/, '') : '–'; };
  const w = plotWindow({ title: 'Each iteration fitted alone', sub: `${runName(f.path, f.info)} · ${detLabel(f, result.detector)}`, name: 'iterations', of: f, width: 860, height: 640, build: () => {
    const p = result.rows.flatMap((r) => r.fit?.params || []).find((q) => q.name === view.parameter), smooth = result.fit_spec.fit_smoothed;
    return { figs: [iterationFigure(f)], table: [['Iteration', ...names, 'R2', 'Quality'], ...result.rows.map((r) => [r.iteration, ...names.map((n) => valueOf(r, n)), r.fit?.r2 ?? '', r.status])],
      bar: [list(names, view.parameter, (v) => { view.parameter = v; view.unit = 'auto'; w.redraw(); }, { label: 'Value drawn' }), list(unitOptions(parameterUnit(p || {}, f.info)), view.unit || 'auto', (v) => { view.unit = v; w.redraw(); }, { label: 'Unit' })],
      words: [f.iterationFitsStale ? care('These fits are from earlier settings.') : null, smooth ? care('The smoothed data were fitted. Neighbouring points then share noise, so the real errors are larger than those given.') : null],
      below: table([[sources.size < 2 ? 'Iteration' : 'Iteration, run'], ...names.map((n) => [n]), ['R²'], [' ']], result.rows.map((r) => ({ title: r.reason || null, cells: [sources.size < 2 ? String(r.iteration) : [`${r.iteration} `, h('small', {}, `${runName(r.source?.path || '')} #${r.source?.iteration}`)], ...names.map((n) => valueOf(r, n)), fmt(r.fit?.r2, 4), r.status === 'PASS' ? '' : h('span', { class: 'care' }, r.fit ? 'check it' : r.reason || 'no fit')] })), { label: 'Values of each iteration' }) };
  }, foot: () => [switchLine('Draw their curves on the plot', f.layers.iterFits, (v) => { commit('iteration fit overlays'); f.layers.iterFits = v; emit(); w.redraw(); }), gap(), btn('Save as CSV', () => downloadIterationCSV(f), { kind: 'line' })], onClose: () => emit('insp') });
}

// Runs whose iterations are pooled into one mean: choose them on the left, see what goes in on the right.
export async function openCombineDialog(f = active()) {
  if (!f) return;
  // Start from what is open: this file, or the runs (and their iterations) of a combined dataset, so that adding one more is one click.
  const seeds = f.combinedRecipe?.runs?.length ? clone(f.combinedRecipe.runs) : f.path.startsWith('combined:') ? [] : [{ path: f.path, iterations: clone(f.proc.iterations ?? null) }];
  const first = new Set(seeds.map((r) => r.path)), found = new Map(), chosen = new Map(), reading = new Set(), kind = typeName(f.info.type);
  let find = '', name = f.combinedRecipe?.name || `Combined ${kind}`, grid = f.combinedRecipe?.grid || 'identical', busy = false, says = '', looking = true;
  const near = new Set(seeds.flatMap((r) => onSameParticle(r.path))), timeOf = (p) => acquisitionTime(found.get(p), p) || 0;
  const about = (p) => { const i = found.get(p), t = acquisitionTime(i, p) / 1000; return [Number.isFinite(t) ? `${fmtDate(t)}, ${fmtTime(t)}` : '', i.iterations ? `${String(i.iterations).replace('/', ' of ')} iterations` : ''].filter(Boolean).join(' · '); };
  const choose = async (path, on, iterations) => {
    if (busy) return;
    if (!on) { chosen.delete(path); w.redraw(); return; }
    reading.add(path); says = ''; w.redraw();
    try {
      const o = await openFile(path, { primary: false }); await syncOverlay(o, f);
      if (!o.data[o.detector]?.iterations) throw new Error('it has no values per iteration');
      chosen.set(path, { path, iterations: clone(iterations !== undefined ? iterations : o.proc.iterations ?? null) });
    } catch (e) { says = `${runName(path, found.get(path))}: ${e.message}`; }
    reading.delete(path); w.redraw();
  };
  const used = (p) => { const it = S.files[p]?.data[S.files[p].detector]?.iterations; return it ? [chosen.get(p).iterations?.length ?? it.count, it.count] : [0, 0]; };
  const runRow = (p) => h('button', { type: 'button', class: `k-run ${chosen.has(p) ? 'on' : ''}`, title: p, disabled: busy, 'aria-pressed': String(chosen.has(p)), onclick: () => choose(p, !chosen.has(p)) },
    picture(p, 'find'), h('span', {}, h('b', {}, runName(p, found.get(p))), h('small', {}, about(p))), reading.has(p) ? waits() : h('i', { class: 'u-tick' }));
  const left = () => {
    const q = find.trim().toLowerCase(), all = [...found.keys()].filter((p) => !q || `${p} ${runName(p, found.get(p))}`.toLowerCase().includes(q)).sort((a, b) => timeOf(b) - timeOf(a) || a.localeCompare(b));
    const groups = [['This run', all.filter((p) => first.has(p))], ['Same particle', all.filter((p) => !first.has(p) && near.has(p))], [near.size ? 'Other runs' : 'Runs', all.filter((p) => !first.has(p) && !near.has(p))]];
    return h('section', { class: 'k-side' }, h('div', { class: 'u-row nowrap' }, h('label', { class: 'u-find-in' }, icon('search', 15), h('input', { type: 'text', value: find, placeholder: `Find a ${kind} run`, 'aria-label': 'Find a run', spellcheck: 'false', oninput: (e) => { find = e.target.value; w.redraw(); } })), btn('Other folder…', browse, { kind: 'line' })),
      h('div', { class: 'k-runs' }, groups.map(([title, l]) => (l.length ? [h('h4', {}, title), l.map(runRow)] : null)), looking ? waits('Looking for runs…') : all.length ? null : note('No run by that name.')));
  };
  const right = () => h('section', { class: 'k-side' }, head('Goes into the mean', h('small', { class: 't-unit' }, chosen.size ? `${[...chosen.keys()].reduce((s, p) => s + used(p)[0], 0)} iterations` : '')),
    chosen.size ? h('div', { class: 'k-in' }, [...chosen.values()].map((r) => { const [n, of] = used(r.path); return h('div', { class: 'k-part' }, row(h('b', {}, runName(r.path, found.get(r.path))), gap(), iconBtn('close', 'Take it out', () => choose(r.path, false), { size: 13 })),
      more(`combine:${r.path}`, `${n} of ${of} iterations`, numberPicker(of, r.iterations, (s) => { r.iterations = s; w.redraw(); }))); })) : note('Choose two or more runs on the left.'),
    over('Name', typed(name, (v) => { name = v; }, { 'aria-label': 'Name of the combined run' })),
    over('Points', pick([['identical', 'All, the same in every run', 'Refuses runs that were measured at other x values'], ['intersect', 'Only those they share', 'Points that are not in every run are left out; nothing is interpolated']], grid, (v) => { grid = v; w.redraw(); }, { cls: 'wide', label: 'Points used' })),
    more('combine-how', 'How it is pooled', note('Every iteration counts once, so a run with more of them weighs more. The error is the SEM over all iterations and takes them as independent. Binning and smoothing are not carried over. Your files are not changed.'), note('A checkpoint holds the first iterations of its final file. Runs that share iterations are refused instead of being counted twice: use the final file.')), says ? wrong(says) : null);
  const combine = async () => {
    if (busy || chosen.size < 2) return;
    busy = true; says = ''; w.redraw();
    try {
      const res = await call('combine_iterations', { runs: [...chosen.values()], grid, name, mode: f.mode }, { label: 'Pooling iterations', quiet: true });
      commit('combine runs'); const all = await openFile(res.path); all.combinedRecipe = res.recipe;
      all.fitSpec = clone(f.fitSpec); all.mode = f.mode; await loadData(all);
      all.expDir = f.expDir || `${dirname(f.combinedRecipe?.runs?.[0]?.path || f.path)}\\SmartFitter results`; all.expStem = name.replace(/[^\w .-]/g, '_');
      S.overlays = [...chosen.keys()]; // the runs stay on the plot beside their mean
      S.overlays.forEach((p) => { if (S.overlaySlots[p] === undefined) S.overlaySlots[p] = Object.keys(S.overlaySlots).length; });
      if (!S.library.extra.includes(res.path)) S.library.extra.push(res.path);
      w.close(); emit();
    } catch (e) { says = e.message; } finally { busy = false; w.redraw(); }
  };
  const add = async (paths) => {
    paths = paths.filter((p) => !p.startsWith('combined:') && !found.has(p)); if (!paths.length) return;
    (await call('peek', { paths }, { label: 'Reading runs' })).filter((i) => !i.error && i.type === f.info.type && i.dim !== 'scan2d').forEach((i) => found.set(i.path, i)); w.redraw();
  };
  const browse = async () => { const paths = await call('dialog', { kind: 'open_files', title: 'Choose runs to combine', directory: S.library.folder || dirname(f.path) }); if (paths?.length) { await add(paths); for (const p of paths) if (found.has(p)) await choose(p, true); } };
  const w = dialog({ title: `Combine ${kind} runs`, name: 'combine', width: 900, height: 620, cls: 'is-combine', content: () => [left(), right()],
    foot: () => [note('The result opens as a run of its own.'), gap(), btn('Cancel', () => w.close()), doing(chosen.size > 1 ? `Combine ${chosen.size} runs` : 'Combine', busy && 'Pooling…', combine, { kind: 'main', disabled: chosen.size < 2 })] });
  // The current runs first, so that they are ticked before a large folder has been read.
  await add([...first]); for (const r of seeds) await choose(r.path, true, r.iterations);
  await add([...new Set([...Object.keys(S.files), ...near, ...(S.library.listing?.files || []).map((r) => r.path)])]); looking = false; w.redraw();
}
