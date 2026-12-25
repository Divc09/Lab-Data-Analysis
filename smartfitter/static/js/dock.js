// The strip of live pictures beside the plot, and the parts that were lifted out of their panels.
import { S, active } from './state.js';
import { h, mount, icon } from './util.js';
import { setUi, motionOff } from './layout.js';
import { VIEWS, viewHost, viewsFor, shownViews, refreshViews } from './views.js';
import { toolOf, nameOfTool } from './toolset.js';
import { kindOf } from './fitting.js';
import { liftOut, toolBody } from './side.js';

const nameOf = (key, kind) => (key[0] === 'v' ? VIEWS[key.slice(2)]?.name : nameOfTool(kind, key.slice(2)));
const fits = (key, kind) => (key[0] === 'v' ? VIEWS[key.slice(2)]?.kinds.includes(kind) : !!toolOf(kind, key.slice(2)));
const setViews = (kind, list) => setUi({ views: { ...S.ui.views, [kind]: list } });

export function renderDock(el) {
  const f = active(), u = S.ui;
  if (!f || S.view !== 'analyze') { el.replaceChildren(); return; }
  const kind = kindOf(f), list = shownViews(kind, u).filter((id) => !u.pops[`v:${id}`] && (VIEWS[id].can?.(f) ?? true));
  // Pictures that stay keep their place on the page; new ones grow in and the ones that go give their room back.
  const row = el.querySelector('.dock-row') || h('div', { class: 'dock-row' }), had = new Map([...row.querySelectorAll('.tile:not(.going)')].map((t) => [t.dataset.view, t])), quiet = motionOff() || row.dataset.kind !== kind || !had.size;
  row.dataset.kind = kind; row.querySelectorAll('.dock-edge, .note').forEach((e) => e.remove());
  for (const [id, t] of had) if (!list.includes(id)) { if (quiet) t.remove(); else { t.classList.add('going'); t.style.flexGrow = 0; setTimeout(() => t.remove(), 330); } }
  let last = null;
  list.forEach((id, i) => {
    const old = had.get(id), t = tile(id, kind); if (old) { old.querySelector('header').replaceWith(t.querySelector('header')); const host = viewHost(id); if (host.parentElement !== old.querySelector('.tile-body')) old.querySelector('.tile-body').replaceChildren(host); }
    const now = old || t, grow = t.style.flexGrow;
    if (i) { const edge = h('i', { class: 'dock-edge', title: 'Drag to share the room differently', onpointerdown: shareRoom }); last.after(edge); last = edge; }
    if (last ? last.nextSibling !== now : row.firstChild !== now) last ? last.after(now) : row.prepend(now);
    if (!old && !quiet) { now.style.flexGrow = 0; now.offsetWidth; requestAnimationFrame(() => { now.style.flexGrow = grow; }); } else now.style.flexGrow = grow;
    last = now;
  });
  if (!list.length) row.append(h('div', { class: 'note', style: 'padding:14px' }, 'No pictures shown. Add one with the button on the right.'));
  mount(el, row,
  h('button', { class: 'ibtn sm dock-add', title: 'Choose the pictures shown here', 'aria-label': 'Choose the pictures', onclick: (e) => pickViews(e, kind, f) }, icon('plus', 14)));
}
function tile(id, kind) {
  const v = VIEWS[id];
  return h('section', { class: 'tile', 'data-view': id, 'data-box': `v:${id}`, style: `flex:${S.ui.share[id] || v.weight || 1} 1 0` },
    h('header', { 'data-lift': `v:${id}`, title: `${v.hint}\nDrag out to make it a popup` }, h('b', { class: 'ellip' }, v.name), h('button', { class: 'ibtn sm', title: 'Hide this picture', 'aria-label': `Hide ${v.name}`, onclick: () => setViews(kind, shownViews(kind, S.ui).filter((x) => x !== id)) }, icon('close', 11))),
    h('div', { class: 'tile-body' }, viewHost(id)));
}
export function shareRoom(e) {
  const side = (el, to) => { while (el && !el.matches('.tile:not(.going)')) el = el[to]; return el; }, a = side(e.currentTarget, 'previousElementSibling'), b = side(e.currentTarget, 'nextElementSibling'); if (!a || !b) return;
  const x0 = e.clientX, wa = a.offsetWidth, wb = b.offsetWidth, total = +a.style.flexGrow + +b.style.flexGrow;
  follow(e, (q) => { const w = Math.max(110, Math.min(wa + wb - 110, wa + q.clientX - x0)); a.style.flexGrow = w / (wa + wb) * total; b.style.flexGrow = (1 - w / (wa + wb)) * total; },
    () => setUi({ share: { ...S.ui.share, [a.dataset.view]: +a.style.flexGrow, [b.dataset.view]: +b.style.flexGrow } }, { redraw: false }));
}
function pickViews(e, kind, f) {
  document.querySelectorAll('.popover').forEach((p) => p.remove());
  const b = e.currentTarget.getBoundingClientRect(), pop = h('div', { class: 'popover view-pick', role: 'dialog', 'aria-label': 'Pictures' });
  const draw = () => mount(pop, viewsFor(kind).map((id) => { const on = shownViews(kind, S.ui).includes(id), can = VIEWS[id].can?.(f) ?? true; return h('button', { class: on ? 'on' : '', 'aria-pressed': String(on), title: can ? '' : 'Nothing to show for this file', onclick: () => { const now = shownViews(kind, S.ui); setViews(kind, on ? now.filter((x) => x !== id) : viewsFor(kind).filter((x) => x === id || now.includes(x))); draw(); } },
    h('i', { class: 'tick' }), h('span', {}, h('b', {}, VIEWS[id].name), h('small', {}, VIEWS[id].hint))); }));
  draw(); document.body.append(pop);
  const r = pop.getBoundingClientRect(); pop.style.left = `${Math.max(8, Math.min(innerWidth - r.width - 8, b.right - r.width))}px`; pop.style.top = `${b.top - r.height - 6 > 8 ? b.top - r.height - 6 : b.bottom + 6}px`;
  setTimeout(() => document.addEventListener('pointerdown', function off(q) { if (!pop.contains(q.target)) { pop.remove(); document.removeEventListener('pointerdown', off); } }), 0);
}

// ---- popups
let layer = null;
export const popLayer = () => (layer ||= h('div', { class: 'pops' }));
const setPop = (key, patch, redraw = true) => { const pops = { ...S.ui.pops }; if (patch) pops[key] = { ...pops[key], ...patch }; else delete pops[key]; setUi({ pops }, { redraw }); };
export function renderPops() {
  const f = active(), kind = f && kindOf(f), box = popLayer(), show = f && S.view === 'analyze' ? Object.entries(S.ui.pops).filter(([k, p]) => p && !p.min && fits(k, kind)) : [];
  const had = new Map([...box.children].map((el) => [el.dataset.pop, el]));
  for (const [key, el] of had) if (!show.some(([k]) => k === key)) el.remove();
  for (const [key, p] of show) {
    const old = had.get(key), scroll = old?.querySelector('.pop-body')?.scrollTop || 0, focus = old?.contains(document.activeElement) ? [...old.querySelectorAll('input,select,textarea,button')].indexOf(document.activeElement) : -1;
    const x = Math.max(-40, Math.min(innerWidth - 90, p.x)), y = Math.max(4, Math.min(innerHeight - 50, p.y)), view = key[0] === 'v';
    const el = old || h('section', { class: `popup ${view ? 'view' : ''}`, 'data-pop': key, 'data-box': key });
    el.style.cssText = `left:${x}px;top:${y}px;width:${p.w}px;${p.h ? `height:${p.h}px` : ''}`;
    mount(el, h('header', { 'data-lift': key }, h('b', { class: 'ellip' }, nameOf(key, kind)), h('button', { class: 'ibtn sm', title: 'Shrink to a button', 'aria-label': 'Shrink to a button', onclick: () => shrink(el, key) }, h('i', { class: 'dash' })),
      h('button', { class: 'ibtn sm', title: 'Put back in its panel', 'aria-label': 'Put back in its panel', onclick: () => putBack(key, kind) }, icon('close', 13))),
    h('div', { class: view ? 'tile-body' : 'pop-body' }, view ? viewHost(key.slice(2)) : toolBody(f, key.slice(2))),
    h('i', { class: 'corner', title: 'Drag to resize', onpointerdown: (e) => { const w = el.offsetWidth, H = el.offsetHeight; follow(e, (q) => { el.style.width = `${Math.max(220, w + q.clientX - e.clientX)}px`; el.style.height = `${Math.max(130, H + q.clientY - e.clientY)}px`; }, () => setPop(key, { w: el.offsetWidth, h: el.offsetHeight }, false)); } }));
    if (!old) { box.append(el); if (!motionOff()) { el.animate([{ transform: 'scale(.93) translateY(8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.2,1.25,.4,1)' }); } }
    const body = el.querySelector('.pop-body'); if (body) body.scrollTop = scroll;
    if (focus >= 0) el.querySelectorAll('input,select,textarea,button')[focus]?.focus({ preventScroll: true });
  }
}
// Flies to its button in the row under the plot.
function shrink(el, key) {
  const a = el.getBoundingClientRect(); setPop(key, { min: true }); if (motionOff()) return;
  const ghost = el.cloneNode(false); ghost.removeAttribute('data-pop'); ghost.classList.add('ghost'); document.body.append(ghost);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const b = document.querySelector(`.shelf [data-box="${CSS.escape(key)}"]`)?.getBoundingClientRect(); if (!b) { ghost.remove(); return; }
    ghost.animate([{ transform: 'none', opacity: .9 }, { transform: `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${b.width / a.width}, ${b.height / a.height})`, opacity: .15 }], { duration: 340, easing: 'cubic-bezier(.3,.7,.2,1)' }).finished.finally(() => ghost.remove());
  }));
}
function putBack(key, kind) { if (key[0] === 'v' && !shownViews(kind, S.ui).includes(key.slice(2))) S.ui.views = { ...S.ui.views, [kind]: [...shownViews(kind, S.ui), key.slice(2)] }; setPop(key, null); }
// Popups that were shrunk wait as buttons at the end of the row under the plot.
export function shelf() {
  const f = active(), kind = f && kindOf(f), list = f ? Object.entries(S.ui.pops).filter(([k, p]) => p?.min && fits(k, kind)) : [];
  return list.length ? h('div', { class: 'shelf' }, list.map(([k]) => h('button', { class: 'chip on', 'data-box': k, title: 'Show again', onclick: () => setPop(k, { min: false }) }, nameOf(k, kind)))) : null;
}

// ---- pointer: follow one until it is let go; lift a header out of its panel
export function follow(e, move, done) {
  e.preventDefault(); e.stopPropagation(); document.body.classList.add('dragging');
  const up = (q) => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); document.body.classList.remove('dragging'); done?.(q); };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}
const inside = (el, q) => { const r = el?.getBoundingClientRect(); return !!r?.width && q.clientX > r.left && q.clientX < r.right && q.clientY > r.top && q.clientY < r.bottom; };
if (typeof document !== 'undefined') document.addEventListener('pointerdown', (e) => {
  const head = e.target.closest?.('[data-lift]'); if (!head || e.button || e.target.closest('button,input,select')) return;
  const key = head.dataset.lift, from = (head.closest('[data-box]') || head.parentElement).getBoundingClientRect(), dx = Math.min(e.clientX - from.left, 150), dy = Math.min(e.clientY - from.top, 20), home = () => document.querySelector(key[0] === 'v' ? '.dock' : '.inspector');
  let el = popLayer().querySelector(`[data-pop="${CSS.escape(key)}"]`), moved = false;
  const move = (q) => {
    if (!moved) {
      if (Math.hypot(q.clientX - e.clientX, q.clientY - e.clientY) < 7) return;
      moved = true; head.dataset.dragged = '1'; document.body.classList.add('dragging');
      if (!el) { liftOut(key, { x: q.clientX - dx, y: q.clientY - dy }); if (key[0] === 'v') Object.assign(S.ui.pops[key], { w: Math.max(320, Math.min(460, from.width)), h: 240 }); renderPops(); el = popLayer().querySelector(`[data-pop="${CSS.escape(key)}"]`); if (el && !motionOff()) el.animate([{ transform: 'scale(.94)', opacity: .5 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,1.3,.4,1)' }); }
      el?.classList.add('held');
    }
    if (el) { el.style.left = `${q.clientX - dx}px`; el.style.top = `${Math.max(4, q.clientY - dy)}px`; }
    home()?.classList.toggle('take-back', inside(home(), q));
  };
  const up = (q) => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.classList.remove('dragging');
    setTimeout(() => { delete head.dataset.dragged; }, 0);
    if (!moved) return;
    el?.classList.remove('held'); const back = inside(home(), q); home()?.classList.remove('take-back');
    if (back) putBack(key, kindOf(active())); else setPop(key, { x: q.clientX - dx, y: Math.max(4, q.clientY - dy) });
  };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
});
export { refreshViews };
