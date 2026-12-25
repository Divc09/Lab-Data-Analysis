// Runs taken one after the other that differ in a single number of their names, such as the powers of a sweep: the list
// shows them as one entry, and one click compares them. Only the list is arranged by names; what a comparison runs
// along is read from the values saved in the files.
import { tellApart } from './util.js';

const LEAST = 3, NUMBER = /(^|\s)[−-]?\d+(?:\.\d+)?(?=\s|$)/g;
const template = (name) => name.replace(NUMBER, '$1#');

// items: the runs of the list in its order, { name, kind }. Returns [{ at, n, name, own }] for the stretches that belong together.
export function seriesIn(items) {
  const out = [];
  for (let i = 0; i < items.length;) {
    const key = items[i].name && template(items[i].name); let n = 1;
    if (key && key.includes('#')) while (i + n < items.length && items[i + n].kind === items[i].kind && items[i + n].name && template(items[i + n].name) === key) n++;
    if (n >= LEAST) {
      const names = items.slice(i, i + n).map((x) => x.name), { shared, own } = tellApart(names), what = shared.split(' · ').slice(1).join(' · ');
      if (what && own.every((v) => /^[−-]?\d+(?:\.\d+)?(?: \S+)?$/.test(v))) out.push({ at: i, n, name: what, own });
    }
    i += n;
  }
  return out;
}
// "20–200 mW"
export function rangeOf(own) {
  const v = own.map((t) => [Number(t.split(' ')[0].replace('−', '-')), t.split(' ')[1] || '']).sort((a, b) => a[0] - b[0]), [lo, hi] = [v[0], v.at(-1)];
  return `${String(lo[0]).replace('-', '−')}${lo[1] === hi[1] ? '' : ` ${lo[1]}`}${lo[0] < 0 ? ' to ' : '–'}${String(hi[0]).replace('-', '−')}${hi[1] ? ` ${hi[1]}` : ''}`;
}
