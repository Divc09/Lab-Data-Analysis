// Batch: a whole folder fitted in one go by nvfit.pro_batch, the same code as the command line. Starting it, following it,
// and reading what it saved. The page is in batch.js, the rules for its rows in batchstatus.js.
import { call } from './api.js';
import { S, emit, openFile, addCompareItem, useCustomCompare } from './state.js';
import { num, basename, clone, toast, isCheckpoint } from './util.js';
import { copyText } from './export.js';
import { infoOf, rowTime } from './library.js';
import { BATCH_STATUSES, comparableBatchRow, needsBatchRetry, batchTableText, batchResult } from './batchstatus.js';
import { displayValue } from './unitdisplay.js';
import { openRange } from './plotstyle.js';

export const B = () => S.batch;
export const curves = new Map(), looks = new Map(); // row -> its small picture; row -> its saved fit in full
let timer = null;

export function defaults() {
  const folder = S.library.folder || '';
  return { input_dir: folder, output_dir: folder ? `${folder}\\SmartFitter batch` : '', recursive: false, skip_checkpoints: 'finished', kinds: null, detector: 'all', model: '', mode: 'contrast',
    bin: 1, smooth: 1, multistart: 12, robust: false, odmr_multi: false, dpi: 180, origin: true, detector_labels: { detector1: 'Detector 1', detector2: 'Detector 2' } };
}
export function options() {
  const b = B(), folder = S.library.folder || '';
  // Until a folder is chosen here, it is the one that is open.
  if (!b.opts || (!b.ownFolder && !b.rows.length && !b.job && b.opts.input_dir !== folder)) b.opts = { ...(b.opts || {}), ...defaults(), ...(b.opts ? { ...b.opts, kinds: null, input_dir: folder, output_dir: folder ? `${folder}\\SmartFitter batch` : '' } : {}) };
  return b.opts;
}
export const setOptions = (patch) => { Object.assign(B().opts, patch); emit(); };
// A whole number inside sane limits; the default when the box holds no number.
export const whole = (v, lo, hi, fallback) => Math.min(hi, Math.max(lo, Math.round(num(v) ?? fallback)));
export async function chooseFolder(key) {
  const o = options(), p = await call('dialog', { kind: 'open_folder', title: key === 'input_dir' ? 'Choose the folder to fit' : 'Choose where the results go', directory: o[key] || S.library.folder || '' }).catch(() => null);
  if (!p) return; if (key === 'input_dir') B().ownFolder = true;
  setOptions({ [key]: p, ...(key === 'input_dir' ? { kinds: null } : {}), ...(key === 'input_dir' && (!o.output_dir || o.output_dir === `${o.input_dir}\\SmartFitter batch`) ? { output_dir: `${p}\\SmartFitter batch` } : {}) });
}
// The files the next run takes, where the chosen folder is the open one; else null. Same rule as the fitting itself.
export function filesHere() {
  const o = B().opts; if (o.input_dir !== S.library.folder || o.recursive) return null;
  const all = (S.library.listing?.files || []).map((f) => f.path), low = new Set(all.map((p) => p.toLowerCase()));
  return all.filter((p) => !isCheckpoint(p) || !o.skip_checkpoints || (o.skip_checkpoints === 'finished' && !low.has(p.replace(/__?checkpoint\d*(?=\.mat$)/i, '').toLowerCase())));
}
// kind -> its files, the most frequent first.
export function kindsHere() {
  const by = new Map(); for (const p of filesHere() || []) { const t = S.library.peeks[p]?.type; if (t) by.set(t, [...(by.get(t) || []), p]); }
  return [...by].sort((a, b) => (a[0] === 'Unreadable') - (b[0] === 'Unreadable') || b[1].length - a[1].length);
}
export const takes = (kind) => !B().opts.kinds?.length || B().opts.kinds.includes(kind);
export function flipKind(kind) {
  const all = kindsHere().map(([t]) => t), now = all.filter(takes), next = now.length === all.length && all.length > 1 ? [kind] : now.includes(kind) ? now.filter((t) => t !== kind) : [...now, kind];
  setOptions({ kinds: !next.length || next.length === all.length ? null : next });
}

// ---------------------------------------------------------------- running
export const running = () => B().status?.state === 'running' || !!B().starting;
async function follow(job, words) {
  const b = B(); b.job = job; clearInterval(timer);
  timer = setInterval(async () => {
    let s; try { s = await call('batch_status', { job }, { quiet: true }); } catch { clearInterval(timer); b.status = { ...b.status, state: 'lost' }; emit(); return; }
    if (b.job !== job) return;
    b.status = s; b.rows = s.rows || []; b.manifestPath = s.manifest_path || b.manifestPath;
    if (s.state !== 'running') { clearInterval(timer); const bad = b.rows.filter(needsBatchRetry).length; toast(s.state === 'finished' ? `${words}: ${s.done} of ${s.total} rows${bad ? `, ${bad} without a good fit` : ''}.` : s.error || `Stopped after ${s.done} of ${s.total} rows.`, s.state === 'finished' && !bad ? 'ok' : ''); }
    emit();
  }, 700);
}
async function begin(what, args, label, words, keep) {
  const b = B(); b.starting = true; if (!keep) Object.assign(b, { rows: [], picked: '' }); emit();
  try { const job = await call(what, args, { label }); b.status = { state: 'running', done: 0, total: 0, log: [] }; await follow(job, words); } catch { /* said by the call */ } finally { b.starting = false; emit(); }
}
export function start() { const b = B(), o = options(); curves.clear(); looks.clear(); b.ranInput = o.input_dir; b.ranOpts = clone(o); return begin('batch_start', { opts: o }, 'Starting to fit', 'All fitted', false); }
export const stop = () => call('batch_cancel', { job: B().job }).then(() => { B().stopping = B().job; emit(); }).catch(() => {});
// Replays saved rows with the settings of their run; finished rows keep what was saved for them.
export const troubled = () => B().rows.filter((r) => needsBatchRetry(r) && r.row_id && r.manifest_path);
export function again() { const bad = troubled(); if (!bad.length) return; bad.forEach((r) => { curves.delete(idOf(r)); looks.delete(idOf(r)); }); return begin('batch_rerun', { manifest_path: B().manifestPath || bad[0].manifest_path, rows: bad.map((r) => r.row_id) }, 'Fitting these rows again', 'Fitted again', true); }
export const unfinished = () => !!B().manifestPath && !!(B().status?.unfinished_count || B().status?.discovery_complete === false);
export const goOn = () => begin('batch_resume', { manifest_path: B().manifestPath }, 'Going on with the rest', 'The rest is fitted', true);
export async function readSaved() {
  const b = B(), dir = options().output_dir; let rows, run;
  try { rows = await call('batch_summary', { output_dir: dir }); run = await call('batch_run_record', { output_dir: dir }); } catch { return; }
  if (!rows.length) { toast(`No earlier results in ${basename(dir)}.`); return; }
  curves.clear(); looks.clear();
  Object.assign(b, { rows, picked: '', job: null, manifestPath: run?.manifest_path, ranInput: run?.options.input_dir || b.opts.input_dir, ranOpts: run?.ui_options || null,
    status: run ? { state: run.state, done: run.completed_count, total: run.requested_rows.length, unfinished_count: run.rows.filter((r) => r.state === 'pending').length, discovery_complete: run.discovery_complete } : null });
  emit();
}
// What is set now is not what the rows shown were fitted with.
export const changed = () => { const b = B(); return !!b.ranOpts && !!b.rows.length && Object.entries(b.ranOpts).some(([k, v]) => k in b.opts && JSON.stringify(v) !== JSON.stringify(b.opts[k])); };

// ---------------------------------------------------------------- rows
export const idOf = (r) => r.row_id || `${r.relative_path || r.file}|${r.detector_id}`;
export const pathOf = (r) => r.source_path || `${B().ranInput || options().input_dir}\\${r.relative_path || r.file}`;
export const infoOfRow = (r) => infoOf(pathOf(r));
// What is written in the files, for their names, kinds and starts; they need not be in the open folder.
export async function askInfo(rows) {
  const missing = [...new Set(rows.map(pathOf))].filter((p) => !infoOf(p).type && !asked.has(p)); missing.forEach((p) => asked.add(p));
  for (let i = 0; i < missing.length; i += 40) { try { (await call('peek', { paths: missing.slice(i, i + 40) }, { quiet: true })).forEach((r) => { S.library.peeks[r.path] = r; }); emit(); } catch { return; } }
}
const asked = new Set();
export const startedAt = (r) => { const t = Date.parse(r.started_at || ''); return Number.isFinite(t) ? t / 1000 : infoOfRow(r).type ? rowTime({ ...infoOfRow(r), path: pathOf(r) }) ?? null : null; };
export const resultOf = (r) => batchResult(r, (v, e, u) => displayValue(v, e, u).withUnit, openRange);
export const stateOf = (r) => ({ PASS: 'good', WARN: 'care', FAIL: 'bad', UNCONVERGED: 'bad', FALLBACK: 'care', PLOT_ONLY: 'plain', EXCLUDED: 'plain' }[r.status] || 'plain');
export const WORDS = { PASS: 'Good fit', WARN: 'Look again', FAIL: 'No good fit', UNCONVERGED: 'Did not settle', FALLBACK: 'Simpler curve used', PLOT_ONLY: 'Only drawn', EXCLUDED: 'Left out' };
export const reason = (r) => [r.status === 'PASS' ? '' : r.status_reason, r.stopped_early ? `stopped early: ${r.stopped_early}` : ''].filter(Boolean).join('. ');
export const counts = (rows = B().rows) => [...BATCH_STATUSES, 'other'].map((k) => [k, rows.filter((r) => (k === 'other' ? !BATCH_STATUSES.includes(r.status) : r.status === k)).length]).filter(([, n]) => n);
export const pickedRow = () => B().rows.find((r) => idOf(r) === B().picked) || null;
const r2 = (r) => (r.r2 === '' || r.r2 == null ? null : Number(r.r2)), RANK = ['FAIL', 'UNCONVERGED', 'FALLBACK', 'WARN', 'PASS', 'PLOT_ONLY', 'EXCLUDED'];
export const SORTS = { order: ['as fitted', null], worst: ['the worst first', (r) => [RANK.indexOf(r.status), r2(r) ?? 2]], time: ['by time', (r) => [startedAt(r)]], kind: ['by kind', (r) => [r.experiment_type, startedAt(r) ?? 0]], name: ['by name', (r) => [r.file]], value: ['by value', (r) => { const v = resultOf(r).value; return v === null ? null : [r.result, r.unit, v]; }], r2: ['by R²', (r) => (r2(r) === null ? null : [r2(r)])] };
const order = (a, b) => { const i = a.findIndex((v, k) => v !== b[k]); if (i < 0) return 0; return typeof a[i] === 'string' ? a[i].localeCompare(b[i], undefined, { numeric: true }) : (a[i] ?? Infinity) - (b[i] ?? Infinity); };
export function shownRows() {
  const b = B(), words = (b.text || '').toLowerCase().split(/\s+/).filter(Boolean), by = SORTS[b.by || 'order'][1];
  const rows = b.rows.filter((r) => (!b.filter || b.filter === 'all' || (b.filter === 'other' ? !BATCH_STATUSES.includes(r.status) : r.status === b.filter)) && words.every((w) => Object.values(r).join(' ').toLowerCase().includes(w)));
  return by ? rows.map((r) => [by(r), r]).sort(([a], [c]) => (a && c ? (b.down ? -1 : 1) * order(a, c) : !a - !c)).map(([, r]) => r) : rows;
}
export const summaryText = (sep) => batchTableText(B().rows, sep);
export async function saveBatchSummary() {
  const path = await call('dialog', { kind: 'save', title: 'Save the table', filename: 'batch_summary.csv', directory: B().opts?.output_dir || '' });
  if (!path) return;
  await call('write_text', { path: /\.csv$/i.test(path) ? path : `${path}.csv`, text: summaryText() });
  toast('Table saved', 'ok');
}
export const copyBatchSummary = () => copyText(summaryText('\t'), 'Table copied');
export const copyCommand = async () => copyText(await call('batch_cli', { opts: options() }), 'Command copied');

// ---------------------------------------------------------------- pictures and the chosen fit
const waiting = new Set(); let asking = false;
export function wantCurve(r) {
  const id = idOf(r); if (curves.has(id)) return curves.get(id); if (!r.manifest_path || !r.row_id) return null;
  waiting.add(r); if (!asking) { asking = true; setTimeout(readCurves, 30); } return undefined;
}
async function readCurves() {
  while (waiting.size) {
    const from = [...waiting].at(-1).manifest_path, rows = [...waiting].filter((r) => r.manifest_path === from).slice(-60); rows.forEach((r) => waiting.delete(r));
    const got = await call('batch_curves', { manifest_path: from, rows: rows.map((r) => r.row_id) }, { quiet: true }).catch(() => ({}));
    rows.forEach((r) => curves.set(idOf(r), got[r.row_id] || null)); arrived.forEach((fn) => fn(rows.map(idOf)));
  }
  asking = false;
}
const arrived = new Set(); export const onCurves = (fn) => arrived.add(fn);
export function lookOf(r) {
  const id = idOf(r); if (looks.has(id)) return looks.get(id); if (!r.manifest_path || r.status === 'PLOT_ONLY') return null;
  looks.set(id, { reading: true });
  call('batch_import', { manifest_path: r.manifest_path, row_id: r.row_id, look: true }, { quiet: true }).then((item) => looks.set(id, item), (e) => looks.set(id, { error: e.message })).finally(() => { if (looks.size > 60) looks.delete(looks.keys().next().value); emit(); });
  return looks.get(id);
}

// ---------------------------------------------------------------- going on with a row
export const openRow = (r) => openFile(pathOf(r)).then((f) => { if (r.detector_id && f.info.detectors.includes(r.detector_id)) f.detector = r.detector_id; emit(); }).catch(() => {});
// pro_batch writes <stem>_fit.png and keeps the stem as output_stem. Older tables lack it: files with two detectors get
// a __<detector> ending, and subfolders become part of the stem with "__" between them.
export async function openPicture(r) {
  if (r.figure_path) { await call('open_path', { path: r.figure_path }).catch(() => {}); return; }
  const dir = B().ranOpts?.output_dir || options().output_dir, stem = (r.relative_path || r.file).replace(/\.[^./\\]+$/, '').split(/[\\/]/).join('__');
  for (const name of r.output_stem ? [r.output_stem] : r.detector_id ? [`${stem}__${r.detector_id}`, stem] : [stem]) { try { await call('open_path', { path: `${dir}\\${name}_fit.png` }, { quiet: true }); return; } catch { /* try the next name */ } }
  toast('The picture of this fit is not there.', 'err');
}
export const openPath = (path) => call('open_path', { path }).catch(() => {});
// The saved curves and settings of every fit go to Compare; nothing that is open in Analyze changes.
export async function toCompare(rows) {
  const ok = rows.filter(comparableBatchRow); let done = 0, failed = 0; useCustomCompare();
  for (const row of ok) {
    try {
      if (!row.manifest_path || !row.row_id) throw new Error('This older table does not say how its rows were fitted.');
      const item = await call('batch_import', { manifest_path: row.manifest_path, row_id: row.row_id }, { label: 'Reading the saved fits', quiet: true }), f = await openFile(item.path, { primary: false });
      addCompareItem(f, { detector: item.detector, mode: item.mode, proc: item.proc, spec: item.spec, result: item.fit, linked: false, data: item.data }); done++;
    } catch { failed++; }
  }
  S.compare.spec = { model: 'useOwn' };
  toast(`${done} fits are in Compare${failed ? `; ${failed} could not be read` : ''}.`, failed ? '' : 'ok');
  S.view = 'compare'; emit();
}
export const canCompare = (rows) => rows.filter(comparableBatchRow).length;
export const TRACES_AT_ONCE = 24;
export const tracesOf = (rows) => [...new Set(rows.filter((r) => r.experiment_type === 'TimeTrace').map(pathOf))];
