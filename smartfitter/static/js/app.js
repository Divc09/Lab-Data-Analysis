// The window: starting up, drawing, the panels and their sizes, keyboard, drag and drop. What stands in it is in runs.js,
// topbar.js, analyze.js, dock.js and one file per page.
import { call, onBusy, busyState } from './api.js';
import { S, emit, subscribe, active, openFile, undo, redo, addOverlay, addCompareItem, isDirty, commit, commitFigure } from './state.js';
import { h, mount, toast, basename, debounce, statusLine, reportError, setClock } from './util.js';
import { renderAnalyze, copyFigure, resetView } from './analyze.js';
import { runFitScoped, kindOf } from './fitting.js';
import { renderSide, openTool } from './side.js';
import { saveResults } from './tool_save.js';
import { renderCompare, hasCompareTrend, hasCompareOverlay, saveCompareTrend, copyCompareOverlay } from './compare.js';
import { renderFigure, exportFigure } from './figure.js';
import { renderBatch, saveBatchSummary, copyBatchSummary } from './batch.js';
import { renderDay, hasDaySummary, saveDaySummary, copyDaySummary } from './day.js';
import { renderStack, hasStackResults, saveStackResults, copyStackResults } from './stack.js';
import { renderAutoFind, canExportAutoFind, exportAutoFind } from './autofind.js';
import { workspaceActions } from './workspaceactions.js';
import { findable, nameOfTool, KEYS } from './toolset.js';
import { comeIn, rememberMarks, slideMarks } from './motion.js';
import { startTooltips } from './tooltip.js';
import { readUi, setUi, applyUi, room, panelOpen, effectivePanes, syncMapRoom, mapPath, mapFocusActive, toggleMapFocus, leaveMapFocus, toggleCompactPictures } from './layout.js';
import { renderDock, renderPops, popLayer, refreshViews, follow } from './dock.js';
import { openCustomize } from './customize.js';
import { THEMES, applyTheme, connect as connectThemes, mode, setMode, setPlots, setTheme } from './themes.js';
import { SF_PATHS, openFolder, openPath, openBeside, openFilesDialog, chooseFolder, saveSessionAs, openSessionDialog, closeAllFiles, setWatching } from './library.js';
import { renderRuns, stepRun, runsNarrow } from './runs.js';
import { buildTop, updateTop, runsShown } from './topbar.js';
import { provide, openFinder } from './finder.js';
import { pop, actions } from './ui.js';
import { renderHome } from './home.js';
import { openShortcuts } from './help.js';
import { watchTick } from './watch.js';
import { actionFor } from './keys.js';
import { startTour, openWelcome, touring } from './tour.js';
import { CHAPTERS } from './tourstops.js';
import { loadMarks, toggleMark, remarkPop, isStarred, isOut, markable } from './marks.js';

const app = document.getElementById('app');
const els = {};

// ------------------------------------------------------------------ start
async function boot() {
  const info = await call('app_info');
  Object.assign(S, { version: info.version, desktop: info.desktop, settings: info.settings, home: info.home });
  startTooltips();
  if (S.desktop && S.settings.zoom && S.settings.zoom !== 1) call('zoom', { factor: S.settings.zoom }, { quiet: true }).catch(() => {});
  S.ui = readUi(S.settings.ui); applyTheme(); connectThemes(drawAll);
  Object.assign(S.library, { sort: 'date', type: 'all', ...S.settings.library_nav });
  S.library.folder = S.settings.recent_folders?.[0] || null;
  provide(commands); await loadMarks();
  buildShell();
  if (S.library.folder) await openFolder(S.library.folder, { remember: false }).catch(() => { S.library.folder = null; });
  for (const p of info.pending_open || []) await openPath(p);
  const last = S.ui.start === 'last' && !S.primary && S.settings.recent_files?.find((p) => /\.mat$/i.test(p)); if (last) await openPath(last).catch(() => {});
  render();
  if (!S.ui.tour && !navigator.webdriver && !(info.pending_open || []).length) openWelcome();
  setInterval(async () => { call('page_here', { hidden: document.hidden }, { quiet: true }).catch(() => {}); if (touring()) return; try { for (const p of await call('take_pending', {}, { quiet: true }) || []) await openPath(p); } catch { /* server busy */ } }, 1500);
  setInterval(watchTick, 3000);
  addEventListener('pagehide', () => navigator.sendBeacon('/api/page_left', new Blob(['{}'], { type: 'application/json' })));
}
function buildShell() {
  const edge = (cls, title, down, reset) => h('div', { class: `edge ${cls}`, 'aria-label': `${title}. Double-click for the usual size`, onpointerdown: down, ondblclick: reset });
  els.top = buildTop({ save: () => performWorkspaceAction('save'), saveInfo: () => currentWorkspaceActions().save, pane: togglePane, zoom: zoomBy });
  els.lib = h('aside', { class: 'runs' });
  els.main = h('main', { class: 'main' });
  els.insp = h('aside', { class: 'inspector' });
  els.dock = h('section', { class: 'dock plots', 'aria-label': 'Pictures' });
  els.libEdge = edge('of-runs', 'Drag: narrow for pictures only, wide for cards', (e) => pullSide(e, 'library'), () => { S.libCollapsed = null; setWidth('library', 0, true); emit(); });
  els.inspHandle = edge('of-tools', 'Drag to resize', (e) => pullSide(e, 'inspector'), () => setWidth('inspector', 0, true));
  els.dockHandle = edge('of-dock', 'Drag to resize, all the way to hide', pullDock, () => { const share = { ...S.ui.share }; delete share[`h:${S.view}`]; setUi(FRAMED[S.view] ? { share } : { dockH: 218 }); });
  els.center = h('div', { class: 'center' }, els.main, els.dockHandle, els.dock);
  els.status = h('footer', { class: 'statusline status' });
  els.body = h('div', { class: 'body' }, els.lib, els.libEdge, els.center, els.inspHandle, els.insp);
  mount(app, els.top, els.body, els.status, popLayer());
  onBusy(renderStatus);
  subscribe((what) => (what === 'insp' ? renderInspectorOnly() : what === 'runs' ? redrawRuns() : render()));
  subscribe(() => { document.title = `${isDirty() ? '● ' : ''}SmartFitter`; });
  // Closing the window with unsaved work asks first (where the host honours beforeunload).
  addEventListener('beforeunload', (e) => { if (isDirty() && !touring()) { e.preventDefault(); e.returnValue = ''; } });
}

// ------------------------------------------------------------------ drawing
const FRAMED = { compare: renderCompare, figure: renderFigure, day: renderDay, stack: renderStack, autofind: renderAutoFind, batch: renderBatch }; // pages that stand in the same frame as Analyze: { main, side, dock }
let queued = false, runsQueued = false, shownView = null;
function redrawRuns() { if (runsQueued || queued) return; runsQueued = true; requestAnimationFrame(() => { runsQueued = false; if (!queued) { renderRuns(els.lib); updateTop(); } }); }
function render() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(drawAll);
}
function drawAll() {
  queued = false;
  // performance.measure entries (sf:library, sf:view, sf:chrome) make slow redraws visible in DevTools.
  performance.mark('sf:render');
  syncMapRoom(); setClock(S.ui.clock); rememberMarks(); renderRuns(els.lib); fitRoom(); applyUi(app, els.body);
  performance.measure('sf:library', 'sf:render'); performance.mark('sf:view');
  const v = S.view, framed = FRAMED[v], work = (v === 'analyze' && !!active()) || !!framed;
  app.dataset.page = framed ? v : work ? 'analyze' : 'home';
  els.center.classList.toggle('no-dock', !effectivePanes().showDock || !work);
  for (const e of [els.insp, els.inspHandle]) e.classList.toggle('hidden', !work);
  if (framed) framed({ main: els.main, side: els.insp, dock: els.dock });
  else if (!work) { renderHome(els.main); mount(els.insp); }
  else renderAnalyze(els.main, els.insp);
  performance.measure('sf:view', 'sf:view'); performance.mark('sf:chrome');
  if (framed) { const bare = (e) => !e.childElementCount; els.center.classList.toggle('no-dock', !S.ui.showDock || bare(els.dock)); for (const e of [els.insp, els.inspHandle]) e.classList.toggle('hidden', bare(els.insp)); } else renderDock(els.dock);
  renderPops(); refreshViews(); updateTop(); applyWidths(); renderStatus(); slideMarks();
  if (shownView !== v) { if (shownView !== null) comeIn(els.center); shownView = v; app.dataset.framed = String(!!framed); }
  performance.measure('sf:chrome', 'sf:chrome');
}
function renderInspectorOnly() {
  const f = active();
  if (S.view !== 'analyze' || !f) return render();
  rememberMarks(); renderSide(f, els.insp); slideMarks(); applyWidths(); renderPops();
}
function renderStatus() {
  const { count, label } = busyState();
  mount(els.status, count > 0 ? h('span', { class: 'busy', role: 'status' }, h('i', { class: 'spinner' }), `${label || 'Working'}${count > 1 ? `, ${count} running` : ''}`) : null, statusLine());
}

// ------------------------------------------------------------------ what can be done, by name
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
      const at = els.top.querySelector('.top-save') || els.top;
      pop(at, 'figure-save', () => actions(['svg', 'png', 'pdf'].map((kind) => ({ label: `Save the page as ${kind.toUpperCase()}…`, run: () => exportFigure(kind).catch((e) => toast(e.message, 'err')) }))), { cls: 'menu', end: true });
    },
    figure_copy: () => exportFigure('copy'), trend_save: saveCompareTrend, overlay_copy: copyCompareOverlay,
    day_save: saveDaySummary, day_copy: copyDaySummary, stack_save: saveStackResults, stack_copy: copyStackResults,
    batch_save: saveBatchSummary, batch_copy: copyBatchSummary, autofind_save: exportAutoFind, session_save: saveSessionAs,
  });
}

async function performWorkspaceAction(kind) {
  const action = currentWorkspaceActions()[kind];
  if (!action?.enabled) { toast(action ? `Nothing here to ${action.label.toLowerCase().replace(/…$/, '')} yet.` : 'There is nothing to copy on this page.'); return; }
  try { await action.run(); } catch (e) { toast(e.message, 'err'); }
}

const goTo = (view) => () => { S.view = view; emit(); };
function commands() {
  const f = active(), page = currentWorkspaceActions(), work = S.view === 'analyze' && f;
  return [
    ...(work ? findable(kindOf(f), f.info.type).map((t) => ({ ...t, sub: nameOfTool(kindOf(f), t.tool), run: () => openTool(t.tool, t.at) })) : []),
    ...[['Open files…', 'Ctrl O', () => openFilesDialog()], ['Add files…', 'Ctrl Shift O', () => openFilesDialog(true)], ['Choose data folder…', '', chooseFolder], ['Watch this folder', '', () => setWatching(!S.library.watching), 'acquire live follow stop'],
      f && ['Run fit', 'Ctrl F', () => runFitScoped(f)], f && ['Robust fit', 'Ctrl Shift F', () => runFitScoped(f, { robust: true })],
      [page.save.label, 'Ctrl S', () => performWorkspaceAction('save')], page.copy && [page.copy.label, 'Ctrl Shift C', () => performWorkspaceAction('copy')], ['Save session…', 'Ctrl Shift S', saveSessionAs], ['Open session…', 'Ctrl Alt O', openSessionDialog],
      f && ['Reset plot view', 'Ctrl Home', () => resetView(f)], f && ['Edit plot', '', () => { S.view = 'analyze'; S.editor.open = true; emit(); }], f && ['Add current plot to Figure', '', () => import('./figure.js').then((m) => m.addCurrentPlot())],
      ['Go to Analyze', '', goTo('analyze')], ['Go to Compare', '', goTo('compare')], ['Go to Figure', '', goTo('figure')], ['Go to Day', '', goTo('day')], ['Go to Stacks', '', goTo('stack')], ['Go to AutoFind', '', goTo('autofind')], ['Go to Batch', '', goTo('batch')], ['Go to the start page', '', goTo('home')],
      ['Close all open files', '', closeAllFiles], ...(f && markable(f.path) ? [[isStarred(f.path) ? 'Take the star off this run' : 'Star this run', 'S', () => toggleMark([f.path], 'star'), 'favourite good mark'], [isOut(f.path) ? 'Count this run again' : 'Leave this run out', 'X', () => toggleMark([f.path], 'out'), 'bad exclude ignore average trend mark'], ['Write a remark on this run', 'R', () => { S.view = 'analyze'; emit(); setTimeout(() => remarkPop(document.querySelector('.pc-name') || document.body, [f.path]), 60); }, 'note comment mark']] : []), f && ['Show file in folder', '', () => call('reveal', { path: f.path })], ['Next run', 'Alt Down', () => stepRun(1)], ['Previous run', 'Alt Up', () => stepRun(-1)],
      ...THEMES.map((q) => [`Colours: ${q.name}`, '', () => setTheme(q.id), `theme ${q.says}`]), ['Dark or light', '', () => setMode(mode() === 'light' ? 'dark' : 'light'), 'switch colours night'], ...[['theme', 'Plots in the shade of the window'], ['light', 'Light plots'], ['dark', 'Dark plots']].map(([m, name]) => [name, '', () => setPlots(m), 'white background colours theme pictures']), ['Larger interface', 'Ctrl +', () => zoomBy(1)], ['Smaller interface', 'Ctrl −', () => zoomBy(-1)], ['Normal interface size', 'Ctrl 0', () => zoomBy(0)],
      ['Show or hide the runs', 'Ctrl B', () => togglePane('showLib')], ['Show or hide the pictures', 'Ctrl J', () => togglePane('showDock')], ['Show or hide the tools', 'Ctrl I', () => togglePane('showTools')], ['Only the plot', 'Ctrl .', toggleAll, 'focus hide everything'], ['Customize the window…', '', openCustomize, 'layout arrange theme colours'],
      ['Undo', 'Ctrl Z', undo], ['Redo', 'Ctrl Y', redo], ['Shortcuts', '?', openShortcuts, 'keyboard mouse help keys'],
      ['Take the tour', '', () => startTour(), 'help learn tutorial introduction welcome guide'], ...CHAPTERS.map(([id, name]) => [`Tour: ${name.toLowerCase()}`, '', () => startTour(id), 'help learn tutorial guide'])].filter(Boolean).map(([label, kbd, run, words = '']) => ({ label, kbd, run, words })),
  ];
}


// ------------------------------------------------------------------ panels
// Shows or hides one side. A column of pictures only becomes the whole list first.
let before = null;
export function togglePane(k) {
  if (mapFocusActive()) {
    leaveMapFocus();
    // A pane button in focus mode opens that pane without changing the other saved choices.
    if (k === 'showDock' && !effectivePanes().showDock && toggleCompactPictures()) return;
    if (!S.ui[k]) setUi({ [k]: true }); else emit();
    return;
  }
  if (k === 'showDock' && toggleCompactPictures()) return;
  if (k === 'showLib' && S.ui.showLib && runsNarrow() && S.view === 'analyze') { S.libCollapsed = false; emit(); return; }
  setUi({ [k]: !S.ui[k] });
}
export function toggleAll() {
  if (mapPath()) { toggleMapFocus(); return; }
  const keys = ['showLib', 'showDock', 'showTools'];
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

// Least, most and usual width of a side; a laptop window starts with less. A width pulled by hand is always kept.
const WIDTH = { library: [200, 900, 262, 230], inspector: [286, 760, 340, 300] };
const NARROW = 78, LEAST = 380; // the plot is never squeezed below LEAST by an open tool
function fitRoom() {
  const u = S.ui, runs = !u.showLib ? 0 : els.lib.classList.contains('narrow') ? NARROW : widthOf('library'), was = room.tight;
  room.tight = u.panel === 'tools' && u.showTools && innerWidth - runs - widthOf('inspector') - (u.names ? 70 : 48) - 3 * u.gap < LEAST;
  if (room.tight && !was) room.open = false;
  return room.tight !== was;
}
function widthOf(name) { const [lo, hi, usual, small] = WIDTH[name], w = Number(S.settings.panel_widths?.[name]); return w > 0 ? Math.min(hi, Math.max(lo, w)) : innerWidth < 1400 ? small : usual; }
function applyWidths() {
  if (!S.ui) return;
  const u = S.ui, narrow = els.lib.classList.contains('narrow'), icons = u.panel === 'tools' ? (u.names ? 70 : 48) : 0, st = els.body.style;
  st.setProperty('--runs', `${narrow ? NARROW : widthOf('library')}px`); app.style.setProperty('--find', `${widthOf('library')}px`);
  st.setProperty('--tools', `${icons && (room.tight || !u.panelOpen) ? icons : widthOf('inspector') + icons}px`); st.setProperty('--tool', `${widthOf('inspector')}px`); st.setProperty('--dock', `${dockHeight()}px`);
}
// Each page keeps its own height for the pictures below.
const dockWanted = () => (FRAMED[S.view] ? S.ui.share[`h:${S.view}`] || Math.round(Math.min(330, Math.max(190, innerHeight * .31))) : S.ui.dockH);
// A low window: the pictures give way, so that the plot and the row below it keep their room.
const dockHeight = () => Math.min(dockWanted(), Math.max(110, innerHeight - 350));
function setWidth(name, w, save) {
  const [lo, hi] = WIDTH[name];
  S.settings.panel_widths = { ...S.settings.panel_widths, [name]: w ? Math.round(Math.min(hi, Math.max(lo, w))) : 0 };
  applyWidths();
  if (save) call('settings_set', { patch: { panel_widths: S.settings.panel_widths } }, { quiet: true }).catch(() => {});
}
// Pulled far below its least width a side folds to its pictures or icons; pulled back it opens again.
function pullSide(e, name) {
  const x0 = e.clientX, from = name === 'library' && els.lib.classList.contains('narrow') ? NARROW : widthOf(name), sign = S.ui[name === 'library' ? 'libSide' : 'toolSide'] === 'left' ? 1 : -1;
  document.body.classList.add('resizing');
  follow(e, (q) => {
    const w = from + sign * (q.clientX - x0), fold = w < WIDTH[name][0] * .72;
    if (name === 'library') { if (fold !== els.lib.classList.contains('narrow')) { S.libCollapsed = fold; renderRuns(els.lib); applyWidths(); } } else if (S.ui.panel === 'tools' && fold === panelOpen()) setUi({ panelOpen: !fold });
    if (!fold) setWidth(name, w, false);
  }, () => { document.body.classList.remove('resizing'); setWidth(name, widthOf(name), true); emit(); });
}
function pullDock(e) {
  const y0 = e.clientY, page = FRAMED[S.view] ? `h:${S.view}` : null, keep = (v) => { if (page) S.ui.share = { ...S.ui.share, [page]: v }; else S.ui.dockH = v; }, from = dockHeight(), sign = S.ui.dockSide === 'bottom' ? -1 : 1; let show = true;
  document.body.classList.add('resizing', 'rows');
  follow(e, (q) => { const w = from + sign * (q.clientY - y0); show = w > 70; keep(Math.round(Math.min(620, Math.max(110, w)))); els.body.style.setProperty('--dock', `${show ? dockHeight() : 24}px`); },
    () => { document.body.classList.remove('resizing', 'rows'); if (!show) keep(from); setUi({ showDock: show }); });
}
let wasNarrow = null, wasHigh = innerHeight;
addEventListener('resize', debounce(() => {
  const n = runsNarrow(), high = innerHeight !== wasHigh && S.ui.also; wasHigh = innerHeight; // a taller window has room for more tools
  const changed = fitRoom(), dockChanged = !!mapPath() && els.center.classList.contains('no-dock') === effectivePanes().showDock;
  if (n !== wasNarrow || changed || dockChanged) { wasNarrow = n; emit(); } else { applyWidths(); if (high) emit(S.view === 'analyze' ? 'insp' : undefined); }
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

// ------------------------------------------------------------------ keyboard
const DO = { // what each shortcut of keys.js does; f: the open run
  find: () => { if (runsShown()) { const s = document.getElementById('lib-filter'); s.focus(); s.select(); } else openFinder(); }, findAll: () => openFinder(),
  next: () => stepRun(1), previous: () => stepRun(-1), open: () => openFilesDialog(), add: () => openFilesDialog(true),
  fit: (f) => f && runFitScoped(f), robust: (f) => f && runFitScoped(f, { robust: true }), undo, redo, whole: (f) => f && resetView(f),
  save: () => performWorkspaceAction('save'), copy: () => performWorkspaceAction('copy'), saveSession: () => saveSessionAs(), openSession: () => openSessionDialog(),
  runs: () => togglePane('showLib'), pictures: () => togglePane('showDock'), tools: () => togglePane('showTools'), plotOnly: () => toggleAll(), help: () => openShortcuts(),
  larger: () => zoomBy(1), smaller: () => zoomBy(-1), normal: () => zoomBy(0),
};
document.addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName), f = active(), what = actionFor(e, typing);
  if (what && (S.desktop || !['larger', 'smaller', 'normal'].includes(what))) { e.preventDefault(); DO[what](f); return; } // a browser keeps its own zoom
  if (typing) return;
  if (e.altKey && /^[1-8]$/.test(e.key) && f) {
    e.preventDefault();
    openTool(KEYS[kindOf(f)][Number(e.key) - 1]);
    return;
  }
  if (e.key === 'Escape') {
    if (leaveMapFocus()) { emit(); return; }
    if (f?.tool === 'select') { f.tool = 'zoom'; emit(); }
    else if (f?.pins?.length) { f.pins = []; emit(); }
    else if (f?.measure?.length) { f.measure = []; emit(); }
    else if (S.editor.open) { S.editor.open = false; emit(); }
    else if (room.tight && room.open) setUi({ panelOpen: false });
  }
});

// ------------------------------------------------------------------ drag & drop
let dragDepth = 0;
const dropOverlay = h('div', { class: 'drop-overlay hidden' }, 'Drop .mat files or a folder to open');
document.body.append(dropOverlay);
// Drops go by what is under the pointer ([data-drop]): the plot compares, the Compare set adds, the Figure page adds
// panels; anywhere else opens. Runs carry their paths as SF_PATHS.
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
        else await openBeside(p);
      }
    }
  } catch (err) { /* toast shown by api */ }
  emit();
});

boot();
export { openFolder };
