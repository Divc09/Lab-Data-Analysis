// Shortcuts: what each does, its usual keys, and the ones you chose instead (S.ui.keys: action -> keys).
import { S } from './state.js';

// [action, what it does, usual keys, also while typing in a field]
export const ACTIONS = [
  ['Runs', [['find', 'Find a run or an option', 'Ctrl+K', 1], ['findAll', 'Find anything, from any page', 'Ctrl+Shift+P', 1], ['next', 'Next run', 'Alt+Down'], ['previous', 'Previous run', 'Alt+Up'], ['open', 'Open files', 'Ctrl+O', 1], ['add', 'Add files', 'Ctrl+Shift+O', 1]]],
  ['Analysis', [['fit', 'Run fit', 'Ctrl+F', 1], ['robust', 'Robust fit', 'Ctrl+Shift+F', 1], ['undo', 'Undo', 'Ctrl+Z'], ['redo', 'Redo', 'Ctrl+Y'], ['whole', 'Whole plot', 'Ctrl+Home', 1]]],
  ['Saving', [['save', 'Save or export this page', 'Ctrl+S', 1], ['copy', 'Copy figure or table', 'Ctrl+Shift+C', 1], ['saveSession', 'Save session', 'Ctrl+Shift+S', 1], ['openSession', 'Open session', 'Ctrl+Alt+O', 1]]],
  ['Window', [['runs', 'Runs on or off', 'Ctrl+B', 1], ['pictures', 'Pictures on or off', 'Ctrl+J', 1], ['tools', 'Tools on or off', 'Ctrl+I', 1], ['plotOnly', 'Only the plot', 'Ctrl+.', 1], ['larger', 'Larger', 'Ctrl++', 1], ['smaller', 'Smaller', 'Ctrl+-', 1], ['normal', 'Normal size', 'Ctrl+0', 1], ['help', 'List of shortcuts', '?']]],
];
const ALL = new Map(ACTIONS.flatMap(([, list]) => list).map(([id, name, keys, typing]) => [id, { id, name, keys, typing: !!typing }]));
const NAMES = { arrowdown: 'Down', arrowup: 'Up', arrowleft: 'Left', arrowright: 'Right', ' ': 'Space', escape: 'Esc', '=': '+', _: '-', '−': '-' };
// What was pressed, as it is written: "Ctrl+Shift+F". A sign that needs Shift counts as the sign alone.
export function pressed(e) {
  const k = e.key.toLowerCase(); if (['control', 'shift', 'alt', 'meta', 'altgraph', 'dead', 'unidentified'].includes(k)) return '';
  const name = NAMES[k] || (k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1)), sign = k.length === 1 && !/[a-z0-9]/.test(k);
  return [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && !sign && 'Shift', name].filter(Boolean).join('+');
}
const order = (keys) => { const parts = keys.split(/\+(?!$)/); return [...['Ctrl', 'Alt', 'Shift'].filter((m) => parts.includes(m)), parts.at(-1)].join('+'); };
export const usualKeys = (id) => ALL.get(id).keys;
export const keysOf = (id) => S.ui?.keys?.[id] ?? usualKeys(id);
export function actionFor(e, typing = false) {
  const now = pressed(e); if (!now) return null;
  for (const a of ALL.values()) if (order(keysOf(a.id)) === order(now) && (!typing || (a.typing && /^(Ctrl|Alt)\+|^F\d+$/.test(now)))) return a.id;
  return order(now) === 'Ctrl+Shift+Z' && !typing ? 'redo' : null;
}
export const nameOfAction = (id) => ALL.get(id).name;
export const heldBy = (keys, but) => [...ALL.values()].find((a) => a.id !== but && keysOf(a.id) && order(keysOf(a.id)) === order(keys))?.id || null;
// Keys that would take a letter away from typing, or belong to the window itself.
export function refused(keys) {
  if (!keys) return 'Press a key together with Ctrl or Alt.';
  if (/^(Shift\+)?[A-Z0-9]$/.test(keys) || /^(Shift\+)?(Space|Enter|Tab|Backspace|Delete|Esc|Up|Down|Left|Right|Home|End|Pageup|Pagedown)$/.test(keys)) return 'That key is needed for typing and moving. Add Ctrl or Alt.';
  if (/^Alt\+[1-8]$/.test(keys)) return 'Alt with a number opens the tools.';
  if (/^Ctrl\+[CVXA]$/.test(keys)) return 'These copy and paste text.';
  return '';
}
// Texts name the usual keys ("Undo (Ctrl+Z)", "Ctrl Z"); shown are the ones in use.
export function nowKeys(text) {
  const own = S.ui?.keys; if (!text || !own || !Object.keys(own).length) return text;
  const wide = text.includes('+') ? '+' : ' ', bare = order(text.trim().replace(/ /g, '+').replace('−', '-'));
  const hit = [...ALL.values()].find((a) => a.id in own && order(a.keys) === bare);
  return hit ? (own[hit.id] || 'no keys').replace(/\+(?!$)/g, wide) : text;
}
