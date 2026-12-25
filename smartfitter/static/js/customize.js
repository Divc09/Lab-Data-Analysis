// Customize: colours, where everything stands, how plots behave, shapes and motion. Every change shows at once.
import { S } from './state.js';
import { h, icon, toast } from './util.js';
import { btn, iconBtn, pick, line, switchLine, typed, note, row, part, head, colour } from './ui.js';
import { UI_DEFAULTS, ARRANGEMENTS, arrange, isArranged, layoutOf, setUi } from './layout.js';
import { THEMES, own, themeOf, themeNow, tokens, mode, setMode, setTheme, makeOwn, editOwn, removeOwn } from './themes.js';
import { dialog } from './dialogs.js';

let w = null, page = 'theme';
const set = (patch) => { setUi(patch); w?.redraw(); };
const choose = (label, key, options, o = {}) => line(label, pick(options, S.ui[key], (v) => set({ [key]: v }), { label }), o);

export function openCustomize(to) {
  if (typeof to === 'string') page = to;
  if (w && !w.closed) { w.redraw(); w.box.focus({ preventScroll: true }); return; }
  w = dialog({ title: 'Customize', name: 'customize', free: true, at: 'right', width: 432, height: 660, cls: 'is-customize', tools: () => btn('Reset', reset, { title: 'Everything back to how it came. Your own themes and arrangements stay.' }),
    content: () => [pick([['theme', 'Colours'], ['layout', 'Layout'], ['plots', 'Plots'], ['shape', 'Shape']], page, (v) => { page = v; w.redraw(); w.body.scrollTop = 0; }, { cls: 'wide', label: 'Part' }), ...{ theme: colours, layout, plots, shape }[page]()] });
}
function reset() { const { saved, theme, themes } = S.ui; setUi({ ...structuredClone(UI_DEFAULTS), saved, theme, themes }); w.redraw(); }

// ---- colours
const again = (fn) => fn()?.then(() => w.redraw());
// A small window in the colours of the theme.
const skin = (t) => { const el = h('span', { class: 'skin', 'data-theme': mode(), 'aria-hidden': 'true', html: '<i class="z-list"><b></b><b></b><b></b></i><svg viewBox="0 0 60 40" preserveAspectRatio="none"><path d="M4 33C14 14 22 11 56 9" class="f"/><path d="M4 35C16 25 26 22 56 20" class="b"/><g><circle cx="9" cy="25" r="1.7"/><circle cx="17" cy="17" r="1.7"/><circle cx="28" cy="12" r="1.7"/><circle cx="41" cy="10.500" r="1.7"/><circle cx="53" cy="8.500" r="1.7"/></g></svg><i class="z-tool"></i>' }); for (const [n, v] of Object.entries(tokens(t))) el.style.setProperty(n, String(v)); return el; };
const themeCard = (t, mine) => h('div', { class: 'z-card' }, h('button', { type: 'button', class: t.id === themeNow().id ? 'on' : '', title: t.says, 'aria-pressed': String(t.id === themeNow().id), onclick: (e) => again(() => setTheme(t.id, e)) }, skin(t), h('span', {}, t.name)),
  mine ? iconBtn('close', `Delete ${t.name}`, (e) => again(() => removeOwn(t.id, e)), { size: 11 }) : null);
function colours() {
  const t = themeNow(), mine = own().some((q) => q.id === t.id);
  return [line('Light or dark', pick([['light', 'Light'], ['dark', 'Dark'], ['auto', 'As Windows']], S.settings.theme || 'dark', (v) => again(() => setMode(v, lastClick)), { label: 'Light or dark' })),
    h('div', { class: 'z-cards' }, THEMES.map((q) => themeCard(themeOf(q.id))), own().map((q) => themeCard(themeOf(q.id), true))),
    mine ? editor(t) : row(btn(`Make your own from ${t.name}`, (e) => again(() => makeOwn(e)), { kind: 'line', ic: 'plus' })),
    note('Colours belong to this window. Saved and copied figures keep the style of the figure.')];
}
let lastClick = null;
if (typeof document !== 'undefined') document.addEventListener('pointerdown', (e) => { lastClick = { clientX: e.clientX, clientY: e.clientY }; }, true);
const slide = (label, value, lo, hi, step, run, { unit = '', hue = false, title } = {}) => h('label', { class: 'z-slide', title }, h('span', { class: 'u-label' }, label), h('input', { type: 'range', class: hue ? 'hue' : '', min: lo, max: hi, step, value, 'aria-label': label,
  oninput: (e) => { run(+e.target.value, true); e.target.nextSibling.textContent = `${e.target.value}${unit}`; }, onchange: (e) => run(+e.target.value, false) }), h('output', {}, `${value}${unit}`));
function editor(t) {
  const m = mode(), one = (label, key, lo, hi, step, o) => slide(label, t[key], lo, hi, step, (v, live) => editOwn({ [key]: v }, { live }), o), names = ['Detector 1', 'Detector 2', 'Third curve', 'Fit'];
  return part(head('Your theme', typed(t.name, (v) => { if (v.trim()) editOwn({ name: v.trim() }); w.redraw(); }, { width: 170, 'aria-label': 'Name of the theme' })),
    one('Tint', 'h', 0, 360, 1, { unit: '°', hue: true }), one('Runs into', 'h2', 0, 360, 1, { unit: '°', hue: true, title: 'The colour the frame changes to towards its corners' }), one('Strength', 'k', 0, 3, .1), one('Glow', 'g', 0, 5, .1, { title: 'How strongly the corners of the frame are coloured' }), one('Accent', 'ah', 0, 360, 1, { unit: '°', hue: true }), one('Its strength', 'ak', 0, 2.5, .1), one('Darker frame', 'fl', -.12, .06, .01, { title: 'Only in dark' }),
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
    part('Runs', switchLine('Show the runs', u.showLib, (v) => set({ showLib: v }), { hint: 'Ctrl+B' }), choose('Shown as', 'libView', [['rows', 'Previews'], ['grid', 'Cards'], ['text', 'Names']]), choose('Side', 'libSide', [['left', 'Left'], ['right', 'Right']])),
    part('Pictures', switchLine('Show the pictures', u.showDock, (v) => set({ showDock: v }), { hint: 'Ctrl+J' }), choose('Where', 'dockSide', [['bottom', 'Below the plot'], ['top', 'Above it']]))];
}
// ---- plots
function plots() {
  const u = S.ui;
  return [part('The plot', choose('Drawn', 'plotLook', [['clean', 'For the window'], ['saved', 'As it is saved']], { title: 'For the window: quiet axes and the colours of the theme. As it is saved: exactly what an export gives.' }), choose('Its buttons', 'strip', [['below', 'One row below'], ['above', 'Two rows above']])),
    part('Fits', switchLine('Quick fits follow the settings', u.refit === 'auto', (v) => set({ refit: v ? 'auto' : 'hand' }), { hint: u.refit === 'auto' ? 'a change of range or model fits again by itself' : 'only when you press Fit' })),
    part('Runs', choose('Names', 'fileNames', [['short', 'Readable'], ['file', 'File names']], { title: 'Readable: the kind of run and what makes it different, from the values saved in the file' }), switchLine('Say what is being worked on', u.showStatus, (v) => set({ showStatus: v }), { hint: 'the line at the bottom' }))];
}
// ---- shape and motion
function shape() {
  const u = S.ui, one = (label, key, lo, hi) => slide(label, u[key], lo, hi, 1, (v) => setUi({ [key]: v }), { unit: ' px' });
  return [part('Shape', one('Round corners', 'radius', 0, 26), one('Gaps', 'gap', 0, 18), choose('Spacing', 'density', [['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy']])),
    part('Motion', choose('How much', 'motion', [['full', 'Full'], ['calm', 'Calm'], ['off', 'Off']], { title: 'Also off when Windows is set to reduce motion' }))];
}
