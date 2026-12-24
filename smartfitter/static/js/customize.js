// Customize the window: ready-made arrangements as pictures, and every choice behind them. Changes show at once.
import { S } from './state.js';
import { h, mount, icon, seg, check, field, toast } from './util.js';
import { UI_DEFAULTS, ARRANGEMENTS, arrange, isArranged, layoutOf, setUi } from './layout.js';

// A small drawing of an arrangement.
function sketch(patch) {
  const u = { ...layoutOf(UI_DEFAULTS), ...patch }, el = (cls, style) => h('i', { class: cls, style });
  const lib = u.showLib ? el('sk-lib', `order:${u.libSide === 'left' ? 1 : 9}`) : null, tools = u.showTools ? el(`sk-tools ${u.panel}`, `order:${u.toolSide === 'left' ? 2 : 8}`) : null;
  return h('span', { class: 'sketch', 'aria-hidden': 'true' }, lib, tools, h('span', { class: 'sk-mid' }, el('sk-plot', ''), u.showDock ? el('sk-dock', `order:${u.dockSide === 'top' ? -1 : 1}`) : null));
}
let box = null;
export function openCustomize() {
  if (box) { close(); return; }
  box = h('aside', { class: 'customize', role: 'dialog', 'aria-label': 'Customize the window' });
  document.body.append(box); draw(); box.querySelector('button')?.focus({ preventScroll: true });
  document.addEventListener('keydown', esc, true);
}
function close() { box?.remove(); box = null; document.removeEventListener('keydown', esc, true); }
const esc = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-back')) { e.stopPropagation(); close(); } };
export const redrawCustomize = () => { if (box) draw(); };
const extra = []; // other parts of the window add their own sections (themes)
export const addCustomizePart = (fn) => extra.push(fn);

function draw() {
  const u = S.ui, top = box.querySelector('.cz-body')?.scrollTop || 0, set = (patch) => { setUi(patch); draw(); };
  const pick = (label, key, options, title) => field(label, seg(options, u[key], (v) => set({ [key]: v })), { title });
  const slide = (label, key, lo, hi, unit = 'px') => h('label', { class: 'cz-slide' }, h('span', { class: 'lbl' }, label), h('input', { type: 'range', min: lo, max: hi, value: u[key], oninput: (e) => { setUi({ [key]: Number(e.target.value) }); e.target.nextSibling.textContent = `${e.target.value} ${unit}`; } }), h('span', { class: 'mono dim' }, `${u[key]} ${unit}`));
  const card = (name, words, patch, own = -1) => h('div', { class: 'cz-card-wrap' }, h('button', { class: `cz-card ${isArranged(patch) ? 'on' : ''}`, title: words, onclick: () => { arrange(patch); draw(); } }, sketch(patch), h('b', {}, name)),
    own >= 0 ? h('button', { class: 'ibtn sm', title: `Delete ${name}`, 'aria-label': `Delete ${name}`, onclick: () => set({ saved: u.saved.filter((_, i) => i !== own) }) }, icon('close', 10)) : null);
  mount(box, h('div', { class: 'row cz-head' }, h('h2', {}, 'Customize'), h('span', { class: 'sp' }), h('button', { class: 'btn sm', title: 'Everything in this window back to how it came; themes stay', onclick: () => { const keep = { saved: u.saved, theme: u.theme, themes: u.themes }; setUi({ ...structuredClone(UI_DEFAULTS), ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v !== undefined)) }); draw(); } }, 'Reset'), h('button', { class: 'ibtn', title: 'Close (Esc)', 'aria-label': 'Close', onclick: close }, icon('close', 14))),
    h('div', { class: 'cz-body' },
      h('section', {}, h('h3', {}, 'Arrangement'), h('div', { class: 'cz-cards' }, ARRANGEMENTS.map(([n, w, p]) => card(n, w, p)), u.saved.map((s, i) => card(s.name, 'Your own', s.layout, i)),
        h('div', { class: 'cz-card-wrap' }, h('button', { class: 'cz-card add', title: 'Keep the window as it is now', onclick: () => { const n = u.saved.length + 1; set({ saved: [...u.saved, { name: `Mine ${n}`, layout: layoutOf(u) }] }); toast(`Kept as Mine ${n}.`, 'ok'); } }, h('span', { class: 'sketch' }, icon('plus', 20)), h('b', {}, 'Keep this'))))),
      extra.map((fn) => fn(draw)),
      h('section', {}, h('h3', {}, 'Tools'), pick('Style', 'panel', [['tools', 'Icons + panel', 'One tool at a time beside a column of icons'], ['stack', 'Full panel', 'Every section under its title, as many open as fit'], ['tabs', 'Tabs', 'As in version 2']]),
        pick('Side', 'toolSide', [['left', 'Left'], ['right', 'Right']]), u.panel === 'tools' ? pick('Icons', 'icons', [['outer', 'At the window edge'], ['inner', 'Beside the plot']]) : null, u.panel === 'tools' ? check('Names under the icons', u.names, (v) => set({ names: v })) : null,
        h('div', { class: 'note' }, 'Drag an icon to change the order. Right-click it to hide it. Drag a section title out to make it a popup.'),
        Object.keys(u.order).length || Object.values(u.away).some((a) => a.length) ? h('button', { class: 'btn sm', onclick: () => set({ order: {}, away: {} }) }, 'Usual order, show all tools') : null),
      h('section', {}, h('h3', {}, 'Runs'), pick('Shown as', 'libView', [['rows', 'Previews'], ['grid', 'Cards'], ['text', 'Names only']]), pick('Side', 'libSide', [['left', 'Left'], ['right', 'Right']])),
      h('section', {}, h('h3', {}, 'Plot and pictures'), pick('Pictures', 'dockSide', [['bottom', 'Below the plot'], ['top', 'Above the plot']]), pick('Plot controls', 'strip', [['below', 'One row below'], ['above', 'Two rows above']]),
        [['showDock', 'Show the pictures'], ['showStatus', 'Show the status line']].map(([k, l]) => check(l, u[k], (v) => set({ [k]: v })))),
      h('section', {}, h('h3', {}, 'Shape and motion'), slide('Round corners', 'radius', 0, 26), slide('Gaps', 'gap', 0, 18), pick('Spacing', 'density', [['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy']]),
        pick('Motion', 'motion', [['full', 'Full'], ['calm', 'Calm'], ['off', 'Off']], 'Off also when Windows is set to reduce motion'))));
  box.querySelector('.cz-body').scrollTop = top;
}
