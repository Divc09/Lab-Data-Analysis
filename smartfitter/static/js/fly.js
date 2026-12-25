// A picture that is clicked grows into the plot it opens: from the card on the start page, the Day page, a pile of maps
// or the run list to the place of the axes. Only a copy moves; the plot is drawn as always and comes up under it.
import { motionOff } from './layout.js';
import { paint } from './previews.js';

const TAKES = 460, WAITS = 4000; // ms; a click is remembered so long: reading a file can take a moment
let from = null;
globalThis.addEventListener?.('click', (e) => {
  const card = e.target.closest?.('button, .run'), pics = card ? card.querySelectorAll('canvas.u-pic') : [], pic = pics[pics.length - 1]; // of a pile, the one on top
  const r = pic?.getBoundingClientRect(); from = r?.width ? { r, path: pic.dataset.path, listed: card.matches('.run'), at: performance.now() } : null;
}, true);

// el: the plot, already drawn; path: what it shows; pile: the click was on several, of which this is one; cards: not from the run list
export function land(el, path, { pile = false, cards = false } = {}) {
  const was = from; if (!was || (was.path !== path && !pile) || (cards && was.listed)) return false;
  from = null; if (motionOff() || performance.now() - was.at > WAITS) return false;
  // The page is still taking its shape (the strip below, the cuts beside a map), so the goal is looked up for every frame.
  const goal = () => { const L = el._fullLayout, box = el.getBoundingClientRect(), w = L?.xaxis?._length, h = L?.yaxis?._length; return el.isConnected && w && h && box.width ? { left: box.left + L.xaxis._offset, top: box.top + L.yaxis._offset, w, h } : null; };
  const to = goal(), copy = to && paint(path, to.w, to.h); if (!copy) return false;
  copy.className = 'flies'; Object.assign(copy.style, { width: `${to.w}px`, height: `${to.h}px` }); document.body.append(copy);
  const start = performance.now(), step = (now) => {
    const t = Math.min(1, Math.max(0, now - start) / TAKES), g = goal(); if (t >= 1 || !g) { copy.remove(); return; }
    const e = 1 - (1 - t) ** 4, mix = (a, b) => a + (b - a) * e;
    copy.style.transform = `translate(${mix(was.r.left, g.left)}px, ${mix(was.r.top, g.top)}px) scale(${mix(was.r.width, g.w) / to.w}, ${mix(was.r.height, g.h) / to.h})`; copy.style.opacity = t < .55 ? 1 : 1 - (t - .55) / .45;
    requestAnimationFrame(step);
  };
  step(start);
  el.animate([{ opacity: 0 }, { opacity: 0, offset: .3 }, { opacity: 1 }], { duration: 400 });
  return true;
}
