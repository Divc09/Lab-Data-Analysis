// Themes: the colours of the window. One sets the tint of the frame and the cards, a second tint it runs into, the accent
// and the colours of the curves; the stylesheet works out the rest for light and for dark. Saved figures keep their own.
import { S } from './state.js';
import { call } from './api.js';
import { setUi, motionOff } from './layout.js';
import { recolour } from './spring.js';

// h, h2: hue of the tint and of what the frame runs into; k: its strength; g: how much the frame glows; ah, ak: accent;
// fl: frame lighter or darker; light, dark: detector 1, detector 2, third curve, fit; set: single tokens changed by hand
const USUAL = { h: 225, h2: 215, k: 1, g: 1, ah: 225, ak: 1, fl: 0, light: ['#2563b8', '#c96a12', '#1f8a5b', '#c2302b'], dark: ['#6fadf2', '#f0a052', '#62cf9c', '#ff7a70'] };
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
  { id: 'night', name: 'Night', says: 'Near black, for a dark lab', h: 262, h2: 262, k: 1, g: .8, ah: 262, ak: 1.5, fl: -.09, dark: ['#78a9ff', '#f2a65a', '#5fd3a0', '#ff7d73'] },
  { id: 'clear', name: 'Clear', says: 'Curves that stay apart for colour-blind eyes', h: 235, h2: 235, k: .5, g: .8, ah: 240, ak: 1.2, light: ['#0072b2', '#d55e00', '#009e73', '#8a2258'], dark: ['#56b4e9', '#e69f00', '#2fc79c', '#f0a3cc'] },
  { id: 'contrast', name: 'High contrast', says: 'Black on white, white on black: for a projector', h: 250, h2: 250, k: 0, g: 0, ah: 255, ak: 2, light: ['#0047b3', '#c04a00', '#006b3c', '#b00020'], dark: ['#7db9ff', '#ffb35c', '#5ff0ad', '#ff8a80'],
    set: { light: { '--frame': '#e4e4e4', '--card': '#ffffff', '--ink': '#000000', '--ink2': '#141414', '--mute': '#333333', '--faint': '#4d4d4d', '--rule': '#a8a8a8', '--rule2': '#707070', '--axis': '#333333' }, dark: { '--frame': '#000000', '--card': '#101010', '--sheet': '#000000', '--ink': '#ffffff', '--ink2': '#f0f0f0', '--mute': '#d0d0d0', '--faint': '#b0b0b0', '--rule': '#5c5c5c', '--rule2': '#8f8f8f', '--axis': '#c0c0c0' } } },
];
export const own = () => S.ui.themes || [];
export const themeOf = (id) => ({ ...USUAL, ...([...THEMES, ...own()].find((t) => t.id === id) || THEMES[0]) });
export const themeNow = () => themeOf(S.ui.theme);
export const mode = () => (S.settings.theme === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : S.settings.theme === 'light' ? 'light' : 'dark');
const NAMES = ['--d1', '--d2', '--d3', '--dfit'];
// The theme as tokens for the stylesheet; also put on a small drawing to show it in its own colours.
export function tokens(t, m = mode()) {
  const set = t.set?.[m] || {};
  return { '--h': t.h, '--h2': t.h2, '--k': t.k, '--g': t.g, '--ah': t.ah, '--ak': t.ak, '--fl': m === 'dark' ? t.fl : 0, ...Object.fromEntries(NAMES.map((n, i) => [n, t[m][i]])), ...set };
}
let given = [];
export function applyTheme() {
  const el = document.documentElement, now = tokens(themeNow());
  given.forEach((n) => { if (!(n in now)) el.style.removeProperty(n); }); given = Object.keys(now);
  for (const [n, v] of Object.entries(now)) el.style.setProperty(n, String(v));
  el.dataset.theme = mode(); recolour();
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
