// The analysis tools of the inspector by name, so the command window can open the tab and section one lives in.
// [name, tab key, start of the heading or button there, other words to find it by, kinds of file, experiment types]
const TOOLS = [
  ['Bootstrap errors', 'fit', 'Bootstrap errors', 'resample uncertainty', '1d tt'],
  ['Check the fit range', 'fit', 'Check the fit range', 'start stop cut stability', '1d'],
  ['Confidence ranges', 'fit', 'Confidence ranges', '68 95 interval uncertainty profile likelihood', '1d tt'],
  ['Parameter correlations', 'fit', 'Parameter correlations', 'covariance matrix', '1d tt'],
  ['All derived values', 'fit', 'All derived values', 'metrics parameters chi squared bic', '1d tt'],
  ['Plan the measurement', 'fit', 'Plan the measurement', 'when done iterations time suggest points spacing', '1d'],
  ['Magnetic sensitivity', 'fit', 'Magnetic sensitivity', 'field nT Hz', '1d', 'ODMR SpinEcho DynamicDecoupling'],
  ['Field from ODMR lines', 'fit', 'From fitted centres', 'magnetic gauss mT zeeman splitting axial', '1d', 'ODMR'],
  ['Electron resonance (DEER)', 'fit', 'Electron resonance', 'g factor tilt field expected dip pulse width', '1d', 'DEERFrequency DEERDuration DEERDecay DEERPosition'],
  ['Rabi calibration', 'fit', 'Rabi calibration', 'pi pulse half pi time', '1d', 'Rabi'],
  ['Model selection', 'fit', 'Model selection', 'compare models bic candidates', '1d'],
  ['Fit range', 'fit', 'Fit range', 'limits from to window', '1d tt'],
  ['Seeds and bounds', 'fit', 'Options', 'start values lock limits parameters multistart', '1d tt'],
  ['Presets and custom models', 'fit', 'Presets', 'import equation json save settings', '1d tt'],
  ['Choose iterations', 'proc', 'Iterations used', 'select exclude repeats', '1d'],
  ['Fit each iteration', 'proc', 'Fit each selected iteration', 'individual repeats drift', '1d'],
  ['Iteration sensitivity', 'proc', 'Check iteration sensitivity', 'leave one out outlier jackknife', '1d'],
  ['Combine runs', 'proc', 'Combine runs', 'merge average pool files', '1d'],
  ['Bin and smooth', 'proc', 'Bin size', 'average filter savgol', '1d tt'],
  ['Exclude points', 'proc', 'Excluded points', 'remove outliers mask range', '1d tt'],
  ['Subtract another file', 'proc', 'Subtract another file', 'baseline background difference', '1d tt'],
  ['Transform steps', 'proc', 'Transform steps', 'normalize detrend log scale math', '1d tt'],
  ['DEER reference and resonance', 'proc', 'Reference file (DEER)', 'divide echo electron spin g factor', '1d', 'DEERFrequency DEERDuration DEERDecay DEERPosition SpinEcho ODMR DynamicDecoupling Rabi'],
  ['Time-window statistics', 'stats', 'Window A', 'mean sd compare a b', 'tt'],
  ['Periodogram', 'stats', 'Show periodogram', 'fft spectrum frequency oscillation noise', 'tt'],
  ['Step detection', 'stats', 'Step detection', 'blinking bleaching jumps', 'tt'],
  ['Detector ratio', 'stats', 'Detector ratio', 'd2 d1 colour charge state', 'tt'],
  ['Drift rate', 'stats', 'Drift rate', 'slope bleaching per hour', 'tt'],
  ['Find spots', 'spots', 'Detect and fit', 'particles nanodiamonds detect gaussian', '2d'],
  ['Line cut', 'map', 'Linecut', 'profile cross section row column', '2d'],
  ['Colour scale and limits', 'map', 'Color limits', 'colormap percentile log contrast', '2d'],
  ['Compare two maps', 'compare', 'Compare with', 'overlay shift registration detector', '2d'],
  ['Axis labels, title and ranges', 'plot', 'Title', 'units limits', '1d tt'],
  ['Style presets and templates', 'plot', 'Style preset', 'paper presentation copy style look', '1d tt'],
  ['Legend position', 'plot', 'Legend', 'hide move', '1d tt'],
  ['Error bars or band', 'plot', 'Uncertainty', 'sem shot noise', '1d'],
  ['Figure size and DPI', 'plot', 'Width (in)', 'inches resolution', '1d tt'],
  ['During the run', 'info', 'During the run', 'fluorescence history pauses stage drift bleaching time', '1d'],
  ['488 light before this run', 'info', '488 light', 'dose laser exposure blue', '1d tt'],
  ['Colour shift', 'info', 'Colour shift', 'd2 d1 charge state', '1d'],
  ['Pulse sequence', 'info', 'Pulse sequence', 'pulseblaster timing channels', '1d'],
  ['Run log (MATLAB console)', 'info', 'Run log', 'output warnings error', '1d tt 2d'],
  ['Run parameters', 'info', 'Run parameters', 'settings saved mat metadata', '1d tt 2d'],
  ['Sample details', 'info', 'Sample', 'id condition power notes', '1d tt 2d'],
];

export function toolsFor(kind, type) {
  return TOOLS.filter(([, , , , kinds, types]) => kinds.split(' ').includes(kind) && (!types || types.split(' ').includes(type)))
    .map(([label, tab, at, words]) => ({ label, tab, at, words }));
}

// Best first: the name starts with what was typed, a word of it does, it is in the name, it is only in the other words. -1: no match.
export function rank(query, label, words = '') {
  const q = query.toLowerCase().trim(), name = label.toLowerCase(), all = `${name} ${words}`.toLowerCase();
  const parts = q.split(/\s+/).filter(Boolean);
  if (!parts.every((w) => all.includes(w))) return -1;
  if (name.startsWith(q)) return 3;
  if (parts.every((w) => name.split(/[^\p{L}\p{N}]+/u).some((n) => n.startsWith(w)))) return 2;
  return parts.every((w) => name.includes(w)) ? 1 : 0;
}

// Opens the section with the tool in the drawn inspector, scrolls to it and marks it for a moment; false when it is not there.
export const locate = (body, at) => [...body.querySelectorAll('summary, .lbl, button')].find((e) => e.textContent.trim().startsWith(at) && !e.closest('[data-sec=dup]')) || [...body.querySelectorAll('summary, .lbl, button')].find((e) => e.textContent.trim().startsWith(at));
export function reveal(body, at) {
  const el = locate(body, at);
  if (!el) return false;
  const shut = el.closest('.sect:not(.open)'); if (shut) shut.classList.add('open');
  if (el.tagName === 'SUMMARY') el.parentElement.open = true;
  for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  el.scrollIntoView({ block: 'center' });
  el.classList.add('found'); setTimeout(() => el.classList.remove('found'), 1800);
  if (el.matches('button, summary')) el.focus({ preventScroll: true });
  return true;
}
