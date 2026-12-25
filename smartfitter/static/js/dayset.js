// What the open folder holds on one day (or on all of them): the runs in the order they were started, what each of them
// gave, the table of it, and fitting them one after the other. The page is in day.js.
import { call } from './api.js';
import { S, emit, openFile, acquisitionTime, commitFigure, currentResult } from './state.js';
import { fmt, fmtDate, fmtTime, fmtStamp, toast, basename, typeName, mapSize } from './util.js';
import { displayValue } from './unitdisplay.js';
import { resultLines, openRange } from './plotstyle.js';
import { runFit, kindOf } from './fitting.js';
import { addCurrentPlot } from './figureset.js';
import { span } from './runhistory.js';
import { finishedOnly } from './places.js';
import { markOf } from './marks.js';

// day: a dayKey, 'all', or null for the newest; by: how the runs are sorted into rows; look: cards or a table
export const D = { fitting: '', stop: false, adding: false, onlyFitted: false, steps: false, by: 'type', day: null, folder: null, look: 'cards', lanes: true, chart: 'values', quantity: '' };
// The scans a re-hone took on its way to a particle: many per run, so they are listed only on request.
export const isStep = (r) => r.step;
export const withoutSteps = (files) => (D.steps || files.every(isStep) ? files : files.filter((r) => !isStep(r)));

const infoFor = (m) => S.library.peeks[m.path] || S.files[m.path]?.info || null;
const timed = (m) => ({ mtime: m.mtime, started: infoFor(m)?.started ?? m.started });
// Seconds. `from` says where the acquisition start was found; empty when only the save time is known.
function startOf(m) {
  const t = acquisitionTime(timed(m), m.path) / 1000;
  const from = Number.isFinite(timed(m).started) ? 'recorded' : Number.isFinite(t) && t !== m.mtime ? 'file name' : '';
  return { t: Number.isFinite(t) ? t : m.mtime, from };
}
export const dayKey = (t) => new Date(t * 1000).toDateString();
// "Oct 27 04:13 PM – 10:16 PM"; the second date appears only when it differs.
export function rangeText(a, b, always = false) {
  const same = dayKey(a) === dayKey(b);
  const first = `${always || !same ? `${fmtDate(a)} ` : ''}${fmtTime(a)}`;
  return a === b ? first : `${first} – ${same ? '' : `${fmtDate(b)} `}${fmtTime(b)}`;
}

export const dayOf = (r) => dayKey(r.start.t);
// Days of the folder, oldest first, with their number of files.
export function daysOf(files) {
  const days = new Map();
  files.forEach((r) => days.set(dayOf(r), { key: dayOf(r), t: days.get(dayOf(r))?.t ?? r.start.t, n: (days.get(dayOf(r))?.n || 0) + 1 }));
  return [...days.values()];
}
export function currentDay(days) {
  if (D.folder !== S.library.folder) { D.folder = S.library.folder; D.day = null; }
  return D.day === 'all' ? 'all' : days.some((d) => d.key === D.day) ? D.day : days[days.length - 1]?.key;
}
export function shownDay(files) {
  const day = currentDay(daysOf(files));
  return day === 'all' ? files : files.filter((r) => dayOf(r) === day);
}
export function folderFiles() {
  const lst = S.library.listing;
  if (!lst) return [];
  // Rehone_* run scans (listed under their parent folder in the Library) belong to the same day's timeline.
  const runs = S.library.mergeRehone === false ? [] : (lst.groups || []).flatMap((g) => g.files.map((f) => ({ ...f, step: true })));
  return [...lst.files, ...runs].map((m) => ({ ...m, start: startOf(m), info: infoFor(m) })).filter((r) => !r.info?.lists?.length)
    .sort((a, b) => a.start.t - b.start.t || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// Main fitted quantity for a file (first non-R² result line of its current detector's fit).
export function summaryOf(row) {
  const f = S.files[row.path];
  const info = row.info || {};
  const out = { info, time: row.start.t, saved: info.ended ?? row.mtime, level: info.level, change: info.change, stopped: info.stopped || (info.run_status === 'aborted' ? 'reason not recorded' : ''), from: row.start.from, path: row.path, name: basename(row.path), type: typeName(info.type) || 'Not read yet', kind: info.type || '', tag: info.tag, qty: '', value: null, err: null, unit: '', r2: null, status: '', lines: [] };
  const own = markOf(row.path); out.out = own.mark === 'out'; out.star = own.mark === 'star'; out.remark = own.remark;
  if (info.light) out.light = `488 light ${span(Math.round(info.light.seconds))}${info.light.mW == null ? '' : ` at ${fmt(info.light.mW, 3)} mW`}${info.light.note ? `, ${info.light.note}` : ''}`;
  if (info.error) { out.status = info.stopped ? 'no data' : 'unreadable'; return out; }
  if (info.dim === 'scan2d') { out.status = '2D map (not fitted here)'; out.nothing = mapSize(info); return out; }
  const fit = f?.fit?.[f.detector];
  if (!fit) { out.status = f && (f.info.fit_allowed === false || f.info.type === 'LineScan') && f.fitSpec.model !== 'GaussianPeaks' ? 'plot-only' : 'not fitted'; return out; }
  const lines = resultLines(fit, f.info).filter((l) => l.key !== 'r2');
  out.lines = lines.filter((l) => !l.defaultOff).slice(0, 4);
  const main = fit.nothing_found ? null : lines.find((l) => !l.defaultOff) || lines[0];
  if (main) Object.assign(out, { qty: main.label, value: main.value, err: main.err ?? null, unit: main.unit || '', main });
  out.r2 = fit.r2; out.status = fit.status || 'fit'; out.nothing = fit.nothing_found ? `no ${fit.nothing_found} found` : '';
  return out;
}

// Readable value in an auto-scaled display unit (e.g. 160 ± 750 µs); CSV keeps native units.
export const timeTitle = (s) => (s.from ? `Started ${fmtDate(s.time)} ${fmtTime(s.time)} (${s.from === 'recorded' ? 'recorded in the file' : 'file name'}) · saved ${fmtDate(s.saved)} ${fmtTime(s.saved)}` : `Saved ${fmtDate(s.saved)} ${fmtTime(s.saved)}; neither the file nor its name gives a start time`);
export const valText = (v, e, u) => (v === null || v === undefined ? '–' : displayValue(v, e ?? null, u || '').withUnit);
export const lineText = (l) => openRange(l) || `${l.label} ${valText(l.value, l.err, l.unit)}`;
// What an unfitted pulsed scan (a pulse check, a phase sweep) says without a fit.
export const levelText = (s) => (Number.isFinite(s.level?.mean) ? `mean contrast ${valText(s.level.mean, s.level.sem, '')}` : changeText(s.change));
// What a time trace says without a fit: "D1 −10.8 ± 1.1 %, D2 −31.2 ± 1.6 % over 59 s".
export function changeText(rows) {
  const seen = (rows || []).filter((c) => !c.dark), name = (c) => (rows.length > 1 ? `${c.detector.replace('detector', 'D')} ` : '');
  if (!seen.length) return rows?.length ? 'no light above the 488-off level' : '';
  return `${rows.map((c) => name(c) + (c.dark ? 'no light above 488 off' : `${c.value > 0 ? '+' : ''}${valText(c.value, c.error, '%').replace('-', '−')}`)).join(', ')} over ${span(Math.round(seen[0].seconds))}`;
}
export const qtyText = (s) => (s.qty ? lineText(s.main) : s.nothing || '');
export function tableText(rows, sep = '\t') {
  const q = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return sep === ',' && /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['time', 'time_source', 'file', 'type', 'quantity', 'value', 'error', 'low_68', 'high_68', 'unit', 'R2', 'status', 'mean_contrast', 'mean_contrast_error', 'stopped_early', 'trace_change_D1_percent', 'trace_change_D1_error', 'trace_change_D2_percent', 'trace_change_D2_error', 'trace_seconds', 'mark', 'remark'];
  return [head.join(sep), ...rows.map((s) => [fmtStamp(s.time), s.from ? `${s.from} (start)` : 'save time', s.name, s.kind, s.qty, s.value, s.err, s.main?.ranges?.[0]?.low, s.main?.ranges?.[0]?.high, s.unit, s.r2, s.nothing ? `${s.status}: ${s.nothing}` : s.status, s.level?.mean, s.level?.sem, s.stopped, ...['detector1', 'detector2'].flatMap((d) => { const c = s.change?.find((r) => r.detector === d); return [c?.value, c?.error]; }), s.change?.[0]?.seconds, s.star ? 'starred' : s.out ? 'left out' : '', (s.remark || '').replace(/\s+/g, ' ')].map(q).join(sep))].join('\n');
}

export async function saveCsv(rows) {
  const d = rows.length && new Set(rows.map((s) => dayKey(s.time))).size === 1 ? new Date(rows[0].time * 1000) : null;
  const date = d ? `_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
  const p = await call('dialog', { kind: 'save', title: 'Save day summary', filename: `day_summary_${basename(S.library.folder || 'folder')}${date}.csv`, directory: S.library.folder || '' });
  if (!p) return;
  await call('write_text', { path: p.endsWith('.csv') ? p : `${p}.csv`, text: tableText(rows, ',') });
  toast('Saved day summary', 'ok');
}

// ------------------------------------------------------------------ actions
const noCurve = (f) => kindOf(f) === '2d' || ((f.info.fit_allowed === false || f.info.type === 'LineScan') && kindOf(f) === '1d' && !['GaussianPeaks', 'CustomModel'].includes(f.fitSpec.model));
export const fittable = (r) => !!r.info && !r.info.error && r.info.dim !== 'scan2d' && r.info.type !== 'Unreadable' && !(S.files[r.path] && noCurve(S.files[r.path]));

// Fits what has no fit of its own yet; when everything has one, all of them again. Can be stopped between two runs.
export const unfitted = (files) => files.filter((r) => fittable(r) && !(S.files[r.path] && currentResult(S.files[r.path])));
export async function fitAll(files) {
  const left = unfitted(files), todo = left.length ? left : files.filter(fittable), prev = S.primary;
  let ok = 0, skipped = 0, failed = 0; D.stop = false;
  for (const [i, r] of todo.entries()) {
    if (D.stop) break;
    D.fitting = `${i + 1} of ${todo.length}`; emit();
    try {
      const f = await openFile(r.path, { primary: false });
      if (noCurve(f)) { skipped++; continue; }
      S.primary = r.path; // runFit records its undo step against the primary file
      await runFit(f); ok++;
    } catch { failed++; } finally { S.primary = prev; }
  }
  const stopped = D.stop; D.fitting = ''; D.stop = false;
  toast(`${stopped ? 'Stopped. ' : ''}${ok} fitted${skipped ? `, ${skipped} without a usual curve` : ''}${failed ? `, ${failed} failed` : ''}.`, failed ? '' : 'ok');
  emit();
}

export async function addAllPlots(rows) {
  const prev = S.primary, fitted = rows.filter((s) => Number.isFinite(s.value));
  if (!fitted.length) return;
  commitFigure('add day plots'); D.adding = true; emit();
  try {
    // Each file on its own: the comparison open in Analyze belongs to another plot.
    for (const s of fitted) { S.primary = s.path; await addCurrentPlot({ quiet: true, overlays: [] }); }
  } finally { S.primary = prev; D.adding = false; S.view = 'figure'; emit(); }
}

// The runs of a group that can share one plot: those of its most frequent kind.
export function comparableRuns(rows) {
  const kinds = new Map();
  rows.filter((s) => s.kind && !s.status.startsWith('2D map') && !['no data', 'unreadable'].includes(s.status)).forEach((s) => kinds.set(s.kind, [...(kinds.get(s.kind) || []), s.path]));
  return [...kinds.values()].sort((a, b) => b.length - a.length)[0] || [];
}
export const COMPARE_AT_ONCE = 24;


// What a day shows: without the steps of the re-hones, and without checkpoints whose finished run is there, unless asked for.
export function visible(files) {
  const rest = withoutSteps(files); if (S.library.checkpoints) return rest;
  const keep = new Set(finishedOnly(rest.map((r) => r.path), Object.fromEntries(rest.map((r) => [r.path, r.info || {}])))); return rest.filter((r) => keep.has(r.path));
}
export const dayFiles = () => visible(shownDay(folderFiles()));
export const daySummaryRows = () => dayFiles().map(summaryOf).filter((s) => !D.onlyFitted || s.value !== null);

// ---- time along the page. Long pauses are folded, so that a night does not take the room of the measurements.
const RUN_MAX = 43200; // s; a copied file can carry a much later save time, which is not a run length
export const endOf = (s) => (s.from && s.saved > s.time && s.saved - s.time < RUN_MAX ? s.saved : s.time);
export function pauses(rows, share = 0.1, least = 2700) {
  const runs = rows.map((s) => [s.time, endOf(s)]).sort((a, b) => a[0] - b[0]), out = [];
  if (!runs.length) return out;
  const all = Math.max(...runs.map((r) => r[1])) - runs[0][0];
  let end = runs[0][1];
  for (const [a, b] of runs) { if (a - end > least && a - end > share * all) out.push([end, a]); end = Math.max(end, b); }
  return out;
}
// at(t): where a time stands, in % of the width; parts: the stretches between the folded pauses
export function timeline(rows, fold = 3.5) {
  const from = Math.min(...rows.map((s) => s.time)), to = Math.max(...rows.map(endOf)), gaps = pauses(rows), parts = [];
  let t = from; for (const [a, b] of gaps) { parts.push([t, a]); t = b; } parts.push([t, to]);
  // every stretch gets some room, however short it was
  const long = parts.map(([a, b]) => Math.max(b - a, 60)), total = long.reduce((s, v) => s + v, 0), least = Math.min(8, 60 / parts.length), room = 100 - fold * gaps.length;
  const raw = long.map((v) => Math.max(least, (room * v) / total)), k = room / raw.reduce((s, v) => s + v, 0);
  let x = 0; const placed = parts.map(([a, b], i) => { const p = { a, b: Math.max(b, a + 60), x, w: raw[i] * k }; x += p.w + fold; return p; });
  const at = (time) => { const p = placed.find((q) => time <= q.b) || placed.at(-1); return p.x + (p.w * Math.max(0, Math.min(p.b, time) - p.a)) / (p.b - p.a); };
  return { at, parts: placed, folds: gaps.map(([a, b], i) => ({ x: placed[i].x + placed[i].w, w: fold, seconds: b - a })) };
}
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440];
export function ticks({ at, parts }, room = 100, apart = 7) {
  const out = []; let day = '';
  for (const p of parts) {
    const each = STEPS.find((m) => (m * 60 * p.w) / (p.b - p.a) >= apart) || 1440, d = new Date(p.a * 1000); d.setSeconds(0, 0);
    if (each >= 60) { d.setMinutes(0); d.setHours(Math.floor(d.getHours() / (each / 60)) * (each / 60) % 24); } else d.setMinutes(Math.floor(d.getMinutes() / each) * each);
    const own = []; for (let t = d.getTime() / 1000; t <= p.b; t += each * 60) if (t >= p.a) own.push(t);
    if (!own.length) own.push(p.a);
    for (const t of own) { const x = at(t), key = dayKey(t); if (out.length && x - out.at(-1).x < apart * (out.at(-1).day || key !== day ? 1.45 : 0.85)) continue; if (x > room - 2) continue; out.push({ x, text: fmtTime(t), day: key !== day ? fmtDate(t) : '' }); day = key; }
  }
  return out;
}
