// The controls every part of the window is built from. Each returns a plain element; how it looks is in ui.css (u-…).
import { h, mount, icon, input } from './util.js';
import { motionOff } from './layout.js';

// ---- buttons
// kind: '' quiet text, 'main' the one action of a card, 'line' outlined, 'risk' something is lost
export const btn = (label, run, { ic, title, kind = '', on, disabled, ...rest } = {}) => h('button', { type: 'button', class: `u-btn ${kind ? `is-${kind}` : ''} ${on ? 'on' : ''}`, title, disabled, 'aria-pressed': on === undefined ? null : String(!!on), onclick: run, ...rest }, ic ? icon(ic, 15) : null, label);
export const iconBtn = (ic, title, run, { on, disabled, size = 16, cls = '', ...rest } = {}) => h('button', { type: 'button', class: `u-icon ${on ? 'on' : ''} ${cls}`, title, 'aria-label': title.split('\n')[0].replace(/ \([^()]*\)$/, ''), disabled, 'aria-pressed': on === undefined ? null : String(!!on), onclick: run, ...rest }, icon(ic, size));

// ---- choices
// Two to five short options side by side. options: [value, label, title?, disabled?]
export const pick = (options, value, run, { label = '', cls = '' } = {}) => h('div', { class: `u-pick ${cls}`, role: 'group', 'aria-label': label || null },
  options.filter(Boolean).map((o) => { const [v, text, title, off] = Array.isArray(o) ? o : [o, o]; return h('button', { type: 'button', class: v === value ? 'on' : '', title, disabled: !!off, 'aria-pressed': String(v === value), onclick: () => v !== value && run(v) }, text); }));
// A longer list folded into one line.
export const list = (options, value, run, props = {}) => h('span', { class: `u-list ${props.cls || ''}`, title: props.title }, h('select', { 'aria-label': props.label || props.title || null, disabled: props.disabled, id: props.id, onchange: (e) => run(e.target.value) },
  options.filter(Boolean).map((o) => { const [v, text] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: String(v) === String(value) }, text); })));
// Choices as pictures: [value, label, picture element, small line?, title?]
export const cards = (options, value, run, { label = '', cls = '' } = {}) => h('div', { class: `u-cards ${cls}`, role: 'group', 'aria-label': label || null },
  options.filter(Boolean).map(([v, text, pic, small, title]) => h('button', { type: 'button', class: `u-card ${v === value ? 'on' : ''}`, title, 'aria-pressed': String(v === value), onclick: () => run(v) }, pic, h('b', {}, text), small ? h('small', {}, small) : null)));
export const toggle = (value, run, { label, title, disabled } = {}) => h('button', { type: 'button', class: `u-switch ${value ? 'on' : ''}`, role: 'switch', 'aria-checked': String(!!value), 'aria-label': label, title, disabled, onclick: (e) => { e.stopPropagation(); run(!value); } }, h('i'));

// ---- rows
// What it is on the left, its control on the right.
export const line = (label, control, { title, hint, cls = '' } = {}) => {
  const flips = control?.classList?.contains('u-switch');
  if (flips && !control.getAttribute('aria-label')) control.setAttribute('aria-label', label);
  return h('div', { class: `u-line ${flips ? 'flips' : ''} ${cls}`, title, onclick: flips ? (e) => { if (e.target.closest('button,input,select')) return; control.click(); } : null }, h('span', { class: 'u-label' }, label, hint ? h('small', {}, hint) : null), control);
};
export const switchLine = (label, value, run, o = {}) => line(label, toggle(value, run, { label, disabled: o.disabled }), o);
// Label above a control that needs the full width.
export const over = (label, control, { title } = {}) => h('div', { class: 'u-over', title, role: 'group', 'aria-label': label }, h('span', { class: 'u-label' }, label), control);
// A number or a word to type; commits on Enter or when left. unit is shown behind it.
export const typed = (value, run, { unit, width, ...props } = {}) => h('span', { class: 'u-typed', style: width ? `width:${width}px` : null }, input(value, run, { class: 'u-input', ...props }), unit ? h('i', {}, unit) : null);
export const facts = (rows) => h('dl', { class: 'u-facts' }, rows.filter((r) => r && r[1] !== null && r[1] !== undefined && r[1] !== '').map(([k, v, title]) => [h('dt', {}, k), h('dd', { title }, v)]));
export const note = (...words) => h('p', { class: 'u-note' }, words);
export const head = (title, ...right) => h('div', { class: 'u-head' }, h('b', {}, title), h('span', { class: 'u-gap' }), right);
export const row = (...children) => h('div', { class: 'u-row' }, children);
export const gap = () => h('span', { class: 'u-gap' });

// ---- the rest of a card, folded away. Which ones are open is remembered while the window is.
const opened = new Set();
export function more(key, label, ...children) {
  const inner = children.flat(Infinity).filter(Boolean);
  if (!inner.length) return null;
  const box = h('div', { class: `u-more ${opened.has(key) ? 'open' : ''}`, 'data-more': key },
    h('button', { type: 'button', 'aria-expanded': String(opened.has(key)), onclick: () => { const on = !opened.has(key); on ? opened.add(key) : opened.delete(key); box.classList.toggle('open', on); box.firstChild.setAttribute('aria-expanded', String(on)); } }, h('i', { class: 'u-chev' }), label),
    h('div', { class: 'u-fold' }, h('div', {}, inner)));
  return box;
}
export const openMore = (key) => opened.add(key);

// ---- something small over the page, beside what opened it. build(redraw, close) gives its content.
let up = null;
export function closePop() { const p = up; up = null; if (!p) return; removeEventListener('pointerdown', p.away, true); removeEventListener('resize', closePop); p.el.remove(); p.done?.(); }
export const popOpen = (key) => up?.key === key;
export function pop(anchor, key, build, { cls = '', side = 'below', end = false, done = null, focus = true } = {}) {
  if (popOpen(key)) { closePop(); return null; }
  closePop(); document.querySelectorAll('.popover, .ctx').forEach((p) => p.remove());
  const el = h('div', { class: `u-pop ${cls}`, role: 'dialog', tabindex: '-1' }), box = (anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor);
  const draw = () => {
    const at = el.scrollTop, all = () => [...el.querySelectorAll('button,input,select')], i = all().indexOf(document.activeElement);
    mount(el, build(draw, closePop)); el.scrollTop = at; if (i >= 0) all()[i]?.focus({ preventScroll: true });
  };
  draw(); document.body.append(el);
  const r = el.getBoundingClientRect(), roomBelow = innerHeight - box.bottom - 14, above = side === 'above' ? box.top > Math.min(r.height + 14, roomBelow) : roomBelow < Math.min(r.height, 260) && box.top > roomBelow;
  const x = side === 'right' ? box.right + 8 : end ? box.right - r.width : box.left, w = r.width;
  el.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x))}px`;
  el.style.maxHeight = `${Math.max(160, side === 'right' ? innerHeight - 24 : above ? box.top - 14 : roomBelow)}px`;
  if (side === 'right') el.style.top = `${Math.max(8, Math.min(innerHeight - r.height - 12, box.top))}px`; else if (above) el.style.bottom = `${innerHeight - box.top + 6}px`; else el.style.top = `${box.bottom + 6}px`;
  el.style.transformOrigin = `${end ? 'right' : 'left'} ${above ? 'bottom' : 'top'}`;
  if (!motionOff()) el.animate([{ opacity: 0, transform: `translateY(${above ? 6 : -6}px) scale(.97)` }, { opacity: 1, transform: 'none' }], { duration: 190, easing: 'cubic-bezier(.2,.9,.25,1)' });
  const mark = anchor.dataset ? (anchor.dataset.pop = key) : null;
  up = { key, el, done, away: (e) => { if (!el.contains(e.target) && !e.target.closest?.(`.tip, .ctx, .modal-back${mark ? `, [data-pop="${CSS.escape(key)}"]` : ''}`)) closePop(); } };
  addEventListener('pointerdown', up.away, true); addEventListener('resize', closePop);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closePop(); anchor.focus?.(); return; }
    if (e.target.matches('input,select') || !/^Arrow(Up|Down)$/.test(e.key)) return;
    const all = [...el.querySelectorAll('button:not(:disabled)')], i = all.indexOf(document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus(); e.preventDefault(); e.stopPropagation();
  });
  if (focus) el.focus({ preventScroll: true });
  return el;
}
// A list of actions: { label, run, key?, on?, risk?, ic? }, null for a line between groups.
export const actions = (items, close = closePop) => h('div', { class: 'u-acts' }, items.map((it) => (it === null ? h('hr') : it ? h('button', { type: 'button', class: it.risk ? 'risk' : '', disabled: !!it.disabled, title: it.title, 'aria-pressed': it.on === undefined ? null : String(!!it.on), onclick: () => { if (!it.stay) close(); it.run(); } },
  it.ic ? icon(it.ic, 15) : null, h('span', {}, it.label), it.note ? h('small', {}, it.note) : null, it.on !== undefined ? h('i', { class: `u-tick ${it.on ? 'on' : ''}` }) : null, it.key ? h('kbd', {}, it.key) : null) : null)));
