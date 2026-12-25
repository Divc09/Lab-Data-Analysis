// Shows `title` texts in the look of the app instead of the browser's own box. The attribute is only taken off while its
// text is on the screen, so labels for screen readers and searches by title keep working.
import { h } from './util.js';
import { nowKeys } from './keys.js';

const DELAY = 450;
let tip = null, timer = 0, owner = null, text = '', lastShown = 0, pressed = '';

// "Undo (Ctrl+Z)" -> the text and the keys
export function splitKeys(title) {
  const m = !title.includes('\n') && title.match(/^(.*\S)\s*\((\?|(?:Ctrl|Alt|Shift)[^()]*)\)$/);
  return m ? [m[1], m[2].replaceAll('+', ' ')] : [title, ''];
}
// Below the element, above it where there is no room; along the pointer on wide elements.
export function tipPlace(box, size, pointerX, view) {
  const middle = box.width > 260 ? pointerX : box.left + box.width / 2;
  const below = box.bottom + 7 + size.height <= view.height - 6;
  return { left: Math.max(8, Math.min(middle - size.width / 2, view.width - size.width - 8)), top: below ? box.bottom + 7 : Math.max(6, box.top - 7 - size.height) };
}

function hide() {
  clearTimeout(timer);
  if (tip) { tip.remove(); tip = null; lastShown = performance.now(); if (owner && !owner.hasAttribute('title')) owner.setAttribute('title', text); }
  owner = null;
}
function show(x) {
  if (!owner?.isConnected || !owner.title) return;
  text = owner.title; owner.removeAttribute('title');
  const [words, keys] = splitKeys(text);
  tip = h('div', { class: 'tip', role: 'tooltip' }, words, keys ? h('span', { class: 'kbd' }, nowKeys(keys)) : null);
  document.body.append(tip);
  const place = tipPlace(owner.getBoundingClientRect(), tip.getBoundingClientRect(), x, { width: innerWidth, height: innerHeight });
  tip.style.left = `${place.left}px`; tip.style.top = `${place.top}px`;
}

export function startTooltips() {
  document.addEventListener('pointerover', (e) => {
    if (owner?.contains(e.target) && owner.isConnected) { const inner = e.target.closest('[title]'); if (!inner || inner === owner || !owner.contains(inner)) return; }
    hide();
    owner = e.pointerType === 'touch' ? null : e.target.closest?.('[title]:not(.modebar-btn)');
    if (owner && owner.title === pressed) { owner = null; return; } // a click redraws the button under the pointer: its text was read already
    pressed = '';
    // Going from one button to the next shows the next text at once.
    if (owner) timer = setTimeout(() => show(e.clientX), performance.now() - lastShown < 250 ? 60 : DELAY);
  });
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget) hide(); });
  window.addEventListener('pointerdown', (e) => { const on = e.target.closest?.('[title]'); pressed = on ? on.title : owner?.contains(e.target) ? text : ''; }, { capture: true, passive: true });
  for (const type of ['pointerdown', 'keydown', 'wheel', 'blur']) window.addEventListener(type, hide, { capture: true, passive: true });
  // A redraw can take the element away from under the pointer.
  setInterval(() => { if (tip && !owner?.isConnected) { tip.remove(); tip = null; owner = null; } }, 300);
}
