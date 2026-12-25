// Motion across redraws. A redraw replaces the page, so CSS alone cannot animate from the old state: the place of every
// chosen option is noted before it, and the mark slides over from there afterwards.
import { motionOff as calm } from './layout.js';
const GROUPS = '.top nav, .u-pick, .seg, .tabs, .t-column';
let marks = new Map();

function* chosen() {
  const seen = new Map();
  for (const group of document.querySelectorAll(GROUPS)) {
    const on = group.querySelector(':scope > .on');
    if (!on || !group.offsetParent) continue;
    const name = `${group.classList[0]}|${[...group.children].map((b) => b.textContent).join('|')}`, n = (seen.get(name) || 0) + 1;
    seen.set(name, n);
    yield [`${name}#${n}`, on, on.offsetLeft, on.offsetTop, on.offsetWidth, on.offsetHeight];
  }
  const run = document.querySelector('aside.runs:not(.narrow) .run.on'); // the open file: its card runs along the list
  if (run?.offsetParent) yield ['run', run, run.offsetLeft, run.offsetTop, run.offsetWidth, run.offsetHeight];
}
export function rememberMarks() { marks = calm() ? new Map() : new Map([...chosen()].map(([key, , x, y, w, h]) => [key, { x, y, w, h }])); }
export function slideMarks() {
  if (!marks.size) return;
  for (const [key, on, x, y, w, h] of chosen()) {
    const was = marks.get(key);
    if (!was || (was.y === y && was.x === x && was.w === w)) continue;
    const far = key === 'run' || on.closest('.t-column'); // up and down only where the choices stand in a column
    if (was.y !== y && !far) continue;
    on.animate([{ transform: `translate(${was.x - x}px, ${far ? was.y - y : 0}px) scale(${was.w / w}, ${far ? was.h / h : 1})` }, { transform: 'none' }], { duration: far ? 380 : 260, easing: far ? 'cubic-bezier(.2,1.25,.35,1)' : 'cubic-bezier(.2,.9,.25,1)', pseudoElement: '::before' });
  }
}
// Lets the content of a workspace come in once when it is switched to.
export function comeIn(el) { el.classList.remove('view-in'); void el.offsetWidth; el.classList.add('view-in'); }
// Follows the pointer until it is let go.
export function follow(e, move, done) {
  e.preventDefault(); e.stopPropagation(); document.body.classList.add('dragging');
  const up = (q) => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); document.body.classList.remove('dragging'); done?.(q); };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}
