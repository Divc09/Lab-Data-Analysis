import { finiteExtent } from './numeric.js';
// AutoFind: saved search evidence in native absolute stage coordinates (µm).
import { call } from './api.js';
import { S, emit, openFile } from './state.js';
import { h, mount, select, seg, check, field, fmt, toast, basename, startPanel, fmtDate, fmtTime } from './util.js';
import { copyText } from './export.js';

const COLORS = { coarse: '#757575', confirm: '#757575', refine: '#eb6834', z: '#2a78d6', fine: '#1baf7a', patch: '#1baf7a', repeat: '#2a78d6', other: '#757575' };
const DASH = { coarse: 'solid', confirm: 'dot', refine: 'solid', fine: 'solid', patch: 'dash', repeat: 'dashdot', other: 'dot' };
const RAMP = [[0, '#cde2fb'], [0.35, '#6da7ec'], [0.7, '#2a78d6'], [1, '#0d366b']];
const PALETTE = ['#2a78d6', '#eb6834', '#1baf7a'];
const MODES = [['metric', 'AutoFind metric'], ['det1', 'Raw det1'], ['det2', 'Raw det2'], ['ratio', 'Line-normalized ratio']];
// 'live' = autoFindLivePlot's log10(max(v,1)); it blanks everything below 1, i.e. the background of the dimensionless metrics.
const SCALES = [['linear', 'Linear scale'], ['log', 'log10 (v ≤ 0 blank)'], ['live', 'log10 max(v, 1), as live']];
const SCALE_LABEL = { live: 'log10 max(value, 1)', log: 'log10 value', linear: 'value (linear)' };
// Colour-bar and axis title in the scan's own quantity and unit, e.g. "det1 (counts/s)"; the full label is in the note.
const quantity = (m) => { const [, name, unit] = /^(?:AutoFind |Raw )?(.+?) \(([^;)]+)/.exec(m?.metric_label || '') || []; return name ? { name, unit } : { name: 'value', unit: '' }; };
const scaleTitle = (m, br = '<br>') => { const { name, unit } = quantity(m); return `${ST.scale === 'linear' ? name : ST.scale === 'log' ? `log10 ${name}` : `log10 max(${name}, 1)`}${unit ? `${br}(${unit})` : ''}`; };
const ST = { root: '', runs: [], source: '', run: null, view: 'map', mode: 'metric', scale: 'linear', contours: false, selected: [], busy: '', errors: [],
  pursuit: null, pursuitData: [], refine: '', fine: '', ztag: '', exportDir: '', exportResult: null, progress: '', epoch: 0, compare: [], colors: new Map() };
const cache = new Map();
const plots = new Map();
const note = (text) => h('div', { class: 'note', style: 'margin:6px 0;white-space:pre-line;overflow-wrap:anywhere' }, text);
const button = (text, fn, disabled = false) => h('button', { class: 'btn sm', disabled, onclick: () => action(text, fn) }, text);
const textInput = (value, onChange, placeholder) => h('input', { class: 'field', value, placeholder, style: 'min-width:0;flex:1 1 30px', onchange: (e) => onChange(e.target.value) });
const table = (heads, rows) => h('div', { class: 'af-tbl' }, h('table', { class: 'tbl bigtbl' },
  h('thead', {}, h('tr', {}, heads.map((v) => h('th', {}, v)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((v) => h('td', {}, v)))))));
const numArray = (v) => Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];
const timeScale = (seconds) => seconds >= 7200 ? [3600, 'h'] : seconds >= 120 ? [60, 'min'] : [1, 's'];
const runLength = (s) => { if (!Number.isFinite(s)) return 'length unknown'; const [k, u] = timeScale(s); return `${fmt(s / k, 3)} ${u}`; };
const logValues = (m) => m.values.map((row) => row.map((v) => v === null || !Number.isFinite(v) ? null
  : ST.scale === 'linear' ? v : ST.scale === 'log' ? (v > 0 ? Math.log10(v) : null) : Math.log10(Math.max(v, 1))));
const scans = () => ST.run?.scans || [];
const key = (source, mode) => JSON.stringify([source, mode]);
const mapsOf = (source) => cache.get(key(source, ST.mode))?.maps || [];

// Navigation (views, runs, metric) pre-empts a running load: the loaders check ST.epoch and stop, so clicks made
// while 60+ rasters stream in are not silently dropped. Only export waits for an idle workspace.
let busyToken = 0, runRequest = 0, discoveryRequest = 0;
async function action(label, fn, { preempt = true } = {}) {
  if (ST.busy && !preempt) { toast(`Wait: ${ST.busy} is still running.`); return; }
  const token = ++busyToken;
  ST.busy = label; emit();
  try { await fn(); } catch (e) { toast(e.message, 'err'); } finally { if (token === busyToken) { ST.busy = ''; emit(); } }
}
function trimCache() {
  let count = [...cache.values()].reduce((n, v) => n + v.maps.length, 0);
  for (const [k, v] of cache) {
    if (cache.size <= 6 && count <= 160) break;
    if (k === key(ST.source, ST.mode)) continue;
    count -= v.maps.length; cache.delete(k);
  }
}
async function discover() {
  if (!ST.root.trim()) { toast('Enter a run folder or a parent folder.'); return; }
  ST.epoch++; runRequest++;
  const request = ++discoveryRequest;
  const d = await call('autofind_discover', { path: ST.root });
  if (request !== discoveryRequest) return;
  ST.root = d.root; ST.runs = d.runs; ST.errors = d.errors.map((e) => JSON.stringify(e));
  ST.selected = ST.selected.filter((p) => ST.runs.some((r) => r.source === p));
  if (!d.runs.length) { ST.run = null; ST.source = ''; }
  ST.progress = `Indexed ${d.runs.length} runs in ${fmt(d.load_seconds)} s; rasters load only when needed.`;
  if (d.runs.length && !d.runs.some((r) => r.source === ST.source)) await chooseRun(mainRun(d.runs).source);
}
// Open on the newest run that found something, else the one that scanned most; the newest log is often a start that was stopped at once.
export const mainRun = (runs) => runs.find((r) => r.definitive) || runs.find((r) => r.particles) || runs.reduce((a, b) => (b.scans > a.scans ? b : a));
const startedText = (r) => (Number.isFinite(r.started_at) ? `${fmtDate(r.started_at)} ${fmtTime(r.started_at)}` : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// What the run was asked for, what it found and why it ended, from its log.
export function outcome(r) {
  const s = r.summary, wanted = r.params?.nParticles, sure = s.definitive;
  const found = !s.particles ? 'Found no particle' : sure === s.particles ? `Found ${plural(sure, 'particle')}` : `Found ${plural(s.particles, 'particle')}, ${sure || 'none'} definitive`;
  return [`${found}${Number.isFinite(wanted) ? ` (${wanted} wanted)` : ''}`, `${plural(s.pursued, 'candidate')} pursued in ${plural(s.tiles, 'tile')}`, `ended: ${s.stop_reason}`,
    [startedText(r), runLength(r.duration_s)].filter(Boolean).join(', ')].join(' · ');
}
// Re-index the folder (new runs, scan counts, durations of a run still being written), then reload the open run.
async function refresh() {
  cache.clear(); scanCache.clear();
  const keep = ST.source;
  if (ST.root.trim()) await discover();
  if (keep && ST.runs.some((r) => r.source === keep)) await chooseRun(keep);
}
async function browseRoot() {
  const p = await call('dialog', { kind: 'open_folder', title: 'Choose AutoFind run or parent', directory: ST.root || S.library.folder || '' });
  if (p) { ST.root = p; await discover(); }
}
// Open on the candidate that became a particle; the first one pursued is usually a rejection.
const firstPursuit = (r) => (r.pursuits.find((g) => g.particle?.definitive) || r.pursuits.find((g) => g.particle) || r.pursuits[0]).id;
async function chooseRun(source) {
  ST.epoch++;
  const request = ++runRequest;
  const r = await call('autofind_run', { source });
  if (request !== runRequest) return;
  // A view/metric switch cancels raster work, not the selected run itself.
  ST.source = source; ST.run = r; ST.pursuit = null; ST.pursuitData = [];
  emit();
  if (ST.view === 'pursuit' && r.pursuits.length) await choosePursuit(firstPursuit(r));
  else if (ST.view === 'particles') await showParticles();
  else if (ST.view === 'map') await loadMaps(source, ST.epoch);
}
async function loadMaps(source, epoch = ST.epoch) {
  const mode = ST.mode, k = key(source, mode);
  let entry = cache.get(k);
  if (!entry) { entry = { maps: [], offset: 0, total: Infinity, errors: [] }; cache.set(k, entry); }
  while (entry.offset < entry.total && epoch === ST.epoch) {
    const offset = entry.offset;
    const d = await call('autofind_maps', { source, mode, offset, limit: 12 });
    if (epoch !== ST.epoch || cache.get(k) !== entry) return;
    if (entry.offset !== offset) continue; // Another loader already appended this batch.
    entry.maps.push(...d.maps); entry.offset = d.next_offset; entry.total = d.total;
    entry.errors.push(...d.errors); trimCache();
    const shown = entry.maps.filter((m) => m.values).length;
    ST.progress = entry.offset < entry.total ? `Loading coarse maps: ${entry.offset} of ${entry.total}` : shown < entry.total ? `${shown} of ${plural(entry.total, 'coarse map')} can be shown` : `${plural(shown, 'coarse map')} loaded`; emit();
    // Yield so progressive rendering/input is not blocked by a long run.
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}
async function changeMode(mode) {
  ST.mode = mode; const epoch = ++ST.epoch;
  ST.pursuitData = []; emit();
  if (ST.view === 'pursuit' && ST.pursuit) await choosePursuit(ST.pursuit.id);
  else if (ST.view === 'compare') await buildCompare(epoch);
  else if (ST.view === 'particles' && ST.run) await showParticles(epoch);
  else if (ST.run) await loadMaps(ST.source, epoch);
}
async function changeView(view) {
  ST.view = view; const epoch = ++ST.epoch; emit();
  if (view === 'map' && ST.run) await loadMaps(ST.source, epoch);
  if (view === 'compare') await buildCompare(epoch);
  if (view === 'pursuit' && ST.run?.pursuits.length && !ST.pursuit) await choosePursuit(firstPursuit(ST.run));
  if (view === 'particles' && ST.run) await showParticles();
}
// Particle cards: each card needs its best x/y scan and its last z search; one scan at a time so cards fill in progressively.
const scanCache = new Map();
const scanKey = (source, mode, id) => JSON.stringify([source, mode, id]);
const zMode = (s) => (s.type === 'z' && ST.mode === 'ratio' ? 'metric' : ST.mode);
async function showParticles(epoch = ST.epoch) {
  const source = ST.source;
  for (const r of particleRows(ST.run)) {
    for (const s of [r.best, ...r.z].filter(Boolean)) {
      const k = scanKey(source, zMode(s), s.id);
      if (scanCache.has(k)) continue;
      let d;
      try { d = await call('autofind_scan', { source, scan_id: s.id, mode: zMode(s) }); } catch (e) { d = { scan: s, unavailable: e.message }; }
      if (epoch !== ST.epoch || source !== ST.source) return;
      scanCache.set(k, d);
      if (scanCache.size > 300) scanCache.delete(scanCache.keys().next().value);
      emit();
    }
  }
}
async function exploreParticle(id) {
  ST.view = 'pursuit'; ST.epoch++; emit();
  await choosePursuit(id);
}
async function openScan(source, id) {
  const r = source === ST.source ? ST.run : ST.compare.find((r) => r.source === source);
  const scan = r?.scans.find((s) => s.id === String(id));
  if (!scan?.path || scan.evidence_unavailable) { toast('Missing/overwritten scan evidence; no substitute is opened.'); return; }
  await openFile(scan.path, { primary: true });
}
async function choosePursuit(id) {
  const epoch = ++ST.epoch, source = ST.source;
  const p = await call('autofind_pursuit', { source, pursuit_id: id });
  const data = [];
  for (const s of p.scans) {
    if (epoch !== ST.epoch) return;
    try { data.push(await call('autofind_scan', { source, scan_id: s.id, mode: s.type === 'z' && ST.mode === 'ratio' ? 'metric' : ST.mode })); }
    catch (e) { data.push({ scan: s, unavailable: e.message }); }
  }
  if (epoch !== ST.epoch) return;
  ST.pursuit = p; ST.pursuitData = data;
  ST.refine = data.filter((m) => m.scan.kind === 'refine').at(-1)?.scan.id || '';
  ST.fine = data.filter((m) => ['fine', 'repeat'].includes(m.scan.kind)).at(-1)?.scan.id || '';
  ST.ztag = zTags()[0] || ''; emit();
}
async function buildCompare(epoch = ++ST.epoch) {
  if (!ST.selected.length) { ST.compare = []; return; }
  const d = await call('autofind_compare', { sources: ST.selected });
  if (epoch !== ST.epoch) return;
  ST.compare = d.runs;
  const visible = ST.compare.slice(0, 3).map((r) => r.source);
  for (const source of ST.colors.keys()) if (!visible.includes(source)) ST.colors.delete(source);
  for (const source of visible) if (!ST.colors.has(source)) ST.colors.set(source, [0, 1, 2].find((i) => ![...ST.colors.values()].includes(i)));
  for (const r of ST.compare.slice(0, 3)) { await loadMaps(r.source, epoch); if (epoch !== ST.epoch) return; }
}
async function exportSet() {
  const sources = ST.view === 'compare' ? ST.selected : [ST.source];
  if (!sources.length || !ST.exportDir) { toast('Choose run(s) and an export directory outside the acquisition folder.'); return; }
  ST.exportResult = await call('autofind_export', { sources, directory: ST.exportDir, mode: ST.mode, contours: ST.contours, scale: ST.scale }, { label: 'Writing white 300-DPI figures' });
  toast(`Exported ${ST.exportResult.pngs.length} PNGs; ${ST.exportResult.errors.length} errors. See export.json for provenance.`);
}

export const canExportAutoFind = () => !!ST.source && !ST.busy;
export const exportAutoFind = () => action('Export figure set', async () => {
  if (!ST.exportDir) {
    const dir = await call('dialog', { kind: 'open_folder', title: 'Choose figure export directory', directory: '' });
    if (!dir) return;
    ST.exportDir = dir;
  }
  await exportSet();
}, { preempt: false });

function layout(title, extra = {}) {
  return { paper_bgcolor: 'white', plot_bgcolor: 'white', font: { family: 'Arial, sans-serif', size: 11, color: '#111111' },
    title: { text: title, font: { size: 13 } }, margin: { l: 72, r: 30, b: 65, t: 55 }, hovermode: 'closest',
    xaxis: { title: { text: 'x (µm)' }, showgrid: false, zeroline: false, exponentformat: 'none', tickformat: '.6~g', constrain: 'domain' },
    yaxis: { title: { text: 'y (µm)' }, showgrid: false, zeroline: false, scaleanchor: 'x', scaleratio: 1, constrain: 'domain', tickformat: '.6~g' },
    legend: { orientation: 'h', y: -0.18, font: { size: 10 } }, ...extra };
}
function plot(name, data, lay, height = 520) {
  let el = plots.get(name);
  if (!el) { el = h('div', { style: `width:100%;height:${height}px;min-width:0;background:white`, 'aria-label': name, 'data-autofind-plot': name }); plots.set(name, el); }
  el.style.height = `${height}px`;
  const version = el._autofindVersion = (el._autofindVersion || 0) + 1;
  requestAnimationFrame(() => {
    const draw = async () => {
      if (!el.isConnected || S.view !== 'autofind' || version !== el._autofindVersion) return;
      el._autofindRendering = true;
      try {
        await Plotly.react(el, data, lay, { responsive: true, displaylogo: false, toImageButtonOptions: { format: 'png', scale: 3 } });
        el.removeAllListeners('plotly_click');
        el.on('plotly_click', (e) => {
          const p = e.points?.[0];
          if (p?.data?.meta?.scanId !== undefined) action('Open scan', () => openScan(p.data.meta.source, p.data.meta.scanId));
          else if (p?.data?.type === 'bar' && p?.customdata?.[2] !== undefined) action('Open scan', () => openScan(ST.source, p.customdata[2]));
        });
      } catch (e) { toast(`AutoFind plot: ${e.message}`, 'err'); console.error(e); }
      finally { el._autofindRendering = false; }
    };
    el._autofindPending = (el._autofindPending || Promise.resolve()).then(draw);
  });
  return el;
}
function heatmap(m, source, opts = {}) {
  return { type: 'heatmap', x: m.x, y: m.y, z: logValues(m), zsmooth: false, hoverongaps: false,
    coloraxis: 'coloraxis', meta: { source, scanId: m.scan.id, mode: m.mode }, name: m.scan.label,
    hovertemplate: `${m.scan.label}<br>${m.axes[0]} %{x:.6g} µm<br>${m.axes[1]} %{y:.6g} µm<br>${SCALE_LABEL[ST.scale]} %{z:.4g}<br>Scan completion ${fmt(m.scan.t)} s<extra></extra>`, ...opts };
}
// Share of the planned coarse grid that holds data (null when the rasters use different steps).
function coverage(maps) {
  const planned = new Set(), measured = new Set();
  let step = null;
  for (const m of maps) {
    if (m.x.length < 2 || m.y.length < 2) return null;
    const s = Math.abs(m.x.at(-1) - m.x[0]) / (m.x.length - 1);
    if (step !== null && Math.abs(s - step) > 0.01 * step) return null;
    step ??= s;
    m.values.forEach((row, i) => row.forEach((v, j) => {
      const cell = `${Math.round(m.x[j] / step)},${Math.round(m.y[i] / step)}`;
      planned.add(cell); if (v !== null && Number.isFinite(v)) measured.add(cell);
    }));
  }
  return planned.size ? measured.size / planned.size : null;
}
function range(maps) {
  const v = maps.flatMap((m) => m.values ? logValues(m).flat().filter((x) => x !== null) : []).sort((a, b) => a - b);
  const lo = v.length ? v[Math.max(0, Math.round(0.02 * v.length) - 1)] : 0;
  const hi = v.length ? v[Math.min(v.length - 1, Math.max(1, Math.round(0.998 * v.length) - 1))] + 1e-6 : 1;
  return { cmin: lo, cmax: Math.max(hi, lo + 1e-6), colorscale: RAMP };
}
function contourTraces(m, run, showlegend = true) {
  if (!ST.contours || ST.mode !== 'ratio') return [];
  return ['weakRatio', 'strongRatio'].flatMap((k) => {
    const v = run.params[k];
    if (typeof v !== 'number' || m.x.length < 2 || m.y.length < 2) return [];
    return [{ type: 'contour', x: m.x, y: m.y, z: m.values, contours: { start: v, end: v, size: 1, coloring: 'none', showlabels: true },
      showscale: false, line: { color: '#111111', width: k === 'strongRatio' ? 2 : 1 }, hoverinfo: 'skip', name: `${k} ${v}x`, legendgroup: k, showlegend }];
  });
}
function footprints(run) {
  const present = new Set();
  return run.scans.filter((s) => s.xLim && s.yLim).map((s) => {
    const [x0, x1] = finiteExtent(s.xLim), [y0, y1] = finiteExtent(s.yLim);
    const showlegend = !present.has(s.kind); present.add(s.kind);
    return { type: 'scatter', mode: 'lines', x: [x0, x1, x1, x0, x0], y: [y0, y0, y1, y1, y0],
      line: { color: COLORS[s.kind], width: 1, dash: DASH[s.kind] || 'dot' }, name: s.kind === 'coarse' ? 'Coarse scan (planned area)' : `${s.kind[0].toUpperCase()}${s.kind.slice(1)} scan`, showlegend,
      meta: { source: run.source, scanId: s.id }, hovertemplate: `${s.label}<br>${s.kind}<br>Completion ${fmt(s.t)} s<br>Click: Analyze<extra></extra>` };
  });
}
function markerTraces(run, maps) {
  const out = [], candidates = maps.flatMap((m) => m.candidates || []);
  if (candidates.length) out.push({ type: 'scatter', mode: 'markers', x: candidates.map((c) => c.pos1), y: candidates.map((c) => c.pos2),
    marker: { symbol: 'circle-open', size: 9, color: PALETTE[0], line: { width: 1.5 } }, name: 'Candidate (recomputed)',
    text: candidates.map((c) => `Ratio ${fmt(c.ratio)}x; ${c.provenance}`), hovertemplate: '%{text}<br>Position %{x:.6g}, %{y:.6g} µm<extra></extra>' });
  const ended = run.pursuits.filter((p) => !p.particle && p.verdict !== 'unavailable' && p.center);
  for (const [name, color, symbol, list] of [['Count rate outside range', '#c2570c', 'x-thin', ended.filter((p) => p.verdict.startsWith('count rate'))],
    ['Rejected', '#d03b3b', 'x', ended.filter((p) => !p.verdict.startsWith('count rate'))]]) {
    if (list.length) out.push({ type: 'scatter', mode: 'markers', x: list.map((p) => p.center[0]), y: list.map((p) => p.center[1]),
      marker: { symbol, size: 10, color, line: { color, width: symbol === 'x' ? 0 : 2.5 } }, name, text: list.map((p) => `${p.id}: ${p.reason}`), hovertemplate: '%{text}<extra></extra>' });
  }
  for (const definitive of [false, true]) {
    const p = run.particles.filter((p) => Boolean(p.definitive) === definitive);
    if (p.length) out.push({ type: 'scatter', mode: 'markers', x: p.map((p) => p.position[0]), y: p.map((p) => p.position[1]),
      marker: { symbol: definitive ? 'star' : 'diamond', size: definitive ? 14 : 10, color: definitive ? '#0ca30c' : '#fab219', line: { color: 'white', width: 2 } },
      name: definitive ? 'Definitive particle (logged)' : 'Not definitive (logged)', text: p.map((p) => `Logged ratio ${fmt(p.ratio)}x; z ${fmt(p.position[2])} µm`), hovertemplate: '%{text}<extra></extra>' });
  }
  for (const [field, name, symbol] of [['start', 'Start', 'square-open'], ['final_position', 'Final', 'cross-thin']]) {
    const p = run[field];
    const label = field === 'final_position' && run.final_position_source !== 'L.finalPosition' ? 'Last saved stage (final not logged)' : name;
    if (p?.length >= 2 && p.slice(0, 2).every((v) => typeof v === 'number' && Number.isFinite(v))) out.push({ type: 'scatter', mode: 'markers', x: [p[0]], y: [p[1]],
      marker: field === 'start' ? { symbol, size: 19, color: '#111111', line: { width: 2 } } : { symbol, size: 26, color: '#111111', line: { color: '#111111', width: 1.5 } }, name: label, hovertemplate: `${label}<br>%{x:.6g}, %{y:.6g} µm<extra></extra>` });
  }
  return out;
}
function mapView() {
  const run = ST.run, maps = mapsOf(ST.source), good = maps.filter((m) => m.values);
  const visits = run.visits;
  const path = { type: 'scatter', mode: 'lines+markers', x: visits.map((v) => v.x), y: visits.map((v) => v.y), marker: { size: 6, color: '#52514e' }, line: { width: 1, color: '#52514e' }, name: 'Coarse visit order', text: visits.map((v, i) => `Visit ${i + 1}; tile ${v.tile ?? 'unknown'}; ${fmt(v.t)} s`), hovertemplate: '%{text}<extra></extra>' };
  const coloraxis = { ...range(good), colorbar: { title: { text: scaleTitle(good[0]) }, thickness: 15 } };
  const share = coverage(good), full = cache.get(key(ST.source, ST.mode)), done = full && full.offset >= full.total;
  return h('div', {}, note(good[0] ? `${good[0].metric_label}${done && share !== null && share < 0.995 ? ` · ${fmt(100 * share, 3)} % of the planned area was measured; blank parts inside the grey outlines were not scanned.` : ''}` : 'No coarse map can be shown: its file is missing or was overwritten by a later run. The outlines come from the log.'),
    plot('stitched search map', [...good.flatMap((m, i) => [heatmap(m, run.source), ...contourTraces(m, run, i === 0)]), ...footprints(run), path, ...markerTraces(run, maps)],
      layout(`${run.run_id}: search map`, { coloraxis, uirevision: `${ST.source}:${ST.mode}`, xaxis: { ...layout('').xaxis, title: { text: `${good[0]?.axes[0] || 'x'} (µm)` } }, yaxis: { ...layout('').yaxis, title: { text: `${good[0]?.axes[1] || 'y'} (µm)` } } }), 640),
    note('Pixels as measured, x and y to the same scale. The grey line is the order the tiles were visited in. Crosses mark the centre of a candidate’s last x/y scan, not a fitted position; hover for the reason in the log. “Definitive” is what the search decided at the time.'),
    ...[...new Set(good.flatMap((m) => m.notes))].map(note),
    ...cache.get(key(ST.source, ST.mode))?.errors.map((e) => note(`Raster error ${e.scan_id}: ${e.error}`)) || [], scanTable(run));
}
function scanTable(run, list = run.scans) {
  return h('details', { open: true }, h('summary', {}, `Scans (${list.length}): click one to open it in Analyze`), table(['Scan', 'Step', 'Finished (s)', 'Took (s)', 'File'], list.map((s) => [
    button(s.label || s.file_name, () => openScan(run.source, s.id), !s.path || s.evidence_unavailable), s.kind, fmt(s.t), fmt(s.duration_s),
    s.evidence_unavailable ? 'overwritten by a later run' : !s.path ? 'file missing' : s.logged ? 'in the log' : 'not in the log; found in the folder',
  ])));
}
function timelineView() {
  const r = ST.run, [scale, unit] = timeScale(r.duration_s);
  const kinds = Object.keys(COLORS).filter((k) => r.scans.some((s) => s.kind === k));
  const bands = kinds.map((kind) => {
    const ss = r.scans.filter((s) => s.kind === kind);
    return { type: 'bar', orientation: 'h', y: ss.map(() => kind), x: ss.map((s) => s.duration_s / scale), base: ss.map((s) => s.start_t / scale), width: 0.6,
      marker: { color: COLORS[kind], line: { width: 0 } }, name: kind, showlegend: false,
      customdata: ss.map((s) => [s.label, s.duration_source, s.id]),
      hovertemplate: '%{customdata[0]}<br>%{x:.5g} ' + unit + '<br>%{customdata[1]}<br>Click scan to Analyze<extra></extra>' };
  });
  const short = r.scans.filter((s) => s.duration_s < r.duration_s / 1000);
  const ticks = short.map((s) => ({ type: 'scatter', mode: 'markers', x: [s.end_t / scale], y: [s.kind], marker: { symbol: 'line-ns', size: 8, color: COLORS[s.kind], line: { width: 1 } },
    name: 'Short scan completion tick', showlegend: false, meta: { source: r.source, scanId: s.id }, hovertemplate: `${s.label}<br>Completion ${fmt(s.end_t)} s<br>Interval ${fmt(s.duration_s)} s<extra></extra>` }));
  const events = { type: 'scatter', mode: 'markers', x: r.events.map((e) => e.t / scale), y: r.events.map(() => 'events'), marker: { symbol: 'diamond', size: 8, color: '#111111' }, name: 'Events', text: r.events.map((e) => `${e.type}: ${e.message}`), hovertemplate: '%{text}<br>%{x:.5g} ' + unit + '<extra></extra>' };
  // Each bar point has its own scan ID (unlike whole-raster traces).
  const el = plot('search timeline', [...bands, ...ticks, events], layout(`${r.run_id}: what the search did when`, { barmode: 'overlay', xaxis: { title: { text: `Elapsed time (${unit})` }, range: [0, 1.012 * Math.max(1, r.duration_s / scale)], showgrid: true, gridcolor: '#e1e0d9' }, yaxis: { type: 'category', categoryorder: 'array', categoryarray: [...kinds, 'events'], automargin: true } }), 420);
  const active = Object.entries(r.activity_seconds).filter(([k, v]) => v > 0);
  return h('div', {}, el, note(`${r.scans.some((s) => s.duration_source !== 'L.diag.seconds') ? 'The log gives when each scan finished. Scans without a recorded duration are drawn from the end of the scan before, so their bars include moving and deciding. ' : 'Bars are the recorded duration of each scan. '}“Unassigned” is time that belongs to no scan. Scans too short to see are drawn as ticks. Click a bar to open the scan.`),
    plot('time by activity', [{ type: 'bar', x: active.map(([k]) => k), y: active.map(([k, v]) => v / scale), marker: { color: active.map(([k]) => COLORS[k] || '#b9b7ae') }, text: active.map(([k, v]) => `${fmt(v / scale, 3)} ${unit}`), textposition: 'outside', cliponaxis: false, hovertemplate: '%{x}: %{y:.5g} ' + unit + '<extra></extra>' }],
      layout('Time spent on each step', { xaxis: { title: { text: 'Step' } }, yaxis: { title: { text: `Time (${unit})` }, gridcolor: '#e1e0d9' } }), 280),
    table(['Elapsed (s)', 'Decision / event', 'Message'], r.events.map((e) => [fmt(e.t), e.type, e.message])), scanTable(r));
}
function zTags() { return [...new Set(ST.pursuitData.filter((m) => m.scan.type === 'z').map((m) => m.scan.label.split('_Z')[1]?.split('_')[0] || m.scan.label))]; }
function zLabel(m) { return m.scan.label.split('_Z')[1]?.split('_')[0] || m.scan.label; }
function xyPanel(kind, id, assign) {
  const options = ST.pursuitData.filter((m) => kind === 'refine' ? m.scan.kind === 'refine' : ['fine', 'repeat', 'confirm', 'patch'].includes(m.scan.kind));
  const m = options.find((m) => m.scan.id === id) || options.at(-1);
  if (!options.length) return h('div', { style: 'flex:0 1 200px' }, note(`No ${kind} scan`));
  return h('div', { style: 'flex:1;min-width:300px' }, select(options.map((m) => [m.scan.id, m.scan.label]), m?.scan.id || '', (v) => { assign(v); emit(); }),
    !m?.values ? note(m?.unavailable || `No ${kind} scan`) : plot(`${kind} pursuit map`, [heatmap(m, ST.source), ...contourTraces(m, ST.run), ...loggedRing(ST.pursuit?.particle?.position)],
      layout(`${m.scan.label}`, { coloraxis: { ...range([m]), colorbar: { title: { text: scaleTitle(m) }, thickness: 10 } }, showlegend: false, xaxis: { ...layout('').xaxis, nticks: 5, title: { text: `${m.axes[0]} (µm)` } }, yaxis: { ...layout('').yaxis, title: { text: `${m.axes[1]} (µm)` } } }), 350),
    note(m?.metric_label || ''), m?.scan ? button('Open scan in Analyze', () => openScan(ST.source, m.scan.id), !m.scan.path || m.scan.evidence_unavailable) : null);
}
// The position AutoFind logged for a particle, on an x/y map.
const loggedRing = (pos) => pos?.length >= 2 ? [{ type: 'scatter', mode: 'markers', x: [pos[0]], y: [pos[1]], marker: { symbol: 'circle-open', size: 16, color: '#d03b3b', line: { width: 2 } }, hovertemplate: 'Logged position<br>%{x:.4f}, %{y:.4f} µm<extra></extra>' }] : [];
function zPanel(height = 350) {
  if (!zTags().length) return h('div', { style: 'flex:0 1 200px' }, note('No z scan was recorded for this candidate (the pursuit ended before a z search).'));
  const z = ST.pursuitData.filter((m) => m.scan.type === 'z' && zLabel(m) === ST.ztag && m.values);
  const zseries = z.map((m) => ({ type: 'scatter', mode: 'lines+markers', x: m.z, y: m.values, name: m.scan.label, meta: { source: ST.source, scanId: m.scan.id }, marker: { size: 7, symbol: m.scan.label.includes('_rev') ? 'square' : 'circle' },
    line: { width: 2, dash: m.scan.label.includes('_rev') ? 'dash' : m.scan.label.includes('fine') ? 'dot' : 'solid', color: m.scan.label.includes('_rev') ? PALETTE[1] : PALETTE[0] }, hovertemplate: `${m.scan.label}<br>z %{x:.6g} µm<br>%{y:.6g}<extra></extra>` }));
  const at = ST.pursuit?.particle?.position?.[2];
  const zMark = Number.isFinite(at) ? [{ type: 'line', x0: at, x1: at, yref: 'paper', y0: 0, y1: 1, line: { color: '#d03b3b', width: 1, dash: 'dot' } }] : [];
  return h('div', { style: 'flex:1;min-width:300px' }, select(zTags().map((t) => [t, `Z search ${t}: all passes`]), ST.ztag, (v) => { ST.ztag = v; emit(); }),
    zseries.length ? plot('pursuit z passes', zseries, layout(z.length > 1 ? 'z passes (no sign flip)' : z[0].scan.label, { xaxis: { title: { text: 'z (µm); lower z = stage higher' }, exponentformat: 'none', tickformat: '.6~g', hoverformat: '.7g' }, yaxis: { title: { text: `${quantity(z[0]).name} (${quantity(z[0]).unit})` }, gridcolor: '#e1e0d9' }, hovermode: 'x unified', showlegend: z.length > 1, margin: { l: 62, r: 15, b: z.length > 1 ? 105 : 65, t: 55 }, legend: { orientation: 'h', y: -0.38, font: { size: 9 } }, shapes: zMark }), height) : note('This z search has no readable scans.'), zseries.length ? note(z[0]?.metric_label || '') : null);
}
// Particles: every logged particle with its exact stage position, a MATLAB move command, and its plots on one screen.
const um4 = (v) => typeof v === 'number' && Number.isFinite(v) ? v.toFixed(4) : 'NaN';
const samePos = (a, b) => a?.length >= 3 && b?.length >= 3 && a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) < 1e-9);
// best = last fine/repeat x/y scan (what the definitive call used), else last refine/confirm/patch; z = every pass of the last z search.
function particleRows(run) {
  return (run?.particles || []).map((p, i) => {
    const pursuit = run.pursuits.find((g) => samePos(g.particle?.position, p.position));
    const seq = pursuit ? run.scans.filter((s) => pursuit.scan_ids.includes(s.id) && !s.evidence_unavailable) : [];
    const xy = (kinds) => seq.filter((s) => s.type !== 'z' && kinds.includes(s.kind)).at(-1);
    const zs = seq.filter((s) => s.type === 'z'), tag = (s) => s.label.split('_Z')[1]?.split('_')[0] || s.label;
    const last = zs.at(-1);
    return { i, p, pursuit, best: xy(['fine', 'repeat']) || xy(['refine']) || xy(['confirm', 'patch']), z: last ? zs.filter((s) => tag(s) === tag(last)) : [] };
  });
}
// Same order as autoFindStageAcq moveTo: z first if the target z is higher than now, then x, y, then z.
// Unlike moveTo there is no zLimits guard, so the panel says to check z before running it.
function moveCommand(pos) {
  const [x, y, z] = pos.slice(0, 3).map(um4);
  return `t = [${x} ${y} ${z}]; zi = strcmpi(ex.PIstage.axisSum(:,1),'z'); if t(3) >= ex.PIstage.axisSum{zi,2}, ex.PIstage = absoluteMove(ex.PIstage,'z',t(3)); end; `
    + `ex.PIstage = absoluteMove(ex.PIstage,'x',t(1)); ex.PIstage = absoluteMove(ex.PIstage,'y',t(2)); ex.PIstage = absoluteMove(ex.PIstage,'z',t(3));`;
}
const compact = (extra) => layout('', { margin: { l: 46, r: 8, b: 36, t: 8 }, showlegend: false, font: { family: 'Arial, sans-serif', size: 10, color: '#111111' }, ...extra });
// Why a particle did not count toward the number wanted; an empty reason is saved as an empty array.
const countWhy = (p) => (typeof p.countWhy === 'string' ? p.countWhy.replace(/p\.peakCounts/, 'the wanted range') : '');
function particleCard(r) {
  const p = r.p, pos = p.position, src = ST.source;
  const best = r.best && scanCache.get(scanKey(src, ST.mode, r.best.id));
  const zs = r.z.map((s) => scanCache.get(scanKey(src, zMode(s), s.id))).filter((m) => m?.values);
  const peak = best?.values ? Math.max(...best.values.flat().filter((v) => v !== null && Number.isFinite(v))) : null;
  const xyPlot = !r.best ? note('No x/y scan linked to this particle.') : !best ? note('Loading…') : !best.values ? note(best.unavailable || 'Scan unavailable')
    : plot(`particle ${r.i} xy`, [heatmap(best, src), ...loggedRing(pos)], compact({ coloraxis: { ...range([best]), colorbar: { thickness: 8, len: 0.9, tickfont: { size: 9 } } },
      xaxis: { ...layout('').xaxis, title: { text: 'x (µm)', standoff: 2 } }, yaxis: { ...layout('').yaxis, title: { text: 'y (µm)', standoff: 2 } }, uirevision: `${src}:${r.i}:xy` }), 230);
  const zPlot = !r.z.length ? note('No z search recorded.') : !zs.length ? note('Loading…')
    : plot(`particle ${r.i} z`, [...zs.map((m) => ({ type: 'scatter', mode: 'lines+markers', x: m.z, y: m.values, name: m.scan.label, marker: { size: 4 },
      line: { width: 1.5, dash: m.scan.label.includes('_rev') ? 'dash' : 'solid', color: m.scan.label.includes('_rev') ? PALETTE[1] : PALETTE[0] }, hovertemplate: `${m.scan.label}<br>z %{x:.4f} µm<br>%{y:.4g}<extra></extra>` })),
      { type: 'scatter', mode: 'lines', x: [pos[2], pos[2]], y: [0, Math.max(...zs.flatMap((m) => m.values.filter(Number.isFinite)))], line: { color: '#d03b3b', width: 1, dash: 'dot' }, hoverinfo: 'skip' }],
      compact({ xaxis: { title: { text: 'z (µm)', standoff: 2 }, exponentformat: 'none', tickformat: '.6~g' }, yaxis: { gridcolor: '#e1e0d9' }, hovermode: 'x unified' }), 230);
  const status = p.definitive ? ['definitive', '#0ca30c'] : ['not definitive', '#b07d00'];
  return h('div', { style: 'border:1px solid var(--line);border-radius:8px;padding:10px;min-width:0' },
    h('div', { class: 'row', style: 'justify-content:space-between;gap:6px' },
      h('span', { style: 'font-weight:600' }, `Particle ${r.i + 1} `, h('span', { class: 'dim', style: 'font-weight:400' }, r.pursuit?.id || 'unlinked')),
      h('span', { style: `font-size:11px;padding:1px 8px;border-radius:4px;border:1px solid ${status[1]};color:${status[1]}` }, status[0])),
    h('div', { style: 'display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px;margin:6px 0;background:white;border-radius:4px' },
      h('div', { style: 'min-width:0' }, xyPlot), h('div', { style: 'min-width:0' }, zPlot)),
    h('div', { style: 'font-family:var(--mono, monospace);font-size:12px;user-select:all' }, `(${pos.slice(0, 3).map(um4).join(', ')}) µm`),
    h('div', { class: 'dim', style: 'font-size:11px;margin-top:2px' }, `peak ${peak === null ? '?' : fmt(peak)} · contrast ${fmt(p.ratio)}x · z FWHM ${fmt(p.zFWHM)} µm${r.best ? ` · ${r.best.label}` : ''}`),
    Number.isFinite(p.counts) || countWhy(p) ? h('div', { class: 'dim', style: 'font-size:11px', title: 'Above background at focus, as the search measured it' }, [Number.isFinite(p.counts) ? `${Math.round(p.counts).toLocaleString('en-US')} counts/s above background` : '', p.counted === undefined ? '' : p.counted ? 'counted' : `not counted: ${countWhy(p) || 'no reason logged'}`].filter(Boolean).join(' · ')) : null,
    h('div', { class: 'row', style: 'gap:5px;margin-top:8px' },
      button('Copy move', () => copyText(moveCommand(pos), `Move command for particle ${r.i + 1} copied`)),
      button('Explore', () => exploreParticle(r.pursuit.id), !r.pursuit),
      button('Analyze', () => openScan(src, r.best.id), !r.best?.path)));
}
function particlesView() {
  const rows = particleRows(ST.run);
  if (!rows.length) return note('This run found no particle. The Map and Candidates views show what was rejected and why.');
  const tsv = [['particle', 'pursuit', 'definitive', 'x_um', 'y_um', 'z_um', 'ratio', 'sigma', 'zFWHM_um', 'counts_per_s'].join('\t'),
    ...rows.map((r) => [r.i + 1, r.pursuit?.id || '', r.p.definitive ? 1 : 0, ...r.p.position.slice(0, 3).map(um4), r.p.ratio, r.p.sigma, r.p.zFWHM, r.p.counts ?? ''].join('\t'))].join('\n');
  const label = rows.map((r) => r.best && scanCache.get(scanKey(ST.source, ST.mode, r.best.id))?.metric_label).find(Boolean);
  return h('div', {},
    h('div', { class: 'row', style: 'gap:8px;margin:4px 0 8px;flex-wrap:wrap' }, h('h3', { style: 'margin:0' }, `${rows.length} particle${rows.length === 1 ? '' : 's'}`),
      button('Copy all coordinates (TSV)', () => copyText(tsv, 'Particle coordinates copied')), h('span', { class: 'dim', style: 'font-size:11px' }, label ? `Plots: ${label}; red ring / dotted line = logged position.` : '')),
    h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(460px,1fr));gap:10px' }, rows.map(particleCard)),
    note('Positions are absolute stage positions (µm) as the search logged them. Copy move gives a MATLAB command that needs ex in the workspace; it does not check the z limits, so check z first. Explore opens all scans of that candidate.'));
}
function pursuitView() {
  const p = ST.pursuit;
  const list = ST.run.pursuits, at = list.findIndex((g) => g.id === p?.id);
  const where = (g) => g.center ? ` · (${g.center.map((v) => v.toFixed(2)).join(', ')}) µm` : '';
  const go = (id) => action('Loading candidate', () => choosePursuit(id));
  const step = (d, text, title) => h('button', { class: 'btn sm', title, 'aria-label': title, disabled: at < 0 || !list[at + d], onclick: () => go(list[at + d].id) }, text);
  const chooser = h('div', { class: 'row', style: 'gap:6px' }, step(-1, '‹', 'Previous candidate'),
    select(list.map((g) => [g.id, `${g.id}: ${g.verdict}${where(g)}`]), p?.id || '', go, { style: 'max-width:560px', 'aria-label': 'Candidate' }),
    step(1, '›', 'Next candidate'), h('span', { class: 'dim', style: 'font-size:11px' }, at >= 0 ? `${at + 1} of ${list.length}` : ''));
  if (!p) return h('div', {}, chooser, note('No pursued candidate available. Recomputed coarse candidates are shown on the map.'));
  return h('div', {}, chooser, h('h3', { style: 'margin:10px 0 0' }, `${p.id} — ${p.verdict}`), note(p.reason),
    note(p.bleaching === null ? 'No particle-level bleaching flag saved. Logged z-pass bleaching messages, if present, are shown below; no new bleaching diagnosis is inferred.' : `Particle bleaching flag in log: ${p.bleaching ? 'true' : 'false'}.`),
    h('div', { style: 'display:flex;gap:12px;flex-wrap:wrap' },
      xyPanel('refine', ST.refine, (v) => { ST.refine = v; }), zPanel(), xyPanel('fine / repeat', ST.fine, (v) => { ST.fine = v; })),
    plot('pursuit ratio history', [{ type: 'scatter', mode: 'lines+markers', x: p.ratios.map((r) => r.t), y: p.ratios.map((r) => r.ratio), marker: { color: PALETTE[0], size: 8 }, line: { color: PALETTE[0], width: 2 }, text: p.ratios.map((r) => r.source), hovertemplate: '%{text}<br>%{x:.5g} s<br>ratio %{y:.5g}x<extra></extra>' }],
      layout('Blob contrast versus time (rounded message values if exact history absent)', { xaxis: { title: { text: 'Elapsed time (s)' } }, yaxis: { title: { text: 'Blob contrast (dimensionless)' }, gridcolor: '#e1e0d9' }, hovermode: 'x unified' }), 310),
    (p.bleaching_events || []).length ? plot('logged z-pass bleaching events', [{ type: 'scatter', mode: 'markers', x: p.bleaching_events.map((e) => e.t), y: p.bleaching_events.map(() => 'logged z-pass bleaching'), marker: { color: PALETTE[1], symbol: 'triangle-down', size: 10 }, text: p.bleaching_events.map((e) => e.message), hovertemplate: '%{text}<br>%{x:.5g} s<extra></extra>' }],
      layout('Bleaching evidence: event times only (not blob contrast)', { xaxis: { title: { text: 'Elapsed time (s)' } }, yaxis: { type: 'category', automargin: true } }), 190) : null,
    note(p.ratio_note), table(['Elapsed (s)', 'Blob contrast', 'Source'], p.ratios.map((r) => [fmt(r.t), fmt(r.ratio), r.source])),
    table(['Elapsed (s)', 'Event', 'Verdict / evidence'], p.events.map((e) => [fmt(e.t), e.type, e.message])), scanTable(ST.run, p.scans));
}
// Every setting the search ran with, from its log. Units and meanings for the ones that are not self-explanatory.
const SETTING_NOTES = { nParticles: 'particles wanted', tileSize: 'µm, side of a coarse tile', coarseStep: 'µm between coarse points', fineStep: 'µm', finePatch: 'µm', xyLimits: 'µm, stage range allowed', zRange: 'µm from the start z',
  strongRatio: '× background: pursued at once', strongSigma: 'noise units: pursued at once', weakRatio: '× background: checked again first', weakSigma: 'noise units: checked again first', jumpDistance: 'µm to the next area', tilesPerRegion: 'empty tiles before a jump',
  maxTiles: 'tiles', maxCoarseStep: 'µm', maxTileSize: 'µm', maxParticleSize: 'µm; larger is an area, not a particle', compactSize: 'µm', diffuseRatio: '× background needed by a wider spot', maxRefineHalf: 'µm', minStep: 'µm', spotFWHM: 'µm', zHalfWidth: 'µm', zStep: 'µm', peakCounts: 'counts/s wanted at focus' };
const settingText = (v) => (v === null || v === undefined ? '–' : typeof v === 'object' ? JSON.stringify(v) : String(v));
function settingsBox(run) {
  const rows = Object.entries(run.params || {});
  return rows.length && ST.view !== 'compare' ? h('details', { class: 'af-notes', open: !!ST.settingsOpen, ontoggle: (e) => { ST.settingsOpen = e.target.open; } }, h('summary', { class: 'dim', style: 'cursor:pointer;margin:6px 0' }, `Search settings (${rows.length})`),
    h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:2px 18px;font-size:12px;margin-bottom:8px' }, rows.map(([k, v]) => h('div', { style: 'overflow-wrap:anywhere' }, h('span', { class: 'dim' }, `${k} `), h('span', { class: 'mono' }, settingText(v)), SETTING_NOTES[k] ? h('span', { class: 'dim' }, ` ${SETTING_NOTES[k]}`) : null)))) : null;
}
function logBox(run) {
  if (!run.has_console || ST.view === 'compare') return null;
  if (ST.log?.source !== run.source) ST.log = { source: run.source, open: !!ST.log?.open };
  const st = ST.log;
  if (st.open && !st.data && !st.loading && !st.error) {
    st.loading = true;
    call('autofind_log', { source: run.source }, { quiet: true }).then((r) => { st.data = r; }, (e) => { st.error = e.message; }).finally(() => { st.loading = false; emit(); });
  }
  return h('details', { class: 'af-notes', open: st.open, ontoggle: (e) => { if (e.target.open !== st.open) { st.open = e.target.open; emit(); } } }, h('summary', { class: 'dim', style: 'cursor:pointer;margin:6px 0' }, 'Run log (MATLAB console)'),
    !st.open ? null : st.error ? note(st.error) : !st.data ? note('Reading…') : h('div', { style: 'margin-bottom:8px' }, h('button', { class: 'btn sm', style: 'margin-bottom:6px', onclick: () => copyText(st.data.text, 'Run log copied') }, 'Copy'), h('pre', { class: 'runlog', tabindex: 0 }, st.data.short)));
}
// Settings that are not the same in every run compared: [name, value per run].
export function differingSettings(runs) {
  const names = [...new Set(runs.flatMap((r) => Object.keys(r.params || {})))];
  return names.map((k) => [k, runs.map((r) => settingText(r.params?.[k]))]).filter(([, v]) => new Set(v).size > 1);
}
function compareView() {
  const runs = ST.compare, subset = runs.slice(0, 3), traces = [], axes = {};
  const allMaps = subset.flatMap((r) => mapsOf(r.source)).filter((m) => m.values);
  const xs = allMaps.flatMap((m) => m.x_edges), ys = allMaps.flatMap((m) => m.y_edges);
  for (const r of subset) { xs.push(...r.visits.map((v) => v.x)); ys.push(...r.visits.map((v) => v.y)); }
  const bounds = (v) => v.length ? finiteExtent(v, [0, 1]) : [0, 1];
  subset.forEach((r) => {
    const i = ST.colors.get(r.source) || 0, maps = mapsOf(r.source).filter((m) => m.values), axis = `coloraxis${i === 0 ? '' : i + 1}`;
    axes[axis] = { ...range(maps), colorscale: [[0, 'white'], [1, PALETTE[i]]], showscale: false };
    traces.push(...maps.map((m) => heatmap(m, r.source, { coloraxis: axis, opacity: 0.45 })));
    traces.push({ type: 'scatter', mode: 'lines+markers', x: r.visits.map((v) => v.x), y: r.visits.map((v) => v.y), name: r.run_id,
      marker: { color: PALETTE[i], size: 7, symbol: ['circle', 'square', 'triangle-up'][i] }, line: { color: PALETTE[i], width: 2, dash: ['solid', 'dash', 'dashdot'][i] }, hovertemplate: `${r.run_id}<br>%{x:.6g}, %{y:.6g} µm<extra></extra>` });
  });
  return h('div', {}, note('Check runs in the left list, then Build comparison. Overlay shows the first three selected runs, in shared absolute coordinates with independent colour ranges. Transparent rasters compare geometry, not calibrated brightness. Select fewer runs for unambiguous overlay; exports facet larger selections in groups of three.'),
    button('Build comparison', () => buildCompare(), !ST.selected.length),
    allMaps.length ? plot('multi-run comparison', traces, layout('Shared absolute stage coordinates — no alignment or interpolation', { ...axes,
      xaxis: { ...layout('').xaxis, range: bounds(xs), autorange: false }, yaxis: { ...layout('').yaxis, range: bounds(ys), autorange: false } }), 600) : note('No available overlay rasters loaded; build comparison or select a run with acquired data.'),
    table(['Run', 'Duration (s)', 'Tiles', 'Scans', 'Candidate detections*', 'Pursued', 'Particles / definitive', 'Stop reason', 'Key parameters'], runs.map((r) => {
      const s = r.summary, p = r.params;
      return [button(r.run_id, () => chooseRun(r.source)), fmt(s.duration_s), s.tiles, s.scans, s.candidate_detections ?? 'unavailable', s.pursued, `${s.particles} / ${s.definitive}`, s.stop_reason,
        `detectors ${numArray(p.detectors).join(',') || '?'} / ${p.detectorCombine || '?'}; coarse ${p.coarseStep ?? '?'} µm; tile ${p.tileSize ?? '?'} µm; weak ${p.weakRatio ?? '?'}x; strong ${p.strongRatio ?? '?'}x; maxTiles ${p.maxTiles ?? '?'}`];
    })), note('*Summed event candidate detections, not necessarily unique candidates. Coordinate-frame equality is assumed from recorded stage axes; no physical registration is inferred.'),
    ...(runs.length > 1 ? [h('h3', { style: 'margin:12px 0 4px' }, 'Settings that differ'), ((d) => (d.length ? table(['Setting', ...runs.map((r) => r.run_id)], d.map(([k, v]) => [k, ...v])) : note('These runs used the same settings.')))(differingSettings(runs))] : []),
    ...runs.map((r) => h('details', {}, h('summary', {}, `${r.run_id}: all logged parameters / warnings`), h('pre', { style: 'white-space:pre-wrap' }, JSON.stringify(r.params, null, 2)), ...r.warnings.map(note))));
}

export function renderAutoFind(root) {
  if (!ST.root) ST.root = S.library.folder || '';
  const runCard = (r) => h('div', { class: `af-run ${r.source === ST.source ? 'on' : ''}`, title: `Ended: ${r.stop_reason}`, onclick: () => action(r.run_id, () => chooseRun(r.source)) },
    h('input', { type: 'checkbox', checked: ST.selected.includes(r.source), title: 'Include in Compare runs', 'aria-label': `Compare ${r.run_id}`, onclick: (e) => e.stopPropagation(), onchange: (e) => {
      if (e.target.checked && ST.selected.length >= 24) { e.target.checked = false; toast('Select up to 24 runs.'); return; }
      ST.selected = e.target.checked ? [...ST.selected, r.source] : ST.selected.filter((p) => p !== r.source); emit();
    } }),
    h('div', { style: 'min-width:0;flex:1' },
      h('div', { class: 'row', style: 'gap:6px' }, h('div', { class: 'fname ellip', style: 'flex:1;min-width:0', role: 'button', tabindex: 0, onkeydown: (e) => { if (e.key === 'Enter') action(r.run_id, () => chooseRun(r.source)); } }, r.run_id),
        r.particles ? h('span', { class: `pill ${r.definitive ? 'PASS' : ''}`, title: `${plural(r.particles, 'particle')} in the log, ${r.definitive} definitive` }, `${r.definitive || r.particles} found`) : null),
      r.name && r.name !== r.run_id ? h('div', { class: 'note' }, r.name) : null,
      h('div', { class: 'note' }, [startedText(r), runLength(r.duration_s), r.has_log ? '' : 'no log'].filter(Boolean).join(' · ')),
      h('div', { class: 'note' }, `${plural(r.scans, 'scan')} · ${plural(r.tiles, 'tile')}`)));
  const left = h('aside', { class: 'library af-side' },
    field('Run folder, or a folder of runs', textInput(ST.root, (v) => { ST.root = v; }, 'Run folder or parent')), // no re-render here: it would swallow the click on Find runs
    h('div', { class: 'row', style: 'gap:6px' }, button('Browse', browseRoot), button('Find runs', discover), ST.runs.length ? button('Refresh', refresh) : null),
    ST.busy ? h('div', { class: 'row busy' }, h('span', { class: 'spinner' }), ST.busy) : ST.progress ? h('div', { class: 'note' }, ST.progress) : null, ...ST.errors.map(note),
    ST.runs.length ? h('div', { class: 'lbl' }, `Runs (${ST.runs.length})${ST.selected.length ? ` · ${ST.selected.length} ticked for comparison` : ''}`) : null,
    ...ST.runs.map(runCard),
    ST.runs.length ? h('div', { class: 'note' }, 'Newest first. Each log is its own run, even when several share a folder.') : null);
  if (!ST.run) {
    mount(root, left, h('main', { class: 'main' }, startPanel('Review an AutoFind search',
      'Replays what a particle search did from its saved log and scans: where it looked, what it chased, and which particles it kept.',
      ['Point the box on the left at an AutoFind run folder, or at a folder that holds several runs.', 'Press Find runs. This only reads the logs; scans load when you open a run.', 'Click a run to see its stitched map, particles, timeline and each candidate it pursued. Tick several to compare them.'],
      ST.root.trim() ? h('button', { class: 'btn primary', disabled: !!ST.busy, title: ST.root, onclick: () => action('Finding runs', discover) }, `Find runs in ${basename(ST.root)}`) : null,
      h('button', { class: 'btn', disabled: !!ST.busy, onclick: () => action('Browse', browseRoot) }, 'Choose another folder'),
      ST.progress && !ST.runs.length && !ST.busy ? h('div', { class: 'note', style: 'color:var(--warn);flex-basis:100%' }, 'No AutoFind runs in that folder.') : null)));
    return;
  }
  const main = h('main', { class: 'main', style: 'display:block' },
    h('div', { class: 'row wrap', style: 'margin-bottom:8px' }, h('h1', { style: 'margin:0;font-size:17px;font-weight:600' }, ST.run.run_id), h('span', { class: 'sp' }),
      h('span', { class: 'note mono ellip path-tail', style: 'max-width:50%', title: ST.run.folder || ST.run.source }, h('bdi', {}, ST.run.folder || ST.run.source))),
    h('div', { class: 'muted', style: 'margin:-2px 0 10px;font-size:12.5px' }, outcome(ST.run)),
    h('div', { class: 'row wrap' }, seg([['map', 'Map'], ['particles', 'Particles'], ['timeline', 'Timeline'], ['pursuit', 'Candidates'], ['compare', 'Compare runs']], ST.view, (k) => action('Loading view', () => changeView(k))),
      ...(ST.view === 'timeline' ? [] : [select(MODES, ST.mode, (v) => action('Metric', () => changeMode(v)), { style: 'width:165px', title: 'What the maps show. AutoFind metric: the detector or combination the search used, from its log. Line-normalized ratio: as computed by autoFindDetect.', 'aria-label': 'Map metric' }),
      select(SCALES, ST.scale, (v) => { ST.scale = v; emit(); }, { style: 'width:165px', title: 'Colour scale. The last one matches autoFindLivePlot.', 'aria-label': 'Colour scale' }),
      check('Contours', ST.contours, (v) => { ST.contours = v; emit(); }, { disabled: ST.mode !== 'ratio', title: ST.mode === 'ratio' ? 'Draw strongRatio / weakRatio contours' : 'Contours need the line-normalized ratio metric' })])),
    // Provenance and caveats stay one click away instead of pushing the plot down.
    h('div', { class: 'af-details' }, (() => {
      const notes = ['Replotted saved evidence; positions µm, times s (or labelled min/h), detector units read from perSecond. Default colour is linear (raw values); "log10 max(v,1) (live)" matches autoFindLivePlot but blanks the background of dimensionless metrics (ratios near 1). No new particle/bleaching verdict is inferred.', ...(ST.run?.warnings || [])];
      return h('details', { class: 'af-notes', open: !!ST.notesOpen, ontoggle: (e) => { ST.notesOpen = e.target.open; } },
        h('summary', { class: 'dim', style: 'cursor:pointer;margin:6px 0' }, `Provenance & caveats (${notes.length})`), ...notes.map(note));
    })(), settingsBox(ST.run), logBox(ST.run)),
    ST.view === 'map' ? mapView() : ST.view === 'timeline' ? timelineView() : ST.view === 'pursuit' ? pursuitView() : ST.view === 'particles' ? particlesView() : compareView(),
    h('div', { class: 'af-export', style: 'margin-top:14px' }, h('div', { style: 'font-weight:600' }, 'Export figure set'),
      h('div', { class: 'row wrap' }, textInput(ST.exportDir, (v) => { ST.exportDir = v; },'Output folder (outside acquisition data)'),
        button('Browse output', async () => { const p = await call('dialog', { kind: 'open_folder', title: 'Choose figure export directory', directory: ST.exportDir || '' }); if (p) ST.exportDir = p; }),
        h('button', { class: 'btn sm primary', disabled: !ST.source, onclick: () => action('Export figure set', exportSet, { preempt: false }) }, 'Export figure set')),
      h('div', { class: 'note' }, 'White backgrounds, 300 DPI, written to a new folder: maps, timeline, pursuit pages, comparison, CSV tables and a provenance file.'),
      ST.exportResult ? note(`${ST.exportResult.pngs.length} PNGs written to ${ST.exportResult.directory}${ST.exportResult.errors.length ? `\n${ST.exportResult.errors.length} errors: ${ST.exportResult.errors.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('; ')}` : ''}`) : null));
  mount(root, left, main);
}
