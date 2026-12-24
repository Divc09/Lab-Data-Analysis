// Batch workspace: wraps nvfit.pro_batch with live progress and a filterable results table.
import { call } from './api.js';
import { S, emit, openFile, loadData, addCompareItem, useCustomCompare } from './state.js';
import { h, mount, seg, select, input, field, check, toast, fmt, num, basename, clone, startPanel, shortNames, typeName, fmtDate, fmtTime } from './util.js';
import { copyText } from './export.js';
import { BATCH_STATUSES, comparableBatchRow, needsBatchRetry, batchTableText, batchResult } from './batchstatus.js';
import { displayValue } from './unitdisplay.js';
import { openRange, rangeText } from './plotstyle.js';

const TRACES_AT_ONCE = 24;

let timer = null;
const STATUS_LABELS = { PASS: 'Fit pass', WARN: 'Fit check', FAIL: 'Fail', PLOT_ONLY: 'Plot only', UNCONVERGED: 'Unconverged', FALLBACK: 'Fallback', EXCLUDED: 'Excluded' };

export async function saveBatchSummary() {
  const path = await call('dialog', { kind: 'save', title: 'Export batch summary', filename: 'batch_summary.csv', directory: S.batch.opts?.output_dir || '' });
  if (!path) return;
  await call('write_text', { path: /\.csv$/i.test(path) ? path : `${path}.csv`, text: batchTableText(S.batch.rows) });
  toast('Saved batch summary', 'ok');
}
export const copyBatchSummary = () => copyText(batchTableText(S.batch.rows, '\t'), 'Batch summary copied');

// A whole number inside sane limits; the default when the box holds no number.
export const whole = (v, lo, hi, fallback) => Math.min(hi, Math.max(lo, Math.round(num(v) ?? fallback)));

function defaults() {
  const folder = S.library.folder || '';
  return { input_dir: folder, output_dir: folder ? `${folder}\\SmartFitter batch` : '', recursive: false, skip_checkpoints: 'finished', detector: 'all', model: '', mode: 'contrast',
    bin: 1, smooth: 1, multistart: 12, robust: false, odmr_multi: false, dpi: 180, origin: true, detector_labels: { detector1: 'Detector 1', detector2: 'Detector 2' } };
}

async function poll() {
  const B = S.batch;
  if (!B.job) return;
  try {
    B.status = await call('batch_status', { job: B.job }, { quiet: true });
    B.rows = B.status.rows || [];
    B.manifestPath = B.status.manifest_path || B.manifestPath;
    if (B.status.state !== 'running') {
      clearInterval(timer);
      timer = null;
      B.rows = B.status.rows;
      B.manifestPath = B.status.manifest_path;
      toast(
        `Batch ${B.status.state}: ${B.status.done}/${B.status.total} requested rows completed.`,
        B.status.state === 'finished' ? 'ok' : ''
      );
    }
    emit();
  } catch (e) {
    clearInterval(timer);
    timer = null;
  }
}

export function renderBatch(root) {
  const B = S.batch;
  B.opts = B.opts || defaults();
  const o = B.opts;
  const set = (patch) => { Object.assign(o, patch); emit(); };
  const running = B.status?.state === 'running' || !!B.rerunning;
  const browse = async (key, kind) => { const p = await call('dialog', { kind: 'open_folder', directory: o[key] || S.library.folder || '' }); if (p) set({ [key]: p, ...(key === 'input_dir' && !o.output_dir ? { output_dir: `${p}\\SmartFitter batch` } : {}) }); };
  const left = h('aside', { class: 'library side' },
    field('Input folder', h('div', { class: 'row' }, input(o.input_dir, (v) => set({ input_dir: v }), { tail: true }), h('button', { class: 'btn sm', onclick: () => browse('input_dir') }, 'Browse'))),
    h('div', { class: 'g2' }, h('div', { style: 'align-self:end;padding-bottom:6px' }, check('Subfolders too', o.recursive, (v) => set({ recursive: v }), { title: 'Include subfolders' })), field('Checkpoint files', select([['finished', 'Skip if finished'], ['none', 'Fit all'], ['all', 'Skip all']], o.skip_checkpoints === 'finished' ? 'finished' : o.skip_checkpoints ? 'all' : 'none', (v) => set({ skip_checkpoints: v === 'finished' ? v : v === 'all' }), { title: 'A finished run holds the iterations of its checkpoints, so fitting both lists the same data twice' }))),
    field('Output folder', h('div', { class: 'row' }, input(o.output_dir, (v) => set({ output_dir: v }), { tail: true }), h('button', { class: 'btn sm', onclick: () => browse('output_dir') }, 'Browse'))),
    field('Detectors', seg([['all', 'Both'], ['detector1', 'Detector 1'], ['detector2', 'Detector 2']], o.detector, (v) => set({ detector: v }))),
    field('Model', select([['', 'Auto per experiment type'], 'Rabi', 'Ramsey', 'SpinEcho', 'DynamicDecoupling', 'T1', 'ODMR', 'DEERFrequency', 'DEERDuration', 'DEERDecay', 'DEERPosition', 'TimeTraceDecay', ['GaussianPeaks', 'Gaussian peak']], o.model, (v) => set({ model: v }))),
    field('Observable', select([['contrast', 'Contrast'], ['signal', 'Signal'], ['reference', 'Reference'], ['difference', 'Difference']], o.mode, (v) => set({ mode: v }))),
    h('div', { class: 'g2' }, field('Bin size', input(o.bin, (v) => set({ bin: whole(v, 1, 10000, 1) }), { numeric: true })), field('Smoothing', input(o.smooth, (v) => set({ smooth: whole(v, 1, 10000, 1) }), { numeric: true })),
      field('Multistart', input(o.multistart, (v) => set({ multistart: whole(v, 1, 200, 12) }), { numeric: true, title: 'Fit restarts per row, 1 to 200' })), field('Figure DPI', input(o.dpi, (v) => set({ dpi: whole(v, 50, 1200, 180) }), { numeric: true, title: '50 to 1200' })),
      field('D1 label', input(o.detector_labels.detector1, (v) => set({ detector_labels: { ...o.detector_labels, detector1: v } }))), field('D2 label', input(o.detector_labels.detector2, (v) => set({ detector_labels: { ...o.detector_labels, detector2: v } })))),
    o.smooth > 1 ? h('div', { class: 'note', style: 'color:var(--warn)' }, 'Batch fits the smoothed points. Smoothing links neighbours, so the ± errors come out too small. Use 1 for numbers you will quote.') : null,
    check('Robust fitting (subset comparison)', o.robust, (v) => set({ robust: v })), check('Write Origin bundles', o.origin, (v) => set({ origin: v })),
    h('div', { class: 'row' }, running ? h('button', { class: 'btn danger', style: 'flex:1;justify-content:center', onclick: () => call('batch_cancel', { job: B.job }) }, 'Cancel after row')
      : h('button', { class: 'btn primary', style: 'flex:1;justify-content:center', disabled: !o.input_dir || !o.output_dir, onclick: start }, 'Run batch'),
    h('button', { class: 'btn', onclick: async () => copyText(await call('batch_cli', { opts: o }), 'Command copied') }, 'Copy CLI command')),
    h('div', { class: 'note' }, 'Uses the same nvfit.pro_batch pipeline as the command line, so results match.'));
  const rows = B.rows || [];
  const statuses = BATCH_STATUSES;
  const counts = Object.fromEntries(['all', ...statuses, 'other'].map((k) => [k, k === 'all' ? rows.length : k === 'other' ? rows.filter((r) => !statuses.includes(r.status)).length : rows.filter((r) => r.status === k).length]));
  const words = (B.text || '').toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rows.filter((r) => (B.filter === 'all' || (B.filter === 'other' ? !statuses.includes(r.status) : r.status === B.filter)) && words.every((w) => Object.values(r).join(' ').toLowerCase().includes(w)));
  const st = B.status;
  // Sorting is a view of the table only; a second click reverses it, a third restores the run order.
  const resultOf = (r) => batchResult(r, (v, e, u) => displayValue(v, e, u).withUnit, openRange);
  const startedAt = (r) => { const t = Date.parse(r.started_at || ''); return Number.isFinite(t) ? t / 1000 : null; };
  const SORT = { File: (r) => r.file, Started: startedAt, Type: (r) => r.experiment_type, Status: (r) => statuses.indexOf(r.status), 'R²': (r) => (r.r2 === '' || r.r2 == null ? null : Number(r.r2)),
    Result: (r) => { const v = resultOf(r); return v.value === null ? null : [r.result, r.unit, v.value]; } };
  const order = (a, b) => { if (Array.isArray(a)) { const i = a.findIndex((v, k) => v !== b[k]); return i < 0 ? 0 : order(a[i], b[i]); } return typeof a === 'string' ? a.localeCompare(b, undefined, { numeric: true }) : a - b; };
  if (B.sort) shown.sort((p, q) => { const a = SORT[B.sort.col](p), b = SORT[B.sort.col](q); return a === null || b === null ? (a === null) - (b === null) : B.sort.dir * order(a, b); });
  const sortBy = (col) => { B.sort = B.sort?.col !== col ? { col, dir: 1 } : B.sort.dir > 0 ? { col, dir: -1 } : null; emit(); };
  const head = (t) => h('th', { style: `${t === 'R²' ? 'text-align:right;' : ''}${SORT[t] ? 'cursor:pointer;user-select:none' : ''}`, ...(SORT[t] ? { title: 'Click to sort', 'aria-sort': B.sort?.col === t ? (B.sort.dir > 0 ? 'ascending' : 'descending') : 'none', onclick: () => sortBy(t) } : {}) }, t, B.sort?.col === t ? (B.sort.dir > 0 ? ' ▲' : ' ▼') : '');
  const resultCell = (r) => {
    const { text, line } = resultOf(r), range = line?.ranges && line.ranges.map((x, i) => `${i ? '95' : '68'} %: ${rangeText(x, line.unit, 'auto', line.value)}`).join('\n');
    return h('td', { class: 'txt', title: [text, range].filter(Boolean).join('\n'), style: r.status === 'FAIL' ? 'color:var(--text3)' : '' }, text);
  };
  // Long names are cut in the middle, where they differ least; what to look at in a row that did not pass stands under it.
  const files = [...new Set(rows.map((r) => r.file))], cut = shortNames(files.map((f) => f.replace(/\.mat$/i, '')), 38), names = new Map(files.map((f, i) => [f, cut[i]]));
  const why = (r) => [r.status === 'PASS' ? '' : r.status_reason, r.stopped_early ? `stopped early: ${r.stopped_early}` : ''].filter(Boolean).join(' · ');
  const pathOf = (r) => r.source_path || `${B.ranInput || o.input_dir}\\${r.relative_path || r.file}`;
  const filterEl = input(B.text || '', (v) => { B.text = v; emit(); }, { placeholder: 'Filter rows', style: 'width:220px' });
  const loadPrevious = async () => {
    B.rows = await call('batch_summary', { output_dir: o.output_dir });
    const run = await call('batch_run_record', { output_dir: o.output_dir });
    B.manifestPath = run?.manifest_path; B.ranInput = run?.options.input_dir || o.input_dir; B.ranOpts = run?.ui_options || null;
    B.status = run ? { state: run.state, done: run.completed_count, total: run.requested_rows.length, unfinished_count: run.rows.filter((r) => r.state === 'pending').length, discovery_complete: run.discovery_complete } : null;
    emit();
  };
  if (!rows.length && !st && !running) {
    mount(root, left, h('main', { class: 'main' }, startPanel('Fit a whole folder at once',
      'Each file is fitted with the model for its experiment type. You get one table to scan for bad fits, plus a figure per fit and a summary CSV.',
      ['Choose the input folder, and where the results should go.', 'Leave Model on Auto unless every file is the same experiment.', 'Run the batch, then filter by status, open any row in Analyze, or send the good fits to Compare.'],
      h('button', { class: 'btn primary', disabled: !o.input_dir || !o.output_dir, title: o.input_dir, onclick: start }, o.input_dir ? `Run batch on ${basename(o.input_dir)}` : 'Run batch'),
      h('button', { class: 'btn', disabled: !o.output_dir, title: `Read the summary already saved in ${o.output_dir || 'the output folder'}`, onclick: loadPrevious }, 'Load previous results'))));
    return;
  }
  const traces = [...new Set(shown.filter((r) => r.experiment_type === 'TimeTrace').map(pathOf))];
  const main = h('main', { class: 'main' },
    h('div', { class: 'row wrap' }, h('h1',{ style: 'margin:0;font-size:17px;font-weight:600' }, basename(o.input_dir) || 'Batch'),
      st ? h('span', { class: 'muted' }, `${st.done}/${st.total || '?'} · ${st.state}${st.error ? ': ' + st.error : ''}`) : h('span', { class: 'muted' }, 'Not run yet'),
      st ? h('div', { class: 'progress' }, h('div', { style: `width:${st.total ? (100 * st.done) / st.total : 0}%` })) : null),
    h('div', { class: 'row wrap', style: 'gap:6px' }, [['all', 'All'], ...Object.entries(STATUS_LABELS), ['other', 'Other']].filter(([k]) => k === 'all' || counts[k] || B.filter === k).map(([k, l]) => h('button', { class: `chip ${B.filter === k ? 'on' : ''}`, onclick: () => { B.filter = k; emit(); } }, `${l} ${counts[k]}`)),
      h('span', { class: 'sp' }), filterEl),
    h('div', { class: 'card', style: 'flex:1;overflow:auto;min-height:200px' },
      rows.length ? h('table', { class: 'tbl bigtbl act-last' }, h('tr', {}, ['File', 'Result', 'Status', 'R²', 'Type', 'Started', ''].map(head)),
        shown.map((r) => h('tr', {},
          h('td', { class: 'txt batch-file', title: [r.relative_path, r.status_reason, r.warnings].filter(Boolean).join('\n') }, h('div', { class: 'ellip' }, names.get(r.file)),
            h('div', { class: 'note ellip' }, [r.detector_label, why(r)].filter(Boolean).join(' · '))),
          resultCell(r), h('td', { class: 'txt' }, h('span', { class: `pill ${r.status}`, title: r.status_reason || r.status }, STATUS_LABELS[r.status] || r.status)),
          h('td', { class: 'num' }, r.r2 ? fmt(Number(r.r2), 3) : ''),
          h('td', { class: 'txt' }, typeName(r.experiment_type), r.model && r.model !== 'none' && r.model !== r.experiment_type ? h('div', { class: 'note' }, r.model) : null),
          h('td', { class: 'txt muted' }, startedAt(r) === null ? '' : `${fmtDate(startedAt(r))} ${fmtTime(startedAt(r))}`),
          h('td', { class: 'txt' }, h('button', { class: 'btn sm', onclick: () => openFile(pathOf(r)).then((f) => { if (r.detector_id && f.info.detectors.includes(r.detector_id)) f.detector = r.detector_id; emit(); }) }, 'Open'), ' ', h('button', { class: 'btn sm', onclick: () => openFigure(r) }, 'Figure')))))
        : h('div', { class: 'empty', style: 'padding:40px' }, running ? 'Running…' : 'No rows. Check that the input folder holds .mat files, or see the log below.')),
    st?.log?.length ? h('details', { class: 'card pad' }, h('summary', {}, `Log (${st.log.length} lines)`), h('pre', { class: 'mono', style: 'font-size:11px;max-height:200px;overflow:auto;white-space:pre-wrap' }, st.log.slice(-300).join('\n'))) : null,
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', disabled: !rows.some(comparableBatchRow), title: 'Import the saved curves and exact run settings for each converged fitted row', onclick: sendToCompare }, 'Send fitted rows to Compare'),
      traces.length > 1 ? h('button', { class: 'btn', disabled: traces.length > TRACES_AT_ONCE, title: traces.length > TRACES_AT_ONCE ? `At most ${TRACES_AT_ONCE} at once: filter the rows first` : 'Lay the time traces of the rows shown over each other; Compare shows their levels and changes as a trend',
        onclick: async () => (await import('./app.js')).compareRuns(traces) }, `Compare ${traces.length} time traces`) : null,
      h('button', { class: 'btn', disabled: !o.output_dir, onclick: () => call('open_path', { path: o.output_dir }) }, 'Open results folder'),
      h('button', { class: 'btn', disabled: !rows.length, onclick: () => call('open_path', { path: `${o.output_dir}\\batch_summary.csv` }) }, 'Open summary CSV'),
      h('button', { class: 'btn', disabled: !o.output_dir, onclick: loadPrevious }, 'Load previous results'),
      h('button', { class: 'btn', disabled: running || !rows.some(r=>needsBatchRetry(r) && r.row_id && r.manifest_path), title: 'Retry these row IDs using the saved run’s sources and options', onclick: rerunFailed }, 'Re-run problem rows'),
      h('button',{class:'btn',disabled:running || !B.manifestPath || !(B.status?.unfinished_count || B.status?.discovery_complete===false),onclick:resumeUnfinished},'Resume unfinished rows')));
  mount(root, left, main);

  // Import the stored curves/settings, preserving each detector and every dirty Analyze control.
  async function sendToCompare() {
    const ok=rows.filter(comparableBatchRow);let imported=0,failed=0;
    useCustomCompare();
    for(const row of ok) {
      try {
        if(!row.manifest_path || !row.row_id)throw new Error('Legacy summary lacks a reproducible run record; start a new batch.');
        const item=await call('batch_import',{manifest_path:row.manifest_path,row_id:row.row_id},{label:'Importing stored batch fit'});
        const f=await openFile(item.path,{primary:false});
        addCompareItem(f,{detector:item.detector,mode:item.mode,proc:item.proc,spec:item.spec,result:item.fit,linked:false,data:item.data});
        imported++;
      } catch(e){failed++;}
    }
    S.compare.spec={model:'useOwn'};
    toast(`Imported ${imported} stored analysis item(s)${failed ? `; ${failed} unavailable or legacy rows` : ''}.`,failed?'':'ok');
    S.view='compare';emit();
  }

}

async function start() {
  const B = S.batch;
  B.rows = [];
  B.ranInput = B.opts.input_dir;
  B.ranOpts = clone(B.opts);
  B.job = await call('batch_start', { opts: B.opts }, { label: 'Starting batch' });
  B.status = { state: 'running', done: 0, total: 0, log: [] };
  if (timer) clearInterval(timer);
  timer = setInterval(poll, 700);
  emit();
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rowKey = (r) => r.relative_path || r.file;

// pro_batch writes <stem>_fit.png and records the stem as output_stem (de-duplicated when two sources
// would collide). Older summaries lack it: dual-detector files get a __<detector_id> suffix, and
// recursive runs flatten subfolders into the stem with "__" separators.
async function openFigure(r) {
  if(r.figure_path){await call('open_path',{path:r.figure_path});return;}
  const dir = S.batch.ranOpts?.output_dir || S.batch.opts.output_dir;
  const stem = rowKey(r).replace(/\.[^./\\]+$/, '').split(/[\\/]/).join('__');
  const guesses = r.detector_id ? [`${stem}__${r.detector_id}_fit.png`, `${stem}_fit.png`] : [`${stem}_fit.png`];
  const names = r.output_stem ? [`${r.output_stem}_fit.png`] : guesses;
  for (const name of names) {
    try { await call('open_path', { path: `${dir}\\${name}` }, { quiet: true }); return; } catch (e) { /* try the next candidate */ }
  }
  toast('Figure not found', 'err');
}

// Replays saved row IDs and frozen options; completed rows keep their archived outputs.
async function rerunFailed() {
  const B = S.batch,
    failed = (B.rows || []).filter((r) => needsBatchRetry(r) && r.row_id && r.manifest_path);
  if (!failed.length) return;
  B.rerunning = true;
  emit();
  try {
    const manifest = B.manifestPath || failed[0].manifest_path;
    B.job = await call(
      'batch_rerun',
      { manifest_path: manifest, rows: failed.map((r) => r.row_id) },
      { label: 'Rerunning saved batch rows' }
    );
    B.status = { state: 'running', done: 0, total: failed.length, log: [] };
    emit();
    do {
      await wait(700);
      B.status = await call('batch_status', { job: B.job }, { quiet: true });
      emit();
    } while (B.status.state === 'running');
    B.rows = B.status.rows;
    B.manifestPath = B.status.manifest_path;
    toast(
      `Re-run ${B.status.state}: ${B.status.done}/${B.status.total} requested rows completed.${B.status.error ? ' ' + B.status.error : ''}`,
      B.status.state === 'finished' ? 'ok' : ''
    );
  } finally {
    B.rerunning = false;
    emit();
  }
}

async function resumeUnfinished() {
  const B = S.batch;
  B.job = await call('batch_resume', { manifest_path: B.manifestPath }, { label: 'Resuming recorded batch' });
  B.status = { state: 'running', done: 0, total: 0, log: [] };
  if (timer) clearInterval(timer);
  timer = setInterval(poll, 700);
  emit();
}
