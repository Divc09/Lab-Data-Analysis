// The settings of a file by subject. The builders in analyze.js still make one pane per tab; every part of a pane carries
// the subject it belongs to (data-sec), and the icon column, the full panel and the popups show those parts.
import { h } from './util.js';

// [id, tab whose pane holds it, name, icon]
export const SECTIONS = {
  '1d': [['model', 'fit', 'Model', 'model'], ['result', 'fit', 'Result', 'result'], ['start', 'fit', 'Start', 'start'], ['checks', 'fit', 'Checks', 'checks'], ['plan', 'fit', 'Plan', 'plan'],
    ['iters', 'proc', 'Iterations', 'iters'], ['process', 'proc', 'Process', 'process'], ['compare', 'proc', 'Compare', 'compare'], ['look', 'plot', 'Look', 'look'], ['export', 'export', 'Export', 'export'], ['info', 'info', 'Info', 'info']],
  tt: [['windows', 'stats', 'Windows', 'windows'], ['steps', 'stats', 'Steps', 'steps'], ['model', 'fit', 'Model', 'model'], ['result', 'fit', 'Result', 'result'], ['start', 'fit', 'Start', 'start'], ['checks', 'fit', 'Checks', 'checks'],
    ['process', 'proc', 'Process', 'process'], ['compare', 'proc', 'Compare', 'compare'], ['look', 'plot', 'Look', 'look'], ['export', 'export', 'Export', 'export'], ['info', 'info', 'Info', 'info']],
  '2d': [['map', 'map', 'Map', 'mapshow'], ['cuts', 'map', 'Cuts', 'cuts'], ['spots', 'spots', 'Spots', 'autofind'], ['mapcmp', 'compare', 'Compare', 'layers'], ['export', 'export', 'Export', 'export'], ['info', 'info', 'Info', 'info']],
};
export const SECTION_HINT = { model: 'Which curve is fitted, weights, run the fit', result: 'Fitted values, errors, fit history', start: 'Fit range, start values and limits, options, presets', checks: 'Error estimates, does the range matter, model choice', plan: 'How much longer to measure, sensitivity, resonance fields',
  iters: 'Choose, fit and combine iterations', process: 'Bin, smooth, cut, exclude and transform the data', compare: 'Other files on this plot', look: 'Labels, ranges, style, error bars, size', export: 'Save or copy figure and data', info: 'Everything recorded with the run',
  windows: 'Mean and change in windows A and B', steps: 'Steps, drift, ratio, periodogram', map: 'Colours, limits, view and pixels', cuts: 'Lines through the map', spots: 'Find and fit bright spots', mapcmp: 'Two maps on top of each other' };

export const sectionOf = (kind, id) => SECTIONS[kind].find(([s]) => s === id);
// The user's order first, then whatever is new; hidden ones left out unless asked for.
export function toolList(kind, ui, all = false) {
  const own = ui.order?.[kind] || [], away = ui.away?.[kind] || [], list = SECTIONS[kind];
  const sorted = [...own.map((id) => list.find(([s]) => s === id)).filter(Boolean), ...list.filter(([s]) => !own.includes(s))];
  return all ? sorted : sorted.filter(([s]) => !away.includes(s));
}
// Moves `id` in front of `before` (null: to the end).
export function reorder(ids, id, before) {
  const out = ids.filter((x) => x !== id), at = before === null ? -1 : out.indexOf(before);
  at < 0 ? out.push(id) : out.splice(at, 0, id);
  return out;
}
// Which section is shown: the file's own if it is in the current tab, else the last one used, else the first of the tab.
export function sectionFor(kind, tab, want, last) {
  const inTab = SECTIONS[kind].filter(([, t]) => t === tab).map(([s]) => s);
  return [want, last].find((s) => inTab.includes(s)) || inTab[0];
}

// Marks everything added to a pane since the last call as belonging to a subject.
export function part(pane, id) { for (const el of pane.children) if (!el.dataset.sec) el.dataset.sec = id; }
export const sec = (id, ...children) => h('div', { class: 'secgroup', 'data-sec': id }, children);
// 'dup' marks parts a pane repeats from another one; they are only needed when tabs are shown one at a time.
export function partsOf(pane, id, first) { return [...pane.children].filter((el) => (el.dataset.sec || first) === id); }
