// Library search: plain words, and conditions on what a file recorded, e.g. "t1 488>50" or "xy8 pulses=32 z<10480".
import { fmt } from './util.js';

// name in a condition -> [label, unit, value of a file]
const stage = (axis) => (info) => info.stage?.[axis];
const saved = (key) => (info) => info.settings?.[key];
const iterations = (info) => { const n = parseInt(info.iterations, 10); return Number.isFinite(n) ? n : null; };
export const FIELDS = {
  rf: ['RF', 'GHz', saved('rf')], rfamp: ['RF amplitude', 'dBm', saved('rfamp')], rf2: ['RF2', 'GHz', saved('rf2')],
  pi: ['π pulse', 'ns', saved('pi')], pulses: ['π pulses', '', saved('pulses')], tau: ['τ', 'ns', saved('tau')],
  488: ['488 nm', 'mW', saved('488')], '488s': ['488 exposure', 's', saved('488s')], 532: ['532 on', '', saved('532')],
  change: ['Change over a time trace', '%', (info) => info.change?.[0]?.value],
  dwell: ['Time per point', 's', saved('dwell')], run: ['Run time', 's', saved('run')],
  x: ['Stage x', 'µm', stage('x')], y: ['Stage y', 'µm', stage('y')], z: ['Stage z', 'µm', stage('z')],
  points: ['Points', '', (info) => info.points], it: ['Iterations', '', iterations],
};
const CONDITION = /^([a-z0-9]+)(<=|>=|=|<|>)(-?\d*\.?\d+)(?:\.\.(-?\d*\.?\d+))?$/;

// {test(info), key} for a word that is a condition, else null. "=" matches to the digits typed; "a=1..3" is a range.
export function condition(word) {
  const m = word.replace('µ', 'u').match(CONDITION);
  if (!m || !Object.hasOwn(FIELDS, m[1])) return null;
  const [, key, op, first, last] = m, a = +first, value = FIELDS[key][2];
  const half = 0.5 * 10 ** -(first.split('.')[1] || '').length * (1 + 1e-9);
  const holds = last !== undefined ? (v) => op === '=' && v >= Math.min(a, +last) && v <= Math.max(a, +last)
    : { '=': (v) => Math.abs(v - a) <= half, '<': (v) => v < a, '>': (v) => v > a, '<=': (v) => v <= a, '>=': (v) => v >= a }[op];
  return { key, test: (info) => { const v = value(info); return Number.isFinite(v) && holds(v); } };
}

// filter: the text typed; hay: the searchable text of a file (lower case).
export function matches(filter, info, hay) {
  return filter.toLowerCase().split(/\s+/).filter(Boolean).every((w) => condition(w)?.test(info) ?? hay.includes(w));
}

// The recorded settings of a file in words, for its tooltip.
export function settingsText(info) {
  const out = info.sequence ? [info.sequence] : [];
  for (const [key, v] of Object.entries(info.settings || {})) {
    if (key === '532' || !FIELDS[key]) continue;
    const [label, unit] = FIELDS[key];
    out.push(`${label} ${fmt(v, 5)}${unit ? ` ${unit}` : ''}`);
  }
  return out.join(' · ');
}

export const SEARCH_HELP = `Words match the name, folder, type, notes, sequence and date (YYYY-MM-DD).
Recorded settings: ${Object.entries(FIELDS).map(([k, [label, unit]]) => `${k} (${label}${unit ? `, ${unit}` : ''})`).join(', ')}
Examples:  t1 488>50   xy8 pulses=32   rf=2.87   z=10480..10490`;
