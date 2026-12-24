// The one number that sums up a fit, as words: "T1 324 ± 16 µs". Used by the runs, the result card and the pictures.
import { currentResult } from './state.js';
import { resultLines, openRange } from './plotstyle.js';
import { displayValue } from './unitdisplay.js';

export const mainLine = (fit, info) => (fit && !fit.nothing_found ? resultLines(fit, info).find((l) => !l.defaultOff && l.key !== 'r2') || null : null);
export const lineText = (l, show = {}) => openRange(l, show.units)?.replace(' = ', ' ') || `${l.label} ${displayValue(l.value, l.err, l.unit === '-' ? '' : l.unit, show).withUnit}`;
export function headline(f, det = f.detector) {
  const fit = currentResult(f, det);
  if (!fit) return '';
  if (fit.nothing_found) return `No ${fit.nothing_found} found`;
  const l = mainLine(fit, f.info);
  return l ? lineText(l) : '';
}
