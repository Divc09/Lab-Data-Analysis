// The controls every part of the window is built from. Each returns a plain element; how it looks is in ui.css (u-…).
import { h, mount, icon, input } from './util.js';
import { motionOff } from './layout.js';
import { nowKeys } from './keys.js';
import { prettyUnit } from './unitdisplay.js';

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
// A field without a name of its own is read out by the name in front of it.
const named = (label, control) => { for (const el of control?.querySelectorAll?.('input,select') || []) if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', label); return control; };
// What it is on the left, its control on the right.
export const line = (label, control, { title, hint, cls = '' } = {}) => {
  const flips = control?.classList?.contains('u-switch');
  if (flips && !control.getAttribute('aria-label')) control.setAttribute('aria-label', label);
  named(label, control);
  return h('div', { class: `u-line ${flips ? 'flips' : ''} ${cls}`, title, onclick: flips ? (e) => { if (e.target.closest('button,input,select')) return; control.click(); } : null }, h('span', { class: 'u-label' }, label, hint ? h('small', {}, hint) : null), control);
};
export const switchLine = (label, value, run, o = {}) => line(label, toggle(value, run, { label, disabled: o.disabled }), o);
// Label above a control that needs the full width.
export const over = (label, control, { title } = {}) => h('div', { class: 'u-over', title, role: 'group', 'aria-label': label }, h('span', { class: 'u-label' }, label), named(label, control));
// A number or a word to type; commits on Enter or when left. unit is shown behind it.
export const typed = (value, run, { unit, width, ...props } = {}) => h('span', { class: 'u-typed', style: width ? `width:${width}px` : null }, input(value, run, { class: 'u-input', ...(props.numeric && MEASURED.test(unit || '') ? { unit } : {}), ...props }), unit ? h('i', {}, prettyUnit(unit)) : null);
const MEASURED = /^(?:[pnuµμm]?s|[kMG]?Hz|[nuµμmkc]?m|[mµμu]?T|G|min|h)$/; // units a field also accepts typed: "1.5 us" in a field of ns
// A colour: the square opens the picker, the words beside it take any CSS colour, also a see-through one.
export function colour(value, run, { label = 'Colour', text = true } = {}) {
  const hex = /^#[0-9a-f]{6}$/i.test(value || '') ? value : '#ffffff', square = h('label', { class: 'u-colour', title: label, style: `--own:${value || hex}` }, h('input', { type: 'color', value: hex, 'aria-label': label, onchange: (e) => run(e.target.value) }));
  return text ? h('span', { class: 'u-row u-colours' }, square, typed(value || '', run, { width: 118, 'aria-label': `${label}, as text` })) : square;
}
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
  closePop();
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
  up = { key, el, done, away: (e) => { if (!el.contains(e.target) && !e.target.closest?.(`.tip, .w-veil${mark ? `, [data-pop="${CSS.escape(key)}"]` : ''}`)) closePop(); } };
  addEventListener('pointerdown', up.away, true); addEventListener('resize', closePop);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closePop(); anchor.focus?.(); return; }
    if (e.target.matches('input,select') || !/^(Arrow(Up|Down)|Home|End)$/.test(e.key)) return;
    const all = [...el.querySelectorAll('button:not(:disabled)')], i = all.indexOf(document.activeElement);
    all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : e.key === 'ArrowUp' && i < 0 ? all.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus(); e.preventDefault(); e.stopPropagation();
  });
  if (focus) el.focus({ preventScroll: true });
  return el;
}
// A list of actions: { label, run, key?, on?, risk?, ic? }, null for a line between groups, words for the title of one.
export const actions = (items, close = closePop) => h('div', { class: 'u-acts' }, items.map((it) => (it === null ? h('hr') : typeof it === 'string' ? h('h4', {}, it) : it ? h('button', { type: 'button', class: it.risk ? 'risk' : '', disabled: !!it.disabled, title: it.title, 'aria-pressed': it.on === undefined ? null : String(!!it.on), onclick: () => { if (!it.stay) close(); it.run(); } },
  it.ic ? icon(it.ic, 15) : null, h('span', {}, it.label), it.note ? h('small', {}, it.note) : null, it.on !== undefined ? h('i', { class: `u-tick ${it.on ? 'on' : ''}` }) : null, it.key ? h('kbd', {}, nowKeys(it.key)) : null) : null)));

// The same as a menu where the pointer is. undefined entries are left out; name says what the menu is about.
export function menuAt(e, key, items, name = '') { closePop(); const x = e.clientX, y = e.clientY; return pop({ left: x, right: x, top: y, bottom: y }, key, () => [name ? h('h4', {}, name) : null, actions(items.filter((it) => it !== undefined))], { cls: 'menu' }); }

// ---- inside a tool
// One subject of a tool under its own small title.
export const part = (title, ...children) => { const own = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== ''); return own.length ? h('section', { class: 'u-part' }, title ? (title instanceof Node ? title : head(title)) : null, own) : null; };
// Rows that follow each other without a title of their own become one block, so that every tool reads as a few separate
// things. The main action, folded extras and a sentence before the first block stay outside. Changes and returns the box.
export function tidy(box) {
  let now = null;
  for (const el of [...box.children]) {
    const is = (c) => el.classList.contains(c), main = is('u-row') && !!el.querySelector('.is-main');
    if (main) el.classList.add('is-act');
    if (is('u-part') || is('u-more') || main || el.tagName === 'HR') { now = null; continue; }
    if (!now && (is('u-note') || is('u-row') || is('u-waits'))) continue;
    if (!now || is('u-head')) { now = h('section', { class: 'u-part' }); el.before(now); }
    now.append(el);
  }
  return box;
}
export const care = (...words) => h('p', { class: 'u-note is-care' }, words);
export const wrong = (...words) => h('p', { class: 'u-note is-wrong' }, words);
export const waits = (words = '') => h('span', { class: 'u-waits' }, h('i'), words);
// A button that says when it is at work.
export const doing = (label, busy, run, o = {}) => btn(busy ? (busy === true ? 'Working…' : busy) : label, run, { kind: 'line', ...o, disabled: !!busy || o.disabled });
// heads: words or [words, title]; rows: arrays of cells, or { cells, title, on, run }. The first column reads left, the rest are numbers.
export const table = (heads, rows, { label = '', cls = '' } = {}) => h('div', { class: `u-table ${cls}` }, h('table', { 'aria-label': label || null },
  heads ? h('thead', {}, h('tr', {}, heads.map((c) => (Array.isArray(c) ? h('th', { title: c[1], class: c[2] ? 'sorts' : '', onclick: c[2] }, c[0]) : h('th', {}, c))))) : null,
  h('tbody', {}, rows.filter(Boolean).map((r) => { const { cells, title, on, run, class: own = '', ...rest } = Array.isArray(r) ? { cells: r } : r;
    return h('tr', { title, class: `${on ? 'on' : ''} ${run ? 'runs-it' : ''} ${own || ''}`, onclick: run, tabindex: run ? '0' : null, onkeydown: run ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) run(e); } : null, ...rest }, cells.map((c) => (c?.tagName === 'TD' ? c : h('td', {}, c)))); }))));
// A finding: how it looks (good, care, idle), what it is about, what it says, and what to do about it.
export const finding = (state, name, says, ...right) => h('div', { class: `u-find is-${state}` }, h('i'), h('div', {}, h('b', {}, name), says ? h('span', {}, says) : null), right.filter(Boolean).length ? h('div', { class: 'u-row' }, right) : null);
