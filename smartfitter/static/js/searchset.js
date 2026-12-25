// AutoFind: a particle search as its log and its scans tell it. Which searches a folder holds, the maps of the one that is
// open, the spots it looked at and what it decided about them. Positions are absolute stage positions in µm, times are
// seconds since the start of the search. The page is in autofind.js, its plots in searchplots.js.
import { call } from './api.js';
import { S, emit, openFile } from './state.js';
import { fmt, fmtDate, fmtTime, toast, basename } from './util.js';
import { copyText } from './export.js';

export const ST = { root: '', looked: null, runs: [], errors: [], source: '', run: null, spot: '', step: '', focus: '', mode: 'metric', scale: 'linear', contours: false,
  hide: { finds: true }, until: null, busy: '', chosen: [], together: false, loaded: [], exportDir: '', exported: null, log: {}, near: [], asked: '' };
export const cache = new Map(); // maps of a search in one quantity
export const scanCache = new Map(); // single scans
export const sketches = new Map(); // source -> the search as a few rectangles and points
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const key = (source, mode) => JSON.stringify([source, mode]), scanKey = (source, mode, id) => JSON.stringify([source, mode, id]);
export const mapsOf = (source) => (cache.get(key(source, ST.mode))?.maps || []).filter((m) => m.values);
export const mapsState = (source) => { const c = cache.get(key(source, ST.mode)); return c ? { done: c.offset >= c.total, at: c.offset, total: c.total, errors: c.errors } : null; };
// Each kind of request has its own number, so a late answer to an earlier choice is never shown.
const newest = {}, begin = (what) => (newest[what] = (newest[what] || 0) + 1), current = (what, n) => newest[what] === n;

// ---------------------------------------------------------------- which searches there are
// open: the search to begin with, else the one that says most
export async function discover(path, open = '') {
  const n = begin('folder'); ST.root = path; ST.looked = path; ST.busy = 'Looking for searches'; emit();
  try {
    const d = await call('autofind_discover', { path }, { quiet: true });
    if (!current('folder', n)) return;
    Object.assign(ST, { root: d.root, looked: path, runs: d.runs, errors: d.errors.map((e) => `${basename(e.path)}: ${e.error}`), busy: '' });
    ST.chosen = ST.chosen.filter((p) => d.runs.some((r) => r.source === p));
    if (!d.runs.length) Object.assign(ST, { run: null, source: '', spot: '' });
    emit(); sketchAll(n);
    if (d.runs.length && !d.runs.some((r) => r.source === ST.source)) await openRun(d.runs.some((r) => r.source === open) ? open : mainRun(d.runs).source);
  } catch (e) { if (current('folder', n)) { Object.assign(ST, { busy: '', runs: [], run: null, source: '', errors: [e.message] }); emit(); } }
}
// Open on the newest run that found something, else the one that scanned most; the newest log is often a start that was stopped at once.
export const mainRun = (runs) => runs.find((r) => r.definitive) || runs.find((r) => r.particles) || runs.reduce((a, b) => (b.scans > a.scans ? b : a));
// The searches of the folders in use and of those beside them, to choose from where the open folder has none.
export async function lookAround() {
  const folders = [...new Set([S.library.folder, ...(S.settings.recent_folders || [])].filter(Boolean))], asked = folders.join('|');
  if (!folders.length || ST.asked === asked) return; ST.asked = asked;
  try { ST.near = await call('autofind_near', { folders }, { quiet: true }); } catch { ST.near = []; }
  if (!ST.run) emit();
  for (const r of ST.near.slice(0, 24)) { if (S.view !== 'autofind' || ST.run) { ST.asked = ''; return; } await sketchOne(r.source); if (!ST.run) emit(); }
}
export async function browse() {
  const p = await call('dialog', { kind: 'open_folder', title: 'Choose a search folder, or a folder that holds several', directory: ST.root || S.library.folder || '' }).catch(() => null);
  if (p) await discover(p);
}
// New searches, and more scans of one that is still running.
export async function refresh() { const keep = ST.source; cache.clear(); scanCache.clear(); sketches.clear(); await discover(ST.root); if (keep && ST.runs.some((r) => r.source === keep)) await openRun(keep, { keep: true }); }
const sketchOf = (run) => ({ tiles: run.scans.filter((s) => s.kind === 'coarse' && s.xLim && s.yLim).map((s) => [...s.xLim, ...s.yLim]), pins: spotsOf(run).filter((p) => p.at).map((p) => [p.at[0], p.at[1], p.state]) });
async function sketchOne(source) {
  if (sketches.has(source)) return;
  try { sketches.set(source, sketchOf(await call('autofind_run', { source }, { quiet: true }))); } catch { sketches.set(source, null); }
}
async function sketchAll(n) {
  for (const r of ST.runs.slice(0, 60)) { if (!current('folder', n)) return; await sketchOne(r.source); }
  if (!current('folder', n)) return;
  emit();
}

// ---------------------------------------------------------------- the search that is open
export async function openRun(source, { keep = false } = {}) {
  const n = begin('run'); let run;
  try { run = await call('autofind_run', { source }); } catch { return; }
  if (!current('run', n)) return;
  Object.assign(ST, { source, run, until: null, together: keep ? ST.together : false }); sketches.set(source, sketchOf(run));
  const spots = spotsOf(run); if (!keep || !spots.some((p) => p.id === ST.spot)) Object.assign(ST, { spot: '', step: '', focus: '' });
  emit();
  await Promise.all([loadMaps(source), openSpot(ST.spot || spots[0]?.id || '')]);
}
// The maps come in batches, so the first tiles stand there at once.
export async function loadMaps(source) {
  const mode = ST.mode, k = key(source, mode), wanted = () => ST.mode === mode && (source === ST.source || ST.chosen.includes(source));
  let entry = cache.get(k);
  if (!entry) { entry = { maps: [], offset: 0, total: Infinity, errors: [] }; cache.set(k, entry); }
  while (entry.offset < entry.total && wanted()) {
    const offset = entry.offset, d = await call('autofind_maps', { source, mode, offset, limit: 12 }, { quiet: true }).catch((e) => { entry.total = entry.offset; entry.errors.push(e.message); return null; });
    if (!d || cache.get(k) !== entry) break;
    if (entry.offset !== offset) continue; // another loader already has this batch
    entry.maps.push(...d.maps); entry.offset = d.next_offset; entry.total = d.total; entry.errors.push(...d.errors.map((e) => `Scan ${e.scan_id}: ${e.error}`)); trim();
    emit(); await new Promise((next) => requestAnimationFrame(next));
  }
}
function trim() {
  let count = [...cache.values()].reduce((n, v) => n + v.maps.length, 0);
  for (const [k, v] of cache) { if (cache.size <= 6 && count <= 160) break; if (k === key(ST.source, ST.mode)) continue; count -= v.maps.length; cache.delete(k); }
}
export async function setMode(mode) {
  ST.mode = mode; emit();
  await Promise.all([ST.together ? loadTogether() : loadMaps(ST.source), openSpot(ST.spot)]);
}

// ---------------------------------------------------------------- spots: everything the search went to look at more closely
// state: sure (a particle, says the search), maybe (kept, but not certain), range (count rate not wanted), no (rejected), none (no verdict saved)
const STATE = { 'definitive (logged)': 'sure', 'not definitive (logged)': 'maybe', 'count rate outside the wanted range': 'range', unavailable: 'none' };
export const WORDS = { sure: 'Particle', maybe: 'Not certain', range: 'Count rate not wanted', no: 'Rejected', none: 'No verdict saved' };
const ORDER = ['sure', 'maybe', 'range', 'no', 'none'], samePos = (a, b) => a?.length >= 3 && b?.length >= 3 && a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) < 1e-9);
const text = (v) => (typeof v === 'string' ? v : ''); // an empty reason is saved as an empty array
export function spotsOf(run) {
  const rows = (run?.pursuits || []).map((g) => {
    const p = g.particle, scans = run.scans.filter((s) => g.scan_ids?.includes(s.id)), state = p ? (p.definitive ? 'sure' : 'maybe') : STATE[g.verdict] || 'no', said = /(-?\d+(?:\.\d+)?) counts\/s above background/.exec(g.reason || '');
    return { id: g.id, state, particle: p, pursuit: g, scans, at: p?.position || g.center, counts: Number.isFinite(p?.counts) ? p.counts : said ? Number(said[1]) : null, ratio: p?.ratio ?? g.ratios?.at(-1)?.ratio ?? null, from: g.time_range?.[0] ?? scans[0]?.start_t ?? 0, best: bestOf(scans) };
  });
  (run?.particles || []).forEach((p, i) => { if (!rows.some((r) => samePos(r.particle?.position, p.position))) rows.push({ id: `Particle ${i + 1}`, state: p.definitive ? 'sure' : 'maybe', particle: p, pursuit: null, scans: [], at: p.position, counts: Number.isFinite(p.counts) ? p.counts : null, ratio: p.ratio ?? null, from: 0, best: null }); });
  return rows.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.from - b.from);
}
// The scan that shows a spot best: the last fine map, which the verdict rests on, else the last closer look.
export function bestOf(scans) { const last = (kinds) => scans.filter((s) => s.type !== 'z' && !s.evidence_unavailable && kinds.includes(s.kind)).at(-1); return last(['fine', 'repeat']) || last(['refine']) || last(['confirm', 'patch']) || null; }
export const spotNow = () => spotsOf(ST.run).find((p) => p.id === ST.spot) || null;
// A sentence of the log in the words and numbers used here.
export const plain = (t) => text(t).replace(/^T\d+C\d+(?:_\w+)?:\s*/, '').replace(/ The search used the name.*$/, '').replace(/(\d+(?:\.\d+)?) counts\/s/g, (_, n) => `${Math.round(Number(n)).toLocaleString('en-US')} counts/s`)
  .replace(/,? outside p\.peakCounts \[(\S+) (\S+)\](?: \(margin (\d+)%\))?/, (_, a, b, m) => ` is not the count rate wanted (${/inf/i.test(b) ? `${Number(a).toLocaleString('en-US')} or more` : `${Number(a).toLocaleString('en-US')} to ${Number(b).toLocaleString('en-US')}`}${m ? `, give or take ${m} %` : ''})`).replace(/\bum\b/g, 'µm').replace(/;\s*/g, '. ').replace(/(^|\. )([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/(^|[\s(,])-(?=\d)/g, '$1−');
export const whyNot = (p) => plain(p?.countWhy), classOf = (p) => ({ single: 'One particle', cluster: 'Looks like a cluster' }[text(p?.class)] || text(p?.class));
export const classWhy = (p) => text(p?.classWhy).replace(/\bum\b/g, 'µm');
// "T01C2_fine1r" -> "Fine 1, centred again"
export function stepName(s) {
  const tail = String(s.label || '').replace(/^T\d+(?:C\d+)?_?/, ''), [, word = '', n = '', again = ''] = /^([A-Za-z]+?)(\d*)(r?)$/.exec(tail.split('_')[0]) || [];
  const z = /Z(\d*)/.exec(tail); if (s.type === 'z' && z) return `Focus ${z[1] || 1}${/_rev/.test(tail) ? ', downwards' : /fine/.test(tail) ? ', fine' : ''}`;
  const name = { coarse: 'Tile', refine: 'Closer look', fine: 'Fine', confirm: 'Check', patch: 'Fine patch', repeat: 'Repeat' }[/^refine/.test(word) ? 'refine' : s.kind];
  return name ? `${name}${n ? ` ${n}` : s.kind === 'coarse' && s.tile ? ` ${s.tile}` : ''}${again ? ', centred again' : ''}` : s.label || basename(s.file_name);
}
export const focusTag = (s) => /_Z(\d+)/.exec(s.label || '')?.[1] || s.label;
const zMode = (s) => (s.type === 'z' && ST.mode === 'ratio' ? 'metric' : ST.mode);
export const scanOf = (s) => (s ? scanCache.get(scanKey(ST.source, zMode(s), s.id)) : null);
// How wide the map of a scan is, in µm; null until it is read.
export const widthOf = (s) => { const d = scanOf(s) || scanCache.get(scanKey(ST.source, 'metric', s?.id)), span = (a) => (a?.length > 1 ? Math.abs(a.at(-1) - a[0]) : 0); return d?.x ? Math.max(span(d.x), span(d.y)) : null; };
export async function openSpot(id) {
  const n = begin('spot'), same = ST.spot === id; ST.spot = id; if (!same) Object.assign(ST, { step: '', focus: '' });
  const spot = spotNow(), source = ST.source; emit();
  if (!spot) return;
  const focus = spot.scans.filter((s) => s.type === 'z'); ST.focus ||= focus.length ? focusTag(focus.at(-1)) : ''; ST.step ||= spot.best?.id || '';
  // what is shown first is read first
  for (const s of [...spot.scans].sort((a, b) => (b.id === ST.step) - (a.id === ST.step) || (b.type === 'z' && focusTag(b) === ST.focus) - (a.type === 'z' && focusTag(a) === ST.focus))) {
    const mode = zMode(s), k = scanKey(source, mode, s.id); if (scanCache.has(k)) continue;
    const d = await call('autofind_scan', { source, scan_id: s.id, mode }, { quiet: true }).catch((e) => ({ scan: s, unavailable: e.message }));
    scanCache.set(k, d); if (scanCache.size > 300) scanCache.delete(scanCache.keys().next().value);
    if (!current('spot', n)) return;
    emit();
  }
}
export const canOpen = (s) => !!s?.path && !s.evidence_unavailable;
export async function openScan(s) { if (!canOpen(s)) { toast(s?.evidence_unavailable ? 'A later search wrote over this scan.' : 'The file of this scan is missing.'); return; } await openFile(s.path, { primary: true }).catch(() => {}); }

// ---------------------------------------------------------------- positions, for the notebook and for MATLAB
export const um4 = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(4) : 'NaN');
// Same order as autoFindStageAcq moveTo: z first if the target z is higher than now, then x, y, then z.
// Unlike moveTo there is no zLimits guard, so the button says to check z before running it.
export function moveCommand(pos) {
  const [x, y, z] = pos.slice(0, 3).map(um4);
  return `t = [${x} ${y} ${z}]; zi = strcmpi(ex.PIstage.axisSum(:,1),'z'); if t(3) >= ex.PIstage.axisSum{zi,2}, ex.PIstage = absoluteMove(ex.PIstage,'z',t(3)); end; `
    + `ex.PIstage = absoluteMove(ex.PIstage,'x',t(1)); ex.PIstage = absoluteMove(ex.PIstage,'y',t(2)); ex.PIstage = absoluteMove(ex.PIstage,'z',t(3));`;
}
export const particlesTable = (run) => { const rows = spotsOf(run).filter((r) => r.particle);
  return [['particle', 'pursuit', 'definitive', 'x_um', 'y_um', 'z_um', 'ratio', 'sigma', 'zFWHM_um', 'counts_per_s', 'class'].join('\t'),
    ...rows.map((r, i) => [i + 1, r.pursuit?.id || '', r.particle.definitive ? 1 : 0, ...r.particle.position.slice(0, 3).map(um4), r.particle.ratio, r.particle.sigma, r.particle.zFWHM, r.particle.counts ?? '', text(r.particle.class)].join('\t'))].join('\n'); };
export const copyParticles = () => copyText(particlesTable(ST.run), 'Particles copied as a table');

// ---------------------------------------------------------------- several searches on one map
export const AT_ONCE = 3; // so many are drawn over each other; the table takes all
export async function toggleChosen(source) {
  if (!ST.chosen.includes(source) && ST.chosen.length >= 24) { toast('24 searches at once is the most.'); return; }
  ST.chosen = ST.chosen.includes(source) ? ST.chosen.filter((p) => p !== source) : [...ST.chosen, source];
  ST.together = ST.chosen.length > 1; emit();
  if (ST.together) await loadTogether();
}
export async function loadTogether() {
  const n = begin('together'); if (!ST.chosen.length) { ST.loaded = []; return; }
  const d = await call('autofind_compare', { sources: ST.chosen }).catch(() => null);
  if (!d || !current('together', n)) return;
  ST.loaded = d.runs; emit();
  for (const r of ST.loaded.slice(0, AT_ONCE)) { await loadMaps(r.source); if (!current('together', n)) return; }
}

// ---------------------------------------------------------------- in words
export const timeScale = (seconds) => (seconds >= 7200 ? [3600, 'h'] : seconds >= 120 ? [60, 'min'] : [1, 's']);
export const long = (s) => { if (!Number.isFinite(s)) return 'length unknown'; const [k, u] = timeScale(s); return `${fmt(s / k, 3)} ${u}`; };
export const nameOfRun = (r) => (Number.isFinite(r?.started_at) ? `${fmtDate(r.started_at)}, ${fmtTime(r.started_at)}` : r?.run_id || '');
export const ended = (r) => ({ 'stopped by the STOP file': 'stopped', 'requested number of particles found': 'found what was asked for' }[r.stop_reason] || r.stop_reason || '');
// What the run was asked for, what it found and why it ended, from its log.
export function outcome(r) {
  const s = r.summary, wanted = r.params?.nParticles, sure = s.definitive;
  const found = !s.particles ? 'Found no particle' : sure === s.particles ? `Found ${plural(sure, 'particle')}` : `Found ${plural(s.particles, 'particle')}, ${sure || 'none'} certain`;
  return [`${found}${Number.isFinite(wanted) ? ` of ${wanted} wanted` : ''}`, `looked closer at ${plural(s.pursued, 'spot')} in ${plural(s.tiles, 'tile')}`, `${ended(s)}${Number.isFinite(r.duration_s) ? ` after ${long(r.duration_s)}` : ''}`].filter(Boolean).join(' · ');
}
// Share of the planned coarse grid that holds data (null when the maps use different steps).
export function coverage(maps) {
  const planned = new Set(), measured = new Set();
  let step = null;
  for (const m of maps) {
    if (m.x.length < 2 || m.y.length < 2) return null;
    const s = Math.abs(m.x.at(-1) - m.x[0]) / (m.x.length - 1);
    if (step !== null && Math.abs(s - step) > 0.01 * step) return null;
    step ??= s;
    m.values.forEach((row, i) => row.forEach((v, j) => { const cell = `${Math.round(m.x[j] / step)},${Math.round(m.y[i] / step)}`; planned.add(cell); if (v !== null && Number.isFinite(v)) measured.add(cell); }));
  }
  return planned.size ? measured.size / planned.size : null;
}
// Every setting a search ran with, from its log: [group, [[name in the log, in words, unit or meaning]]]
export const SETTINGS = [
  ['What was wanted', [['nParticles', 'Particles'], ['peakCounts', 'Count rate at focus', 'counts/s'], ['countsMargin', 'Margin around it'], ['clusters', 'Clusters'], ['isolation', 'Distance to others', 'µm']]],
  ['Where it looked', [['tileSize', 'Side of a tile', 'µm'], ['coarseStep', 'Distance of the points', 'µm'], ['maxTiles', 'Tiles at most'], ['tilesPerRegion', 'Empty tiles before a jump'], ['jumpDistance', 'Length of a jump', 'µm'], ['xyLimits', 'Allowed in x and y', 'µm'], ['zRange', 'Allowed in z, from the start', 'µm']]],
  ['What stands out', [['strongRatio', 'Looked at right away from', '× background'], ['strongSigma', 'and', '× noise'], ['weakRatio', 'Checked again first from', '× background'], ['weakSigma', 'and', '× noise'], ['diffuseRatio', 'Wide spots need', '× background'], ['compactSize', 'Wide means more than', 'µm'], ['maxParticleSize', 'Too large for a particle', 'µm']]],
  ['Looking closer', [['detectors', 'Detectors'], ['detectorCombine', 'Taken together by'], ['spotFWHM', 'Width of a spot', 'µm'], ['fineStep', 'Distance of the fine points', 'µm'], ['finePatch', 'Fine patch', 'µm'], ['minStep', 'Smallest step', 'µm'], ['maxRefineHalf', 'Half width at most', 'µm'], ['zHalfWidth', 'Focus: half range', 'µm'], ['zStep', 'Focus: step', 'µm']]]];
const digits = (v) => (Math.abs(v) >= 10000 ? v.toLocaleString('en-US') : String(v));
export const settingText = (v) => (typeof v === 'number' ? digits(v) : v === null || v === undefined ? '–' : Array.isArray(v) ? (v.length === 2 && v.every((q) => q === null || typeof q === 'number') ? (v[1] === null ? `from ${digits(v[0])}` : `${v[0] === null ? 'up' : digits(v[0])} to ${digits(v[1])}`) : v.map((q) => (Array.isArray(q) ? settingText(q) : String(q))).join('; ')) : typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/(^|[\s(])-(?=\d)/g, '$1−');
// Settings that are not the same in every search compared: [name, value of each].
export function differingSettings(runs) {
  const names = [...new Set(runs.flatMap((r) => Object.keys(r.params || {})))];
  return names.map((k) => [k, runs.map((r) => settingText(r.params?.[k]))]).filter(([, v]) => new Set(v).size > 1);
}
export function readLog() {
  if (ST.log.source !== ST.source) ST.log = { source: ST.source };
  const L = ST.log; if (L.text !== undefined || L.reading || L.error) return L;
  L.reading = true; call('autofind_log', { source: L.source }, { quiet: true }).then((r) => Object.assign(L, r), (e) => { L.error = e.message; }).finally(() => { L.reading = false; emit(); });
  return L;
}

// ---------------------------------------------------------------- pictures to files
export const canExportAutoFind = () => !!ST.source && !ST.busy;
export async function chooseExportDir() { const p = await call('dialog', { kind: 'open_folder', title: 'Choose where the pictures go', directory: ST.exportDir || '' }).catch(() => null); if (p) { ST.exportDir = p; emit(); } return p; }
export async function exportAutoFind() {
  if (!ST.exportDir && !(await chooseExportDir())) return;
  ST.busy = 'Writing the pictures'; emit();
  try {
    ST.exported = await call('autofind_export', { sources: ST.together ? ST.chosen : [ST.source], directory: ST.exportDir, mode: ST.mode, contours: ST.contours, scale: ST.scale }, { label: 'Writing the pictures' });
    toast(`${ST.exported.pngs.length} pictures saved${ST.exported.errors.length ? `, ${ST.exported.errors.length} could not be made` : ''}.`);
  } catch { /* said by the call */ } finally { ST.busy = ''; emit(); }
}
