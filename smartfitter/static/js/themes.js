// Themes: the colours of the window. One sets the tint of the frame and the cards, a second tint it runs into, the accent
// and the colours of the curves; the stylesheet works out the rest for light and for dark. Saved figures keep their own.
import { S } from './state.js';
import { call } from './api.js';
import { setUi, motionOff } from './layout.js';
import { recolour } from './spring.js';

// h, h2: hue of the tint and of what the frame runs into; k: its strength; g: how much the frame glows; ah, ak: accent;
// fl, ll: the dark, the light window lighter or darker; h3, g3: a third tint in the other two corners and its glow;
// fk: tint of the frame alone, ck: of the cards alone; al: how vivid the accent is; glass: see-through cards;
// art: pattern on the frame; depth: shadows; light, dark: detector 1, detector 2, third curve, fit; set: tokens by hand
const USUAL = { h: 225, h2: 215, h3: 215, k: 1, g: 1, g3: 0, fk: 1, ck: 1, ah: 225, ak: 1, al: 0, fl: 0, ll: 0, glass: 0, art: 'none', depth: 'soft', light: ['#2563b8', '#c96a12', '#1f8a5b', '#c2302b'], dark: ['#6fadf2', '#f0a052', '#62cf9c', '#ff7a70'] };
export const THEMES = [
  { id: 'mist', name: 'Mist', says: 'Cool grey-blue' },
  { id: 'graphite', name: 'Graphite', says: 'No tint at all', h: 250, h2: 250, k: .15, g: .6, ah: 255, ak: .35 },
  { id: 'paper', name: 'Paper', says: 'Warm, like a lab notebook', h: 82, h2: 62, k: 1.5, ah: 42, ak: 1.5, light: ['#2d5f8f', '#b9561f', '#5c7a24', '#a3262c'], dark: ['#8db8dc', '#eda15f', '#b3c774', '#f58a7d'] },
  { id: 'sage', name: 'Sage', says: 'Quiet green', h: 150, h2: 118, k: 1.5, g: 1.3, ah: 155, ak: 1.1, light: ['#1f6f8b', '#b8701a', '#3d7f3a', '#b03a4a'], dark: ['#7cc3d8', '#e8b05e', '#8fd18a', '#f48a94'] },
  { id: 'lagoon', name: 'Lagoon', says: 'Teal running into green', h: 205, h2: 168, k: 1.9, g: 2.4, ah: 188, ak: 1.4, light: ['#0f6c9c', '#c8651b', '#13826c', '#c23350'], dark: ['#62bdf0', '#f3a55c', '#5bd6b8', '#ff7f92'] },
  { id: 'dusk', name: 'Dusk', says: 'Violet running into rose', h: 295, h2: 350, k: 1.8, g: 2.6, ah: 305, ak: 1.5, light: ['#4b56c4', '#c4622a', '#23866f', '#bf2f6b'], dark: ['#a0a9ff', '#f5a672', '#74d3b8', '#ff7fae'] },
  { id: 'ember', name: 'Ember', says: 'Warm glow', h: 48, h2: 22, k: 1.7, g: 2.2, ah: 48, ak: 1.9, light: ['#2a639f', '#c25a0c', '#4d7d2b', '#b3242b'], dark: ['#86b7ee', '#ffac5e', '#a7cc77', '#ff7e6b'] },
  { id: 'blossom', name: 'Blossom', says: 'Soft pink', h: 8, h2: 325, k: 1.5, g: 2, ah: 5, ak: 1.7, light: ['#3a66b0', '#c4691c', '#2b8568', '#bb2a55'], dark: ['#8db4f5', '#f4ab66', '#77d2b0', '#ff86a4'] },
  { id: 'aurora', name: 'Aurora', says: 'Blue running into green', h: 262, h2: 165, k: 2.2, g: 3.4, ah: 172, ak: 1.5, light: ['#3657bd', '#bf661a', '#0f856a', '#b93570'], dark: ['#8ea9ff', '#f2ab62', '#55dcb0', '#ff82a8'] },
  { id: 'porcelain', name: 'Porcelain', says: 'White on white, thin lines instead of shadows', h: 240, h2: 240, k: .5, g: .3, ll: .045, fl: .02, ah: 262, ak: 1.8, al: .6, depth: 'flat', light: ['#2448b0', '#b4550d', '#1d7a5a', '#bb2340'], dark: ['#9db7ff', '#f0ab6a', '#7dd6af', '#ff8792'] },
  { id: 'fjord', name: 'Fjord', says: 'Cold water and slate', h: 238, h2: 215, k: 1.9, g: 1.4, fk: 1.5, fl: .05, ah: 220, ak: 1.2, light: ['#2c6596', '#b05c33', '#4a7a3a', '#a9384a'], dark: ['#8ec7dc', '#eab08d', '#aecb96', '#ee8a92'] },
  { id: 'solar', name: 'Solar', says: 'Cream by day, deep teal by night', h: 92, h2: 80, k: 1.5, ck: 4, g: 1.2, ah: 235, ak: 1.5, al: .4, light: ['#1a72b0', '#b5460f', '#5f7000', '#c92c2a'], dark: ['#5db4ec', '#f0905c', '#b7c43c', '#ff7f78'],
    set: { dark: { '--h': 212, '--h2': 200, '--k': 3.2, '--ck': 1, '--ah': 85 } } },
  { id: 'espresso', name: 'Espresso', says: 'Dark roast, or milk foam', h: 62, h2: 45, k: 2.1, ck: 2.2, fk: 1.4, g: 1.8, fl: -.02, ah: 65, ak: 1.8, art: 'grain', light: ['#2b5f86', '#a5510e', '#586c1f', '#a32a20'], dark: ['#a3cbe0', '#f3ad6b', '#c0ce82', '#f58d77'],
    set: { dark: { '--ck': 1.05, '--fk': 1 } } },
  { id: 'sunset', name: 'Sunset', says: 'Peach, rose and lavender through glass', h: 28, h2: 45, h3: 320, k: 1.7, g: 4, g3: 3.4, fk: 2, ah: 12, ak: 2.1, al: .4, glass: .7, light: ['#4a55b8', '#b9560f', '#1f7f6a', '#bf2450'], dark: ['#aab4ff', '#ffb26b', '#7fdcc0', '#ff86a0'] },
  { id: 'nebula', name: 'Nebula', says: 'Magenta and teal in deep space', h: 288, h2: 330, h3: 205, k: 1.9, g: 4.6, g3: 3.8, fk: 1.8, fl: -.045, ah: 328, ak: 2.2, al: .3, glass: .7, light: ['#4450c4', '#b8540f', '#0c7a75', '#b81c78'], dark: ['#9dbcff', '#ffb770', '#6fe6d4', '#ff8ace'] },
  { id: 'frost', name: 'Frost', says: 'Cold light through frosted glass', h: 232, h2: 265, h3: 190, k: 1.6, g: 3.6, g3: 3, fk: 1.6, ah: 250, ak: 1.9, al: .4, glass: .85, art: 'grain', light: ['#2359bd', '#ba5c12', '#127a70', '#b92c52'], dark: ['#8fbaff', '#f6b071', '#6adccb', '#ff8a9c'] },
  { id: 'meadow', name: 'Meadow', says: 'Spring green and a little sun', h: 135, h2: 105, h3: 160, k: 1.6, g: 3, g3: 2.4, fk: 1.5, ah: 140, ak: 1.9, al: .3, light: ['#1c6a93', '#a85f00', '#357a2c', '#b33049'], dark: ['#84cbe6', '#f0c05c', '#98dc88', '#ff8f98'] },
  { id: 'centre', name: 'NV centre', says: 'Green in, red out: 532 and 637 nm', h: 18, h2: 14, h3: 152, k: 1.3, g: 3.6, g3: 3, fk: 1.4, fl: -.055, ah: 24, ak: 2.6, al: .6, light: ['#b8261c', '#9a5a00', '#3157b5', '#16763a'], dark: ['#ff8f7e', '#ffc266', '#93b6ff', '#72e39a'] },
  { id: 'phosphor', name: 'Phosphor', says: 'The green tube of an old oscilloscope', h: 152, h2: 148, k: 1.7, g: 1.6, fk: 1.4, fl: -.085, ah: 148, ak: 2.6, al: .2, art: 'grid', depth: 'flat', light: ['#17713a', '#a85a00', '#0d6f86', '#b2261e'], dark: ['#7dffa0', '#ffc857', '#74dcff', '#ff8570'] },
  { id: 'blueprint', name: 'Blueprint', says: 'A drawing sheet: white lines on blue', h: 252, h2: 244, k: 2.6, g: 3, fk: 2.1, fl: .025, ll: -.015, ah: 232, ak: 1.6, al: .2, art: 'grid', depth: 'flat', light: ['#1b4fc4', '#b4500c', '#0e736a', '#b71f45'], dark: ['#a9d0ff', '#ffc182', '#8be8cc', '#ff9b9b'] },
  { id: 'logbook', name: 'Logbook', says: 'Ruled paper and blue ink', h: 88, h2: 80, k: 1.3, ck: 3, g: .8, fk: 1.2, ah: 262, ak: 2, al: .3, art: 'lines', depth: 'flat', light: ['#23409f', '#a4530a', '#2f7440', '#c1272d'], dark: ['#a8baff', '#f0b06c', '#93d6a0', '#ff8480'],
    set: { dark: { '--ck': 1, '--h': 262, '--h2': 270 } } },
  { id: 'viridis', name: 'Viridis', says: 'Violet, teal and yellow, like the maps', h: 300, h2: 305, h3: 178, k: 1.7, g: 4, g3: 3.6, fk: 1.6, fl: -.03, ah: 172, ak: 1.9, al: .3, light: ['#31618e', '#8d6b00', '#1c7a4f', '#7b1d8d'], dark: ['#86cfe8', '#fde04a', '#74d98b', '#dfa2f7'] },
  { id: 'swiss', name: 'Swiss', says: 'Black, white and one red', h: 0, h2: 0, k: 0, g: 0, ah: 28, ak: 2.7, al: 1, depth: 'flat', light: ['#1a1a1a', '#7a5a00', '#4e6075', '#d3230f'], dark: ['#f4f4f4', '#e6bd68', '#a9bbd0', '#ff6a52'] },
  { id: 'gilt', name: 'Gilt', says: 'Near black with a gold edge', h: 265, h2: 85, k: .6, g: .9, fl: -.075, ah: 85, ak: 2.1, al: .3, depth: 'deep', light: ['#2b4c9c', '#8f6200', '#20755a', '#b3261e'], dark: ['#98b9ff', '#f5c652', '#84dbae', '#ff8b7d'] },
  { id: 'carbon', name: 'Carbon', says: 'Woven black, electric blue', h: 255, h2: 250, k: .35, g: .6, fl: -.06, ah: 245, ak: 2.6, al: .7, art: 'weave', light: ['#1257c9', '#b4530b', '#107a58', '#bd2136'], dark: ['#6db4ff', '#ffae5e', '#5fe0b0', '#ff7f84'] },
  { id: 'night', name: 'Night', says: 'Near black, for a dark lab', h: 262, h2: 262, k: 1, g: .8, ah: 262, ak: 1.5, fl: -.09, dark: ['#78a9ff', '#f2a65a', '#5fd3a0', '#ff7d73'] },
  { id: 'clear', name: 'Clear', says: 'Curves that stay apart for colour-blind eyes', h: 235, h2: 235, k: .5, g: .8, ah: 240, ak: 1.2, light: ['#0072b2', '#d55e00', '#009e73', '#8a2258'], dark: ['#56b4e9', '#e69f00', '#2fc79c', '#f0a3cc'] },
  { id: 'contrast', name: 'High contrast', says: 'Black on white, white on black: for a projector', h: 250, h2: 250, k: 0, g: 0, ah: 255, ak: 2, light: ['#0047b3', '#c04a00', '#006b3c', '#b00020'], dark: ['#7db9ff', '#ffb35c', '#5ff0ad', '#ff8a80'],
    set: { light: { '--frame': '#e4e4e4', '--card': '#ffffff', '--ink': '#000000', '--ink2': '#141414', '--mute': '#333333', '--faint': '#4d4d4d', '--rule': '#a8a8a8', '--rule2': '#707070', '--axis': '#333333' }, dark: { '--frame': '#000000', '--card': '#101010', '--sheet': '#000000', '--ink': '#ffffff', '--ink2': '#f0f0f0', '--mute': '#d0d0d0', '--faint': '#b0b0b0', '--rule': '#5c5c5c', '--rule2': '#8f8f8f', '--axis': '#c0c0c0' } } },
];
// How they are laid out in Customize.
export const FAMILIES = [['Quiet', ['mist', 'graphite', 'porcelain', 'fjord', 'sage', 'paper', 'solar', 'espresso']], ['Colourful', ['lagoon', 'dusk', 'ember', 'blossom', 'aurora', 'meadow', 'sunset', 'nebula', 'frost']],
  ['With character', ['centre', 'phosphor', 'blueprint', 'logbook', 'viridis', 'swiss', 'gilt', 'carbon']], ['For a purpose', ['night', 'clear', 'contrast']]];
export const own = () => S.ui.themes || [];
export const themeOf = (id) => ({ ...USUAL, ...([...THEMES, ...own()].find((t) => t.id === id) || THEMES[0]) });
export const themeNow = () => themeOf(S.ui.theme);
export const mode = () => (S.settings.theme === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : S.settings.theme === 'light' ? 'light' : 'dark');
// Plots can be light in a dark window, and the other way round. Everything that shows data has the class `plots`.
export const plotMode = () => (S.ui?.plots === 'light' || S.ui?.plots === 'dark' ? S.ui.plots : mode());
const NAMES = ['--d1', '--d2', '--d3', '--dfit'];
// The theme as tokens for the stylesheet; also put on a small drawing to show it in its own colours.
export function tokens(t, m = mode()) {
  const set = t.set?.[m] || {};
  return { '--h': t.h, '--h2': t.h2, '--h3': t.h3, '--k': t.k, '--g': t.g, '--g3': t.g3, '--fk': t.fk, '--ck': t.ck, '--ah': t.ah, '--ak': t.ak, '--al': t.al, '--glass': S.ui?.cards === 'solid' ? 0 : S.ui?.cards === 'glass' ? Math.max(.7, t.glass) : t.glass, '--fl': m === 'dark' ? t.fl : 0, '--ll': m === 'light' ? t.ll : 0, ...Object.fromEntries(NAMES.map((n, i) => [n, t[m][i]])), ...set };
}
export const artOf = (t) => (!S.ui?.art || S.ui.art === 'theme' ? t.art : S.ui.art);
let given = [], sheet = null;
function applyPlots(el) {
  const m = plotMode(), own = m !== mode();
  if (own) el.dataset.plots = m; else delete el.dataset.plots;
  if (!sheet) { if (!own) return; sheet = document.createElement('style'); document.head.append(sheet); }
  sheet.textContent = own ? `:root[data-plots] .plots { ${Object.entries({ ...tokens(themeNow(), m), '--glass': 0 }).map(([n, v]) => `${n}: ${v};`).join(' ')} }` : '';
}
export function applyTheme() {
  const el = document.documentElement, now = tokens(themeNow());
  given.forEach((n) => { if (!(n in now)) el.style.removeProperty(n); }); given = Object.keys(now);
  for (const [n, v] of Object.entries(now)) el.style.setProperty(n, String(v));
  Object.assign(el.dataset, { theme: mode(), art: artOf(themeNow()), depth: S.ui.depth === 'theme' ? themeNow().depth : S.ui.depth }); applyPlots(el); recolour();
}

// The new colours spread over the window from where they were chosen.
let draw = () => {};
export function connect(redraw) { draw = redraw; matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (S.settings.theme === 'auto') change(() => {}); }); }
export function change(what, e) {
  const go = () => { what(); applyTheme(); draw(); };
  if (!document.startViewTransition || motionOff() || S.ui.motion === 'calm') { go(); return Promise.resolve(); }
  const at = e?.currentTarget?.getBoundingClientRect?.(), x = e?.clientX || (at ? at.left + at.width / 2 : innerWidth / 2), y = e?.clientY || (at ? at.top + at.height / 2 : innerHeight / 3), far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const v = document.startViewTransition(go); v.finished.catch(() => {});
  v.ready.then(() => document.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 620, easing: 'cubic-bezier(.35,.05,.2,1)', pseudoElement: '::view-transition-new(root)' }), () => {});
  return v.updateCallbackDone;
}
export const setMode = (m, e) => change(() => { S.settings.theme = m; call('settings_set', { patch: { theme: m } }, { quiet: true }).catch(() => {}); }, e);
export const setPlots = (m, e) => change(() => setUi({ plots: m }, { redraw: false }), e);
export const setTheme = (id, e) => change(() => setUi({ theme: id }, { redraw: false }), e);

// ---- your own
export function makeOwn(e) {
  const t = themeNow(), mine = own(), taken = new Set(mine.map((q) => q.id)); let n = 1; while (taken.has(`own-${n}`)) n++;
  const made = structuredClone({ ...t, id: `own-${n}`, name: `My ${t.name}`.replace(/^My My /, 'My '), says: 'Your own' });
  return change(() => setUi({ themes: [...mine, made], theme: made.id }, { redraw: false }), e);
}
// While a slider is held only the colours change; the plots are drawn again when it is let go.
export function editOwn(patch, { live = false } = {}) {
  setUi({ themes: own().map((t) => (t.id === S.ui.theme ? { ...t, ...patch } : t)) }, { redraw: false }); applyTheme(); if (!live) draw();
}
export const removeOwn = (id, e) => change(() => setUi({ themes: own().filter((t) => t.id !== id), theme: S.ui.theme === id ? 'mist' : S.ui.theme }, { redraw: false }), e);
