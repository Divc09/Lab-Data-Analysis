// Day workspace: what was acquired in the current library folder on one day (or all of them), grouped by experiment type in order of
// acquisition start (recorded in the file, else from its name, else the save time), with batch fitting and a summary.
import { call } from './api.js';
import { S, emit, openFile, acquisitionTime, commitFigure } from './state.js';
import { h, mount, fmt, fmtPm, fmtDate, fmtTime, fmtStamp, toast, basename, tag, TAG_COLORS, typeName, fitToCard, seg, mapSize, fileLabel } from './util.js';
import { displayValue } from './unitdisplay.js';
import { resultLines, openRange } from './plotstyle.js';
import { runFit, kindOf } from './analyze.js';
import { addCurrentPlot } from './figure.js';
import { copyText } from './export.js';
import { followPlaces, placeNames, runLabel } from './places.js';
import { span } from './runhistory.js';
import { driftOf, openDrift } from './drift.js';
import { comparableKinds, openRepeats, repeatsOf } from './repeats.js';

const D = { fitting: '', adding: false, onlyFitted: false, steps: false, by: 'type', day: null, folder: null }; // day: a dayKey, 'all', or null for the newest
// The scans a re-hone took on its way to a particle: many per run, so they are listed only on request.
const isStep = (r) => r.step;
const withoutSteps = (files) => (D.steps || files.every(isStep) ? files : files.filter((r) => !isStep(r)));
const dayFiles = () => withoutSteps(shownDay(folderFiles()));
const daySummaryRows = () => dayFiles().map(summaryOf).filter((s) => !D.onlyFitted || s.value !== null);
export const hasDaySummary = () => !!daySummaryRows().length;
export const saveDaySummary = () => saveCsv(daySummaryRows());
export const copyDaySummary = () => copyText(tableText(daySummaryRows()), 'Day summary copied');
let stripEl;

const infoFor = (m) => S.library.peeks[m.path] || S.files[m.path]?.info || null;
const timed = (m) => ({ mtime: m.mtime, started: infoFor(m)?.started ?? m.started });
// Seconds. `from` says where the acquisition start was found; empty when only the save time is known.
function startOf(m) {
  const t = acquisitionTime(timed(m), m.path) / 1000;
  const from = Number.isFinite(timed(m).started) ? 'recorded' : Number.isFinite(t) && t !== m.mtime ? 'file name' : '';
  return { t: Number.isFinite(t) ? t : m.mtime, from };
}
const dayKey = (t) => new Date(t * 1000).toDateString();
// "Oct 27 04:13 PM – 10:16 PM"; the second date appears only when it differs.
function rangeText(a, b, always = false) {
  const same = dayKey(a) === dayKey(b);
  const first = `${always || !same ? `${fmtDate(a)} ` : ''}${fmtTime(a)}`;
  return a === b ? first : `${first} – ${same ? '' : `${fmtDate(b)} `}${fmtTime(b)}`;
}

const dayOf = (r) => dayKey(r.start.t);
// Days of the folder, oldest first, with their number of files.
export function daysOf(files) {
  const days = new Map();
  files.forEach((r) => days.set(dayOf(r), { key: dayOf(r), t: days.get(dayOf(r))?.t ?? r.start.t, n: (days.get(dayOf(r))?.n || 0) + 1 }));
  return [...days.values()];
}
function currentDay(days) {
  if (D.folder !== S.library.folder) { D.folder = S.library.folder; D.day = null; }
  return D.day === 'all' ? 'all' : days.some((d) => d.key === D.day) ? D.day : days[days.length - 1]?.key;
}
function shownDay(files) {
  const day = currentDay(daysOf(files));
  return day === 'all' ? files : files.filter((r) => dayOf(r) === day);
}
function dayPicker(all) {
  const days = daysOf(all);
  if (days.length < 2) return null;
  const at = currentDay(days), i = days.findIndex((d) => d.key === at), go = async (key) => {
    D.day = key; emit();
    (await import('./app.js')).requestPeeks(shownDay(all).map((r) => r.path)); // the chosen day before the rest of the folder
  };
  const step = (by, label) => h('button', { class: 'btn sm', title: label, 'aria-label': label, disabled: at === 'all' || !days[i + by] || !!D.fitting, onclick: () => go(days[i + by].key) }, by < 0 ? '‹' : '›');
  return h('div', { class: 'row', style: 'gap:4px' }, step(-1, 'Previous day'),
    h('select', { class: 'field', style: 'flex:1;min-width:0', 'aria-label': 'Day', disabled: !!D.fitting, onchange: (e) => go(e.target.value) },
      days.slice().reverse().map((d) => h('option', { value: d.key, selected: d.key === at }, `${fmtDate(d.t)} (${d.n})`)), h('option', { value: 'all', selected: at === 'all' }, `All ${days.length} days (${all.length})`)),
    step(1, 'Next day'));
}

function folderFiles() {
  const lst = S.library.listing;
  if (!lst) return [];
  // Rehone_* run scans (listed under their parent folder in the Library) belong to the same day's timeline.
  const runs = S.library.mergeRehone === false ? [] : (lst.groups || []).flatMap((g) => g.files.map((f) => ({ ...f, step: true })));
  return [...lst.files, ...runs].map((m) => ({ ...m, start: startOf(m), info: infoFor(m) }))
    .sort((a, b) => a.start.t - b.start.t || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// Main fitted quantity for a file (first non-R² result line of its current detector's fit).
function summaryOf(row) {
  const f = S.files[row.path];
  const info = row.info || {};
  const out = { info, time: row.start.t, saved: info.ended ?? row.mtime, level: info.level, change: info.change, stopped: info.stopped || (info.run_status === 'aborted' ? 'reason not recorded' : ''), from: row.start.from, path: row.path, name: basename(row.path), type: typeName(info.type) || 'Not read yet', kind: info.type || '', tag: info.tag, qty: '', value: null, err: null, unit: '', r2: null, status: '', lines: [] };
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
const timeTitle = (s) => (s.from ? `Started ${fmtDate(s.time)} ${fmtTime(s.time)} (${s.from === 'recorded' ? 'recorded in the file' : 'file name'}) · saved ${fmtDate(s.saved)} ${fmtTime(s.saved)}` : `Saved ${fmtDate(s.saved)} ${fmtTime(s.saved)}; neither the file nor its name gives a start time`);
const valText = (v, e, u) => (v === null || v === undefined ? '–' : displayValue(v, e ?? null, u || '').withUnit);
const lineText = (l) => openRange(l) || `${l.label} ${valText(l.value, l.err, l.unit)}`;
// What an unfitted pulsed scan (a pulse check, a phase sweep) says without a fit.
const levelText = (s) => (Number.isFinite(s.level?.mean) ? `mean contrast ${valText(s.level.mean, s.level.sem, '')}` : changeText(s.change));
// What a time trace says without a fit: "D1 −10.8 ± 1.1 %, D2 −31.2 ± 1.6 % over 59 s".
export function changeText(rows) {
  const seen = (rows || []).filter((c) => !c.dark), name = (c) => (rows.length > 1 ? `${c.detector.replace('detector', 'D')} ` : '');
  if (!seen.length) return rows?.length ? 'no light above the 488-off level' : '';
  return `${rows.map((c) => name(c) + (c.dark ? 'no light above 488 off' : `${c.value > 0 ? '+' : ''}${valText(c.value, c.error, '%').replace('-', '−')}`)).join(', ')} over ${span(Math.round(seen[0].seconds))}`;
}
const qtyText = (s) => (s.qty ? lineText(s.main) : s.nothing || '');
// Compact status chip; the full status stays in the tooltip.
function statusChip(s) {
  const st = s.status || '';
  const [txt, cls] = st === 'unreadable' ? ['Error', 'FAIL'] : st === 'no data' ? ['Empty', ''] : st.startsWith('2D map') ? ['Map', ''] : st === 'plot-only' ? ['Plot', ''] : st === 'not fitted' ? [s.change ? 'Trace' : 'Unfit', ''] : [st.toUpperCase() === 'FIT' ? 'Fit' : st, st];
  return h('span', { class: `pill ${cls}`, title: st }, txt);
}

function tableText(rows, sep = '\t') {
  const q = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return sep === ',' && /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['time', 'time_source', 'file', 'type', 'quantity', 'value', 'error', 'low_68', 'high_68', 'unit', 'R2', 'status', 'mean_contrast', 'mean_contrast_error', 'stopped_early', 'trace_change_D1_percent', 'trace_change_D1_error', 'trace_change_D2_percent', 'trace_change_D2_error', 'trace_seconds'];
  return [head.join(sep), ...rows.map((s) => [fmtStamp(s.time), s.from ? `${s.from} (start)` : 'save time', s.name, s.kind, s.qty, s.value, s.err, s.main?.ranges?.[0]?.low, s.main?.ranges?.[0]?.high, s.unit, s.r2, s.nothing ? `${s.status}: ${s.nothing}` : s.status, s.level?.mean, s.level?.sem, s.stopped, ...['detector1', 'detector2'].flatMap((d) => { const c = s.change?.find((r) => r.detector === d); return [c?.value, c?.error]; }), s.change?.[0]?.seconds].map(q).join(sep))].join('\n');
}

async function saveCsv(rows) {
  const d = rows.length && new Set(rows.map((s) => dayKey(s.time))).size === 1 ? new Date(rows[0].time * 1000) : null;
  const date = d ? `_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
  const p = await call('dialog', { kind: 'save', title: 'Save day summary', filename: `day_summary_${basename(S.library.folder || 'folder')}${date}.csv`, directory: S.library.folder || '' });
  if (!p) return;
  await call('write_text', { path: p.endsWith('.csv') ? p : `${p}.csv`, text: tableText(rows, ',') });
  toast('Saved day summary', 'ok');
}

// ------------------------------------------------------------------ actions
const fittable = (r) => {
  const i = r.info;
  if (!i || i.error || i.dim === 'scan2d' || i.type === 'Unreadable') return false;
  return true;
};

async function fitAll(files) {
  const todo = files.filter(fittable);
  let ok = 0, skipped = 0, failed = 0;
  const prev = S.primary;
  for (const [i, r] of todo.entries()) {
    D.fitting = `${i + 1}/${todo.length}`; emit();
    try {
      const f = await openFile(r.path, { primary: false });
      if (kindOf(f) === '2d' || ((f.info.fit_allowed === false || f.info.type === 'LineScan') && kindOf(f) === '1d' && f.fitSpec.model !== 'GaussianPeaks' && f.fitSpec.model !== 'CustomModel')) { skipped++; continue; }
      S.primary = r.path; // runFit records its undo step against the primary file
      await runFit(f);
      ok++;
    } catch (e) { failed++; }
  }
  S.primary = prev;
  D.fitting = '';
  toast(`Fit all: ${ok} fitted, ${skipped} plot-only skipped, ${failed} failed.`, failed ? '' : 'ok');
  emit();
}

async function addAllPlots(rows) {
  const prev = S.primary, fitted = rows.filter((s) => s.value || s.value === 0);
  if (!fitted.length) { toast('No fitted files to add.'); return; }
  commitFigure('add day plots');
  D.adding = true; emit();
  try {
    // Each file on its own: the comparison open in Analyze belongs to another plot.
    for (const s of fitted) { S.primary = s.path; await addCurrentPlot({ quiet: true, overlays: [] }); }
  } finally { S.primary = prev; D.adding = false; emit(); }
  toast(`Added ${fitted.length} panel${fitted.length === 1 ? '' : 's'} to the figure.`, 'ok');
}

// The runs of a group that can share one plot: those of its most frequent kind.
export function comparableRuns(rows) {
  const kinds = new Map();
  rows.filter((s) => s.kind && !s.status.startsWith('2D map') && !['no data', 'unreadable'].includes(s.status)).forEach((s) => kinds.set(s.kind, [...(kinds.get(s.kind) || []), s.path]));
  return [...kinds.values()].sort((a, b) => b.length - a.length)[0] || [];
}
const COMPARE_AT_ONCE = 24;

// ------------------------------------------------------------------ view
export function renderDay(root) {
  const all = folderFiles(), ofDay = shownDay(all), files = withoutSteps(ofDay), steps = ofDay.filter(isStep).length;
  const sums = files.map(summaryOf);
  const lst = S.library.listing;
  const peeked = files.filter((r) => r.info).length;
  const fitted = sums.filter((s) => s.status !== '' && s.value !== null);
  const nFit = files.filter(fittable).length;
  const unnamed = files.filter((r) => !r.start.from).length;
  const multiDay = new Set(files.map((r) => dayKey(r.start.t))).size > 1;
  const when = (s) => `${s.from ? '' : '≈'}${multiDay ? `${fmtDate(s.time)} ` : ''}${fmtTime(s.time)}`;

  // Followed through the whole folder, so a particle keeps its number and its place from day to day.
  const places = D.by === 'place' ? followPlaces(all) : null;
  const called = places && placeNames(places, new Map(all.map((r) => [r.path, runLabel(r.info, r.name)])));
  const groups = [];
  sums.forEach((s) => {
    const p = places?.get(s.path);
    const key = !places ? s.type : p ? `Particle ${p.n}${called.get(p) ? ` · ${called.get(p)}` : ''}` : 'Maps, line scans and files without a stage position';
    let g = groups.find((x) => x.type === key);
    if (!g) { g = { type: key, tag: places ? null : s.tag, place: p, rows: [] }; groups.push(g); }
    g.rows.push(s); s.group = p ? key : places ? 'Other files' : s.type;
  });
  if (places) groups.sort((a, b) => !a.place - !b.place); // the maps between the runs last

  const repeats = places && comparableKinds(repeatsOf(sums, places, called));
  const day = currentDay(daysOf(all)), drift = driftOf((lst?.groups || []).filter((g) => day === 'all' || dayKey(g.start) === day));
  const left = h('aside', { class: 'library side' },
    h('span', { class: 'lbl' }, 'Day'),
    lst ? h('div', { class: 'card pad', style: 'min-width:0' }, h('div', { style: 'font-weight:600;overflow-wrap:anywhere' }, lst.name), h('div', { class: 'note ellip path-tail', title: lst.path }, h('bdi', {}, lst.path)),
      h('div', { class: 'note' }, `${files.length} .mat file${files.length === 1 ? '' : 's'} · ${groups.length} ${places ? 'groups' : `experiment type${groups.length === 1 ? '' : 's'}`}${peeked < files.length ? ` · scanning ${peeked}/${files.length}` : ''}`),
      files.length ? h('div', { class: 'note' }, rangeText(files[0].start.t, files[files.length - 1].start.t, true)) : null, dayPicker(all))
      : h('div', { class: 'note' }, 'Open a data folder (Analyze view, Library) to see its timeline.'),
    h('button', { class: 'btn primary block', disabled: !nFit || !!D.fitting, onclick: () => fitAll(files) }, D.fitting ? `Fitting ${D.fitting}` : `Fit all fittable files (${nFit})`),
    h('div', { class: 'note' }, 'Each file is opened in the background and fitted with its current Fit settings (Auto model for its experiment type). 2D maps and plot-only scans are skipped.'),
    h('button', { class: 'btn block', disabled: !fitted.length || D.adding, onclick: () => addAllPlots(fitted) }, D.adding ? 'Adding…' : `Add all fitted plots to Figure composer (${fitted.length})`),
    drift ? h('button', { class: 'btn block', title: 'How far each particle moved between the re-hones that found it again', onclick: () => openDrift(drift) }, `Drift between re-hones (${drift.runs})…`) : null,
    repeats?.length ? h('button', { class: 'btn block', title: 'Each particle that was measured more than once: its first run next to the later ones, and the average change over all particles', onclick: () => openRepeats(repeats) }, `First run against repeats (${Math.max(...repeats.map((k) => k.particles.length))} particles)…`) : null,
    h('label', { class: 'ck' }, h('input', { type: 'checkbox', checked: D.onlyFitted, onchange: (e) => { D.onlyFitted = e.target.checked; emit(); } }), 'Show fitted files only'),
    steps && steps < ofDay.length ? h('label', { class: 'ck', title: 'The XY and Z scans each re-hone took to find its particle again. Fit all leaves them out too while they are hidden.' }, h('input', { type: 'checkbox', checked: D.steps, onchange: (e) => { D.steps = e.target.checked; emit(); } }), `Show the ${steps} re-hone scans`) : null,
    h('div', { class: 'note' }, unnamed ? `Times are the acquisition start, recorded in the file or from its name. ${unnamed} file${unnamed === 1 ? ' has' : 's have'} neither, so ${unnamed === 1 ? 'its' : 'their'} save time is used (marked ≈).` : 'Times are the acquisition start, recorded in the file or from its name.'));

  stripEl = stripEl || fitToCard(h('div', { class: 'plot' }));
  const main = h('main', { class: 'main' },
    h('div', { class: 'row wrap' }, h('h1', { style: 'margin-right:auto' }, places ? 'Timeline by particle' : 'Timeline by experiment type'),
      seg([['type', 'By type'], ['place', 'By particle']], D.by, (v) => { D.by = v; emit(); }),
      h('span', { class: 'note', style: 'flex:1 0 100%' }, 'Green: fitted. Grey bar: until the last save. Click a row to open it.')),
    files.length ? h('section', { class: 'plotcard', style: `flex:none;height:${Math.max(150, 46 + (groups.length > 12 ? 20 : 34) * groups.length)}px;min-height:150px` }, stripEl) : null,
    groups.length ? h('div', { class: `day-groups ${places ? 'places' : ''}` }, groups.map((g) => {
      const rows = g.rows.filter((s) => !D.onlyFitted || s.value !== null);
      if (!rows.length) return null;
      const [bg, fg] = TAG_COLORS[g.tag] || ['#2A2F3A', '#C9D1DD'];
      return h('section', { class: 'card', style: 'padding:10px 12px;display:flex;flex-direction:column;gap:4px;flex:none' },
        h('div', { class: 'row' }, g.tag ? tag(g.tag) : null, h('span', { style: 'font-weight:600' }, g.type), g.place ? h('span', { class: 'note', title: 'Stage position of its last run. Runs within 1 µm of the one before count as the same particle.' }, `x ${g.place.x.toFixed(2)}, y ${g.place.y.toFixed(2)} µm`) : null, h('span', { class: 'note', style: 'margin-right:auto' }, `${rows.length} file${rows.length === 1 ? '' : 's'} · ${rangeText(g.rows[0].time, g.rows[g.rows.length - 1].time)}`),
          (() => { const runs = comparableRuns(rows); return runs.length > 1 && runs.length <= COMPARE_AT_ONCE ? h('button', { class: 'btn sm', title: 'Open these runs over each other on the Analyze plot; the Compare view then shows them as a trend', onclick: async () => (await import('./app.js')).compareRuns(runs) }, `Compare ${runs.length}`) : null; })()),
        rows.map((s) => h('div', { class: 'frow marked', style: `--mark:${fg}`, title: s.path, onclick: () => openFile(s.path).catch(() => {}) },
          h('span', { class: 'mono dim', style: 'flex:none;white-space:nowrap;min-width:64px', title: timeTitle(s) }, when(s)),
          places ? tag(s.tag) : null,
          h('div', { style: 'min-width:0;flex:1' }, fileLabel(s.name),
            h('div', { class: 'sub' }, [...(s.lines.length ? s.lines.map(lineText) : [s.nothing || (s.light || s.change ? '' : s.status), levelText(s)]), s.light?.replace(/ \([^()]*\)$/, ''), s.stopped && `stopped early: ${s.stopped}`].filter(Boolean).join(' · '))),
          s.r2 !== null ? h('span', { class: 'mono dim' }, `R² ${fmt(s.r2, 3)}`) : null,
          s.value !== null ? h('span', { class: `pill ${s.status}` }, s.status) : null)));
    })) : h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:10px;align-items:flex-start' },
      h('div', { class: 'note' }, lst ? `${lst.name} holds no .mat files itself.${lst.folders?.length ? ' Open one of its folders:' : ' Choose another folder in the Library.'}` : 'Open a data folder; this page lists what it contains, in the order it was measured.'),
      lst?.folders?.length ? h('div', { class: 'row wrap', style: 'gap:6px' }, lst.folders.slice(0, 40).map((d) => h('button', { class: 'btn sm', title: d.path, onclick: async () => (await import('./app.js')).openFolder(d.path) }, d.name))) : null));

  const rows = sums.filter((s) => !D.onlyFitted || s.value !== null);
  const right = h('aside', { class: 'inspector' }, h('div', { class: 'insp-body' },
    h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Summary'), h('span', { class: 'sp' }),
      h('button', { class: 'btn sm', disabled: !rows.length, onclick: () => copyText(tableText(rows), 'Day summary copied') }, 'Copy'),
      h('button', { class: 'btn sm', disabled: !rows.length, onclick: () => saveCsv(rows).catch(() => {}) }, 'Save CSV')),
    rows.length ? h('div', { class: 'day-sum' }, rows.map((s) => h('div', { class: 'day-sum-row', title: `${s.path}\n${s.status}`, onclick: () => openFile(s.path).catch(() => {}) },
      h('div', { class: 'row', style: 'gap:6px' }, h('span', { class: 'mono dim', title: timeTitle(s) }, when(s)), fileLabel(s.name, { style: 'flex:1;min-width:0' }), statusChip(s)),
      h('div', { class: 'sub ellip' }, `${s.type}${qtyText(s) ? ` · ${qtyText(s)}` : levelText(s) ? ` · ${levelText(s)}` : ''}${s.r2 === null ? '' : ` · R² ${fmt(s.r2, 3)}`}`))))
      : h('div', { class: 'note' }, 'Nothing to summarize yet.')));

  mount(root, left, main, right);
  drawStrip(sums);
}

function drawStrip(sums) {
  if (!sums.length || !stripEl) return;
  const types = [...new Set(sums.map((s) => s.group))].sort((a, b) => (a === 'Other files') - (b === 'Other files'));
  const trace = { type: 'scatter', mode: 'markers', x: sums.map((s) => new Date(s.time * 1000)), y: sums.map((s) => s.group), customdata: sums.map((s) => s.path),
    text: sums.map((s) => `${s.name}<br>${s.status}${qtyText(s) ? '<br>' + qtyText(s) : levelText(s) ? '<br>' + levelText(s) : ''}`), hovertemplate: '%{text}<br>%{x|%H:%M:%S}<extra></extra>',
    marker: { size: 11, color: sums.map((s) => (s.value !== null ? '#2E8B57' : '#FFFFFF')), line: { color: sums.map((s) => (TAG_COLORS[s.tag] || ['', '#555'])[1]), width: 2 } } };
  // Start to last save, when that is a plausible run length (a copied file can carry a much later save time).
  const runs = sums.filter((s) => s.from && s.saved > s.time && s.saved - s.time < 43200);
  const bars = { type: 'scatter', mode: 'lines', hoverinfo: 'skip', line: { color: '#B9C2D0', width: 5 },
    x: runs.flatMap((s) => [new Date(s.time * 1000), new Date(s.saved * 1000), null]), y: runs.flatMap((s) => [s.group, s.group, null]) };
  const layout = { separators: '.', margin: { l: 120, r: 16, t: 8, b: 40 }, font: { family: 'Arial', size: 12, color: '#1D2330' }, showlegend: false, paper_bgcolor: '#fff', plot_bgcolor: '#fff',
    xaxis: { automargin: true, title: { text: 'Acquisition start' }, showline: true, mirror: true, ticks: 'outside', gridcolor: '#ECEEF2' },
    yaxis: { categoryorder: 'array', categoryarray: types.slice().reverse(), range: [-0.7, types.length - 0.3], showline: true, mirror: true, gridcolor: '#ECEEF2', automargin: true } };
  Plotly.react(stripEl, [bars, trace], layout, { responsive: true, displayModeBar: false });
  if (!stripEl._bound) {
    stripEl._bound = true;
    stripEl.on('plotly_click', (ev) => { const p = ev.points?.[0]?.customdata; if (p) openFile(p).catch(() => {}); });
  }
}
