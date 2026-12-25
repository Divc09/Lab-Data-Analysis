// The list behind "?": every shortcut, and what the mouse can do that no button says.
import { h } from './util.js';
import { dialog } from './dialogs.js';
import { pick } from './ui.js';

export const SHORTCUTS = [
  ['Runs', [['Find a run or an option', 'Ctrl K'], ['Find anything, from any page', 'Ctrl Shift P'], ['Next, previous run', 'Alt Down · Alt Up'], ['Quick look at a run', 'Space'], ['Star, leave out, write a remark', 'S · X · R'], ['Open files, add files', 'Ctrl O · Ctrl Shift O'], ['Folder above', 'Backspace']]],
  ['Analysis', [['Run fit, robust fit', 'Ctrl F · Ctrl Shift F'], ['Undo, redo', 'Ctrl Z · Ctrl Y'], ['Whole plot', 'Ctrl Home'], ['The tools on the right, in order', 'Alt 1–8'], ['Clear pins and selection', 'Esc']]],
  ['Saving', [['Save or export this page', 'Ctrl S'], ['Copy figure or table', 'Ctrl Shift C'], ['Save session, open session', 'Ctrl Shift S · Ctrl Alt O']]],
  ['Window', [['Runs, pictures, tools on or off', 'Ctrl B · Ctrl J · Ctrl I'], ['Only the plot', 'Ctrl .'], ['Larger, smaller, normal', 'Ctrl + · Ctrl − · Ctrl 0'], ['This list', '?']]],
];
const MOUSE = [
  ['Runs', [['Compare', 'Drag a run onto the plot, or its +'], ['Choose several', 'Ctrl- or Shift-click'], ['Everything else', 'Right-click a run']]],
  ['Plot', [['Pin a point, several', 'Click, Ctrl- or Shift-click'], ['Zoom, whole plot', 'Wheel, double-click'], ['Edit, copy, cuts, exclude pins', 'Right-click'], ['Rename title, axis or legend entry', 'Double-click it'], ['Legend, results, notes, cut lines', 'Drag them'], ['Hide a series; its colour and marker', 'Click, Alt-click its legend entry']]],
  ['Panels', [['Popup', 'Drag a title out'], ['Order of the tools', 'Drag an icon'], ['Hide a tool', 'Right-click its icon'], ['Usual width', 'Double-click an edge']]],
  ['Layers and spots', [['Layers on the main run only', 'Alt-click a layer'], ['Several spots on a map', 'Ctrl- or Shift-click rows'], ['Move a window, make it larger', 'Drag its title, its corner']]],
];
const keys = (k) => k.split(' · ').map((one) => h('span', {}, one.split(' ').map((x) => h('kbd', {}, x))));
let look = 'keys';
export function openShortcuts() {
  const w = dialog({ title: 'Shortcuts', name: 'shortcuts', width: 860, cls: 'is-keys', tools: () => pick([['keys', 'Keyboard'], ['mouse', 'Mouse']], look, (v) => { look = v; w.redraw(); }),
    content: () => h('div', { class: `k-cols is-${look}` }, (look === 'keys' ? SHORTCUTS : MOUSE).map(([name, rows]) => h('section', {}, h('h3', {}, name), h('dl', {}, rows.map(([what, how]) => [h('dt', {}, what), h('dd', {}, look === 'keys' ? keys(how) : how)]))))) });
}
