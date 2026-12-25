import { unitScale } from './unitdisplay.js';
// Iterate over data rather than passing each sample as a function argument.
// Missing/nonfinite values must not become zero-valued samples.
export function finiteExtent(values, fallback = [NaN, NaN]) {
  let lo = Infinity, hi = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < lo) lo = value;
    if (value > hi) hi = value;
  }
  return lo === Infinity ? [...fallback] : [lo, hi];
}

// Parse a typed number. A unit suffix is converted into the field's native unit when the two are
// compatible ("1 ms" -> 1e6 in a ns field); anything else is an error, never a silently stripped number.
// Returns { value } on success (value null for an empty field), optionally with a conversion note,
// or { error } with a message for the user.
export function parseNumber(text, unit = '') {
  const t = String(text ?? '').trim().replace(/−/g, '-');
  if (!t) return { value: null };
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([A-Za-zµμ]*)$/.exec(t);
  if (!m) return { error: `"${t}" is not a number` };
  const value = Number(m[1]), suffix = m[2];
  if (!suffix) return { value };
  if (!unit) return { error: `Units cannot be converted here; enter a plain number` };
  const scale = unitScale(suffix, unit);
  if (scale === null) return { error: `"${suffix}" is not compatible with this field's unit (${unit})` };
  const converted = Number((value * scale).toPrecision(12)); // drop binary-scaling noise (2.5 us -> 2500 ns, not 2499.9999...)
  return { value: converted, note: `${value} ${suffix} = ${converted} ${unit}` };
}

// Points that crowd at the short end (waiting times on a log grid): half of them lie in the first fifth of the axis.
export function crowdsAtStart(xs) {
  const x = (xs || []).filter(Number.isFinite).sort((a, b) => a - b), n = x.length;
  return n >= 8 && x[0] > 0 && x[n - 1] > 20 * x[0] && x[n >> 1] < 0.2 * x[n - 1];
}

// Labels for a log axis that read like numbers: 0.01, 0.02, 0.05, 0.1 while there is room, else only the powers of ten.
export function logTicks(values) {
  const [lo, hi] = finiteExtent(values.filter((v) => v > 0)); if (!(hi > lo)) return {};
  const decades = Math.log10(hi / lo), steps = decades > 3.6 ? [1] : [1, 2, 5], vals = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const s of steps) vals.push(Number(`${s}e${e}`));
  const plain = lo >= 1e-4 && hi <= 1e5;
  return { tickmode: 'array', tickvals: vals, ticktext: vals.map((v) => (plain ? String(v) : v.toExponential(0).replace('e+', 'e').replace('-', '−'))) };
}

export function maxAbs(values) {
  let max = 0;
  for (const value of values) if (Number.isFinite(value)) max = Math.max(max, Math.abs(value));
  return max;
}
