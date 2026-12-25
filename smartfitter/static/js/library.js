// The open folder and the files in it: reading, sorting, searching, opening, closing, sessions. What it looks like is in runs.js.
import { call } from './api.js';
import { S, emit, active, comparable, openFile, sessionDoc, applySession, addOverlay, removeOverlay, acquisitionTime, isDirty, markClean, commit, useCustomCompare, addCompareItem, byAcquisition, subtractable } from './state.js';
import { ask } from './dialogs.js';
import { toast, fmtDate, basename, dirname, debounce, isCheckpoint, runFamily, typeName } from './util.js';
import { matches } from './libsearch.js';
import { sameParticle } from './places.js';
import { runName } from './names.js';
import { seriesIn } from './series.js';
import { isStarred, markWords } from './marks.js';

export const SF_PATHS = 'application/x-sf-paths'; // what a dragged run carries
const quietly = (patch) => call('settings_set', { patch }, { quiet: true }).catch(() => {});
export const infoOf = (p) => S.files[p]?.info || S.library.peeks[p] || {};
export const groupFiles = (listing) => (listing?.groups || []).flatMap((g) => g.files);
export const allFiles = (listing = S.library.listing) => [...(listing?.files || []), ...groupFiles(listing)];
const sameFolder = (p, listing) => dirname(p).toLowerCase() === listing.path.toLowerCase();

// When a listed file was measured (s): the start recorded in it, else the time in its name, else its save time. The
// folder listing brings the starts of files read before; those of new files are taken over together once the folder
// has been read (takeStarts), so rows do not move while it is being read.
export const rowTime = (f) => { const t = acquisitionTime(f, f.path); return Number.isFinite(t) ? t / 1000 : f.mtime; };
const takeStarts = (listing) => allFiles(listing).forEach((f) => { f.started = S.library.peeks[f.path]?.started ?? f.started; });
const byPath = new WeakMap();
export function listedFile(path) {
  const listing = S.library.listing;
  if (!listing) return null;
  if (!byPath.has(listing)) byPath.set(listing, new Map(allFiles(listing).map((f) => [f.path, f])));
  return byPath.get(listing).get(path) || null;
}

// ---- reading
export const picked = new Set(); // runs chosen with Ctrl or Shift
export async function openFolder(path, { remember = true } = {}) {
  const listing = await call('list_dir', { path }, { label: 'Reading folder' }), lib = S.library;
  if (lib.folder !== listing.path) picked.clear();
  lib.folder = listing.path; lib.listing = listing;
  lib.seen[listing.path] ||= Object.fromEntries(listing.files.map((f) => [f.path, f.mtime]));
  if (remember) { S.settings = await call('remember', { kind: 'recent_folders', path: listing.path }); quietly({ last_dir: listing.path }); }
  requestPeeks(allFiles(listing).sort((a, b) => rowTime(b) - rowTime(a)).map((f) => f.path)); // newest first: they are on top
  emit();
}
const queue = new Set();
const readNext = debounce(async () => {
  const paths = [...queue].slice(0, 40); paths.forEach((p) => queue.delete(p));
  if (!paths.length) return;
  try {
    (await call('peek', { paths }, { quiet: true, label: 'Scanning files' })).forEach((r) => { S.library.peeks[r.path] = r; });
    if (!queue.size) takeStarts(S.library.listing);
    emit(S.view === 'day' ? 'all' : 'runs'); // Day lists the same details
  } catch { /* keep going */ }
  if (queue.size) readNext();
  else if (S.view === 'analyze' && active()) emit(); // a map offers the scans taken on it, and a scan shows the map of its spot: known only now
}, 30);
// The latest request is read first: it is what is on the screen now.
export function requestPeeks(paths) {
  const waiting = [...queue]; queue.clear();
  [...paths.filter((p) => !S.library.peeks[p]), ...waiting].forEach((p) => queue.add(p));
  readNext();
}

// ---- what is listed
export const KINDS = [['all', 'All'], ['1d', 'Curves'], ['2d', 'Maps'], ['tt', 'Traces'], ['fitted', 'Fitted'], ['star', 'Starred']];
const ofKind = { '1d': (i) => i.type !== 'TimeTrace' && (i.dim === 'time' || i.dim === 'scan1d'), '2d': (i) => i.dim === 'scan2d', tt: (i) => i.type === 'TimeTrace', fitted: (i, p) => Object.keys(S.files[p]?.fit || {}).length > 0, star: (i, p) => isStarred(p) };
export const filtered = () => { const { filter, chip, type } = S.library; return !!filter?.trim() || (chip && chip !== 'all') || (type && type !== 'all'); };
export function clearFilter() { Object.assign(S.library, { filter: '', chip: 'all', type: 'all' }); keepNav(); emit('runs'); }
export function fileMatches(p, info = infoOf(p)) {
  const { chip, type, filter } = S.library, meta = listedFile(p), when = meta && new Date(rowTime(meta) * 1000);
  if (ofKind[chip] && !ofKind[chip](info, p)) return false;
  if (type && type !== 'all' && info.type !== type) return false;
  if (!filter) return true;
  const hay = [basename(p), dirname(p), runName(p, info), info.type, info.type && typeName(info.type), info.tag, info.dim, info.notes, markWords(p), info.sequence, when && when.toLocaleDateString('sv-SE'), when && fmtDate(rowTime(meta)), [info.detectors].flat().length > 1 || info.detectors > 1 ? 'dual detector2' : ''];
  return matches(filter, info, hay.filter(Boolean).join(' ').toLowerCase());
}
export const keepNav = debounce(() => {
  const { filter, chip, sort, type, mergeRehone, mergeSeries, checkpoints } = S.library;
  S.settings.library_nav = { filter, chip, sort, type, mergeRehone, mergeSeries, checkpoints }; quietly({ library_nav: S.settings.library_nav });
}, 200);
export const setNav = (patch) => { Object.assign(S.library, patch); keepNav(); emit('runs'); };

// The rows of the list: { day }, { file, of?: name of the finished run }, { group, kids }. Checkpoints hold the first
// iterations of their finished run: they are left out unless asked for, or open. One without a finished run keeps its place.
export function listRows() {
  const lib = S.library, listing = lib.listing, out = { rows: [], shown: 0, total: 0, hiddenCheckpoints: 0, elsewhere: [] };
  if (listing) {
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }), runs = listing.files.filter((f) => !isCheckpoint(f.name)), done = new Map(runs.map((f) => [runFamily(f.name), f])), early = new Map(), hits = new Set(listing.files.filter((f) => fileMatches(f.path)));
    out.total = listing.files.length;
    const items = [];
    for (const f of listing.files) {
      const final = isCheckpoint(f.name) && done.get(runFamily(f.name));
      if (final) {
        if (!hits.has(f)) continue;
        if (!lib.checkpoints && !S.files[f.path]) { out.hiddenCheckpoints++; continue; }
        if (hits.has(final)) { early.set(final, [...(early.get(final) || []), f]); continue; }
      } else if (!hits.has(f)) continue;
      items.push({ file: f, of: final?.name || null, t: rowTime(f) });
    }
    if (lib.mergeRehone !== false) for (const g of listing.groups || []) { const kids = g.files.filter((f) => fileMatches(f.path)); if (kids.length) items.push({ group: g, kids, t: Math.max(...g.files.map(rowTime)) }); }
    out.found = items.filter((x) => x.file && !x.of).map((x) => x.file.path);
    const typeOf = (x) => (x.group ? '~' : infoOf(x.file.path).type || '');
    items.sort((a, b) => (lib.sort === 'name' || lib.sort === 'type' ? (lib.sort === 'type' && typeOf(a).localeCompare(typeOf(b))) || (a.file && b.file ? byName(a.file, b.file) : a.file ? -1 : 1) : b.t - a.t || (a.file && b.file ? byName(a.file, b.file) : 0)));
    const heading = (x) => (lib.sort === 'name' ? '' : lib.sort === 'type' ? (x.group ? 'Rehone runs' : typeName(infoOf(x.file.path).type) || 'Being read') : fmtDate(x.t)), many = new Set(items.map(heading)).size > 1;
    let last = '';
    // A sweep stands as one entry; the one with the open run, and the newest while it is being measured, shows its runs.
    // The summary saved with a sweep names the same runs, so it goes in with them.
    const spare = new Map(); if (lib.mergeSeries !== false) for (const x of items) { const named = x.file && infoOf(x.file.path).lists; if (named?.length > 2) { const first = items.find((q) => q.file && q !== x && q.file.path.toLowerCase() === named[0].toLowerCase()); if (first) spare.set(x, first); } }
    for (const x of spare.keys()) items.splice(items.indexOf(x), 1);
    const series = new Map(lib.mergeSeries === false ? [] : seriesIn(items.map((x) => (x.file && !x.of ? { name: runName(x.file.path, infoOf(x.file.path)), kind: `${infoOf(x.file.path).type}|${heading(x)}` } : { name: '' }))).map((s) => [s.at, s]));
    lib.sweeps = [...series.values()].map((s) => ({ ...s, paths: items.slice(s.at, s.at + s.n).map((q) => q.file.path) }));
    let inside = null; const taken = new Map([...spare].map(([x, run]) => [run, x]));
    for (const [i, x] of items.entries()) {
      const words = heading(x), s = series.get(i);
      if (many && words && words !== last) { out.rows.push({ day: words }); last = words; }
      if (s) {
        const files = items.slice(i, i + s.n).map((q) => q.file), key = `${s.name}|${files.at(-1).path}`;
        inside = { ...s, key, files, open: lib.seriesOpen?.[key] ?? (i === 0 || files.some((q) => q.path === S.primary)) }; out.rows.push({ series: inside });
      }
      if (inside && i < inside.at + inside.n) { out.shown++; if (inside.open) out.rows.push({ file: x.file, own: inside.own[i - inside.at] }); if (taken.has(x)) { out.shown++; if (inside.open) out.rows.push({ file: taken.get(x).file, own: 'Summary file' }); } continue; }
      out.rows.push(x); out.shown++; if (taken.has(x)) { out.rows.push(taken.get(x)); out.shown++; }
      for (const c of (early.get(x.file) || []).sort(byName)) { out.rows.push({ file: c, of: x.file.name }); out.shown++; }
      if (x.group && lib.rehoneOpen?.[x.group.path]) x.kids.forEach((c) => out.rows.push({ file: c, step: true }));
    }
  }
  const listed = new Set(allFiles(listing).map((f) => f.path));
  out.elsewhere = [...new Set([...Object.keys(S.files).filter((p) => !listing || !sameFolder(p, listing)), ...lib.extra])].filter((p) => !listed.has(p) && fileMatches(p));
  return out;
}
export const typesHere = () => [...new Set([...allFiles().map((f) => infoOf(f.path)), ...Object.values(S.files).map((f) => f.info)].map((i) => i.type).filter(Boolean))].sort();

// ---- favourites
export const favorites = () => (Array.isArray(S.settings.favorite_folders) ? S.settings.favorite_folders : []);
export function toggleFavorite(p) {
  const list = favorites();
  S.settings.favorite_folders = list.includes(p) ? list.filter((x) => x !== p) : [...list, p];
  quietly({ favorite_folders: S.settings.favorite_folders }); emit();
}

// ---- opening
export async function openPath(p) {
  try {
    if (/\.json$/i.test(p)) return loadSession(p);
    if (S.library.listing && !sameFolder(p, S.library.listing) && !S.library.extra.includes(p)) S.library.extra.push(p);
    delete S.library.newSince[p];
    const named = S.files[p] ? null : infoOf(p).lists ?? (/summary/i.test(basename(p)) ? (await call('peek', { paths: [p] }, { quiet: true }))[0]?.lists : null);
    if (named?.length) { await openNamed(p, named); return; }
    await openFile(p); requestPeeks([p]);
  } catch { /* the failed call has already said why */ }
}
// A summary holds no scan of its own, only the names of the runs of a sweep: those are opened, and compared when they are
// curves of one kind, against the setting that differs between them.
export const sweepOf = (p) => S.library.sweeps?.find((s) => s.paths.includes(p)) || null; // the sweep a listed run belongs to
export async function openNamed(p, runs) {
  requestPeeks([p, ...runs].filter(Boolean));
  (await call('peek', { paths: runs }, { quiet: true, label: 'Reading its runs' })).forEach((r) => { S.library.peeks[r.path] = r; });
  const good = runs.filter((r) => !infoOf(r).error), first = infoOf(good[0]), called = basename(p || 'This list').replace(/\.mat$/i, ''), n = `${good.length} run${good.length === 1 ? '' : 's'}`;
  if (!good.length) { toast(`None of the runs named in ${called} can be read.`, 'err'); return; }
  for (const r of good) if (S.library.listing && !sameFolder(r, S.library.listing) && !S.library.extra.includes(r)) S.library.extra.push(r);
  if (good.length < 2 || first.dim === 'scan2d' || good.length > 24 || !good.every((r) => comparable(infoOf(r), first))) { await openPath(good[0]); toast(`${called} names ${n}. The first is open; the others are in the list.`, 'ok'); return; }
  await compareRuns(good);
  const { laySweep } = await import('./compareset.js'), swept = await laySweep(active()).catch(() => '');
  S.view = 'compare'; emit(); toast(`${n}${swept ? `, by ${swept.replace(/ \[.*/, '')}` : ''}`, 'ok');
}
export async function openBeside(p) { await openFile(p, { primary: false }); if (!S.library.extra.includes(p)) S.library.extra.push(p); requestPeeks([p]); }
export async function openFilesDialog(add = false) {
  add = add === true;
  const paths = await call('dialog', { kind: 'open_files', title: add ? 'Add data files' : 'Open data files' });
  if (!paths?.length) return;
  for (const [i, p] of paths.entries()) await (i === 0 && !add ? openPath(p) : openBeside(p));
  if (add && !S.primary) await openPath(paths[0]);
  quietly({ last_dir: dirname(paths[0]) }); emit();
}
export async function chooseFolder() { const p = await call('dialog', { kind: 'open_folder', title: 'Choose a data folder', directory: S.library.folder || '' }); if (p) await openFolder(p); return p; }
// The start page offers the folder watched last; until one is chosen, the acquisition code's own save folder.
export const watchedFolder = () => S.settings.watch_folders?.[0] || 'D:\\BacklundLabResearch\\Code\\Backlund-Lab-Code-Base\\Saved Data';
export async function watchFolder(path) {
  const p = path || await call('dialog', { kind: 'open_folder', title: 'Choose the folder MATLAB saves into', directory: S.library.folder || '' });
  if (!p) return;
  try { await openFolder(p); } catch { return; }
  S.library.watching = true; S.view = 'analyze'; S.libCollapsed = false;
  S.settings = await call('remember', { kind: 'watch_folders', path: S.library.folder }, { quiet: true });
  emit();
}
export function setWatching(on) { S.library.watching = on; toast(on ? 'Watching: new files and checkpoint updates appear by themselves.' : 'Stopped watching.', on ? 'ok' : ''); emit(); }

// ---- comparing
const isMap = (f) => f?.info.dim === 'scan2d';
export async function setCompared(p, on) {
  commit(on ? 'add comparison' : 'remove comparison');
  try { if (on) { await addOverlay(p); requestPeeks([p]); } else removeOverlay(p); } catch (e) { toast(`Cannot compare: ${e.message}`, 'err'); emit(); }
}
// Lays runs over the open one; the oldest becomes the main file when nothing fitting is open.
export async function compareTogether(paths) {
  paths = [...paths];
  if (!active() || !comparable(infoOf(paths[0]), active().info)) { await openPath(paths.shift()); if (!active() || isMap(active())) return; }
  commit('compare selected');
  for (const p of paths) if (p !== active().path) try { await addOverlay(p); } catch (e) { toast(`Cannot compare: ${e.message}`, 'err'); }
}
// The first run becomes the main file, the others are laid over it.
export async function compareRuns(runs) { await openPath(runs[0]); S.overlays = []; await compareTogether(runs.slice(1)); }
// What a search has left of one kind, when that is a number of runs that can stand together.
export function foundRuns(seen) {
  const kinds = new Map();
  for (const p of seen.found || []) { const i = infoOf(p); if (i.type && !i.error && i.dim !== 'scan2d' && !isCheckpoint(basename(p))) kinds.set(i.type, [...(kinds.get(i.type) || []), p]); }
  const [type, paths] = [...kinds].sort((a, b) => b[1].length - a[1].length)[0] || [];
  return paths?.length > 1 && paths.length <= 24 ? { type, paths } : null;
}
export async function compareFound({ paths }) { await compareRuns(byAcquisition(paths)); S.view = 'compare'; emit(); }
export const comparePicked = async () => { await compareTogether(byAcquisition([...picked])); picked.clear(); emit('runs'); };
// The other runs of this kind on the same particle, from the stage positions of the folder's files.
export function onSameParticle(p) {
  if (!infoOf(p).stage) return [];
  const infos = Object.fromEntries(allFiles().map((f) => [f.path, S.library.peeks[f.path]]).filter(([, i]) => i)), runs = infos[p] ? sameParticle(p, infos) : [];
  return runs.length > 1 ? runs : [];
}
export async function toCompareSet(p) { const f = await openFile(p, { primary: false }); useCustomCompare(); addCompareItem(f); toast('Added to the custom Compare set.', 'ok'); emit(); }
export async function asBaseline(p) { await openFile(p, { primary: false }); const f = active(), { setProc } = await import('./fitting.js');
  if (!subtractable(S.files[p], f)) { toast('This run cannot be subtracted: it is measured along something else or shows another kind of value.', 'err'); return; }
  setProc(f, { baseline: { path: p, detector: f.detector } }, 'baseline file').catch(() => {}); }

// ---- closing. Unsaved work is asked about first; nothing on the disk is ever touched.
export function confirmDiscard(question, go, detail = '') {
  if (!isDirty()) return go();
  ask(question, `${detail ? `${detail} ` : ''}There are changes since the last session save. Save a session (Ctrl+Shift+S) to keep them.`,
    [['Discard and continue', go, 'risk'], ['Save session…', async () => { if (await saveSessionAs()) go(); }, 'main']]);
}
export function closeFile(p) {
  const f = S.files[p], work = f && (Object.keys(f.fit).length || Object.keys(f.iterationFits || {}).length || f.pins?.length), go = () => {
    delete S.files[p]; S.overlays = S.overlays.filter((q) => q !== p); S.library.extra = S.library.extra.filter((q) => q !== p);
    S.compare.set = S.compare.set.filter((q) => (S.compare.items?.[q]?.path || q) !== p);
    if (S.primary === p) S.primary = Object.keys(S.files)[0] || null;
    emit();
  };
  work && isDirty() ? confirmDiscard(`Close ${runName(p, f.info)}?`, go, 'Its fits and analysis settings will be discarded.') : go();
}
export function closeAllFiles() {
  const files = Object.values(S.files), n = files.length;
  if (!n) return;
  const inSet = (f) => S.compare.set.some((id) => (S.compare.items?.[id]?.path || id) === f.path && S.compare.results[id]);
  const fitted = files.filter((f) => Object.keys(f.fit).length || inSet(f) || Object.keys(f.iterationFits || {}).length || Object.keys(f.iterationSensitivity || {}).length).length;
  const go = () => {
    S.files = {}; S.overlays = []; Object.assign(S.compare, { set: [], results: {}, items: {}, global: null }); S.library.extra = []; S.primary = null;
    markClean(); emit(); toast(`Closed ${n} file${n === 1 ? '' : 's'}.`, 'ok');
  };
  const question = n === 1 ? 'Close the open file?' : `Close all ${n} open files?`;
  if (!fitted) return confirmDiscard(question, go);
  ask(question, `${n === 1 ? 'It has' : fitted === n ? 'All of them have' : `${fitted} of them ${fitted === 1 ? 'has' : 'have'}`} fit results. They are lost unless you saved them (Ctrl+S) or saved a session (Ctrl+Shift+S). The data files stay as they are.`, [[n === 1 ? 'Close it' : 'Close all', go, 'risk']]);
}

// ---- sessions
export async function saveSession(path) { await call('save_session', { path, doc: sessionDoc() }, { label: 'Saving session' }); markClean(); toast(`Session saved: ${basename(path)}`, 'ok'); return path; }
export async function saveSessionAs() {
  const f = active(), name = f ? f.info.name.replace(/\.mat$/i, '').replace(/[<>:"/\\|?*]/g, '_') : 'analysis';
  const p = await call('dialog', { kind: 'save', title: 'Save analysis session', filename: `${name}.sfsession.json`, directory: f ? dirname(f.combinedRecipe?.runs?.[0]?.path || f.path) : '' });
  if (p) return saveSession(p.endsWith('.json') ? p : `${p}.sfsession.json`);
}
export async function openSessionDialog() { const p = await call('dialog', { kind: 'open_files', title: 'Open analysis session', filters: ['SmartFitter session (*.sfsession.json;*.json)'] }); if (p?.length) loadSession(p[0]); }
export const loadSession = (p) => confirmDiscard('Open another session?', async () => { await applySession(await call('load_session', { path: p }, { label: 'Opening session' })); if (S.library.folder) openFolder(S.library.folder, { remember: false }); });
