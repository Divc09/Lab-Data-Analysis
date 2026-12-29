// How the window is arranged: which side the panels are on, what is shown, how big it is, how much it moves.
// Everything here is the user's choice; it is stored with the settings (settings.ui) and never touches data or fits.
import { S, emit, active } from './state.js';
import { mapPaneVisibility } from './maplayout.js';
import { call } from './api.js';
import { debounce } from './util.js';

export const UI_DEFAULTS = {
  panel: 'tools',        // settings: 'tools' icon column + one panel, 'stack' full panel of sections, 'tabs' one tab at a time
  panelOpen: true,       // tools: the panel beside the icons
  libSide: 'left', toolSide: 'right', icons: 'outer', names: true,
  showLib: true, showTools: true, showDock: true, showStatus: true, showTop: true,
  libView: 'rows',       // 'rows' previews beside the names, 'text' names only, 'grid' cards
  fileNames: 'short',    // 'short' readable names from the saved values, 'file' as saved
  dockSide: 'bottom', dockH: 218, strip: 'below',
  plotLook: 'clean',     // 'clean' drawn for the window, 'saved' exactly as it is saved
  refit: 'auto',         // 'auto' quick fits follow the settings, 'hand' only on request
  radius: 14, gap: 8, density: 'normal', motion: 'full',
  font: 'plex', fontName: '', // 'plex', 'windows', 'serif', 'mono', or 'own' with the name of an installed font
  pages: { order: [], away: [] }, start: 'home', // pages in the top row; what is shown first: 'home' or 'last' run
  rowPics: 'normal', peek: true, rowTime: true, clock: '24', // the run list; how a time of day is written
  points: 1, lines: 1, joined: true, gridlines: true, // the plot in the window only: size of the points, width of the curves, the line between the points, the grid
  keys: {},              // shortcuts of your own: action -> keys (keys.js)
  tour: '',              // how far the first tour got: '' not seen, 'later', 'done'
  order: {}, away: {},   // tools per kind of file: own order, hidden ones
  also: true, below: {}, // more tools below the open one when there is room; picked by hand per kind of file
  open: {},              // stack: sections opened or closed by hand
  views: {}, share: {},  // pictures of the dock per kind of file, and how wide each is
  pops: {},              // parts lifted out of their panel: key -> { x, y, w, h, min }
  saved: [],             // own arrangements
  art: 'theme', cards: 'theme', depth: 'theme', // pattern of the frame, see-through cards and shadows: as the theme has them, or always the same
  theme: 'mist', themes: [], // the colours (themes.js) and your own ones
  plots: 'theme',        // plots and pictures: 'theme' like the window, or always 'light' or 'dark'
};
const LAYOUT_KEYS = ['panel', 'panelOpen', 'libSide', 'toolSide', 'icons', 'names', 'showLib', 'showTools', 'showDock', 'showStatus', 'showTop', 'libView', 'dockSide', 'dockH', 'strip'];

// Settings written by another version, or by hand, never break the window: unknown values fall back.
const CHOICES = { font: ['plex', 'windows', 'serif', 'mono', 'own'], start: ['home', 'last'], rowPics: ['small', 'normal', 'large'], clock: ['24', '12'], tour: ['', 'later', 'done'], panel: ['tools', 'stack', 'tabs'], libSide: ['left', 'right'], toolSide: ['left', 'right'], icons: ['outer', 'inner'], libView: ['rows', 'text', 'grid'], fileNames: ['short', 'file'], dockSide: ['bottom', 'top'],
  strip: ['below', 'above'], plotLook: ['clean', 'saved'], refit: ['auto', 'hand'], density: ['compact', 'normal', 'roomy'], motion: ['full', 'calm', 'off'],
  plots: ['theme', 'light', 'dark'], art: ['theme', 'none', 'grid', 'dots', 'lines', 'weave', 'grain'], cards: ['theme', 'solid', 'glass'], depth: ['theme', 'flat', 'soft', 'deep'] };
export function readUi(stored) {
  const out = structuredClone(UI_DEFAULTS);
  for (const [k, v] of Object.entries(stored && typeof stored === 'object' ? stored : {})) {
    const d = UI_DEFAULTS[k];
    if (d === undefined || v === null || typeof v !== typeof d || Array.isArray(v) !== Array.isArray(d) || (CHOICES[k] && !CHOICES[k].includes(v)) || (typeof v === 'number' && !Number.isFinite(v))) continue;
    out[k] = v;
  }
  const names = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  out.pages = { order: names(out.pages.order), away: names(out.pages.away) }; out.keys = Object.fromEntries(Object.entries(out.keys).filter(([, v]) => typeof v === 'string'));
  out.points = Math.min(2, Math.max(.4, out.points)); out.lines = Math.min(2.5, Math.max(.4, out.lines));
  out.dockH = Math.min(620, Math.max(110, out.dockH)); out.radius = Math.min(26, Math.max(0, out.radius)); out.gap = Math.min(18, Math.max(0, out.gap));
  return out;
}

// In a small window the open tool lies over the plot instead of beside it, and stays shut until an icon is clicked.
export const room = { tight: false, open: false };
export const panelOpen = () => (room.tight ? room.open : S.ui.panelOpen);
// A focus or compact-picture override belongs only to this displayed map; switching pages/runs restores layout.
const mapRoom = { path: null, focus: false, dockOverride: null };
export const mapPath = () => S.view === 'analyze' && active()?.info?.dim === 'scan2d' ? active().path : null;
export function syncMapRoom() {
  const path = mapPath();
  if (path !== mapRoom.path) Object.assign(mapRoom, { path, focus: false, dockOverride: null });
}
export const mapFocusActive = () => !!mapPath() && mapRoom.path === mapPath() && mapRoom.focus;
export function effectivePanes(height = globalThis.innerHeight) {
  const isMap = !!mapPath(), same = mapRoom.path === mapPath();
  return mapPaneVisibility(S.ui, { isMap, focus: mapFocusActive(), height, dockOverride: same ? mapRoom.dockOverride : null });
}
export function toggleMapFocus() {
  syncMapRoom();
  if (!mapRoom.path) return false;
  mapRoom.focus = !mapRoom.focus; emit(); return true;
}
export function leaveMapFocus() {
  if (!mapFocusActive()) return false;
  mapRoom.focus = false; return true;
}
export function toggleCompactPictures() {
  syncMapRoom();
  if (!mapRoom.path || (innerHeight >= 620 && mapRoom.dockOverride === null)) return false;
  mapRoom.dockOverride = !effectivePanes().showDock; emit(); return true;
}

const store = debounce(() => call('settings_set', { patch: { ui: S.ui } }, { quiet: true }).catch(() => {}), 350);
export function setUi(patch, { redraw = true } = {}) {
  if (patch.showTools === true || patch.showLib === true || patch.showDock === true) leaveMapFocus();
  if (room.tight && 'panelOpen' in patch) { if (patch.panelOpen && !room.open) { const b = document.querySelector('.body'); b?.classList.add('opens'); setTimeout(() => b?.classList.remove('opens'), 320); } room.open = patch.panelOpen; patch = { ...patch }; delete patch.panelOpen; }
  Object.assign(S.ui, patch); S.settings.ui = S.ui; store();
  if (redraw) emit();
}
export const layoutOf = (ui) => Object.fromEntries(LAYOUT_KEYS.map((k) => [k, ui[k]]));

// Ready-made arrangements. Each names only what makes it different from the defaults.
export const ARRANGEMENTS = [
  ['Studio', 'Runs left, tools right, pictures below', {}],
  ['Bench', 'Everything open: all settings in one tall panel', { panel: 'stack', dockH: 260 }],
  ['Mirror', 'Tools left, runs right', { libSide: 'right', toolSide: 'left' }],
  ['Side by side', 'Runs and tools on the same side, plot free on the other', { toolSide: 'left', icons: 'inner' }],
  ['Plot only', 'Nothing but the plot and its layers', { showLib: false, showTools: false, showDock: false, showStatus: false }],
  ['Classic', 'Names only, one tab at a time, no pictures', { panel: 'tabs', libView: 'text', showDock: false, strip: 'above' }],
];
export const arrange = (patch) => setUi({ ...layoutOf(UI_DEFAULTS), ...patch });
export const isArranged = (patch) => { const want = { ...layoutOf(UI_DEFAULTS), ...patch }; return LAYOUT_KEYS.every((k) => k === 'panelOpen' || k === 'dockH' || S.ui[k] === want[k]); };

// Fonts of the window. Figures that are saved keep their own.
export const FONTS = { plex: "'IBM Plex Sans', 'Segoe UI', sans-serif", windows: "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif", serif: "'Iowan Old Style', 'Palatino Linotype', Georgia, serif", mono: "'IBM Plex Mono', Consolas, monospace" };
export const fontNow = () => { const own = S.ui?.font === 'own' && S.ui.fontName.replace(/['"\\;{}<>]/g, '').trim(); return own ? `'${own}', ${FONTS.plex}` : FONTS[S.ui?.font] || FONTS.plex; };
export const motionOff = () => S.ui?.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;

// Puts the choices on the page as attributes and sizes; the stylesheet does the rest.
export function applyUi(app, body) {
  const u = S.ui, a = app.dataset;
  Object.assign(a, { panel: u.panel, lib: u.libSide, tools: u.toolSide, icons: u.icons, names: String(u.names), dock: u.dockSide, density: u.density, status: String(u.showStatus), top: String(u.showTop), pics: u.rowPics, times: String(u.rowTime) });
  document.documentElement.dataset.motion = u.motion;
  const st = document.documentElement.style; st.setProperty('--sans', fontNow());
  st.setProperty('--radius', `${u.radius}px`); st.setProperty('--gap', `${u.gap}px`);
  const panes = effectivePanes(), focused = mapFocusActive();
  body.classList.toggle('map-focus', focused);
  body.classList.toggle('lib-away', !panes.showLib); body.classList.toggle('tools-away', !panes.showTools); body.classList.toggle('tight', room.tight);
}
