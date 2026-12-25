// Every tool of the right side: what it is called, where it belongs, and the words it is found by. No drawing here.
export const GROUPS = { fit: 'Fit', data: 'Data', map: 'Map', look: 'Look', save: 'Save' };
// [id, name, icon, group]
export const TOOLS = {
  '1d': [['model', 'Model', 'model', 'fit'], ['start', 'Range', 'start', 'fit'], ['result', 'Details', 'result', 'fit'], ['checks', 'Checks', 'checks', 'fit'], ['plan', 'Plan', 'plan', 'fit'],
    ['iters', 'Iterations', 'iters', 'data'], ['process', 'Process', 'process', 'data'], ['compare', 'Compare', 'compare', 'data'], ['look', 'Look', 'look', 'look'], ['export', 'Save', 'export', 'save'], ['info', 'Info', 'info', 'save']],
  tt: [['windows', 'Windows', 'windows', 'data'], ['steps', 'Changes', 'steps', 'data'], ['process', 'Process', 'process', 'data'], ['compare', 'Compare', 'compare', 'data'],
    ['model', 'Model', 'model', 'fit'], ['start', 'Range', 'start', 'fit'], ['result', 'Details', 'result', 'fit'], ['checks', 'Checks', 'checks', 'fit'], ['look', 'Look', 'look', 'look'], ['export', 'Save', 'export', 'save'], ['info', 'Info', 'info', 'save']],
  '2d': [['map', 'Map', 'mapshow', 'map'], ['cuts', 'Cuts', 'cuts', 'map'], ['spots', 'Spots', 'autofind', 'map'], ['mapcmp', 'Overlay', 'layers', 'map'], ['export', 'Save', 'export', 'save'], ['info', 'Info', 'info', 'save']],
};
export const HINTS = { model: 'Which curve is fitted, and how points are weighted', start: 'What part is fitted, start values and limits', result: 'Every fitted value, how sure it is, earlier fits', checks: 'Can this result be trusted?', plan: 'How much longer to measure, and where',
  iters: 'Choose, fit and combine iterations', process: 'Bin, smooth, cut, leave out and transform', compare: 'Other runs on this plot', look: 'How the plot is drawn and saved', export: 'Save the figure, the data and the results', info: 'Everything recorded with the run',
  windows: 'Mean and change between two windows', steps: 'Steps, drift, detector ratio, what repeats', map: 'Colours, limits and view', cuts: 'Lines through the map', spots: 'Find and fit bright spots', mapcmp: 'Two maps on top of each other' };
// Alt+1 to Alt+8, in the order the numbers have always had: model, start values, processing, look, result, map or windows, save, info.
export const KEYS = { '1d': ['model', 'start', 'process', 'look', 'result', 'iters', 'export', 'info'], tt: ['model', 'start', 'process', 'look', 'result', 'windows', 'export', 'info'], '2d': ['map', 'cuts', 'map', 'map', 'spots', 'spots', 'export', 'info'] };
export const toolOf = (kind, id) => TOOLS[kind].find(([t]) => t === id);
export const nameOfTool = (kind, id) => toolOf(kind, id)?.[1] || '';
export const groupsOf = (kind) => [...new Set(TOOLS[kind].map(([, , , g]) => g))];

// The user's order first, then whatever is new; hidden ones left out unless asked for.
export function toolList(kind, ui, all = false) {
  const own = ui.order?.[kind] || [], away = ui.away?.[kind] || [], list = TOOLS[kind];
  const sorted = [...own.map((id) => list.find(([t]) => t === id)).filter(Boolean), ...list.filter(([t]) => !own.includes(t))];
  return all ? sorted : sorted.filter(([t]) => !away.includes(t));
}
// Moves `id` in front of `before` (null: to the end).
export function reorder(ids, id, before) {
  const out = ids.filter((x) => x !== id), at = before === null ? -1 : out.indexOf(before);
  at < 0 ? out.push(id) : out.splice(at, 0, id);
  return out;
}

// ---- finding something in a tool by name
// [name, tool, start of the words on it there, other words to find it by, kinds of file, experiment types]
const FIND = [
  ['Bootstrap errors', 'checks', 'Bootstrap', 'resample uncertainty', '1d tt'],
  ['Does the fit range matter?', 'checks', 'Fit range', 'start stop cut stability check', '1d'],
  ['Confidence ranges', 'result', 'Confidence ranges', '68 95 interval uncertainty profile likelihood', '1d tt'],
  ['Parameter correlations', 'result', 'Parameter correlations', 'covariance matrix', '1d tt'],
  ['All derived values', 'result', 'All derived values', 'metrics parameters', '1d tt'],
  ['Goodness of fit', 'result', 'Goodness of fit', 'r2 rmse chi squared durbin watson aic bic', '1d tt'],
  ['Earlier fits', 'result', 'Earlier fits', 'history restore back', '1d tt'],
  ['When is it done?', 'plan', 'When is it done', 'iterations time convergence measurement', '1d'],
  ['Where to measure next', 'plan', 'Where to measure next', 'suggest points spacing', '1d'],
  ['Magnetic sensitivity', 'plan', 'Magnetic sensitivity', 'field nT Hz', '1d', 'ODMR SpinEcho DynamicDecoupling'],
  ['Magnetic field from the lines', 'plan', 'Magnetic field', 'gauss mT zeeman splitting axial odmr', '1d', 'ODMR'],
  ['Electron resonance (DEER)', 'plan', 'Electron resonance', 'g factor tilt field expected dip pulse width', '1d', 'DEERFrequency DEERDuration DEERDecay DEERPosition'],
  ['Rabi calibration', 'result', 'Calibration', 'pi pulse half pi time', '1d', 'Rabi'],
  ['Models compared', 'result', 'Models compared', 'selection bic candidates', '1d'],
  ['Pick peaks without a fit', 'model', 'Peaks without a fit', 'prominence', '1d', 'ODMR'],
  ['Weights', 'model', 'Weights', 'sem shot noise error', '1d tt'],
  ['Fit range', 'start', 'Fit range', 'limits from to window', '1d tt'],
  ['Start values and limits', 'start', 'Start values', 'seeds bounds lock parameters', '1d tt'],
  ['Saved settings and own formulas', 'start', 'Saved settings', 'presets import equation json custom', '1d tt'],
  ['Choose iterations', 'iters', 'Which are used', 'select exclude repeats', '1d'],
  ['Fit each iteration', 'iters', 'One by one', 'individual repeats drift', '1d'],
  ['Iteration sensitivity', 'iters', 'Leave one out', 'outlier jackknife', '1d'],
  ['Combine runs', 'iters', 'Combine runs', 'merge average pool files', '1d'],
  ['Bin and smooth', 'process', 'Bin', 'average filter savgol', '1d tt'],
  ['Points left out', 'process', 'Left out', 'exclude remove outliers mask range', '1d tt'],
  ['Subtract another run', 'process', 'Subtract', 'baseline background difference', '1d tt'],
  ['Transform the data', 'process', 'Transform', 'normalize detrend log scale math steps', '1d tt'],
  ['Divide by a reference (DEER)', 'process', 'Divide by a reference', 'echo electron spin g factor normalisation', '1d', 'DEERFrequency DEERDuration DEERDecay DEERPosition SpinEcho ODMR DynamicDecoupling Rabi'],
  ['Window means', 'windows', 'Window A', 'mean sd compare a b', 'tt'],
  ['What repeats (periodogram)', 'steps', 'What repeats', 'fft spectrum frequency oscillation noise', 'tt'],
  ['Find steps', 'steps', 'Steps', 'blinking bleaching jumps', 'tt'],
  ['Detector ratio', 'steps', 'Detector ratio', 'd2 d1 colour charge state', 'tt'],
  ['Drift rate', 'steps', 'Drift', 'slope bleaching per hour', 'tt'],
  ['Find spots', 'spots', 'Find spots', 'particles nanodiamonds detect gaussian', '2d'],
  ['Line cut', 'cuts', 'Cut', 'profile cross section row column', '2d'],
  ['Colour scale and limits', 'map', 'Limits', 'colormap percentile log contrast', '2d'],
  ['Overlay two maps', 'mapcmp', 'On top', 'compare shift registration detector', '2d'],
  ['Title and axis labels', 'look', 'Title', 'units text', '1d tt'],
  ['Axis ranges', 'look', 'X from', 'limits zoom', '1d tt'],
  ['Styles and templates', 'look', 'Style', 'paper presentation copy look preset', '1d tt'],
  ['Legend position', 'look', 'Legend', 'hide move', '1d tt'],
  ['Error bars or band', 'look', 'Error drawn as', 'sem shot noise uncertainty', '1d'],
  ['Figure size and DPI', 'look', 'Size when saved', 'inches resolution', '1d tt'],
  ['Colour, line and marker of each run', 'compare', '', 'series legend order style', '1d tt'],
  ['During the run', 'info', 'During the run', 'fluorescence history pauses stage drift bleaching time', '1d'],
  ['488 light before this run', 'info', '488 light', 'dose laser exposure blue', '1d tt'],
  ['Colour shift', 'info', 'Colour shift', 'd2 d1 charge state', '1d'],
  ['Pulse sequence', 'info', 'Pulse sequence', 'pulseblaster timing channels', '1d'],
  ['Run log (MATLAB console)', 'info', 'Run log', 'output warnings error', '1d tt 2d'],
  ['All saved settings', 'info', 'All saved settings', 'run parameters mat metadata', '1d tt 2d'],
  ['Sample details', 'info', 'Sample', 'id condition power notes', '1d tt 2d'],
];
export const findable = (kind, type) => FIND.filter(([, , , , kinds, types]) => kinds.split(' ').includes(kind) && (!types || types.split(' ').includes(type))).map(([label, tool, at, words]) => ({ label, tool, at, words }));

// Best first: the name starts with what was typed, a word of it does, it is in the name, it is only in the other words. -1: no match.
export function rank(query, label, words = '') {
  const q = query.toLowerCase().trim(), name = label.toLowerCase(), all = `${name} ${words}`.toLowerCase();
  const parts = q.split(/\s+/).filter(Boolean);
  if (!parts.every((w) => all.includes(w))) return -1;
  if (name.startsWith(q)) return 3;
  if (parts.every((w) => name.split(/[^\p{L}\p{N}]+/u).some((n) => n.startsWith(w)))) return 2;
  return parts.every((w) => name.includes(w)) ? 1 : 0;
}
// Unfolds what the words are in, scrolls there and marks them for a moment; false when they are not there.
export function reveal(box, at) {
  const el = [...box.querySelectorAll('.u-label, .u-head b, .u-more > button, h4, button')].find((e) => e.textContent.trim().startsWith(at));
  if (!el) return false;
  for (let m = el.closest('.u-more:not(.open)'); m; m = m.parentElement.closest('.u-more:not(.open)')) m.firstElementChild.click();
  if (el.matches('.u-more > button') && !el.parentElement.classList.contains('open')) el.click();
  const spot = el.closest('.u-line, .u-over, .u-head') || el;
  setTimeout(() => spot.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
  spot.classList.add('u-here'); setTimeout(() => spot.classList.remove('u-here'), 2200);
  return true;
}
