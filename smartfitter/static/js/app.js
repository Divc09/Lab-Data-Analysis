// Application shell: top bar, library, routing, keyboard shortcuts, drag & drop, folder watching.
import { call, onBusy, busyState } from './api.js';
import { S, emit, subscribe, active, comparable, openFile, reloadFile, followFinalFile, undo, redo, canUndo, canRedo, sessionDoc, applySession, detLabel, addOverlay, removeOverlay, addCompareItem, compareFile, isDirty, markClean, commit, commitFigure, byAcquisition, acquisitionTime, useCustomCompare } from './state.js';
import { filePresentation, makePrimary } from './seriescontrol.js';
import { h, mount, icon, toast, modal, dialogHead, confirmBox, contextMenu, fmt, fmtTime, fmtDate, basename, dirname, tag, typeName, debounce, statusLine, reportError, isCheckpoint, runFamily, mapSize, fileLabel } from './util.js';
import { renderAnalyze, renderInspector, runFit, runFitScoped, saveResults, copyFigure, resetView, ALT_TABS, tabLabel, kindOf, currentFigure, showSection, shownSection } from './analyze.js';
import { renderCompare, hasCompareTrend, hasCompareOverlay, saveCompareTrend, copyCompareOverlay } from './compare.js';
import { renderFigure, exportFigure } from './figure.js';
import { renderBatch, saveBatchSummary, copyBatchSummary } from './batch.js';
import { renderDay, hasDaySummary, saveDaySummary, copyDaySummary } from './day.js';
import { renderStack, hasStackResults, saveStackResults, copyStackResults } from './stack.js';
import { renderAutoFind, canExportAutoFind, exportAutoFind } from './autofind.js';
import { workspaceActions } from './workspaceactions.js';
import { matches, settingsText, SEARCH_HELP } from './libsearch.js';
import { sameParticle } from './places.js';
import { modelName } from './modelinfo.js';
import { toolsFor, rank, reveal, locate } from './tools.js';
import { tagName } from './mapmarks.js';
import { sectionOf } from './sections.js';
import { comeIn, rememberMarks, slideMarks } from './motion.js';
import { startTooltips } from './tooltip.js';
import { readUi, setUi, applyUi } from './layout.js';
import { renderDock, renderPops, popLayer, refreshViews, follow } from './dock.js';
import { thumb, forgetPreview } from './previews.js';
import { openCustomize } from './customize.js';

const app = document.getElementById('app');
const els = {};

// ------------------------------------------------------------------ boot
async function boot() {
  const info = await call('app_info');
  S.version = info.version; S.desktop = info.desktop; S.settings = info.settings;
  S.home = info.home;
  document.documentElement.dataset.theme = S.settings.theme === 'light' ? 'light' : 'dark';
  startTooltips();
  if (S.desktop && S.settings.zoom && S.settings.zoom !== 1) call('zoom', { factor: S.settings.zoom }, { quiet: true }).catch(() => {});
  S.ui = readUi(S.settings.ui);
  Object.assign(S.library, { sort: 'date', type: 'all', ...S.settings.library_nav });
  S.library.folder = S.settings.recent_folders?.[0] || null;
  buildShell();
  if (S.library.folder) await openFolder(S.library.folder, { remember: false }).catch(() => { S.library.folder = null; });
  for (const p of info.pending_open || []) await openPath(p);
  render();
  setInterval(pollPending, 1500);
  setInterval(watchTick, 3000);
}

function buildShell() {
  els.top = h('header', { class: 'topbar' });
  els.lib = h('aside', { class: 'library' });
  els.main = h('main', { class: 'main' });
  els.insp = h('aside', { class: 'inspector' });
  els.inspHandle = h('div', { class: 'resize-handle insp-resize hidden', title: 'Drag to resize · double-click to reset', onmousedown: (e) => startResize(e, 'inspector'), ondblclick: () => setPanelWidth('inspector', window.innerWidth < 1500 ? 300 : 350, true) });
  els.dock = h('section', { class: 'dock', 'aria-label': 'Live pictures' });
  els.dockHandle = h('div', { class: 'resize-handle dock-resize', title: 'Drag to resize, all the way to hide · double-click to reset', onpointerdown: resizeDock, ondblclick: () => setUi({ dockH: 218 }) });
  els.center = h('div', { class: 'center' }, els.main, els.dockHandle, els.dock);
  els.full = h('div', { class: 'full' });
  els.status = h('footer', { class: 'status' });
  els.body = h('div', { class: 'body' }, els.lib, els.center, els.inspHandle, els.insp, els.full);
  mount(app, els.top, els.body, els.status, popLayer());
  onBusy(() => renderStatus());
  subscribe((what) => (what === 'insp' ? renderInspectorOnly() : render()));
  // Closing the window with unsaved work asks first (where the host honours beforeunload).
  window.addEventListener('beforeunload', (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });
  subscribe(() => { document.title = `${isDirty() ? '● ' : ''}SmartFitter`; });
}

let renderQueued = false, shownView = null;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    // performance.measure entries (sf:library, sf:view, sf:chrome) make slow redraws visible in DevTools.
    performance.mark('sf:render');
    rememberMarks();
    applyUi(app, els.body);
    renderLibrary();
    performance.measure('sf:library', 'sf:render');
    performance.mark('sf:view');
    const v = S.view;
    const analyze = v === 'analyze' || v === 'home';
    els.center.classList.toggle('hidden', !analyze);
    els.center.classList.toggle('no-dock', !S.ui.showDock || v !== 'analyze' || !active());
    els.insp.classList.toggle('hidden', !(v === 'analyze' && active()));
    els.full.classList.toggle('hidden', analyze);
    if (v === 'home' || (v === 'analyze' && !active())) renderHome(els.main);
    else if (v === 'analyze') { renderAnalyze(els.main, els.insp); }
    else if (v === 'compare') renderCompare(els.full);
    else if (v === 'figure') renderFigure(els.full);
    else if (v === 'batch') renderBatch(els.full);
    else if (v === 'day') renderDay(els.full);
    else if (v === 'stack') renderStack(els.full);
    else if (v === 'autofind') renderAutoFind(els.full);
    performance.measure('sf:view', 'sf:view');
    performance.mark('sf:chrome');
    renderDock(els.dock); renderPops(); refreshViews();
    renderTop();
    applyPanelWidths();
    renderStatus();
    slideMarks();
    if (shownView !== v) { if (shownView !== null) comeIn(analyze ? els.center : els.full); shownView = v; }
    performance.measure('sf:chrome', 'sf:chrome');
  });
}

function renderInspectorOnly() {
  const f = active();
  if (S.view === 'analyze' && f) {
    rememberMarks(); renderInspector(f, els.insp); slideMarks(); applyPanelWidths(); renderPops();
  } else render();
}

// Shared list for the Start-screen card and the "?" overlay.
const SHORTCUTS = [['Open files', 'Ctrl O'], ['Add files', 'Ctrl Shift O'], ['Search files / commands', 'Ctrl K'], ['Command palette', 'Ctrl Shift P'], ['Run fit · robust fit', 'Ctrl F · Ctrl Shift F'], ['Save/export workspace · save session', 'Ctrl S · Ctrl Shift S'],
  ['Open session', 'Ctrl Alt O'], ['Undo · redo', 'Ctrl Z · Ctrl Y'], ['Copy workspace figure/table', 'Ctrl Shift C'], ['Reset plot view', 'Ctrl Home'], ['Interface larger · smaller · normal', 'Ctrl + · Ctrl − · Ctrl 0'], ['Runs · pictures · tools on or off', 'Ctrl B · Ctrl J · Ctrl I'], ['Only the plot', 'Ctrl .'], ['Inspector tabs', 'Alt 1–7'], ['Next · previous library file', 'Alt Down · Alt Up'], ['Clear selection / search', 'Esc'], ['This shortcut list', '?']];
// Mouse and modifier gestures with no visible button; listed so they can be discovered.
const MOUSE_TIPS = [['Compare a file on the plot', 'Drag it from the Library onto the plot'], ['Select several Library files', 'Ctrl/Shift-click'],
  ['File menu (Compare set, baseline, show in folder)', 'Right-click a Library file'], ['Library: open · parent folder', 'Enter · Backspace'], ['Plot menu (edit, copy, cuts, exclude pins)', 'Right-click the plot'],
  ['Pin a data point · pin several', 'Click · Ctrl/Shift-click'], ['Zoom · reset zoom', 'Scroll wheel · double-click empty plot'], ['Hide/show a series', 'Click its legend entry'],
  ['Series colour, line and marker', 'Alt-click its legend entry'], ['Rename a title, axis or legend label', 'Double-click it'], ['Move legend, results box or annotation', 'Drag it'], ['Move a map’s cut line', 'Drag it'],
  ['± SEM / Smoothed / Iterations on the main file only', 'Alt-click the chip'], ['Reorder compared files', 'Drag ⋮⋮ in the Series panel'], ['Reorder figure panels', 'Drag a panel row'],
  ['Select several spots (2D)', 'Ctrl/Shift-click rows'], ['Reset a side panel’s width', 'Double-click its edge']];
const keyCaps = (b) => h('span', { class: 'caps' }, b.split(' · ').map((k) => h('span', { class: 'kbd' }, k)));
const tipRows = (rows) => rows.flatMap(([a, b]) => [h('span', { class: 'k' }, a), h('span', { class: 'dim' }, b)]);

function currentWorkspaceActions() {
  const view = S.view;
  return workspaceActions(S.view, {
    analysis: !!active(), figure: !!S.figure.panels.length,
    trend: view === 'compare' && hasCompareTrend(), overlay: view === 'compare' && hasCompareOverlay(),
    day: view === 'day' && hasDaySummary(), stack: view === 'stack' && hasStackResults(),
    batch: !!S.batch.rows.length, autofind: view === 'autofind' && canExportAutoFind(),
    session: !!Object.keys(S.files).length || !!S.figure.panels.length,
  }, {
    analysis_save: () => saveResults(active()), analysis_copy: () => copyFigure(active()),
    figure_save: () => {
      const rect = els.top.querySelector('.workspace-save')?.getBoundingClientRect();
      contextMenu(rect?.left || 20, rect?.bottom || 50, ['svg', 'png', 'pdf'].map((kind) => ({
        label: `Export figure as ${kind.toUpperCase()}…`, run: () => exportFigure(kind).catch((e) => toast(e.message, 'err')),
      })));
    },
    figure_copy: () => exportFigure('copy'), trend_save: saveCompareTrend, overlay_copy: copyCompareOverlay,
    day_save: saveDaySummary, day_copy: copyDaySummary, stack_save: saveStackResults, stack_copy: copyStackResults,
    batch_save: saveBatchSummary, batch_copy: copyBatchSummary, autofind_save: exportAutoFind, session_save: saveSessionAs,
  });
}

async function performWorkspaceAction(kind) {
  const action = currentWorkspaceActions()[kind];
  if (!action?.enabled) { toast(action ? `No results available to ${action.label.toLowerCase()}.` : 'Copy is unavailable in this workspace.'); return; }
  try { await action.run(); } catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ top bar
function renderTop() {
  const pane = (k, ic, words, keys) => h('button', { class: `ibtn ${S.ui[k] ? 'lit' : ''}`, title: `${words} (${keys})`, 'aria-label': words, 'aria-pressed': String(S.ui[k]), onclick: () => togglePane(k) }, icon(ic, 17));
  const nav = [['analyze', 'Analyze'], ['compare', 'Compare'], ['figure', 'Figure'], ['day', 'Day'], ['stack', 'Stacks'], ['autofind', 'AutoFind'], ['batch', 'Batch']];
  const save = currentWorkspaceActions().save;
  mount(els.top,
    h('div', { class: 'brand', title: isDirty() ? 'Start screen · unsaved changes since the last session save (Ctrl+Shift+S)' : 'Start screen', onclick: () => { S.view = 'home'; emit(); } }, icon('logo', 21), h('span', { class: 'brand-name' }, 'SmartFitter'),
      h('span', { class: `dirty-dot ${isDirty() ? '' : 'off'}`, ...(isDirty() ? { role: 'img', 'aria-label': 'Unsaved changes' } : { 'aria-hidden': 'true' }) })),
    h('nav', { class: 'nav', 'aria-label': 'Workspaces' }, nav.map(([k, l]) => h('button', { class: S.view === k || (k === 'analyze' && S.view === 'home' && active()) ? 'on' : '', onclick: () => { S.view = k; emit(); } }, l))),
    h('div', { class: 'sp' }),
    h('button', { class: 'search-btn', title: 'Files, commands and tools. Ctrl+Shift+P opens this from anywhere; Ctrl+K too, or goes to the Library’s filter first when that is on the screen.', onclick: () => openPalette() }, icon('search', 13), h('span', {}, 'Search'), h('span', { class: 'kbd' }, S.view === 'analyze' && !S.libCollapsed ? 'Ctrl Shift P' : 'Ctrl K')),
    h('div', { class: 'tgroup' },
      h('button', { class: 'ibtn', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', disabled: !canUndo(), onclick: undo }, icon('undo', 15)),
      h('button', { class: 'ibtn', title: 'Redo (Ctrl+Y)', 'aria-label': 'Redo', disabled: !canRedo(), onclick: redo }, icon('redo', 15)),
      h('button', { class: 'ibtn', title: isLight() ? 'Dark theme' : 'Light theme', 'aria-label': isLight() ? 'Dark theme' : 'Light theme', onclick: toggleTheme }, icon(isLight() ? 'moon' : 'sun', 15)),
      h('button', { class: 'ibtn', title: 'Keyboard shortcuts (?)', 'aria-label': 'Keyboard shortcuts', onclick: openShortcuts }, '?')),
    h('div', { class: 'tgroup' }, pane('showLib', S.ui.libSide === 'left' ? 'paneL' : 'paneR', 'Runs', 'Ctrl+B'), pane('showDock', 'paneB', 'Pictures', 'Ctrl+J'), pane('showTools', S.ui.toolSide === 'left' ? 'paneL' : 'paneR', 'Tools', 'Ctrl+I'),
      h('button', { class: 'ibtn', title: 'Customize the window: arrangement, panels, look, motion', 'aria-label': 'Customize', onclick: openCustomize }, icon('customize', 17))),
    h('button', { class: 'btn', title: 'Open files (Ctrl+O) · add files (Ctrl+Shift+O)', onclick: openFilesDialog }, icon('open', 14), 'Open'),
    h('button', { class: 'btn primary workspace-save', title: `${save.title} (Ctrl+S)`, disabled: !save.enabled, onclick: () => performWorkspaceAction('save') }, icon('save', 14), save.label));
}

// Shows or hides one side. On the other pages the panels belong to the page, so only Analyze has them.
let before = null;
export function togglePane(k) {
  if (k === 'showLib' && S.ui.showLib && libFolded()) { S.libCollapsed = false; emit(); return; }
  setUi({ [k]: !S.ui[k] });
}
export function toggleAll() {
  const keys = ['showLib', 'showDock', 'showTools', 'showStatus'];
  if (keys.some((k) => S.ui[k])) { before = Object.fromEntries(keys.map((k) => [k, S.ui[k]])); setUi(Object.fromEntries(keys.map((k) => [k, false]))); }
  else setUi(before || Object.fromEntries(keys.map((k) => [k, true])));
}

// Size of the interface. The app window has no zoom of its own, so it is set there; a browser keeps its own Ctrl + and −.
const ZOOMS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
export async function zoomBy(step) {
  if (!S.desktop) { toast('In a browser, use its own zoom (Ctrl + and Ctrl −).'); return; }
  const now = S.settings.zoom || 1, i = ZOOMS.reduce((best, z, k) => (Math.abs(z - now) < Math.abs(ZOOMS[best] - now) ? k : best), 0);
  const factor = step ? ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + step))] : 1;
  if (await call('zoom', { factor }, { quiet: true })) { S.settings.zoom = factor; toast(`Interface size ${Math.round(factor * 100)} %`, 'ok'); }
}
const isLight = () => document.documentElement.dataset.theme === 'light';
export function toggleTheme() {
  const theme = isLight() ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  S.settings.theme = theme; call('settings_set', { patch: { theme } }, { quiet: true });
  emit();
}

function renderStatus() {
  const f = active();
  const { count, label } = busyState();
  const busy = count > 0 ? h('span', { class: 'row busy', role: 'status' }, h('span', { class: 'spinner' }), `${label || 'Working'}${count > 1 ? ` · ${count} running` : ''}`) : null;
  mount(els.status,
    h('span', {}, `${Object.keys(S.files).length} file${Object.keys(S.files).length === 1 ? '' : 's'} open${f ? ` · ${detLabel(f, f.detector)} · ${f.mode}` : ''}`),
    S.library.watching ? h('span', { class: 'row', style: 'gap:5px;color:var(--ok)' }, h('span', { class: 'watch-dot' }), 'Watching folder') : null,
    busy, statusLine(),
    h('span', { class: 'sp' }),
    h('span', { title: 'Press ? for all shortcuts' }, '? shortcuts'),
    h('span', { class: 'mono' }, `v${S.version}`));
}

// ------------------------------------------------------------------ library
export async function openFolder(path, { remember = true } = {}) {
  const listing = await call('list_dir', { path }, { label: 'Reading folder' });
  const old = S.library.folder;
  if (old !== listing.path) {
    if (old) libScrolls[old] = libScroll;
    libScroll = libScrolls[listing.path] || 0;
    libSelected.clear(); libAnchor = null; libFocus = null;
  }
  S.library.folder = listing.path;
  S.library.listing = listing;
  const seen = S.library.seen[listing.path] || {};
  if (!S.library.seen[listing.path]) listing.files.forEach((f) => { seen[f.path] = f.mtime; });
  S.library.seen[listing.path] = seen;
  if (remember) { S.settings = await call('remember', { kind: 'recent_folders', path: listing.path }); call('settings_set', { patch: { last_dir: listing.path } }, { quiet: true }); }
  // Newest first: those rows are at the top of the list.
  requestPeeks([...listing.files, ...groupFiles(listing)].sort((a, b) => rowTime(b) - rowTime(a)).map((f) => f.path));
  emit();
}
const groupFiles = (listing) => (listing?.groups || []).flatMap((g) => g.files);
// When a listed file was measured (s): the start recorded in it, else the time in its name, else its save time. The
// folder listing brings the starts of files read before; those of new files are taken over together once the folder
// has been read (takeStarts), so rows do not move while it is being read.
const rowTime = (f) => { const t = acquisitionTime(f, f.path); return Number.isFinite(t) ? t / 1000 : f.mtime; };
const takeStarts = (listing) => [...(listing?.files || []), ...groupFiles(listing)].forEach((f) => { f.started = S.library.peeks[f.path]?.started ?? f.started; });
const listedFiles = new WeakMap(); // listing -> Map(path -> file)
function listedFile(path) {
  const listing = S.library.listing;
  if (!listing) return null;
  if (!listedFiles.has(listing)) listedFiles.set(listing, new Map([...listing.files, ...groupFiles(listing)].map((f) => [f.path, f])));
  return listedFiles.get(listing).get(path) || null;
}

const peekQueue = new Set();
const flushPeeks = debounce(async () => {
  const paths = [...peekQueue].slice(0, 40);
  paths.forEach((p) => peekQueue.delete(p));
  if (!paths.length) return;
  try {
    const res = await call('peek', { paths }, { quiet: true, label: 'Scanning files' });
    res.forEach((r) => { S.library.peeks[r.path] = r; });
    if (!peekQueue.size) takeStarts(S.library.listing);
    // Day lists the same scanned details, so it has to follow the scan too.
    if (S.view === 'day') emit(); else renderLibrary();
  } catch (e) { /* keep going */ }
  if (peekQueue.size) flushPeeks();
  // A map offers the scans taken on it, which are only known once the folder has been read.
  else if (S.view === 'analyze' && active()?.info.dim === 'scan2d') emit();
}, 30);
// The latest request is read first: it is what is on the screen now.
export function requestPeeks(paths) {
  const waiting = [...peekQueue];
  peekQueue.clear();
  [...paths.filter((p) => !S.library.peeks[p]), ...waiting].forEach((p) => peekQueue.add(p));
  flushPeeks();
}

function fileMatches(p, info) {
  const lib = S.library;
  const chip = lib.chip;
  if (chip === '1d' && !(info.dim === 'time' || info.dim === 'scan1d') ) return false;
  if (chip === '1d' && info.type === 'TimeTrace') return false;
  if (chip === '2d' && info.dim !== 'scan2d') return false;
  if (chip === 'tt' && info.type !== 'TimeTrace') return false;
  if (chip === 'fitted' && !(S.files[p] && Object.keys(S.files[p].fit).length)) return false;
  if (lib.type && lib.type !== 'all' && info.type !== lib.type) return false;
  const meta = listedFile(p);
  const date = meta ? new Date(rowTime(meta) * 1000).toLocaleDateString('sv-SE') : '';
  const hay = `${basename(p)} ${dirname(p)} ${info.type || ''} ${info.tag || ''} ${info.dim || ''} ${info.notes || ''} ${info.sequence || ''} ${date} ${meta ? fmtDate(rowTime(meta)) : ''} ${(Array.isArray(info.detectors) ? info.detectors.length : info.detectors) > 1 ? 'dual detector2' : ''}`.toLowerCase();
  return matches(lib.filter, info, hay);
}

// Status chips for a Library row: what would otherwise need the file opened to find out.
function statusChips(p, info, f, checkpointOf) {
  const chips = [];
  const fit = f?.fit?.[f.detector];
  if (fit) chips.push(f.fitStale ? ['warn', 'stale fit', 'Settings changed since this fit; refit to update it'] : [{ FAIL: 'bad', WARN: 'warn' }[fit.status] || 'ok', `fit R² ${fmt(fit.r2, 3)}`, `${modelName(fit.model, fit.params)} · ${fit.status || 'fitted'}; current with the file's settings`]);
  const failed = Object.keys(f?.info?.detector_errors || {});
  if (failed.length) chips.push(['bad', `${failed.map((d) => detLabel(f, d)).join(', ')} failed`, Object.values(f.info.detector_errors).join('\n')]);
  const [done, target] = String(info.iterations || '').split('/').map(Number);
  if (Number.isFinite(done) && Number.isFinite(target) && target > 0 && done < target) chips.push(['warn', `partial ${done}/${target}`, info.stopped ? `Stopped early: ${info.stopped}` : 'Run stopped or still acquiring: fewer iterations than planned']);
  if (checkpointOf) chips.push(['dim', 'checkpoint', `Checkpoint of ${checkpointOf}: its iterations are also in the final file, so do not pool both`]);
  else if (isCheckpoint(basename(p))) chips.push(['dim', 'checkpoint', 'Checkpoint; no final file for this run in this folder yet']);
  return chips.map(([kind, text, title]) => h('span', { class: `chip-s ${kind}`, title }, text));
}

// The date and time in front of a name are left out when the row already says them (the name's time may be a minute or two off).
function rowName(p, meta) {
  const name = basename(p), m = /^(\d\d)(\d\d)_(\d\d)(\d\d)_(?=.)/.exec(name), d = m && meta?.mtime ? new Date(rowTime(meta) * 1000) : null;
  return d && d.getMonth() + 1 === +m[1] && d.getDate() === +m[2] && Math.abs(d.getHours() * 60 + d.getMinutes() - (+m[3] * 60 + +m[4])) <= 3 ? name.slice(m[0].length).replace(/_checkpoint(?=\.mat$|$)/i, '') : name;
}
const stamp = (sec) => `${fmtDate(sec)} ${new Date(sec * 1000).toLocaleTimeString('en-GB')}`;
function fileRow(p, meta, { checkpointOf = null, child = false } = {}) {
  const info = S.files[p]?.info || S.library.peeks[p] || {};
  const f = S.files[p];
  const isPrimary = S.primary === p && S.view === 'analyze';
  const prim = active();
  const canOverlay = prim && prim.path !== p && comparable(info, prim.info);
  const compared = !!prim && S.overlays.some((q) => q !== prim.path && comparable(S.files[q]?.info, prim.info));
  const inComparison = compared && S.overlays.includes(p) && !!S.files[p] && p !== prim.path;
  const newer = S.library.newSince[p];
  const sub = [];
  const when = !meta?.mtime ? null : Number.isFinite(meta.started) ? `Started ${stamp(meta.started)}, saved ${stamp(meta.mtime)}`
    : `Saved ${stamp(meta.mtime)}${rowTime(meta) !== meta.mtime ? '; the time shown is the one in the file name' : ''}`;
  if (meta?.mtime) sub.push(fmtTime(rowTime(meta)));
  if (info.grid) sub.push(mapSize(info));
  else if (info.points) sub.push(`${info.points} pts`);
  if ((Array.isArray(info.detectors) ? info.detectors.length : info.detectors) > 1) sub.push('2 detectors');
  if (info.iterations && info.iterations !== '/') sub.push(`${info.iterations} it`);
  if (info.error) sub.push(info.stopped ? 'no data, stopped early' : 'unreadable');
  const chips = statusChips(p, info, f, checkpointOf);
  const recorded = settingsText(info) ? `${settingsText(info)}\n` : '';
  return h('div', {
    class: `frow ${isPrimary ? 'sel primary' : ''} ${inComparison ? 'compared' : ''} ${libSelected.has(p) ? 'multi-sel' : ''} ${newer ? 'newfile' : ''} ${checkpointOf || child ? 'cp-child' : ''}`,
    style: inComparison ? `--series:${filePresentation(prim, S.files[p]).color}` : null,
    title: info.error ? `${p}\n${info.error}` : isPrimary ? `${p}\n${recorded}${compared ? 'Main file of this comparison' : 'Open now'} · Ctrl/Shift-click to select several` : inComparison ? `${p}\n${recorded}Click to make this the main file (the comparison stays) · right-click for more`
      : `${p}\n${recorded}Click to open${compared ? ' on its own (this comparison is kept for when you come back)' : ''} · Ctrl/Shift-click to select several, then Compare selected`, 'data-path': p, tabindex: 0,
    onfocus: () => { libFocus = p; },
    // Drag onto the plot (compare), the Compare set or the Figure composer; a multi-selection drags together.
    draggable: 'true',
    ondragstart: (e) => {
      const paths = libSelected.has(p) && libSelected.size > 1 ? [...libSelected] : [p];
      e.dataTransfer.setData(SF_PATHS, JSON.stringify(paths));
      e.dataTransfer.setData('text/plain', paths.join('\n'));
      e.dataTransfer.effectAllowed = 'copy';
    },
    onkeydown: libraryKeys,
    onclick: (e) => {
      if (e.target.closest('label,button,input')) return;
      libFocus = p;
      if (e.ctrlKey || e.metaKey || e.shiftKey) { selectLibraryFile(p, e); return; }
      libSelected.clear(); libAnchor = p;
      if (inComparison) { makePrimary(prim, S.files[p]); return; }
      openPath(p);
    },
    oncontextmenu: (e) => { e.preventDefault(); fileMenu(e, p); },
  },
  S.ui.libView === 'text' ? tag(info.tag) : h('div', { class: 'pic-tag' }, thumb(p, ...(S.ui.libView === 'grid' ? [150, 88] : [62, 40])), tag(info.tag)),
  h('div', { class: 'ftext' }, fileLabel(rowName(p, meta)),
    h('div', { class: 'sub ellip', title: when }, [isPrimary ? (compared ? '' : 'Primary') : f && !inComparison ? 'Open' : '', newer ? 'New' : '', ...sub].filter(Boolean).join(' · ')),
    chips.length ? h('div', { class: 'chips-s' }, chips) : null),
  canOverlay || (compared && isPrimary) ? compareToggle(p, prim, isPrimary) : null);
}

// Library compare toggle: a full-height button that is one glyph wide until its row is pointed at, so file names
// stay readable. "+ Compare" adds the file to the plot, "✓ Compared" (in its series colour) removes it.
function compareToggle(p, prim, isPrimary) {
  if (isPrimary) return h('span', { class: 'lib-compare is-main', title: 'Main file of this comparison: it drives the Fit and Process tabs' }, 'Main');
  const on = S.overlays.includes(p) && !!S.files[p];
  const color = on ? filePresentation(prim, S.files[p]).color : null;
  return h('button', { class: `lib-compare ${on ? 'on' : ''}`, style: color ? `--series:${color}` : null, 'aria-pressed': String(on), 'aria-label': `${on ? 'Remove' : 'Compare'} ${basename(p)}`,
    title: on ? 'Compared on the plot · click to remove' : `Compare: overlay on the ${basename(prim.path).replace(/\.mat$/i, '')} plot (keeps it as the main file)`,
    onclick: async (e) => {
      e.stopPropagation(); e.currentTarget.disabled = true;
      try { commit(on ? 'remove comparison' : 'add comparison'); if (on) removeOverlay(p); else { await addOverlay(p); requestPeeks([p]); } }
      catch (err) { toast(`Cannot compare: ${err.message}`, 'err'); emit(); }
    } }, on ? '✓' : '+', h('span', { class: 'lc-text' }, on ? 'Compared' : 'Compare'));
}

async function compareTogether(picked) {
  if (!active() || !comparable(S.files[picked[0]]?.info || S.library.peeks[picked[0]], active().info)) { await openPath(picked.shift()); if (!active() || kindOf(active()) === '2d') return; }
  commit('compare selected');
  for (const p of picked) { if (p === active().path) continue; try { await addOverlay(p); } catch (e) { toast(`Cannot compare: ${e.message}`, 'err'); } }
}

// The other runs of this kind on the same particle, from the stage positions of the folder's files.
function particleEntry(p, info) {
  if (!info.stage) return null;
  const infos = Object.fromEntries([...(S.library.listing?.files || []), ...groupFiles(S.library.listing)].map((f) => f.path).map((q) => [q, S.library.peeks[q]]).filter(([, i]) => i));
  const runs = infos[p] ? sameParticle(p, infos) : [];
  if (runs.length < 2) return null;
  return { label: `Compare all ${runs.length} ${tagName(info.tag)} runs of this particle`, run: () => compareRuns(runs) };
}
// The first run becomes the main file, the others are laid over it.
export async function compareRuns(runs) {
  await openPath(runs[0]); S.overlays = [];
  await compareTogether(runs.slice(1));
}

function fileMenu(e, p) {
  const prim = active(), info = S.files[p]?.info || S.library.peeks[p] || {};
  const canCompare = prim && prim.path !== p && comparable(info, prim.info);
  const on = S.overlays.includes(p) && !!S.files[p];
  contextMenu(e.clientX, e.clientY, [
    { label: on && canCompare ? 'Open on its own' : 'Open', run: () => openPath(p) },
    canCompare && on ? { label: 'Make main file (keep comparison)', run: () => makePrimary(prim, S.files[p]) } : null,
    canCompare ? { label: on ? 'Remove from comparison' : 'Compare on current plot', run: async () => { commit(on ? 'remove comparison' : 'add comparison'); try { if (on) removeOverlay(p); else await addOverlay(p); } catch (err) { toast(`Cannot compare: ${err.message}`, 'err'); } } } : null,
    particleEntry(p, info),
    { label: S.compare.source === 'custom' ? 'Add to custom Compare set' : 'Add to a custom Compare set (separate from Analyze)', run: async () => { const f=await openFile(p,{primary:false}); useCustomCompare(); addCompareItem(f); toast('Added to the custom Compare set.'); emit(); } },
    active() && active().path !== p ? { label: 'Subtract from current file (baseline)', run: async () => { await openFile(p, { primary: false }); const f = active(); const { setProc } = await import('./analyze.js'); setProc(f, { baseline: { path: p, detector: f.detector } }, 'baseline file'); } } : null,
    { label: 'Show in folder', run: () => call('reveal', { path: p }) },
    { label: 'Copy path', run: () => navigator.clipboard.writeText(p).then(() => toast('Path copied')) },
    S.files[p] ? { label: 'Close file', run: () => closeFile(p) } : null,
    Object.keys(S.files).length > 1 ? { label: 'Close all open files', run: closeAllFiles } : null,
  ]);
}

// Unsaved-work guard: run `go` directly when nothing would be lost, otherwise confirm first.
function confirmDiscard(question, go, detail = '') {
  if (!isDirty()) return go();
  confirmBox(question, `${detail ? `${detail} ` : ''}There are changes since the last session save. Save a session (Ctrl+Shift+S) to keep them.`,
    [['Discard and continue', go, 'danger'], ['Save session…', async () => { if (await saveSessionAs()) go(); }, 'primary']]);
}

function closeFile(p) {
  const f = S.files[p];
  const unsaved = f && (Object.keys(f.fit).length || Object.keys(f.iterationFits || {}).length || f.pins?.length);
  if (unsaved && isDirty()) return confirmDiscard(`Close ${f.info.name}?`, () => closeFileNow(p), 'Its fits and analysis settings will be discarded.');
  closeFileNow(p);
}
function closeFileNow(p) {
  delete S.files[p];
  S.overlays = S.overlays.filter((q) => q !== p);
  S.compare.set = S.compare.set.filter((q) => (S.compare.items?.[q]?.path || q) !== p);
  S.library.extra = S.library.extra.filter((q) => q !== p);
  if (S.primary === p) S.primary = Object.keys(S.files)[0] || null;
  emit();
}

function closeAllFiles() {
  const n = Object.keys(S.files).length;
  if (!n) return;
  const fitted = Object.values(S.files).filter((f) => Object.keys(f.fit).length || S.compare.set.some(id=>(S.compare.items?.[id]?.path || id)===f.path && S.compare.results[id])
    || Object.keys(f.iterationFits || {}).length || Object.keys(f.iterationSensitivity || {}).length).length;
  const go = () => {
    S.files = {}; S.overlays = []; S.compare.set = []; S.compare.results = {}; S.compare.items = {}; S.compare.global = null; S.library.extra = []; S.primary = null;
    markClean(); emit(); toast(`Closed ${n} file${n === 1 ? '' : 's'}.`);
  };
  const which = n === 1 ? 'Close the open file?' : `Close all ${n} open files?`;
  if (!fitted) return confirmDiscard(which, go);
  confirmBox(which, `${n === 1 ? 'It has' : fitted === n ? 'All of them have' : `${fitted} of them ${fitted === 1 ? 'has' : 'have'}`} fit results. They are lost unless you saved them (Ctrl+S) or saved a session (Ctrl+Shift+S). The data files stay as they are.`,
    [[n === 1 ? 'Close it' : 'Close all', go, 'danger']]);
}

// Subfolder list: drag its bottom edge to resize (CSS resize: vertical); the height is remembered.
function resizableFolderList(rows) {
  const el = h('div', { class: 'lib-folders-list', style: S.library.foldersHeight ? `height:${S.library.foldersHeight}px` : '' }, rows);
  // The native resize grip sets an inline height; store it when the drag ends.
  el.addEventListener('mouseup', () => {
    const px = parseFloat(el.style.height);
    if (px > 0 && px !== S.library.foldersHeight) { S.library.foldersHeight = Math.round(px); saveLibraryPrefs(); }
  });
  return el;
}

// The library list is rebuilt on every render; remember its scroll so clicking a file doesn't jump to the top.
let libScroll = 0;
const libScrolls = {}, libSelected = new Set();
let libAnchor = null, libFocus = null;
const saveLibraryPrefs = debounce(() => {
  const { filter, chip, sort, type, foldersHeight, mergeRehone } = S.library;
  S.settings.library_nav = { filter, chip, sort, type, foldersHeight, mergeRehone };
  call('settings_set', { patch: { library_nav: S.settings.library_nav } }, { quiet: true }).catch(() => {});
}, 200);

function selectLibraryFile(p, e) {
  const paths = [...els.libList.querySelectorAll('.frow')].map((r) => r.dataset.path);
  if (e.shiftKey && paths.includes(libAnchor)) {
    const a = paths.indexOf(libAnchor), b = paths.indexOf(p);
    if (!e.ctrlKey && !e.metaKey) libSelected.clear();
    paths.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((q) => libSelected.add(q));
  } else { libSelected.has(p) ? libSelected.delete(p) : libSelected.add(p); libAnchor = p; }
  renderLibrary();
}
function libraryKeys(e) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.target.type === 'checkbox') return;
  const rows = [...els.libList.querySelectorAll('.frow')];
  const i = rows.findIndex((r) => (r.dataset.path || r.dataset.group) === libFocus);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const r = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (r) { r.focus(); r.scrollIntoView({ block: 'nearest' }); }
  } else if (e.key === 'Enter' && libFocus) openPath(libFocus);
  else if (e.key === 'Backspace' && S.library.listing?.parent) openFolder(S.library.listing.parent);
  else if (e.key === 'Escape') { libSelected.clear(); renderLibrary(); }
  else return;
  e.preventDefault(); e.stopPropagation();
}
function breadcrumbs(path) {
  const p = path.replace(/\//g, '\\');
  const root = p.match(/^(?:[A-Za-z]:\\|\\\\[^\\]+\\[^\\]+\\?)/)?.[0] || '';
  const parts = p.slice(root.length).split('\\').filter(Boolean);
  let current = root;
  return h('div', { class: 'breadcrumbs', title: path, 'aria-label': 'Folder path' },
    root ? h('button', { onclick: () => openFolder(root), title: root }, root.replace(/\\$/, '')) : null,
    parts.slice(0, -1).map((name) => {
      current = `${current.replace(/\\$/, '')}\\${name}`;
      const target = current;
      return [h('span', { class: 'dim' }, '›'), h('button', { title: target, onclick: () => openFolder(target) }, name)];
    }));
}

// In a small window the plot needs the room more than the file list; the rail still opens files, and one click brings the list back.
const SMALL = 1120;
const libFolded = () => S.libCollapsed ?? (window.innerWidth < SMALL && S.view === 'analyze' && !!active());

function renderLibrary() {
  const focused = els.lib.contains(document.activeElement) ? document.activeElement : null;
  const focusId = focused?.id, focusPath = focused?.closest('.frow')?.dataset.path;
  const cursor = focused?.tagName === 'INPUT' && focused.type === 'text' ? [focused.selectionStart, focused.selectionEnd] : null;
  const folderTop = els.lib.querySelector('.lib-folders-list')?.scrollTop || 0;
  const lib = S.library;
  if (libFolded() || !['analyze', 'home'].includes(S.view)) {
    els.lib.className = `library rail`;
    mount(els.lib, h('button', { class: 'ibtn', title: 'Show library', 'aria-label': 'Show library', onclick: () => { S.libCollapsed = false; if (!['analyze', 'home'].includes(S.view)) S.view = 'analyze'; emit(); } }, icon('folder', 18)),
      Object.keys(S.files).slice(0, 14).map((p) => h('button', { class: 'ibtn', title: `${basename(p)}
Click to open · drag onto the Compare set, Figure panels or the plot`, style: S.primary === p ? 'background:var(--sel)' : '', draggable: 'true', ondragstart: (e) => { e.dataTransfer.setData(SF_PATHS, JSON.stringify([p])); e.dataTransfer.effectAllowed = 'copy'; }, onclick: () => openPath(p) }, thumb(p, 48, 32, 'rail'), h('span', { class: 'rail-id' }, railId(p)))));
    return;
  }
  els.lib.className = `library view-${S.ui.libView}`;
  const listing = lib.listing;
  const chips = [['all', 'All'], ['1d', '1D'], ['2d', '2D'], ['tt', 'Trace'], ['fitted', 'Fitted']];
  const filterEl = h('input', { class: 'field', type: 'text', id: 'lib-filter', placeholder: 'Name, notes, date, 488>50', title: SEARCH_HELP, value: lib.filter, 'aria-label': 'Filter files' });
  const refreshFilter = debounce(renderLibList, 120);
  filterEl.addEventListener('input', () => { lib.filter = filterEl.value; saveLibraryPrefs(); refreshFilter(); filterEl.closest('.lib-search')?.classList.toggle('active', !!lib.filter); });
  filterEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const first = els.libList.querySelector('.frow'); if (first) first.click(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); openPalette(filterEl.value); return; } // a second Ctrl+K searches everything
    if (e.key === 'Escape') { lib.filter = ''; filterEl.value = ''; saveLibraryPrefs(); renderLibList(); filterEl.blur(); }
    if (!e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const rows = els.libList.querySelectorAll('.frow');
      const row = e.key === 'ArrowDown' ? rows[0] : rows[rows.length - 1];
      row?.focus(); row?.scrollIntoView({ block: 'nearest' }); e.preventDefault();
    }
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
  });
  els.libList = h('div', { class: 'lib-list' });
  els.libList.addEventListener('scroll', () => { if (els.libList.clientHeight > 0) { libScroll = els.libList.scrollTop; if (lib.folder) libScrolls[lib.folder] = libScroll; } });
  const types = [...new Set([...Object.values(lib.peeks), ...Object.values(S.files).map((f) => f.info)].map((i) => i.type).filter(Boolean))].sort();
  if (lib.type !== 'all' && lib.type && !types.includes(lib.type)) types.push(lib.type);
  mount(els.lib,
    h('div', { class: 'lib-head' },
      h('div', { class: 'row', style: 'gap:2px' },
        h('span', { class: 'lib-title ellip', title: listing?.path || '' }, listing?.name || 'Library'),
        listing ? h('button', { class: `ibtn sm ${isFavorite(listing.path) ? 'starred' : ''}`, title: isFavorite(listing.path) ? 'Remove from favorite folders' : 'Add to favorite folders', 'aria-label': 'Toggle favorite folder', onclick: () => toggleFavorite(listing.path) }, icon(isFavorite(listing.path) ? 'starred' : 'star', 14)) : null,
        h('button', { class: 'ibtn sm', title: 'Collapse library', 'aria-label': 'Collapse library', onclick: () => { S.libCollapsed = true; emit(); } }, icon('chevL', 15))),
      h('div', { class: 'row lib-path' }, listing ? breadcrumbs(listing.path) : h('span', { class: 'note sp' }, 'No folder open'),
        h('button', { class: 'ibtn sm', title: 'Parent folder (Backspace when the file list has focus)', 'aria-label': 'Parent folder', disabled: !listing?.parent, onclick: () => openFolder(listing.parent) }, icon('up', 14)),
        h('button', { class: 'ibtn sm', title: 'Recent and favorite folders', 'aria-label': 'Recent and favorite folders', onclick: folderMenu }, icon('clock', 14)),
        h('button', { class: 'ibtn sm', title: 'Choose folder', 'aria-label': 'Choose folder', onclick: chooseFolder }, icon('folder', 14)),
        h('button', { class: 'ibtn sm', title: 'Add files (Ctrl+Shift+O)', 'aria-label': 'Add files', onclick: () => openFilesDialog(true) }, icon('plus', 14))),
      listing ? null : h('button', { class: 'btn block', onclick: chooseFolder }, 'Choose a data folder'),
      h('div', { class: `lib-search ${lib.filter ? 'active' : ''}` }, icon('search', 13), filterEl,
        h('button', { class: 'ibtn sm', title: 'Clear the search (Esc)', 'aria-label': 'Clear the search', onclick: () => { lib.filter = ''; saveLibraryPrefs(); renderLibrary(); } }, icon('close', 12))),
      h('div', { class: 'row', style: 'gap:6px' },
        h('select', { class: 'field sm', id: 'lib-type', title: 'Filter by experiment type', 'aria-label': 'Filter experiment type', onchange: (e) => { lib.type = e.target.value; saveLibraryPrefs(); renderLibList(); } },
          [['all', 'All types'], ...types.map((t) => [t, typeName(t)])].map(([v, text]) => h('option', { value: v, selected: lib.type === v }, text))),
        h('select', { class: 'field sm', id: 'lib-sort', title: 'Sort / group files', 'aria-label': 'Sort files', onchange: (e) => { lib.sort = e.target.value; saveLibraryPrefs(); renderLibList(); } },
          [['date', 'Newest first'], ['name', 'Name A–Z'], ['type', 'By type']].map(([v, text]) => h('option', { value: v, selected: lib.sort === v }, text))),
        listing ? h('button', { class: `btn sm watch ${lib.watching ? 'on' : ''}`, title: lib.watching ? 'New files appear as they are saved. Click to stop.' : 'Watch this folder for new and updated files', 'aria-pressed': String(!!lib.watching), onclick: () => { lib.watching = !lib.watching; toast(lib.watching ? 'Watching for new files and checkpoint updates.' : 'Stopped watching.'); emit(); } }, h('span', { class: 'watch-dot' }), lib.watching ? 'Watching' : 'Watch') : null),
      h('div', { class: 'row wrap', style: 'gap:4px' }, chips.map(([k, l]) => h('button', { class: `chip sm ${lib.chip === k ? 'on' : ''}`, 'aria-pressed': String(lib.chip === k), onclick: () => { lib.chip = k; saveLibraryPrefs(); renderLibrary(); } }, l)),
        listing?.groups?.length ? [h('span', { class: 'sp' }), h('button', { class: `chip sm ${lib.mergeRehone !== false ? 'on' : ''}`, 'aria-pressed': String(lib.mergeRehone !== false), title: 'List the Rehone_* subfolder runs in this file list, in time order', onclick: () => { lib.mergeRehone = lib.mergeRehone === false; saveLibraryPrefs(); renderLibrary(); } }, `Rehone ${listing.groups.length}`)] : null)),
    listing?.folders.length ? h('details', { class: 'lib-folders', open: lib.foldersOpen !== false, ontoggle: (e) => { lib.foldersOpen = e.target.open; } },
      h('summary', { class: 'lbl' }, `Subfolders (${listing.folders.length})`),
      resizableFolderList(listing.folders.map((d) => h('button', { class: 'subfolder', title: d.path, onclick: () => openFolder(d.path) }, icon('folder', 13), h('span', { class: 'ellip' }, d.name))))) : null,
    // Selection bar only when something is selected (Ctrl/Shift-click hint lives in the row tooltips).
    libSelected.size ? h('div', { class: 'lib-selection row wrap' },
      h('span', { class: 'note', style: 'flex:1' }, `${libSelected.size} selected`),
      // With no 1D plot open (or nothing else to compare against), the oldest selected file becomes the main file.
      libSelected.size ? h('button', { class: 'btn sm primary', title: 'Overlay the selected files on one plot (oldest first)', onclick: async () => {
        await compareTogether(byAcquisition([...libSelected]));
        libSelected.clear(); renderLibrary();
      } }, `Compare selected (${libSelected.size})`) : null,
      h('button', { class: 'ibtn', title: 'Clear selected files', onclick: () => { libSelected.clear(); renderLibrary(); } }, '✕')) : null,
    els.libList,
    h('div', { style: 'border-top:1px solid var(--line);padding:8px 12px;display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;font-size:12px;color:var(--text2)' },
      h('button', { class: 'btn sm', title: 'Save session (Ctrl+Shift+S)', onclick: () => saveSessionAs() }, 'Save session'), h('button', { class: 'btn sm', onclick: openSessionDialog }, 'Open session'), h('span', { class: 'sp' }),
      h('label', { class: 'ck', style: 'font-size:11px', title: 'Re-run the fit automatically when a watched open file is updated' },
        h('input', { type: 'checkbox', checked: S.settings.auto_refit !== false, onchange: (e) => { S.settings.auto_refit = e.target.checked; call('settings_set', { patch: { auto_refit: e.target.checked } }, { quiet: true }).catch(() => {}); } }),
        'Refit on update')),
    h('div', { class: 'resize-handle lib-resize', title: 'Drag to resize · double-click to reset', onmousedown: (e) => startResize(e, 'library'), ondblclick: () => setPanelWidth('library', window.innerWidth < 1500 ? 280 : 340, true) }));
  applyPanelWidths();
  renderLibList();
  const crumbs = els.lib.querySelector('.breadcrumbs');
  if (crumbs) crumbs.scrollLeft = crumbs.scrollWidth;
  const folderList = els.lib.querySelector('.lib-folders-list');
  if (folderList) folderList.scrollTop = folderTop;
  const restoreFocus = focusId ? document.getElementById(focusId) : focusPath ? els.libList.querySelector(`.frow[data-path="${CSS.escape(focusPath)}"]`) : null;
  if (restoreFocus) { restoreFocus.focus({ preventScroll: true }); if (cursor) restoreFocus.setSelectionRange(...cursor); }
}

// ------------------------------------------------------------------ resizable panels
const PANEL_LIMITS = { library: [210, 760, 300], inspector: [286, 760, 340] };
function panelWidth(name) {
  const [lo, hi, def] = PANEL_LIMITS[name];
  const w = Number(S.settings.panel_widths?.[name]);
  // Unsaved widths follow the screen: laptop-size windows give the plot the room (a dragged width is always kept).
  return Number.isFinite(w) && w > 0 ? Math.min(hi, Math.max(lo, w)) : (window.innerWidth < 1500 ? lo : def);
}
// Unsaved (responsive) panel widths follow the window as it is resized, not only on the next unrelated render.
let wasSmall = window.innerWidth < SMALL;
window.addEventListener('resize', debounce(() => {
  const small = window.innerWidth < SMALL;
  if (small !== wasSmall) { wasSmall = small; emit(); } else applyPanelWidths();
}, 120));

// An action that fails outside a server call must not fail silently. Server errors are already in the tray, and the
// two notices below only say that a plot was hidden or resized while it was drawing.
const HARMLESS = /ResizeObserver loop|Resize must be passed a displayed plot/;
function reportUncaught(err, message = err?.message) {
  if (!message || err?.reported || HARMLESS.test(message)) return;
  reportError({ title: 'Action failed', message, trace: err?.stack || '' });
}
window.addEventListener('unhandledrejection', (e) => reportUncaught(e.reason, typeof e.reason === 'string' ? e.reason : e.reason?.message));
window.addEventListener('error', (e) => reportUncaught(e.error, e.message));
function applyPanelWidths() {
  const lib = els.lib, insp = els.insp;
  if (lib && !lib.classList.contains('rail')) { const w = `${panelWidth('library')}px`; lib.style.width = w; lib.style.flexBasis = w; lib.style.setProperty('--own', w); }
  else if (lib) { lib.style.width = ''; lib.style.flexBasis = ''; lib.style.setProperty('--own', '64px'); }
  if (S.ui) els.dock.style.setProperty('--own', `${S.ui.dockH}px`);
  if (insp) {
    const u = S.ui, column = u.panel === 'tools' ? (u.names ? 66 : 48) : 0, w = `${column && !u.panelOpen ? column : panelWidth('inspector') + column}px`; insp.style.width = w; insp.style.flexBasis = w; insp.style.setProperty('--own', w);
    els.inspHandle?.classList.toggle('hidden', insp.classList.contains('hidden'));
  }
}
function resizeDock(e) {
  const y0 = e.clientY, h0 = S.ui.dockH, sign = S.ui.dockSide === 'bottom' ? -1 : 1;
  document.body.classList.add('resizing', 'rows');
  let show = true;
  follow(e, (q) => { const w = h0 + sign * (q.clientY - y0); show = w > 70; S.ui.dockH = Math.round(Math.min(620, Math.max(110, w))); els.dock.style.setProperty('--own', `${show ? S.ui.dockH : 24}px`); },
    () => { document.body.classList.remove('resizing', 'rows'); setUi({ showDock: show, dockH: show ? S.ui.dockH : h0 }); });
}
function setPanelWidth(name, w, save) {
  const [lo, hi] = PANEL_LIMITS[name];
  w = Math.round(Math.min(hi, Math.max(lo, w)));
  S.settings.panel_widths = { ...(S.settings.panel_widths || {}), [name]: w };
  applyPanelWidths();
  if (save) call('settings_set', { patch: { panel_widths: S.settings.panel_widths } }, { quiet: true }).catch(() => {});
}
function startResize(e, name) {
  e.preventDefault();
  const startX = e.clientX, start = panelWidth(name), sign = S.ui[name === 'library' ? 'libSide' : 'toolSide'] === 'left' ? 1 : -1;
  document.body.classList.add('resizing');
  // Pulled far below its least width a panel folds away; pulling the other way brings it back.
  const move = (ev) => {
    const w = start + sign * (ev.clientX - startX), low = PANEL_LIMITS[name][0] * .55;
    if (name === 'library') { const fold = w < low; if (fold !== libFolded()) { S.libCollapsed = fold; emit(); } }
    else if (S.ui.panel === 'tools') { const open = w >= low; if (open !== S.ui.panelOpen) setUi({ panelOpen: open }); }
    if (w >= low) setPanelWidth(name, w, false);
  };
  const up = () => {
    document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
    document.body.classList.remove('resizing');
    setPanelWidth(name, panelWidth(name), true);
  };
  document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
}

function favoriteFolders() { return Array.isArray(S.settings.favorite_folders) ? S.settings.favorite_folders : []; }
function isFavorite(p) { return !!p && favoriteFolders().includes(p); }
function toggleFavorite(p) {
  if (!p) return;
  const favs = favoriteFolders();
  S.settings.favorite_folders = favs.includes(p) ? favs.filter((x) => x !== p) : [...favs, p];
  call('settings_set', { patch: { favorite_folders: S.settings.favorite_folders } }, { quiet: true }).catch(() => {});
  toast(isFavorite(p) ? 'Added to favorite folders.' : 'Removed from favorite folders.');
  emit();
}

function folderMenu(e) {
  const cur = S.library.listing?.path;
  const favItems = favoriteFolders().map((p) => ({ label: `★ ${p === cur ? '✓ ' : ''}${basename(p) || p}  —  ${p}`, run: () => openFolder(p) }));
  const items = (S.settings.recent_folders || []).slice(0, 8).map((p) => ({ label: `${p === cur ? '✓ ' : ''}${basename(p) || p}  —  ${p}`, run: () => openFolder(p) }));
  contextMenu(e.clientX, e.clientY, [
    ...favItems,
    ...items,
    cur ? { label: isFavorite(cur) ? '☆ Remove current folder from favorites' : '★ Add current folder to favorites', run: () => toggleFavorite(cur) } : null,
    { label: 'Choose folder…', run: chooseFolder },
    S.library.listing?.parent ? { label: 'Parent folder', run: () => openFolder(S.library.listing.parent) } : null,
  ]);
}

// A filter kept from last time can hide a whole folder: say which one, and offer to drop it.
function nothingMatches() {
  const lib = S.library, unread = lib.listing.files.some((f) => !lib.peeks[f.path]);
  const chip = { '1d': '1D', '2d': '2D', tt: 'Trace', fitted: 'Fitted' }[lib.chip];
  const by = [lib.filter?.trim() && `“${lib.filter.trim()}”`, lib.type && lib.type !== 'all' && typeName(lib.type), chip && `the ${chip} filter`].filter(Boolean);
  return h('div', { class: 'note', style: 'padding:10px 8px;display:flex;flex-direction:column;gap:8px;align-items:flex-start' },
    `No file here matches ${by.join(' and ') || 'the filter'}.${unread ? ' Some files are still being read.' : ''}`,
    h('button', { class: 'btn sm', onclick: () => { lib.filter = ''; lib.type = 'all'; lib.chip = 'all'; saveLibraryPrefs(); renderLibrary(); } }, 'Show all files'));
}

function renderLibList() {
  const lib = S.library;
  const list = els.libList;
  if (!list) return;
  const listing = lib.listing;
  const out = [];
  const openPaths = Object.keys(S.files).filter((p) => !listing || dirname(p).toLowerCase() !== listing.path.toLowerCase());
  const listed = new Set([...(listing?.files || []), ...groupFiles(listing)].map((f) => f.path));
  const extra = [...new Set([...openPaths, ...lib.extra])].filter((p) => !listed.has(p) && fileMatches(p, lib.peeks[p] || S.files[p]?.info || {}));
  if (listing) {
    const nameSort = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
    const files = [...listing.files].sort((a, b) => lib.sort === 'name' ? nameSort(a, b) : lib.sort === 'type'
      ? (lib.peeks[a.path]?.type || '').localeCompare(lib.peeks[b.path]?.type || '') || nameSort(a, b) : rowTime(b) - rowTime(a) || nameSort(a, b))
      .filter((f) => fileMatches(f.path, S.files[f.path]?.info || lib.peeks[f.path] || {}));
    let lastDay = '';
    const all = listing.files.length, nOpen = Object.keys(S.files).length;
    out.push(h('div', { class: 'group-lbl lib-count' }, h('span', {}, files.length === all ? `${all} file${all === 1 ? '' : 's'}` : `${files.length} of ${all} files`), h('span', { class: 'sp' }),
      nOpen ? h('button', { class: 'link-btn', title: 'Close every open file (nothing on disk is deleted)', onclick: closeAllFiles }, nOpen === 1 ? 'Close 1 open' : `Close all ${nOpen} open`) : null));
    // Checkpoints are listed under their final run (same name without __checkpointN), since they hold the
    // final file's first iterations; a checkpoint with no final file yet keeps its own place.
    const finals = new Map(files.filter((f) => !isCheckpoint(f.name)).map((f) => [runFamily(f.name), f]));
    const childrenOf = new Map();
    files.forEach((f) => { if (isCheckpoint(f.name) && finals.has(runFamily(f.name))) (childrenOf.get(runFamily(f.name)) || childrenOf.set(runFamily(f.name), []).get(runFamily(f.name))).push(f); });
    // Rehone_* run folders: one collapsible row each, placed by when its last scan started.
    const runs = lib.mergeRehone === false ? [] : (listing.groups || []).map((g) => ({ g, kids: g.files.filter((f) => fileMatches(f.path, S.files[f.path]?.info || lib.peeks[f.path] || {})) })).filter((r) => r.kids.length);
    const rows = [...files.filter((f) => !(isCheckpoint(f.name) && finals.has(runFamily(f.name)))).map((f) => ({ f, t: rowTime(f) })), ...runs.map((r) => ({ run: r, t: Math.max(...r.g.files.map(rowTime)) }))];
    if (lib.sort === 'date') rows.sort((a, b) => b.t - a.t);
    rows.forEach(({ f, run, t }) => {
      const group = run ? (lib.sort === 'date' ? fmtDate(t) : 'Rehone runs') : lib.sort === 'type' ? typeName(lib.peeks[f.path]?.type) || 'Scanning…' : lib.sort === 'name' ? '' : fmtDate(t);
      if (group && group !== lastDay) { out.push(h('div', { class: 'lib-day' }, group)); lastDay = group; }
      if (run) {
        out.push(rehoneRow(run.g, run.kids));
        if (lib.rehoneOpen?.[run.g.path]) run.kids.forEach((c) => out.push(fileRow(c.path, c, { child: true })));
        return;
      }
      out.push(fileRow(f.path, f));
      for (const c of (childrenOf.get(runFamily(f.name)) || []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) out.push(fileRow(c.path, c, { checkpointOf: f.name }));
    });
    if (!rows.length && !extra.length && (listing.files.length || listing.groups?.length)) out.push(nothingMatches());
    if (!listing.files.length && !listing.groups?.length) out.push(h('div', { class: 'note', style: 'padding:8px' }, 'No .mat files in this folder. Open a subfolder above.'));
  }
  if (extra.length) {
    out.push(h('div', { class: 'group-lbl lbl' }, `Open elsewhere (${extra.length})`));
    extra.forEach((p) => { if (!lib.peeks[p]) requestPeeks([p]); out.push(fileRow(p, null)); });
  }
  if (!out.length) out.push(h('div', { class: 'note', style: 'padding:10px' }, 'Choose a data folder, drop .mat files on the window, or press Ctrl+O.'));
  const top = libScroll, focusPath = list.contains(document.activeElement) ? document.activeElement.closest('.frow')?.dataset.path : null;
  mount(list, out);
  list.scrollTop = top;
  if (focusPath) list.querySelector(`.frow[data-path="${CSS.escape(focusPath)}"]`)?.focus({ preventScroll: true });
}

// ------------------------------------------------------------------ rehone runs
const rehoneLabel = (g) => g.name.replace(/^rehone_?/i, '').replace(/_?\d{4}_\d{4}$/, '');
// By the recorded scan axes; by name until the file has been read.
const scanTag = (f) => S.library.peeks[f.path]?.tag || (/_XY\d*[a-z]*\.mat$/i.test(f.name) ? 'XY' : /_Z\d*[a-z]*\.mat$/i.test(f.name) ? 'Z' : '');
const isZ = (f) => scanTag(f) === 'Z', isXY = (f) => scanTag(f) === 'XY';
const um = (v) => `(${v.map((x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}`).join(', ')}) µm`;
// A rehone that found no particle has no final position (NaN in the log, null here).
const xyz = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

function rehoneRow(g, kids) {
  const lib = S.library;
  const open = !!lib.rehoneOpen?.[g.path];
  const toggle = () => { lib.rehoneOpen = { ...(lib.rehoneOpen || {}), [g.path]: !open }; renderLibList(); };
  const nXY = g.files.filter(isXY).length, nZ = g.files.filter(isZ).length;
  const r = g.result;
  const [from, to] = [fmtTime(Math.min(...g.files.map(rowTime))), fmtTime(g.end)];
  const sub = [from === to ? from : `${from}–${to}`, `${nXY} XY + ${nZ} Z`, r?.why === 'converged' ? r.why : null, xyz(r?.moved) ? `moved ${um(r.moved)}` : null].filter(Boolean).join(' · ');
  const tip = `${g.path}\nClick to show the final XY map and Z scan · arrow to list every step${xyz(r?.final) ? `\nFinal position (${r.final.map((x) => x.toFixed(3)).join(', ')}) µm` : ''}${kids.length < g.files.length ? `\n${kids.length} of ${g.files.length} scans match the filter` : ''}`;
  return h('div', { class: `frow rh-group ${open ? 'open' : ''}`, 'data-group': g.path, tabindex: 0, title: tip,
    onfocus: () => { libFocus = g.path; },
    onkeydown: (e) => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); openRehone(g); }
      else if ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open)) { e.preventDefault(); e.stopPropagation(); toggle(); }
      else libraryKeys(e);
    },
    onclick: (e) => { if (e.target.closest('.rh-caret')) return; openRehone(g); },
    oncontextmenu: (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [
      { label: 'Show final XY + Z', run: () => openRehone(g) },
      { label: open ? 'Hide steps' : 'List every step', run: toggle },
      { label: 'Open folder in Library', run: () => openFolder(g.path) },
      { label: 'Show in folder', run: () => call('reveal', { path: g.path }) },
    ]); } },
  h('button', { class: 'ibtn rh-caret', title: open ? 'Hide steps' : 'List every step', 'aria-label': 'Toggle rehone steps', onclick: (e) => { e.stopPropagation(); toggle(); } }, open ? '▾' : '▸'),
  tag('RH'),
  h('div', { style: 'min-width:0;flex:1' }, h('div', { class: 'fname ellip' }, `Rehone${rehoneLabel(g) ? ` · ${rehoneLabel(g)}` : ''}`),
    h('div', { class: 'sub ellip' }, sub),
    r && r.why && r.why !== 'converged' ? h('div', { class: 'chips-s' }, h('span', { class: 'chip-s warn' }, r.why)) : null));
}

// Final XY map and final Z scan of a rehone run, side by side (both stay open as normal files).
async function openRehone(g) {
  const last = (pred) => [...g.files].reverse().find(pred);
  const picks = [last(isXY), last(isZ)].filter(Boolean);
  if (!picks.length) { openPath(g.files[g.files.length - 1].path); return; }
  const loaded = [];
  for (const m of picks) { try { loaded.push(await openFile(m.path, { primary: false })); } catch (e) { /* toast shown by api */ } }
  if (!loaded.length) return;
  requestPeeks(loaded.map((f) => f.path));
  const r = g.result;
  const plots = loaded.map((f) => h('div', { class: 'rh-plot' }));
  const m = modal(h('div', { class: 'dlg' },
    dialogHead(`Rehone${rehoneLabel(g) ? ` · ${rehoneLabel(g)}` : ''}`, () => m.close(), { sub: `${fmtDate(g.end)} ${fmtTime(g.start)}–${fmtTime(g.end)}` }),
    r ? h('div', { class: 'note', style: 'font-size:12px' }, [r.why ? `Result: ${r.why}` : '', xyz(r.final) ? `final position (${r.final.map((x) => x.toFixed(3)).join(', ')}) µm` : '', xyz(r.moved) ? `moved ${um(r.moved)} from the start` : ''].filter(Boolean).join(' · '))
      : h('div', { class: 'note', style: 'font-size:12px' }, 'No readable RH_*_log.mat in this run folder.'),
    h('div', { class: 'rh-plots' }, loaded.map((f, i) => h('div', { style: 'min-width:0;display:flex;flex-direction:column;gap:4px' },
      h('div', { class: 'row', style: 'gap:6px;font-size:12px' }, tag(f.info.tag), h('span', { class: 'ellip', style: 'flex:1', title: f.path }, basename(f.path).replace(/\.mat$/i, '')),
        h('button', { class: 'btn sm', title: 'Open this scan in Analyze', onclick: () => { m.close(); openPath(f.path); } }, 'Open')),
      plots[i]))),
    h('div', { class: 'row', style: 'justify-content:flex-end;gap:8px' },
      h('button', { class: 'btn sm', onclick: () => { m.close(); S.library.rehoneOpen = { ...(S.library.rehoneOpen || {}), [g.path]: true }; renderLibList(); } }, `List all ${g.files.length} steps`))), { className: 'rh-modal' });
  loaded.forEach((f, i) => {
    const fig = currentFigure(f);
    if (fig) Plotly.newPlot(plots[i], fig.data, { ...fig.layout, width: undefined, height: undefined, autosize: true }, { displaylogo: false, responsive: true });
  });
}

// ------------------------------------------------------------------ opening
export async function openPath(p) {
  try {
    if (/\.sfsession\.json$|\.json$/i.test(p)) return loadSession(p);
    if (S.library.listing && dirname(p).toLowerCase() !== S.library.listing.path.toLowerCase() && !S.library.extra.includes(p)) S.library.extra.push(p);
    delete S.library.newSince[p];
    await openFile(p);
    requestPeeks([p]);
  } catch (e) { /* toast shown by api */ }
}

async function openFilesDialog(add = false) {
  const paths = await call('dialog', { kind: 'open_files', title: add ? 'Add data files' : 'Open data files' });
  if (!paths?.length) return;
  for (const [i, p] of paths.entries()) {
    if (i === 0 && !add) await openPath(p);
    else { await openFile(p, { primary: !add && i === 0 }); if (!S.library.extra.includes(p)) S.library.extra.push(p); requestPeeks([p]); }
  }
  if (add && !S.primary) await openPath(paths[0]);
  call('settings_set', { patch: { last_dir: dirname(paths[0]) } }, { quiet: true });
  emit();
}

async function chooseFolder() {
  const p = await call('dialog', { kind: 'open_folder', title: 'Choose a data folder', directory: S.library.folder || '' });
  if (p) openFolder(p);
}
// The Start page offers the folder watched last; until one is chosen, the acquisition code's own save folder.
const watchedFolder = () => S.settings.watch_folders?.[0] || 'D:\\BacklundLabResearch\\Code\\Backlund-Lab-Code-Base\\Saved Data';
async function watchFolder(path) {
  const p = path || await call('dialog', { kind: 'open_folder', title: 'Choose the folder MATLAB saves into', directory: S.library.folder || '' });
  if (!p) return;
  try { await openFolder(p); } catch { return; } // the failed call has already said why
  S.library.watching = true; S.view = 'analyze'; S.libCollapsed = false;
  S.settings = await call('remember', { kind: 'watch_folders', path: S.library.folder }, { quiet: true });
  emit();
}

// ------------------------------------------------------------------ sessions
export async function saveSession(path) { await call('save_session', { path, doc: sessionDoc() }, { label: 'Saving session' }); markClean(); toast(`Session saved: ${basename(path)}`, 'ok'); return path; }
async function saveSessionAs() {
  const f = active();
  const p = await call('dialog', { kind: 'save', title: 'Save analysis session', filename: `${f ? f.info.name.replace(/\.mat$/i, '').replace(/[<>:"/\\|?*]/g, '_') : 'analysis'}.sfsession.json`, directory: f ? dirname(f.combinedRecipe?.runs?.[0]?.path || f.path) : '' });
  if (p) return saveSession(p.endsWith('.json') ? p : `${p}.sfsession.json`);
}
async function openSessionDialog() {
  const p = await call('dialog', { kind: 'open_files', title: 'Open analysis session', filters: ['SmartFitter session (*.sfsession.json;*.json)'] });
  if (p?.length) loadSession(p[0]);
}
function loadSession(p) { confirmDiscard('Open another session?', () => loadSessionNow(p)); }
async function loadSessionNow(p) { const doc = await call('load_session', { path: p }, { label: 'Opening session' }); await applySession(doc); if (S.library.folder) openFolder(S.library.folder, { remember: false }); }

// ------------------------------------------------------------------ home
function renderHome(main) {
  const st = S.settings;
  const recentFolders = (st.recent_folders || []).slice(0, 8);
  const recentFiles = (st.recent_files || []).slice(0, 8);
  const favFolders = favoriteFolders();
  const open = (p) => { openFolder(p); S.view = 'analyze'; S.libCollapsed = false; emit(); };
  const place = (p) => dirname(p).split('\\').filter(Boolean).slice(-2).join(' › ');
  const folderRow = (p) => h('div', { class: 'frow', title: p, onclick: () => open(p) }, icon('folder', 15, 'var(--text3)'), h('span', { class: 'ellip home-name' }, basename(p)), h('span', { class: 'dim ellip home-place' }, place(p)),
    h('button', { class: `ibtn sm ${isFavorite(p) ? 'on' : 'quiet'}`, title: isFavorite(p) ? 'Remove from favorites' : 'Add to favorites', 'aria-pressed': String(isFavorite(p)), onclick: (e) => { e.stopPropagation(); toggleFavorite(p); } }, icon(isFavorite(p) ? 'starred' : 'star', 14)));
  const list = (title, rows, empty) => h('section', { class: 'card home-list' }, h('h2', {}, title), rows.length ? rows : h('div', { class: 'note' }, empty));
  mount(main, h('div', { class: 'home' },
    h('header', { class: 'home-head' }, h('div', {}, h('h1', {}, recentFiles.length ? 'Pick up where you left off' : 'Open data'),
      h('p', { class: 'muted' }, 'Drop .mat files or a folder anywhere on this window, or open them here.')),
      h('div', { class: 'row wrap' }, h('button', { class: 'btn primary', onclick: () => openFilesDialog() }, 'Open files', h('span', { class: 'kbd' }, 'Ctrl O')),
        h('button', { class: 'btn', onclick: chooseFolder }, 'Open folder'), h('button', { class: 'btn', onclick: openSessionDialog }, 'Open session', h('span', { class: 'kbd' }, 'Ctrl Alt O')))),
    recentFiles.length ? h('div', { class: 'home-cards' }, recentFiles.map((p) => { const session = /\.json$/i.test(p); return h('button', { class: 'home-card', title: p, onclick: () => openPath(p) },
      session ? h('div', { class: 'preview session' }, icon('save', 30, 'var(--text3)')) : thumb(p, 252, 132, 'home'), fileLabel(basename(p)), h('span', { class: 'sub ellip' }, session ? 'Session' : basename(dirname(p)))); })) : null,
    h('div', { class: 'home-row' },
      favFolders.length ? list('Favorite folders', favFolders.map(folderRow)) : null,
      list('Recent folders', recentFolders.map(folderRow), 'Folders you open appear here.'),
      h('section', { class: 'card home-help' }, h('h2', {}, 'Watch a folder while acquiring'),
        h('p', { class: 'muted' }, 'Open the folder MATLAB saves into and press Watch in the Library. New files appear as they are written, and the open plot refreshes when its checkpoint file updates.'),
        h('div', { class: 'row wrap' }, h('button', { class: 'btn', title: watchedFolder(), onclick: () => watchFolder(watchedFolder()) }, `Watch ${basename(watchedFolder())}`), h('button', { class: 'btn', onclick: () => watchFolder() }, 'Choose folder…')))),
    h('div', { class: 'home-row' },
      h('section', { class: 'card home-help' }, h('h2', {}, 'Keyboard shortcuts'),
        h('div', { class: 'kv' }, SHORTCUTS.flatMap(([a, b]) => [h('span', { class: 'k' }, a), keyCaps(b)]))),
      h('section', { class: 'card home-help' }, h('h2', {}, 'Mouse and modifier tricks'),
        h('div', { class: 'kv' }, tipRows(MOUSE_TIPS)))),
  ));
  mount(els.insp);
}

// ------------------------------------------------------------------ command palette
function commands() {
  const f = active();
  const actions = currentWorkspaceActions();
  return [
    ['Open files…', 'Ctrl O', () => openFilesDialog()], ['Add files…', 'Ctrl Shift O', () => openFilesDialog(true)], ['Choose data folder…', '', chooseFolder],
    ['Run fit', 'Ctrl F', () => f && runFitScoped(f)], ['Robust fit', 'Ctrl Shift F', () => f && runFitScoped(f, { robust: true })],
    [actions.save.label, 'Ctrl S', () => performWorkspaceAction('save')], ['Save session…', 'Ctrl Shift S', saveSessionAs], ['Open session…', 'Ctrl Alt O', openSessionDialog],
    ...(actions.copy ? [[actions.copy.label, 'Ctrl Shift C', () => performWorkspaceAction('copy')]] : []), ['Reset plot view', 'Ctrl Home', () => f && resetView(f)], ['Edit plot', '', () => { S.editor.open = true; emit(); }],
    ['Go to Analyze', '', () => { S.view = 'analyze'; emit(); }], ['Go to Compare', '', () => { S.view = 'compare'; emit(); }], ['Go to Figure composer', '', () => { S.view = 'figure'; emit(); }], ['Go to Batch', '', () => { S.view = 'batch'; emit(); }],
    ['Go to Day view', '', () => { S.view = 'day'; emit(); }], ['Go to Stacks', '', () => { S.view = 'stack'; emit(); }], ['Go to AutoFind', '', () => { S.view = 'autofind'; emit(); }],
    ['Add current plot to Figure', '', () => import('./figure.js').then((m) => m.addCurrentPlot())],
    ['Close all open files', '', closeAllFiles],
    ['Switch between dark and light theme', '', toggleTheme],
    ['Larger interface', 'Ctrl +', () => zoomBy(1)], ['Smaller interface', 'Ctrl −', () => zoomBy(-1)], ['Normal interface size', 'Ctrl 0', () => zoomBy(0)],
    ['Show or hide the runs', 'Ctrl B', () => togglePane('showLib')], ['Show or hide the pictures', 'Ctrl J', () => togglePane('showDock')], ['Show or hide the tools', 'Ctrl I', () => togglePane('showTools')], ['Only the plot', 'Ctrl .', toggleAll], ['Customize the window…', '', openCustomize],
    ['Toggle library', '', () => { S.libCollapsed = !libFolded(); emit(); }],
    ['Watch current folder', '', () => { S.library.watching = !S.library.watching; emit(); }],
    ['Show file in folder', '', () => f && call('reveal', { path: f.path })],
    ['Next file in library', 'Alt Down', () => stepLibrary(1)], ['Previous file in library', 'Alt Up', () => stepLibrary(-1)],
    ['Undo', 'Ctrl Z', undo], ['Redo', 'Ctrl Y', redo],
    ['Keyboard shortcuts', '?', openShortcuts],
  ].map(([label, kbd, run]) => ({ label, kbd, run, kind: 'cmd' }));
}

// Go to a tool of the inspector. Some sections are filled in a moment after the tab is drawn.
function showTool(f, t) {
  f.tab = t.tab; S.editor.open = false; setUi({ showTools: true, panelOpen: true });
  let left = 12;
  const look = () => {
    const body = els.insp.querySelector('.insp-body');
    const found = body && locate(body, t.at)?.closest('[data-sec]')?.dataset.sec;
    if (found && S.ui.panel === 'tools' && shownSection(f) !== found && sectionOf(kindOf(f), found)) { showSection(f, found); emit('insp'); setTimeout(look, 60); return; }
    if (active() !== f || (body && reveal(body, t.at))) return;
    if (left--) setTimeout(look, 120);
    else toast(t.tab === 'fit' && !f.fit?.[f.detector] ? `${t.label} needs a fit; run it first (Ctrl+F).` : `${t.label} is not available for this file.`);
  };
  requestAnimationFrame(look);
}

function openPalette(query = '') {
  const inputEl = h('input', { class: 'field', placeholder: 'Type a file name, a command or a tool…', 'aria-label': 'Search' });
  const items = h('div', { class: 'items' });
  let act = 0, current = [];
  const files = () => {
    const lib = S.library;
    const all = new Set([...Object.keys(S.files), ...lib.extra, ...(lib.listing?.files || []).map((f) => f.path), ...(S.settings.recent_files || [])]);
    return [...all].map((p) => ({ label: basename(p), sub: dirname(p), path: p, kind: 'file', info: lib.peeks[p] || S.files[p]?.info || {} }));
  };
  const draw = () => {
    const q = inputEl.value.trim(), all = files(), f = S.view === 'analyze' && active();
    const others = [...commands(), ...(f ? toolsFor(kindOf(f), f.info.type) : []).map((t) => ({ ...t, kind: 'tool', sub: `${tabLabel(kindOf(f), t.tab)} tab`, run: () => showTool(f, t) }))];
    if (!q) current = [...all.filter((x) => S.files[x.path]).slice(0, 5), ...others, ...all.filter((x) => !S.files[x.path])].slice(0, 90);
    else {
      const best = (list, words) => list.map((it) => [rank(q, it.label, words(it)), it]).filter(([r]) => r >= 0).sort((a, b) => b[0] - a[0]);
      current = [...best(all, (x) => `${x.sub} ${x.info.type || ''} ${x.info.tag || ''}`).slice(0, 30), ...best(others, (x) => x.words || '')].sort((a, b) => b[0] - a[0]).map(([, it]) => it);
    }
    act = Math.min(act, Math.max(0, current.length - 1));
    const group = (it) => (it.kind === 'file' ? (S.files[it.path] ? 'Open files' : 'Files') : it.kind === 'tool' ? 'Tools for this file' : 'Commands');
    mount(items, current.map((it, i) => h('frag', {}, !q && (!i || group(it) !== group(current[i - 1])) ? h('div', { class: 'head' }, group(it)) : null, h('div', { class: `item ${i === act ? 'act' : ''}`, onmouseenter: () => { act = i; draw(); }, onclick: () => choose(it) },
      it.kind === 'file' ? tag(it.info.tag) : icon('chevR', 14), h('div', { style: 'flex:1;min-width:0' }, h('div', { class: 'ellip' }, it.label), it.sub ? h('div', { class: `dim ellip ${it.kind === 'file' ? 'path-tail' : ''}`, style: 'font-size:11px' }, h('bdi', {}, it.sub)) : null),
      it.kbd ? h('span', { class: 'kbd' }, it.kbd) : null))));
    if (!current.length) mount(items, h('div', { class: 'note', style: 'padding:14px 12px' }, 'Nothing matches.'));
    items.querySelector('.act')?.scrollIntoView({ block: 'nearest' });
  };
  const m = modal(h('div', { class: 'palette', style: 'display:flex;flex-direction:column;min-height:0' }, inputEl, items));
  const choose = (it) => { m.close(); it.kind === 'file' ? openPath(it.path) : it.run(); };
  inputEl.addEventListener('input', () => { act = 0; draw(); });
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { act = Math.min(act + 1, current.length - 1); draw(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { act = Math.max(act - 1, 0); draw(); e.preventDefault(); }
    if (e.key === 'Enter' && current[act]) choose(current[act]);
    e.stopPropagation();
  });
  if (typeof query === 'string') inputEl.value = query;
  draw();
  inputEl.focus();
}

// ------------------------------------------------------------------ shortcuts overlay
function openShortcuts() {
  if (document.querySelector('.modal.shortcuts')) return;
  const half = Math.ceil(SHORTCUTS.length / 2);
  const cols = [SHORTCUTS.slice(0, half), SHORTCUTS.slice(half)];
  const m = modal(h('div', { class: 'dlg' }, dialogHead('Keyboard shortcuts', () => m.close()),
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px 28px' },
      cols.map((col) => h('div', { class: 'kv' }, col.flatMap(([a, b]) => [h('span', { class: 'k' }, a), keyCaps(b)])))),
    h('h2', {}, 'Mouse and modifier tricks'),
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px 28px' },
      [MOUSE_TIPS.slice(0, Math.ceil(MOUSE_TIPS.length / 2)), MOUSE_TIPS.slice(Math.ceil(MOUSE_TIPS.length / 2))].map((col) => h('div', { class: 'kv' }, tipRows(col))))),
    { className: 'shortcuts' });
}

// ------------------------------------------------------------------ keyboard
// Open the next/previous file of the visible (filtered) library list, relative to the primary file.
function stepLibrary(dir) {
  const rows = [...(els.libList?.querySelectorAll('.frow') || [])];
  const paths = rows.map((r) => r.getAttribute('data-path')).filter(Boolean);
  if (!paths.length) return;
  const i = paths.indexOf(S.primary);
  const next = i < 0 ? (dir > 0 ? 0 : paths.length - 1) : i + dir;
  if (next < 0 || next >= paths.length) return;
  openPath(paths[next]).then(() => els.libList?.querySelector(`.frow[data-path="${CSS.escape(paths[next])}"]`)?.scrollIntoView({ block: 'nearest' }));
}

document.addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  const k = e.key.toLowerCase();
  const f = active();
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && k === 'k') { e.preventDefault(); if (S.view === 'analyze' && !libFolded()) document.getElementById('lib-filter')?.focus(); else openPalette(); return; }
  if (S.desktop && ctrl && !e.altKey && ['+', '=', '-', '_', '0'].includes(k)) { e.preventDefault(); zoomBy(k === '0' ? 0 : k === '-' || k === '_' ? -1 : 1); return; }
  if (ctrl && !e.shiftKey && !e.altKey && { b: 1, j: 1, i: 1, '.': 1 }[k]) { e.preventDefault(); k === '.' ? toggleAll() : togglePane({ b: 'showLib', j: 'showDock', i: 'showTools' }[k]); return; }
  if (ctrl && e.shiftKey && k === 'p') { e.preventDefault(); openPalette(); return; }
  if (ctrl && e.altKey && k === 'o') { e.preventDefault(); openSessionDialog(); return; }
  if (ctrl && e.shiftKey && k === 'o') { e.preventDefault(); openFilesDialog(true); return; }
  if (ctrl && k === 'o') { e.preventDefault(); openFilesDialog(); return; }
  if (ctrl && e.shiftKey && k === 's') { e.preventDefault(); saveSessionAs(); return; }
  if (ctrl && k === 's') { e.preventDefault(); performWorkspaceAction('save'); return; }
  if (ctrl && e.shiftKey && k === 'c') { e.preventDefault(); performWorkspaceAction('copy'); return; }
  if (ctrl && e.shiftKey && k === 'f') { e.preventDefault(); if (f) runFitScoped(f, { robust: true }); return; }
  if (ctrl && k === 'f') { e.preventDefault(); if (f) runFitScoped(f); return; }
  if (ctrl && k === 'home') { e.preventDefault(); if (f) resetView(f); return; }
  if (typing) return;
  if (e.key === '?' && !ctrl && !e.altKey) { e.preventDefault(); openShortcuts(); return; }
  if (e.altKey && !ctrl && !e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); stepLibrary(e.key === 'ArrowDown' ? 1 : -1); return; }
  if (ctrl && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (ctrl && k === 'y') { e.preventDefault(); redo(); return; }
  if (e.altKey && /^[1-8]$/.test(e.key) && f) {
    e.preventDefault();
    const want = ALT_TABS[e.key];
    const map2d = { fit: 'map', proc: 'map', plot: 'map', map: 'map', export: 'export', info: 'info' };
    const mapTT = { fit: 'fit', proc: 'proc', plot: 'plot', map: 'stats', export: 'export', info: 'info' };
    S.editor.open = false;
    f.sect = { 2: 'start', 5: 'result' }[e.key] || null; S.ui.showTools = true; S.ui.panelOpen = true;
    f.tab = kindOf(f) === '2d' ? (e.key === '6' ? 'spots' : map2d[want]) : kindOf(f) === 'tt' ? mapTT[want] : (want === 'map' ? 'fit' : want);
    S.view = 'analyze';
    emit();
    return;
  }
  if (e.key === 'Escape') {
    document.querySelectorAll('.popover,.ctx').forEach((p) => p.remove());
    if (f?.tool === 'select') { f.tool = 'zoom'; emit(); }
    else if (f?.pins?.length) { f.pins = []; emit(); }
    else if (f?.measure?.length) { f.measure = []; emit(); }
    else if (S.editor.open) { S.editor.open = false; emit(); }
  }
});

// ------------------------------------------------------------------ drag & drop
let dragDepth = 0;
const dropOverlay = h('div', { class: 'drop-overlay hidden' }, 'Drop .mat files or a folder to open');
document.body.append(dropOverlay);
// Drops are routed by what is under the cursor ([data-drop] zones): the Analyze plot compares, the Compare set adds,
// the Figure panel list adds panels; anywhere else opens. Library rows drag their path(s) as SF_PATHS.
export const SF_PATHS = 'application/x-sf-paths';
const DROP_LABEL = { compare: 'Drop to compare on this plot', compareset: 'Drop to add to the comparison', figure: 'Drop to add figure panels' };
let dropHot = null;
const dropZone = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-drop]') || null;
function markDrop(zone) {
  if (dropHot && dropHot !== zone) dropHot.classList.remove('drop-hot');
  dropHot = zone;
  if (zone) { zone.classList.add('drop-hot'); zone.dataset.dropLabel = DROP_LABEL[zone.dataset.drop] || 'Drop here'; }
}
const isInternal = (e) => e.dataTransfer?.types?.includes(SF_PATHS);
window.addEventListener('dragenter', (e) => { if (!isInternal(e) && e.dataTransfer?.types?.includes('Files')) { dragDepth++; dropOverlay.classList.remove('hidden'); } });
window.addEventListener('dragleave', (e) => {
  if (!isInternal(e)) { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dropOverlay.classList.add('hidden'); }
  if (!e.relatedTarget) markDrop(null);
});
window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types?.includes('application/x-sf-series')) return; // Series rows reorder themselves
  e.preventDefault();
  const zone = dropZone(e);
  markDrop(zone);
  if (!isInternal(e)) dropOverlay.textContent = zone ? DROP_LABEL[zone.dataset.drop] : 'Drop .mat files or a folder to open';
});
window.addEventListener('dragend', () => { markDrop(null); dragDepth = 0; dropOverlay.classList.add('hidden'); });
window.addEventListener('drop', async (e) => {
  if (e.dataTransfer?.types?.includes('application/x-sf-series')) return;
  e.preventDefault();
  const zone = dropZone(e)?.dataset.drop || null;
  markDrop(null);
  dragDepth = 0; dropOverlay.classList.add('hidden');
  const paths = [];
  if (isInternal(e)) {
    try { paths.push(...JSON.parse(e.dataTransfer.getData(SF_PATHS))); } catch (err) { /* malformed drag */ }
  } else {
    const dropped = [...(e.dataTransfer?.files || [])];
    // Desktop window: real paths come from the Python-side drop listener (Api.drop_paths), not temporary copies.
    const real = S.desktop && dropped.length ? await call('drop_paths', { names: dropped.map((x) => x.name) }, { quiet: true }).catch(() => []) : [];
    for (const [k, file] of dropped.entries()) {
      const full = real?.[k] || file.pywebviewFullPath || file.path;
      if (full) paths.push(full);
      else if (/\.mat$/i.test(file.name)) {
        const data = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
        paths.push(await call('save_upload', { name: file.name, data }, { label: 'Receiving file' }));
      }
    }
  }
  if (!paths.length) return;
  // A folder is anything that is not a data/session file (folder names may contain dots).
  const isData = (p) => /\.(mat|json)$/i.test(p);
  for (const p of paths.filter((q) => !isData(q))) {
    try { await openFolder(p); S.view = 'analyze'; } catch (err) { toast(`Cannot open ${basename(p)}: ${err.message}`, 'err'); }
  }
  const files = paths.filter(isData);
  if (!files.length) return emit();
  try {
    if (zone === 'compare' && active()) {
      for (const p of files) await addOverlay(p);
      toast(`Comparing ${files.length} file${files.length === 1 ? '' : 's'} on this plot.`, 'ok');
    } else if (zone === 'compareset') {
      // Compare page following Analyze: dropped files join the Analyze comparison; a custom set gets them directly.
      if (S.compare.source !== 'custom' && active() && kindOf(active()) !== '2d') { commit('add comparisons'); for (const p of files) { try { await addOverlay(p); } catch (err) { toast(`Cannot compare: ${err.message}`, 'err'); } } }
      else { for (const p of files) { const f=await openFile(p,{primary:false}); addCompareItem(f); } }
    } else if (zone === 'figure') {
      const prev = S.primary, { addCurrentPlot } = await import('./figure.js');
      commitFigure('add figure panels');
      try { for (const p of files) { await openFile(p, { primary: false }); S.primary = p; await addCurrentPlot({ quiet: true, overlays: [] }); } }
      finally { S.primary = prev; }
      toast(`Added ${files.length} figure panel${files.length === 1 ? '' : 's'}.`, 'ok');
    } else {
      for (const [i, p] of files.entries()) {
        if (i === 0) await openPath(p);
        else { await openFile(p, { primary: false }); if (!S.library.extra.includes(p)) S.library.extra.push(p); requestPeeks([p]); }
      }
    }
  } catch (err) { /* toast shown by api */ }
  emit();
});

// ------------------------------------------------------------------ background polling
async function pollPending() {
  try {
    const items = await call('take_pending', {}, { quiet: true });
    for (const p of items || []) await openPath(p);
  } catch (e) { /* server busy */ }
}

async function watchTick() {
  const lib = S.library;
  const paths = Object.keys(S.files);
  try {
    if (lib.watching && lib.folder) {
      const listing = await call('list_dir', { path: lib.folder }, { quiet: true });
      const seen = lib.seen[listing.path] || {};
      const fresh = listing.files.filter((f) => !(f.path in seen));
      fresh.forEach((f) => { seen[f.path] = f.mtime; lib.newSince[f.path] = true; delete lib.peeks[f.path]; });
      const changed = listing.files.filter((f) => !fresh.includes(f) && seen[f.path] !== f.mtime);
      changed.forEach((f) => { seen[f.path] = f.mtime; delete lib.peeks[f.path]; });
      lib.seen[listing.path] = seen;
      const runSig = (l) => (l?.groups || []).map((g) => `${g.path}:${g.files.length}:${g.end}`).join('|');
      const runsChanged = runSig(lib.listing) !== runSig(listing);
      // A file saved again keeps the start it had until it is read again.
      const before = lib.listing?.path === listing.path ? new Map([...lib.listing.files, ...groupFiles(lib.listing)].map((f) => [f.path, f.started])) : new Map();
      [...listing.files, ...groupFiles(listing)].forEach((f) => { f.started = f.started ?? before.get(f.path); });
      lib.listing = listing;
      if (runsChanged) { requestPeeks(groupFiles(listing).map((f) => f.path)); renderLibList(); }
      if (changed.length) requestPeeks(changed.map((f) => f.path)); // refresh row details (iterations, status)
      if (fresh.length) { toast(`New file${fresh.length > 1 ? 's' : ''}: ${fresh.map((f) => f.name).join(', ')}`); requestPeeks(fresh.map((f) => f.path)); }
      if (fresh.length || changed.length) renderLibList();
    }
    if (lib.watching && paths.length) {
      const st = await call('stat', { paths }, { quiet: true });
      for (const p of paths) {
        const f = S.files[p];
        if (f && !st[p]) {
          // A finished run deletes its checkpoint: switch to the final file and refit it if a fit was shown.
          const final = await followFinalFile(f).catch(() => null);
          const g = final && S.files[final];
          if (g === f && f.fitStale && S.settings.auto_refit !== false && !f.fitting) { try { await runFit(f, { recordUndo: false }); } catch (e) { /* reported in the error tray */ } }
          continue;
        }
        if (!f) continue;
        if (!f.mtime) { f.mtime = st[p]; continue; }
        if (st[p] === f.mtime) { delete watchPending[p]; continue; }
        // MATLAB may still be writing: reload only once the timestamp has held for one whole tick.
        const pending = watchPending[p];
        if (!pending || pending.mtime !== st[p]) { watchPending[p] = { mtime: st[p], tries: 0 }; continue; }
        try {
          await reloadFile(f);
        } catch (e) {
          // Half-written or locked file: keep the old data and retry on the next ticks (the error tray reports it).
          if (++pending.tries < WATCH_RETRIES) continue;
          delete watchPending[p]; f.mtime = st[p];
          continue;
        }
        delete watchPending[p];
        const hadFit = !!f.fit[f.detector];
        f.mtime = st[p];
        toast(`Updated: ${basename(p)} (new checkpoint)`);
        if (!hadFit) continue;
        // The shown fit describes the previous contents until it is refitted.
        f.fitStale = true;
        if (S.settings.auto_refit !== false && !f.fitting) { try { await runFit(f, { recordUndo: false }); } catch (e) { /* reported in the error tray; fit stays stale */ } }
        if (f.plan?.view?.auto) import('./planning.js').then((m) => m.runConvergence(f, { quiet: true }));
        emit();
      }
    }
  } catch (e) { /* folder temporarily unavailable */ }
}
const watchPending = {};
const WATCH_RETRIES = 5;

boot();

// Short visible identity for rail badges, since several open files of one type would otherwise be identical badges:
// the recorded start, else the time stamp in the file name (0914_1613_… or …_20260324_044350), else the tail of the name.
function railId(p) {
  const name = basename(p).replace(/\.mat$/i, '').replace(/__?checkpoint\d*$/i, '·cp');
  const started = (S.files[p]?.info || S.library.peeks[p])?.started;
  if (Number.isFinite(started)) return `${new Date(started * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}${name.endsWith('·cp') ? '·cp' : ''}`;
  const stamp = name.match(/^\d{4}_([01]\d|2[0-3])([0-5]\d)(?!\d)/) || name.match(/20\d{6}[_-]?([01]\d|2[0-3])([0-5]\d)\d{2}(?!\d)/);
  if (stamp) return `${stamp[1]}:${stamp[2]}${name.endsWith('·cp') ? '·cp' : ''}`;
  const parts = name.split(/[_\s-]+/).filter(Boolean);
  const tail = parts[parts.length - 1] || name;
  return (tail.length > 7 ? tail.slice(-7) : tail);
}
