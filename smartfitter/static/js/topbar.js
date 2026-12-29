// The one row on top: the search over the runs, the pages, and what belongs to the whole window. It is built once and
// only updated, so typing in it is never interrupted.
import { S, emit, active, undo, redo, canUndo, canRedo, isDirty } from './state.js';
import { h, icon, debounce } from './util.js';
import { iconBtn, pop, actions, pick, line, part } from './ui.js';
import { SEARCH_HELP } from './libsearch.js';
import { keepNav, openFilesDialog, openSessionDialog, saveSessionAs, chooseFolder } from './library.js';
import { focusRun, runsNarrow } from './runs.js';
import { openFinder } from './finder.js';
import { openCustomize } from './customize.js';
import { setMode, setPlots } from './themes.js';
import { openShortcuts } from './help.js';
import { errors } from './util.js';
import { keysOf } from './keys.js';
import { effectivePanes } from './layout.js';

export const PAGES = [['analyze', 'Analyze'], ['compare', 'Compare'], ['figure', 'Figure'], ['day', 'Day'], ['stack', 'Stacks'], ['autofind', 'AutoFind'], ['batch', 'Batch']];
// In the order and with the pages you chose; the one that is open always shows.
export const pagesNow = () => { const { order, away } = S.ui.pages, at = (k) => { const i = order.indexOf(k); return i < 0 ? 100 + PAGES.findIndex(([p]) => p === k) : i; }; return PAGES.filter(([k]) => !away.includes(k) || S.view === k).toSorted((a, b) => at(a[0]) - at(b[0])); };
const FRAMED_PAGES = ['compare', 'figure', 'day', 'stack', 'autofind', 'batch']; // pages with pictures and tools of their own
let el = null, use = {};
export const runsShown = () => effectivePanes().showLib && ['analyze', 'home'].includes(S.view) && !runsNarrow();

function searchField() {
  const field = h('input', { type: 'text', id: 'lib-filter', placeholder: 'Find a run or any option', 'aria-label': 'Find a run or any option', spellcheck: 'false', autocomplete: 'off', value: S.library.filter || '' });
  const apply = debounce(() => { S.library.filter = field.value; keepNav(); emit('runs'); }, 90), clear = () => { field.value = ''; apply(); };
  field.addEventListener('input', () => { if (runsShown()) apply(); else { const q = field.value; field.value = ''; field.blur(); openFinder(q); } });
  field.addEventListener('pointerdown', (e) => { if (!runsShown()) { e.preventDefault(); openFinder(); } });
  field.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); openFinder(field.value); return; } // a second Ctrl+K searches everything
    if (e.key === 'Enter') document.querySelector('.runs-list .run, .runs-list .run-option')?.click();
    if (e.key === 'Escape') { clear(); field.blur(); }
    if (!e.altKey && e.key === 'ArrowDown') { focusRun(); e.preventDefault(); }
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
  });
  return h('label', { class: 'top-find', title: SEARCH_HELP }, icon('search', 14), field, h('kbd', {}), h('button', { type: 'button', class: 'u-icon', 'aria-label': 'Clear the search', onclick: (e) => { e.preventDefault(); clear(); } }, icon('close', 12)));
}
function mainMenu(anchor) {
  pop(anchor, 'main', (redraw) => [
    actions(['Files', { label: 'Open files…', ic: 'open', key: 'Ctrl O', run: () => openFilesDialog() }, { label: 'Open folder…', ic: 'folder', run: chooseFolder },
      { label: 'Save session…', ic: 'save', key: 'Ctrl Shift S', run: saveSessionAs }, { label: 'Open session…', ic: 'layers', key: 'Ctrl Alt O', run: openSessionDialog }]),
    part('Look', line('Colours', pick([['light', 'Light'], ['dark', 'Dark'], ['auto', 'As Windows']], S.settings.theme || 'dark', (v) => { setMode(v, anchor.getBoundingClientRect ? { currentTarget: anchor } : null); redraw(); })),
      line('Plots', pick([['theme', 'As these'], ['light', 'Light'], ['dark', 'Dark']], S.ui.plots, (v) => { setPlots(v, anchor.getBoundingClientRect ? { currentTarget: anchor } : null); redraw(); })),
      S.desktop ? line('Size', h('div', { class: 'u-pick' }, h('button', { type: 'button', 'aria-label': 'Smaller', onclick: async () => { await use.zoom(-1); redraw(); } }, '−'), h('button', { type: 'button', title: 'Back to normal', onclick: async () => { await use.zoom(0); redraw(); } }, `${Math.round((S.settings.zoom || 1) * 100)} %`), h('button', { type: 'button', 'aria-label': 'Larger', onclick: async () => { await use.zoom(1); redraw(); } }, '+'))) : null),
    actions([{ label: 'Themes…', ic: 'look', run: () => openCustomize('theme') }, { label: 'Customize the window…', ic: 'process', run: () => openCustomize('layout') }, 'Help', { label: 'Start page', ic: 'home', run: () => { S.view = 'home'; emit(); } }, { label: 'Shortcuts', ic: 'model', key: '?', run: openShortcuts }, { label: 'Take the tour', ic: 'play', run: () => import('./tour.js').then((m) => m.startTour()) }]),
    h('small', { class: 'about' }, `SmartFitter ${S.version || ''}`),
  ], { cls: 'mainmenu', end: true });
}
// use: { save(), saveInfo(), pane(key), zoom(step) }
export function buildTop(given) {
  use = given;
  const page = ([k, name]) => h('button', { type: 'button', 'data-page': k, onclick: () => { S.view = k; emit(); } }, name), pane = (k) => h('button', { type: 'button', class: 'u-icon', 'data-pane': k, onclick: () => use.pane(k) });
  el = h('header', { class: 'top' },
    h('div', { class: 'top-side' }, h('button', { type: 'button', class: 'top-logo', 'aria-label': 'Start page', onclick: () => { S.view = 'home'; emit(); } }, icon('logo', 20), h('i')), searchField()),
    h('nav', { 'aria-label': 'Pages' }, PAGES.map(page)), h('button', { type: 'button', class: 'top-page', 'aria-haspopup': 'dialog', onclick: (e) => pop(e.currentTarget, 'pages', () => actions(pagesNow().map(([k, name]) => ({ label: name, on: S.view === k, run: () => { S.view = k; emit(); } }))), { cls: 'menu' }) }, h('span'), h('i', { class: 'u-chev' })),
    h('span', { class: 'u-gap' }),
    h('div', { class: 'top-group' }, iconBtn('undo', 'Undo (Ctrl+Z)', undo), iconBtn('redo', 'Redo (Ctrl+Y)', redo)),
    h('div', { class: 'top-group words' }, h('button', { type: 'button', class: 'u-btn', title: 'Open files (Ctrl+O)', onclick: () => openFilesDialog() }, 'Open'), h('button', { type: 'button', class: 'u-btn top-save', onclick: () => use.save() })),
    h('div', { class: 'top-group panes' }, pane('showLib'), pane('showDock'), pane('showTools')),
    iconBtn('dots', 'Sessions, theme, size, shortcuts', (e) => mainMenu(e.currentTarget), { size: 18, 'data-pop': 'main' }));
  return el;
}
const say = (b, words) => { if (b.title !== words && b.getAttribute('title') !== null || !b.title) b.title = words; b.setAttribute('aria-label', words.replace(/ \([^()]*\)$/, '')); };
export function updateTop() {
  const q = (s) => el.querySelector(s), page = S.view === 'home' && active() ? 'analyze' : S.view, dirty = isDirty(), u = S.ui, save = use.saveInfo(), find = q('#lib-filter');
  q('.top-find kbd').textContent = keysOf('find').replace(/\+(?!$)/g, ' ');
  const nav = q('nav'), want = pagesNow().map(([k]) => k); if ([...nav.children].filter((b) => !b.hidden).map((b) => b.dataset.page).join() !== want.join()) { for (const b of nav.children) b.hidden = !want.includes(b.dataset.page); nav.append(...want.map((k) => nav.querySelector(`[data-page=${k}]`))); }
  el.querySelectorAll('nav button').forEach((b) => { const on = b.dataset.page === page; b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'page' : 'false'); });
  q('.top-page span').textContent = PAGES.find(([k]) => k === page)?.[1] || 'Start';
  const [un, re] = el.querySelectorAll('.top-group:not(.words):not(.panes) button'); un.disabled = !canUndo(); re.disabled = !canRedo();
  q('.top-logo').classList.toggle('dirty', dirty); q('.top-logo').title = dirty ? 'Start page · changes since the last saved session' : 'Start page';
  const s = q('.top-save'); s.textContent = save.label; s.title = `${save.title} (Ctrl+S)`; s.disabled = !save.enabled;
  for (const b of el.querySelectorAll('[data-pane]')) {
    const k = b.dataset.pane, side = k === 'showLib' ? u.libSide : u.toolSide, ic = k === 'showDock' ? 'paneB' : side === 'left' ? 'paneL' : 'paneR', words = { showLib: 'Runs (Ctrl+B)', showDock: 'Pictures (Ctrl+J)', showTools: 'Tools (Ctrl+I)' }[k];
    if (b.dataset.ic !== ic) { b.dataset.ic = ic; b.replaceChildren(icon(ic, 17)); }
    b.setAttribute('aria-pressed', String(effectivePanes()[k])); say(b, words); b.disabled = !['analyze', ...FRAMED_PAGES].includes(S.view) && k !== 'showLib';
  }
  if (document.activeElement !== find && find.value !== (S.library.filter || '')) find.value = S.library.filter || '';
  q('.top-find').classList.toggle('typed', runsShown() && !!find.value); if (!runsShown() && document.activeElement !== find) find.value = '';
  q('[data-pop=main]').classList.toggle('alert', errors().length > 0);
}
