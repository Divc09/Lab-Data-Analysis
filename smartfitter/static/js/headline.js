// The one number that sums up a fit, as words: "T1 324 ± 16 µs". Used by the runs, the result card and the pictures.
import { currentResult } from './state.js';
import { resultLines, openRange } from './plotstyle.js';
import { displayValue } from './unitdisplay.js';

export const mainLine = (fit, info) => (fit && !fit.nothing_found ? resultLines(fit, info).find((l) => !l.defaultOff && l.key !== 'r2') || null : null);
export const lineText = (l, show = {}) => openRange(l, show.units)?.replace(' = ', ' ') || `${l.label} ${displayValue(l.value, l.err, l.unit === '-' ? '' : l.unit, show).withUnit}`;
// The value alone, for places with room for a few letters: "T1 324 µs". Open-ended ranges stay as they are.
export function headlineShort(f, det = f.detector) {
  const fit = currentResult(f, det), l = mainLine(fit, f.info);
  if (!l) return headline(f, det);
  if (openRange(l)) return lineText(l);
  const d = displayValue(l.value, l.err, l.unit === '-' ? '' : l.unit), unit = d.withUnit.slice(d.text.length), ten = /^\((.*) ± .*\)( × .*)$/.exec(d.text);
  return `${l.label} ${ten ? ten[1] + ten[2] : d.text.split(' ± ')[0]}${unit}`;
}
export function headline(f, det = f.detector) {
  const fit = currentResult(f, det);
  if (!fit) return '';
  if (fit.nothing_found) return `No ${fit.nothing_found} found`;
  const l = mainLine(fit, f.info);
  return l ? lineText(l) : '';
}
