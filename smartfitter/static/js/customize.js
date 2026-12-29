// Customize: colours, looks, where everything stands, the run list, plots and shortcuts. Every change shows at once.
import { S, emit, DEFAULT_LAYERS } from './state.js';
import { call } from './api.js';
import { h, icon, toast, mount } from './util.js';
import { btn, iconBtn, pick, list, cards, line, switchLine, typed, note, row, gap, part, head, colour, pop, actions } from './ui.js';
import { UI_DEFAULTS, ARRANGEMENTS, arrange, isArranged, layoutOf, setUi, readUi } from './layout.js';
import { THEMES, FAMILIES, own, themeOf, themeNow, tokens, artOf, applyTheme, change, mode, plotMode, setMode, setPlots, setTheme, makeOwn, editOwn, removeOwn } from './themes.js';
import { dialog, ask } from './dialogs.js';
import { ACTIONS, keysOf, usualKeys, pressed, refused, heldBy, nameOfAction } from './keys.js';
import { MAPS, strip } from './tool_map.js';
import { setNav } from './library.js';
import { PAGES } from './topbar.js';
import { baseStyle, PRESETS } from './plotstyle.js';

let w = null, page = 'theme', waiting = '';
const PARTS = [['theme', 'Colours'], ['shape', 'Look'], ['layout', 'Layout'], ['runs', 'Runs'], ['plots', 'Plots'], ['keys', 'Keys']];
const set = (patch) => { setUi(patch); w?.redraw(); };
const choose = (label, key, options, o = {}) => line(label, pick(options, S.ui[key], (v) => set({ [key]: v }), { label }), o);
const flip = (label, key, hint) => switchLine(label, S.ui[key], (v) => set({ [key]: v }), { hint });
// Settings kept outside S.ui: the usual look of figures, colours of maps, names of the detectors.
const setting = (patch) => { Object.assign(S.settings, patch); call('settings_set', { patch }, { quiet: true }).catch(() => {}); w?.redraw(); };

export const closeCustomize = () => w?.close?.();
export function openCustomize(to) {
  if (typeof to === 'string') page = to;
  if (w && !w.closed) { w.redraw(); w.box.focus({ preventScroll: true }); return; }
  w = dialog({ title: 'Customize', name: 'customize', free: true, at: 'right', width: 468, height: 720, cls: 'is-customize', onClose: () => { waiting = ''; }, tools: () => iconBtn('dots', 'Keep these settings in a file, load them, start over', (e) => pop(e.currentTarget, 'setup', () => actions([
    { label: 'Save my settings to a file…', ic: 'save', title: 'Colours, layout, shortcuts, usual looks and saved fits. No folders and no data.', run: keepFile }, { label: 'Load settings from a file…', ic: 'open', run: loadFile }, null,
    { label: `Reset “${PARTS.find(([k]) => k === page)[1]}”`, ic: 'undo', run: () => reset(OF[page]) }, { label: 'Reset everything here…', ic: 'refresh', risk: true, run: () => ask('Reset how SmartFitter looks and works?', 'Colours, layout, run list, plots and shortcuts go back to how they came. Your own themes, arrangements, starred runs and remarks stay.', [['Reset', () => reset(Object.keys(UI_DEFAULTS)), 'risk']]) }]), { cls: 'menu', end: true })),
    content: () => [pick(PARTS, page, (v) => { page = v; waiting = ''; w.redraw(); w.body.scrollTop = 0; }, { cls: 'wide', label: 'Part' }), ...{ theme: colours, layout, runs, plots, shape, keys: shortcuts }[page]()] });
}
// What each part sets, for putting only that back.
const OF = { theme: ['theme', 'plots'], shape: ['radius', 'gap', 'density', 'motion', 'font', 'fontName', 'art', 'cards', 'depth', 'clock'], layout: ['panel', 'panelOpen', 'libSide', 'toolSide', 'icons', 'names', 'also', 'showLib', 'showTools', 'showDock', 'dockSide', 'dockH', 'strip', 'order', 'away', 'below', 'pages', 'start'],
  runs: ['libView', 'fileNames', 'rowPics', 'peek', 'rowTime'], plots: ['plotLook', 'points', 'lines', 'joined', 'gridlines', 'refit', 'showStatus'], keys: ['keys'] };
const reset = (names) => again(() => change(() => setUi(Object.fromEntries(names.filter((k) => !['saved', 'themes', 'tour'].includes(k)).map((k) => [k, structuredClone(UI_DEFAULTS[k])])), { redraw: false }), lastClick));
async function keepFile() { const path = await call('dialog', { kind: 'save', title: 'Save my settings', filename: 'smartfitter-settings.json', filters: ['Settings (*.json)'] }); if (path) { await call('settings_export', { path }); toast('Settings saved.', 'ok'); } }
async function loadFile() {
  const got = await call('dialog', { kind: 'open_files', title: 'Load settings', filters: ['Settings (*.json)'] }), path = Array.isArray(got) ? got[0] : got; if (!path) return;
  S.settings = await call('settings_import', { path }); S.ui = readUi(S.settings.ui); setNav(S.settings.library_nav || {}); applyTheme(); emit(); w?.redraw(); toast('Settings loaded.', 'ok');
}

// ---- colours
const again = (fn) => fn()?.then(() => w.redraw());
// A small window in the colours of the theme.
export const skin = (t) => { const el = h('span', { class: 'skin', 'data-theme': mode(), 'data-art': artOf(t), 'aria-hidden': 'true', html: '<i class="z-list"><b></b><b></b><b></b></i><svg viewBox="0 0 60 40" preserveAspectRatio="none"><path d="M4 33C14 14 22 11 56 9" class="f"/><path d="M4 35C16 25 26 22 56 20" class="b"/><g><circle cx="9" cy="25" r="1.7"/><circle cx="17" cy="17" r="1.7"/><circle cx="28" cy="12" r="1.7"/><circle cx="41" cy="10.500" r="1.7"/><circle cx="53" cy="8.500" r="1.7"/></g></svg><i class="z-tool"></i>' }); const put = (at, m) => { for (const [n, v] of Object.entries(tokens(t, m))) at.style.setProperty(n, String(v)); }; put(el, mode()); if (plotMode() !== mode()) { const pic = el.querySelector('svg'); pic.classList.add('plots'); put(pic, plotMode()); } return el; };
const themeCard = (t, mine) => h('div', { class: 'z-card' }, h('button', { type: 'button', class: t.id === themeNow().id ? 'on' : '', title: t.says, 'aria-pressed': String(t.id === themeNow().id), onclick: (e) => again(() => setTheme(t.id, e)) }, skin(t), h('span', {}, t.name)),
  mine ? iconBtn('close', `Delete ${t.name}`, (e) => again(() => removeOwn(t.id, e)), { size: 11 }) : null);
function colours() {
  const t = themeNow(), mine = own().some((q) => q.id === t.id);
  return [part(null, line('Light or dark', pick([['light', 'Light'], ['dark', 'Dark'], ['auto', 'As Windows']], S.settings.theme || 'dark', (v) => again(() => setMode(v, lastClick)), { label: 'Light or dark' })),
    line('Plots and pictures', pick([['theme', 'As the window'], ['light', 'Light'], ['dark', 'Dark']], S.ui.plots, (v) => again(() => setPlots(v, lastClick)), { label: 'Plots and pictures' }), { hint: 'light plots in a dark window, or the other way round' })),
    own().length ? part('Your own', h('div', { class: 'z-cards is-themes' }, own().map((q) => themeCard(themeOf(q.id), true)))) : null, mine ? editor(t) : null,
    FAMILIES.map(([name, ids]) => part(name, h('div', { class: 'z-cards is-themes' }, ids.map((id) => themeCard(themeOf(id)))))),
    row(btn(`Make your own from ${t.name}`, (e) => again(() => makeOwn(e)), { kind: 'line', ic: 'plus' }), gap(), btn('Surprise me', (e) => again(() => { const left = THEMES.filter((q) => q.id !== t.id && q.id !== 'contrast'); return setTheme(left[Math.floor(Math.random() * left.length)].id, e); }), { title: 'Another theme, whichever comes up' })),
    note('Colours belong to this window. Saved and copied figures keep the style of the figure.')];
}
let lastClick = null;
if (typeof document !== 'undefined') document.addEventListener('pointerdown', (e) => { lastClick = { clientX: e.clientX, clientY: e.clientY }; }, true);
const slide = (label, value, lo, hi, step, run, { unit = '', hue = false, title } = {}) => h('label', { class: 'z-slide', title }, h('span', { class: 'u-label' }, label), h('input', { type: 'range', class: hue ? 'hue' : '', min: lo, max: hi, step, value, 'aria-label': label,
  oninput: (e) => { run(+e.target.value, true); e.target.nextSibling.textContent = `${e.target.value}${unit}`; }, onchange: (e) => run(+e.target.value, false) }), h('output', {}, `${value}${unit}`));
const ARTS = [['theme', 'as the theme'], ['none', 'none'], ['grid', 'grid'], ['dots', 'dots'], ['lines', 'ruled lines'], ['weave', 'weave'], ['grain', 'paper grain']];
function editor(t) {
  const m = mode(), one = (label, key, lo, hi, step, o) => slide(label, t[key], lo, hi, step, (v, live) => editOwn({ [key]: v }, { live }), o), names = ['Detector 1', 'Detector 2', 'Third curve', 'Fit'];
  return part(head('Your theme', typed(t.name, (v) => { if (v.trim()) editOwn({ name: v.trim() }); w.redraw(); }, { width: 170, 'aria-label': 'Name of the theme' })),
    one('Tint', 'h', 0, 360, 1, { unit: '°', hue: true }), one('Runs into', 'h2', 0, 360, 1, { unit: '°', hue: true, title: 'The colour the frame changes to towards its corners' }), one('Strength', 'k', 0, 3, .1), one('Glow', 'g', 0, 5, .1, { title: 'How strongly the corners of the frame are coloured' }), one('Third colour', 'h3', 0, 360, 1, { unit: '°', hue: true, title: 'Shines in from the other two corners' }), one('Its glow', 'g3', 0, 5, .1), one('Accent', 'ah', 0, 360, 1, { unit: '°', hue: true }), one('Its strength', 'ak', 0, 3, .1), one('Vivid', 'al', 0, 1, .05), one('Glass', 'glass', 0, 1, .05, { title: 'How much of the frame shines through the cards' }),
    line('Pattern', list(ARTS.slice(1), t.art, (v) => { editOwn({ art: v }); w.redraw(); }, { label: 'Pattern of the frame' })), one('Darker frame', 'fl', -.12, .06, .01, { title: 'Only in dark' }),
    h('div', { class: 'z-curves' }, names.map((n, i) => h('span', {}, colour(t[m][i], (v) => { editOwn({ [m]: t[m].map((c, k) => (k === i ? v : c)) }); w.redraw(); }, { label: `${n} in ${m}`, text: false }), n))), note(`Curve colours are set for ${m} here; switch above to set the other.`));
}

// ---- layout
const cell = (cls, order) => h('i', { class: cls, style: order === undefined ? null : `order:${order}` });
function sketch(patch) {
  const u = { ...layoutOf(UI_DEFAULTS), ...patch };
  return h('span', { class: 'z-sketch', 'aria-hidden': 'true' }, u.showLib ? cell('lib', u.libSide === 'left' ? 1 : 9) : null, u.showTools ? cell(`tools ${u.panel}`, u.toolSide === 'left' ? 2 : 8) : null, h('span', {}, cell('plot'), u.showDock ? cell('pics', u.dockSide === 'top' ? -1 : 1) : null));
}
const layoutCard = (name, words, patch, i = -1) => h('div', { class: 'z-card' }, h('button', { type: 'button', class: isArranged(patch) ? 'on' : '', title: words, onclick: () => { arrange(patch); w.redraw(); } }, sketch(patch), h('span', {}, name)), i >= 0 ? iconBtn('close', `Delete ${name}`, () => set({ saved: S.ui.saved.filter((_, k) => k !== i) }), { size: 11 }) : null);
function layout() {
  const u = S.ui, keep = () => { const n = u.saved.length + 1; set({ saved: [...u.saved, { name: `Mine ${n}`, layout: layoutOf(u) }] }); toast(`Kept as Mine ${n}.`, 'ok'); }, moved = Object.keys(u.order).length || Object.values(u.away).some((a) => a.length);
  return [h('div', { class: 'z-cards' }, ARRANGEMENTS.map(([n, words, p]) => layoutCard(n, words, p)), u.saved.map((s, i) => layoutCard(s.name, 'Your own', s.layout, i)), h('div', { class: 'z-card' }, h('button', { type: 'button', title: 'Keep the window as it is now', onclick: keep }, h('span', { class: 'z-sketch add' }, icon('plus', 20)), h('span', {}, 'Keep this')))),
    part('Tools', choose('Shown as', 'panel', [['tools', 'Icons', 'A column of icons and the one that is open beside it'], ['stack', 'All in one', 'Every tool under its title in one tall panel'], ['tabs', 'Tabs', 'One tab at a time']]), choose('Side', 'toolSide', [['left', 'Left'], ['right', 'Right']]),
      u.panel === 'tools' ? [choose('Icons', 'icons', [['outer', 'At the edge'], ['inner', 'Beside the plot']]), switchLine('Names under the icons', u.names, (v) => set({ names: v })), switchLine('More tools below the open one', u.also, (v) => set({ also: v }), { hint: 'when the window is tall enough' })] : null, moved ? row(btn('Usual order, all tools', () => set({ order: {}, away: {} }), { kind: 'line' })) : note('Drag an icon to change the order, right-click it to hide it, drag a title out to make a popup.')),
    part('Runs', switchLine('Show the runs', u.showLib, (v) => set({ showLib: v }), { hint: keysOf('runs') }), choose('Side', 'libSide', [['left', 'Left'], ['right', 'Right']])),
    part('Pictures', switchLine('Show the pictures', u.showDock, (v) => set({ showDock: v }), { hint: keysOf('pictures') }), choose('Where', 'dockSide', [['bottom', 'Below the plot'], ['top', 'Above it']])),
    part('Pages', pagesList(), choose('SmartFitter starts with', 'start', [['home', 'The start page'], ['last', 'The last run']]))];
}
// The pages of the top row: click to hide one, drag to move it.
function pagesList() {
  const { order, away } = S.ui.pages, ids = [...order.filter((k) => PAGES.some(([p]) => p === k)), ...PAGES.map(([k]) => k).filter((k) => !order.includes(k))], put = (next) => set({ pages: { order, away, ...next } });
  let held = null;
  return h('div', { class: 'z-pages' }, ids.map((k) => { const off = away.includes(k), name = PAGES.find(([p]) => p === k)[1];
    return h('button', { type: 'button', draggable: 'true', class: off ? '' : 'on', 'aria-pressed': String(!off), title: `${off ? 'Click to show it' : 'Click to hide it'}. Drag to move it.`,
      onclick: () => (k === 'analyze' ? toast('Analyze always stays.') : put({ away: off ? away.filter((q) => q !== k) : [...away, k] })), ondragstart: (e) => { held = k; e.dataTransfer.setData('application/x-sf-series', k); e.dataTransfer.effectAllowed = 'move'; }, ondragover: (e) => { if (held && held !== k) e.preventDefault(); },
      ondrop: (e) => { e.preventDefault(); e.stopPropagation(); if (!held || held === k) return; const rest = ids.filter((q) => q !== held), at = rest.indexOf(k) + (ids.indexOf(held) < ids.indexOf(k) ? 1 : 0); rest.splice(at, 0, held); put({ order: rest }); } }, name); }));
}

// ---- the run list
function runs() {
  const u = S.ui, l = S.library, nav = (patch) => { setNav(patch); w.redraw(); };
  return [part('How a run is shown', choose('As', 'libView', [['rows', 'Previews'], ['grid', 'Cards'], ['text', 'Names']]), choose('Names', 'fileNames', [['short', 'Readable'], ['file', 'File names']], { title: 'Readable: the kind of run and what makes it different, from the values saved in the file' }),
      u.libView === 'rows' ? choose('Pictures', 'rowPics', [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']]) : null, flip('Time of day', 'rowTime'), flip('A card beside the pointer', 'peek', 'with a larger picture, the settings and the notes; Space always shows it')),
    part('What is listed', line('Order', pick([['date', 'Newest'], ['name', 'Name'], ['type', 'Type']], l.sort || 'date', (v) => nav({ sort: v }))), switchLine('Checkpoints of finished runs', !!l.checkpoints, (v) => nav({ checkpoints: v })),
      switchLine('Sweeps as one entry', l.mergeSeries !== false, (v) => nav({ mergeSeries: v }), { hint: 'runs that differ in one number' }), switchLine('Rehone runs as one entry', l.mergeRehone !== false, (v) => nav({ mergeRehone: v }))),
    part('While measuring', switchLine('Refit when a run grows', S.settings.auto_refit !== false, (v) => setting({ auto_refit: v }), { hint: 'the open run follows its checkpoint file' }))];
}

// ---- plots
function plots() {
  const u = S.ui, st = baseStyle(S.settings.plot_style || {}), layers = { ...DEFAULT_LAYERS, ...(S.settings.plot_layers || {}) }, style = (patch) => setting({ plot_style: { ...(S.settings.plot_style || {}), ...patch } }), layer = (label, k, hint) => switchLine(label, !!layers[k], (v) => setting({ plot_layers: { ...(S.settings.plot_layers || {}), [k]: v } }), { hint });
  const one = (label, key, lo, hi) => slide(label, Math.round(u[key] * 100), lo, hi, 5, (v, live) => setUi({ [key]: v / 100 }, { redraw: !live }), { unit: ' %' }), labels = S.settings.detector_labels || {}, name = (d, i) => typed(labels[d] ?? '', (v) => setting({ detector_labels: { ...labels, [d]: v.trim() || `Detector ${i}` } }), { width: 118, 'aria-label': `Name of detector ${i}` });
  return [part('In the window', choose('Drawn', 'plotLook', [['clean', 'For the window'], ['saved', 'As it is saved']], { title: 'For the window: quiet axes and the colours of the theme. As it is saved: exactly what an export gives.' }),
      u.plotLook === 'clean' ? [one('Points', 'points', 40, 200), one('Curves', 'lines', 40, 250), flip('A line between the points', 'joined'), flip('Grid', 'gridlines')] : null, choose('Its buttons', 'strip', [['below', 'One row below'], ['above', 'Two rows above']])),
    part('Fits', switchLine('Quick fits follow the settings', u.refit === 'auto', (v) => set({ refit: v ? 'auto' : 'hand' }), { hint: u.refit === 'auto' ? 'a change of range or model fits again by itself' : 'only when you press Fit' }), flip('Say what is being worked on', 'showStatus')),
    part('A newly opened run shows', layer('Error band', 'band'), layer('Residuals', 'res'), layer('Results on the plot', 'results'), layer('Legend', 'legend')),
    part('Maps', cards(MAPS.map((c) => [c, c === 'gray' ? 'grey' : c.toLowerCase(), strip(c, false)]), S.settings.colormap || 'viridis', (v) => { setting({ colormap: v }); for (const f of Object.values(S.files)) f.map.cmap = v; emit(); }, { label: 'Colours of maps', cls: 'ramps' }),
      line('Cells', pick([['physical', 'True size'], ['square', 'Square']], S.settings.pixel_geometry || 'physical', (v) => setting({ pixel_geometry: v })), { title: 'For maps opened from now on. True size keeps equal distances equal on both axes. A map is never stretched.' })),
    part('Saved figures', line('Made for', pick(Object.keys(PRESETS).map((k) => [k, { presentation: 'Slides', paper: 'Paper', dense: 'Dense' }[k] || k]), st.preset, (v) => style({ ...PRESETS[v], preset: v }))), line('Font', list(['Arial', 'Helvetica', 'Times New Roman', 'Calibri', 'Segoe UI', 'Courier New'], st.font, (font) => style({ font }), { label: 'Font of saved figures' })),
      row(h('span', { class: 'u-label' }, 'Size'), gap(), typed(st.width_in, (v) => style({ width_in: +v || 8.5 }), { numeric: true, width: 52, 'aria-label': 'Width in inches' }), h('span', { class: 't-to' }, '×'), typed(st.height_in, (v) => style({ height_in: +v || 5.5 }), { numeric: true, unit: 'in', width: 66, 'aria-label': 'Height in inches' })),
      line('Sharpness', typed(st.dpi, (v) => style({ dpi: Math.min(1200, Math.max(50, +v || 300)) }), { numeric: true, unit: 'dpi', width: 82 })), note('For plots opened from now on. Edit plot changes the open one.')),
    part('Names of the detectors', row(name('detector1', 1), name('detector2', 2)), note('For runs opened from now on.'))];
}

// ---- how the window looks and moves
const FONT_NAMES = [['plex', 'IBM Plex Sans'], ['windows', 'Segoe UI, as Windows'], ['serif', 'with serifs'], ['mono', 'IBM Plex Mono'], ['own', 'another one…']];
function shape() {
  const u = S.ui, one = (label, key, lo, hi) => slide(label, u[key], lo, hi, 1, (v) => setUi({ [key]: v }), { unit: ' px' }), theme = (label, key, options) => line(label, pick(options, u[key], (v) => again(() => change(() => setUi({ [key]: v }, { redraw: false }), lastClick)), { label }));
  return [part('Shape', one('Round corners', 'radius', 0, 26), one('Gaps', 'gap', 0, 18), choose('Spacing', 'density', [['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy']])),
    part('Surface', line('Pattern behind the cards', list(ARTS, u.art, (v) => again(() => change(() => setUi({ art: v }, { redraw: false }), lastClick)), { label: 'Pattern of the frame' })), theme('Cards', 'cards', [['theme', 'As the theme'], ['solid', 'Solid'], ['glass', 'Glass']]), theme('Shadows', 'depth', [['theme', 'As the theme'], ['flat', 'Lines'], ['soft', 'Soft'], ['deep', 'Deep']])),
    part('Text', line('Font', list(FONT_NAMES, u.font, (v) => set({ font: v }), { label: 'Font of the window' })), u.font === 'own' ? line('Its name', typed(u.fontName, (v) => set({ fontName: v.trim() }), { width: 190, placeholder: 'as in Word, e.g. Aptos', 'aria-label': 'Name of the font' })) : null, choose('Time of day', 'clock', [['24', '16:05'], ['12', '4:05 PM']])),
    part('Motion', choose('How much', 'motion', [['full', 'Full'], ['calm', 'Calm'], ['off', 'Off']], { title: 'Also off when Windows is set to reduce motion' }))];
}

// ---- shortcuts: click one, press the new keys
function shortcuts() {
  const own = S.ui.keys, put = (id, keys) => { const next = { ...own, [id]: keys }; if (keys === usualKeys(id)) delete next[id]; waiting = ''; set({ keys: next }); };
  const hear = (id) => (e) => {
    if (e.key === 'Tab') return; e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') { waiting = ''; w.redraw(); return; } if (e.key === 'Backspace' || e.key === 'Delete') { put(id, ''); return; }
    const keys = pressed(e); if (!keys) return; const no = refused(keys), other = heldBy(keys, id);
    if (no) { toast(no, 'err'); return; }
    if (other) { const next = { ...own, [other]: '', [id]: keys }; if (keys === usualKeys(id)) delete next[id]; waiting = ''; set({ keys: next }); toast(`“${nameOfAction(other)}” has no keys now.`); return; }
    put(id, keys);
  };
  const key = (id) => { const now = keysOf(id), on = waiting === id; const b = h('button', { type: 'button', class: `z-key ${on ? 'on' : ''}`, title: on ? '' : 'Click, then press the new keys', onclick: () => { waiting = on ? '' : id; w.redraw(); w.box.querySelector('.z-key.on')?.focus(); }, onkeydown: on ? hear(id) : null, onblur: on ? () => { if (waiting === id) { waiting = ''; setTimeout(() => w?.redraw()); } } : null },
    on ? 'Press the keys…' : now ? now.split(/\+(?!$)/).map((x) => h('kbd', {}, x)) : h('i', {}, 'none')); return b; };
  return [...ACTIONS.map(([group, all]) => part(group, all.map(([id, name]) => h('div', { class: 'u-line z-keyline' }, h('span', {}, name), h('span', { class: 'u-row nowrap' }, id in own ? iconBtn('undo', `Back to ${usualKeys(id)}`, () => put(id, usualKeys(id)), { size: 13 }) : null, key(id)))))),
    note('Click the keys, then press the new ones. Backspace takes them off, Esc leaves them.'), note('Always the same: Space, S, X, R, Enter and the arrows in the run list, Alt with a number for the tools, Esc.')];
}
