// The list behind "?": every shortcut, and what the mouse can do that no button says.
import { h, modal, dialogHead } from './util.js';

export const SHORTCUTS = [
  ['Runs', [['Find a run or an option', 'Ctrl K'], ['Find anything, from any page', 'Ctrl Shift P'], ['Next, previous run', 'Alt Down · Alt Up'], ['Quick look at a run', 'Space'], ['Open files, add files', 'Ctrl O · Ctrl Shift O'], ['Folder above', 'Backspace']]],
  ['Analysis', [['Run fit, robust fit', 'Ctrl F · Ctrl Shift F'], ['Undo, redo', 'Ctrl Z · Ctrl Y'], ['Whole plot', 'Ctrl Home'], ['Tools: model, start, process, look, result, map, export, info', 'Alt 1–8'], ['Clear pins and selection', 'Esc']]],
  ['Saving', [['Save or export this page', 'Ctrl S'], ['Copy figure or table', 'Ctrl Shift C'], ['Save session, open session', 'Ctrl Shift S · Ctrl Alt O']]],
  ['Window', [['Runs, pictures, tools on or off', 'Ctrl B · Ctrl J · Ctrl I'], ['Only the plot', 'Ctrl .'], ['Larger, smaller, normal', 'Ctrl + · Ctrl − · Ctrl 0'], ['This list', '?']]],
];
const MOUSE = [
  ['Runs', [['Compare', 'Drag a run onto the plot, or its +'], ['Choose several', 'Ctrl- or Shift-click'], ['Everything else', 'Right-click a run']]],
  ['Plot', [['Pin a point, several', 'Click, Ctrl- or Shift-click'], ['Zoom, whole plot', 'Wheel, double-click'], ['Edit, copy, cuts, exclude pins', 'Right-click'], ['Rename title, axis or legend entry', 'Double-click it'], ['Legend, results, notes, cut lines', 'Drag them'], ['Hide a series; its colour and marker', 'Click, Alt-click its legend entry']]],
  ['Panels', [['Popup', 'Drag a title out'], ['Order of the tools', 'Drag an icon'], ['Hide a tool', 'Right-click its icon'], ['Usual width', 'Double-click an edge'], ['Layers on the main run only', 'Alt-click a layer'], ['Several spots on a map', 'Ctrl- or Shift-click rows']]],
];
const keys = (k) => h('span', { class: 'keys' }, k.split(' · ').map((x) => h('kbd', {}, x)));
export function openShortcuts() {
  if (document.querySelector('.modal.help')) return;
  const block = ([title, rows], show) => h('section', {}, h('h4', {}, title), h('dl', {}, rows.map(([a, b]) => [h('dt', {}, a), h('dd', {}, show(b))])));
  const m = modal(h('div', { class: 'dlg' }, dialogHead('Shortcuts', () => m.close()), h('div', { class: 'help-cols' }, SHORTCUTS.map((s) => block(s, keys))), h('h3', {}, 'With the mouse'), h('div', { class: 'help-cols three' }, MOUSE.map((s) => block(s, (x) => x)))), { className: 'help' });
}
