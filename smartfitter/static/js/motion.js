// Motion across redraws. A redraw replaces the page, so CSS alone cannot animate from the old state: the place of every
// chosen option is noted before it, and the mark slides over from there afterwards.
const GROUPS = '.nav, .seg, .tabs';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let marks = new Map();

function* chosen() {
  const seen = new Map();
  for (const group of document.querySelectorAll(GROUPS)) {
    const on = group.querySelector(':scope > .on');
    if (!on || !group.offsetParent) continue;
    const name = `${group.classList[0]}|${[...group.children].map((b) => b.textContent).join('|')}`, n = (seen.get(name) || 0) + 1;
    seen.set(name, n);
    yield [`${name}#${n}`, on, on.offsetLeft, on.offsetTop, on.offsetWidth];
  }
}
export function rememberMarks() { marks = calm() ? new Map() : new Map([...chosen()].map(([key, , x, y, w]) => [key, { x, y, w }])); }
export function slideMarks() {
  if (!marks.size) return;
  for (const [key, on, x, y, w] of chosen()) {
    const was = marks.get(key);
    if (!was || was.y !== y || (was.x === x && was.w === w)) continue;
    on.animate([{ transform: `translateX(${was.x - x}px) scaleX(${was.w / w})` }, { transform: 'none' }], { duration: 210, easing: 'cubic-bezier(.2,.8,.25,1)', pseudoElement: '::before' });
  }
}
// Lets the content of a workspace come in once when it is switched to.
export function comeIn(el) { el.classList.remove('view-in'); void el.offsetWidth; el.classList.add('view-in'); }
