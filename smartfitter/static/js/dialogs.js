// Windows over the page. One that asks for something holds the page until it is answered (over a veil). One that shows
// something stands beside the plot (free): it can be moved by its title, made larger at its corner, and stay open.
import { S, subscribe } from './state.js';
import { h, mount } from './util.js';
import { btn, iconBtn, gap } from './ui.js';
import { motionOff } from './layout.js';
import { follow } from './motion.js';

const open = new Map(), places = new Map(); // name -> window; name -> where it was left
let above = 1, layer = null;
const FIELDS = 'button,input,select,textarea,summary,a[href]';
const get = (part, ...a) => (typeof part === 'function' ? part(...a) : part);

// title, sub and tools stand in the bar, content below it, foot at the end. Each may be a function; redraw() calls them
// again and keeps the scroll position and the field in use. `of`: the file it belongs to; it closes with that file.
export function dialog({ title, sub, tools, content, foot, name = '', width = 560, height = 0, free = false, bare = false, cls = '', of = null, at = '', onClose = null } = {}) {
  if (name && open.has(name)) { if (!free) return open.get(name); open.get(name).close(true); }
  const before = document.activeElement, head = h('header', { class: 'w-head' }), body = h('div', { class: 'w-body' }), end = h('footer', { class: 'w-foot' });
  const box = h('section', { class: `w-box ${free ? 'is-free' : ''} ${bare ? 'is-bare' : ''} ${cls}`, role: 'dialog', 'aria-modal': free ? null : 'true', tabindex: '-1' }, bare ? null : head, body, foot ? end : null);
  const holder = free ? null : h('div', { class: 'w-veil' }, box);
  let shut = false, stopped = null;
  const fields = () => [...box.querySelectorAll(FIELDS)].filter((x) => !x.disabled && x.offsetParent);
  const w = { box, body, redraw, close, get closed() { return shut; } };

  function redraw() {
    if (shut) return;
    const at = body.scrollTop, all = [...box.querySelectorAll(FIELDS)], i = all.indexOf(document.activeElement), caret = i >= 0 && all[i].type === 'text' ? all[i].selectionStart : null;
    if (!bare) { const name_ = get(title), more = get(sub); box.setAttribute('aria-label', name_); mount(head, h('h2', { title: name_ }, name_), more ? h('span', { title: more }, more) : null, gap(), get(tools, w), iconBtn('close', 'Close (Esc)', () => close(), { size: 14 })); }
    mount(body, get(content, w)); if (foot) mount(end, get(foot, w));
    body.scrollTop = at; const now = i >= 0 && [...box.querySelectorAll(FIELDS)][i]; if (now) { now.focus({ preventScroll: true }); if (caret !== null && now.type === 'text') now.setSelectionRange(caret, caret); }
  }
  function close(quiet = false) {
    if (shut) return;
    shut = true; document.removeEventListener('keydown', keys, true); stopped?.(); if (name) open.delete(name);
    if (free) places.set(name, { left: box.offsetLeft, top: box.offsetTop, width: box.offsetWidth, height: box.offsetHeight });
    onClose?.(); if (!free && before?.isConnected) before.focus?.({ preventScroll: true });
    const el = holder || box, gone = () => el.remove();
    if (quiet || motionOff()) gone(); else { el.classList.add('is-going'); if (holder) holder.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, fill: 'forwards' }); box.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.97) translateY(6px)' }], { duration: 130, fill: 'forwards', easing: 'ease-in' }).finished.then(gone, gone); }
  }
  // Keys belong to the window on top: Esc closes only that one, and Tab stays inside it. A menu open over it comes first.
  function keys(e) {
    if (document.querySelector('.u-pop')) return;
    if (!free && [...document.querySelectorAll('.w-veil:not(.is-going)')].pop() !== holder) return;
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); return; }
    if (free || e.key !== 'Tab') return;
    const all = fields(), last = e.shiftKey ? all[0] : all[all.length - 1];
    if (all.length && (document.activeElement === last || !box.contains(document.activeElement))) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0]).focus(); }
  }

  redraw();
  const room = [innerWidth - 24, innerHeight - 24], was = places.get(name);
  box.style.width = `${Math.min(was?.width || width, room[0])}px`; if (height) box.style.height = `${Math.min(was?.height || height, room[1])}px`;
  if (free) {
    if (!layer?.isConnected) document.body.append(layer = h('div', { class: 'w-layer' })); layer.append(box); if (name) open.set(name, w);
    const x = was ? was.left : Math.max(12, at === 'right' ? innerWidth - box.offsetWidth - 90 : (innerWidth - box.offsetWidth) / 2), y = was ? was.top : Math.max(12, (innerHeight - box.offsetHeight) * .4), step = was ? 0 : 26 * ([...document.querySelectorAll('.w-box.is-free')].length - 1);
    put(x + step, y + step); raise();
    box.addEventListener('pointerdown', raise, true); box.addEventListener('keydown', keys);
    box.append(h('i', { class: 'w-corner', title: 'Drag to resize', onpointerdown: (e) => { const a = box.offsetWidth, b = box.offsetHeight; follow(e, (q) => { box.style.width = `${Math.max(320, a + q.clientX - e.clientX)}px`; box.style.height = `${Math.max(200, b + q.clientY - e.clientY)}px`; }); } }));
    if (of) stopped = subscribe(() => { if (S.files[of.path] !== of) close(true); });
  } else { if (name) open.set(name, w); document.body.append(holder); holder.addEventListener('pointerdown', (e) => { if (e.target === holder) close(); }); document.addEventListener('keydown', keys, true); }
  function put(x, y) { box.style.left = `${Math.max(60 - box.offsetWidth, Math.min(innerWidth - 60, x))}px`; box.style.top = `${Math.max(4, Math.min(innerHeight - 40, y))}px`; }
  function raise() { box.style.zIndex = String(++above); }
  head.addEventListener('pointerdown', (e) => {
    if (e.button || e.target.closest(`${FIELDS},label`)) return;
    const dx = e.clientX - box.offsetLeft, dy = e.clientY - box.offsetTop, from = box.getBoundingClientRect();
    if (free) follow(e, (q) => put(q.clientX - dx, q.clientY - dy));
    else { const [x0, y0] = (box.style.translate || '0 0').split(' ').map(parseFloat); follow(e, (q) => { box.style.translate = `${x0 + Math.max(80 - from.right, Math.min(innerWidth - 80 - from.left, q.clientX - e.clientX))}px ${(y0 || 0) + Math.max(-from.top, Math.min(innerHeight - 50 - from.top, q.clientY - e.clientY))}px`; }); }
  });
  if (!motionOff()) { holder?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 }); box.animate([{ opacity: 0, transform: 'scale(.955) translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2,1.2,.35,1)' }); }
  box.focus({ preventScroll: true });
  return w;
}

// A question before something is lost. buttons: [label, run, kind]. Cancel comes first and holds the focus.
export function ask(title, text, buttons) {
  const cancel = btn('Cancel', () => w.close());
  const w = dialog({ title, width: 430, cls: 'is-ask', content: h('p', {}, text), foot: [gap(), cancel, buttons.map(([label, run, kind = 'line']) => btn(label, () => { w.close(); run(); }, { kind }))] });
  cancel.focus(); return w;
}
