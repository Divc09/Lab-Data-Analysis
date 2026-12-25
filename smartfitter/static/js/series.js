// Runs taken one after the other that differ in a single number of their names, such as the powers of a sweep: the list
// shows them as one entry, and one click compares them. Only the list is arranged by names; what a comparison runs
// along is read from the values saved in the files.
import { tellApart } from './util.js';

const LEAST = 3, NUMBER = /(^|\s)([−-]|[a-zLNXY]−?)?\d+(?:\.\d+)?(?=\s|$)/g; // also L190, b2, y−1130; not ND2 or T35, which name a particle or a place
const template = (name) => name.replace(NUMBER, (m, a, b = '') => `${a}${/[a-zA-Z]/.test(b) ? b[0] : ''}#`);

// items: the runs of the list in its order, { name, kind }. Returns [{ at, n, name, own }] for the stretches that belong together.
export function seriesIn(items) {
  const out = [];
  for (let i = 0; i < items.length;) {
    const key = items[i].name && template(items[i].name), had = new Set([items[i].name]); let n = 1;
    // A name that comes again starts the next round.
    if (key && key.includes('#')) while (i + n < items.length && items[i + n].kind === items[i].kind && items[i + n].name && template(items[i + n].name) === key && !had.has(items[i + n].name)) had.add(items[i + n++].name);
    if (n >= LEAST) {
      const names = items.slice(i, i + n).map((x) => x.name), { shared, own } = tellApart(names), what = shared.split(' · ').slice(1).join(' · ');
      if (what && own.every((v) => /^(?:[−-]|[a-zA-Z]−?)?\d+(?:\.\d+)?(?: \S+)?$/.test(v))) out.push({ at: i, n, name: what, own });
    }
    i += n;
  }
  return out;
}
// "20–200 mW"
export function rangeOf(own) {
  const letter = own[0].match(/^[a-zA-Z]/)?.[0] || '', v = own.map((t) => [Number(t.split(' ')[0].replace(letter, '').replace('−', '-')), t.split(' ')[1] || '']).sort((a, b) => a[0] - b[0]), [lo, hi] = [v[0], v.at(-1)];
  return `${letter}${String(lo[0]).replace('-', '−')}${lo[1] === hi[1] ? '' : ` ${lo[1]}`}${lo[0] < 0 ? ' to ' : '–'}${String(hi[0]).replace('-', '−')}${hi[1] ? ` ${hi[1]}` : ''}`;
}
