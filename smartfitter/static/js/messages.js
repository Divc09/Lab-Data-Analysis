// What the window says by itself: that something was done (one line at the top), a remark (a card that leaves again),
// and what went wrong (a card that stays until it is closed, with the details behind it).
import { h, icon } from './util.js';
// layout.js needs util.js first, so the setting is read from the page here

const motionOff = () => document.documentElement.dataset.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
let said = null, wait = 0, stack = null;
export const statusLine = () => (said ||= h('span', { class: 'status-msg', role: 'status' }));
const place = () => { if (!stack?.isConnected) document.body.append(stack = h('div', { class: 'm-stack' })); return stack; };

// Cards slide to their new places when one comes or goes.
function moving(change) {
  const box = place(), was = new Map([...box.children].map((c) => [c, c.offsetTop + box.offsetTop]));
  change(box);
  if (!motionOff()) for (const c of box.children) { const y = was.get(c), by = y === undefined ? 0 : y - c.offsetTop - box.offsetTop; if (by) c.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2,1.1,.35,1)' }); }
}
function leave(card) {
  clearTimeout(card.timer); if (!card.isConnected || card.leaving) return; card.leaving = true;
  const go = () => moving(() => card.remove());
  if (motionOff()) go(); else card.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(6px) scale(.97)' }], { duration: 150, fill: 'forwards' }).finished.then(go, go);
}
function stay(card, ms) { clearTimeout(card.timer); card.timer = setTimeout(() => (card.matches(':hover') ? stay(card, 900) : leave(card)), ms); }

// kind: 'ok' done, 'err' it did not work, '' a remark. The same words again only count up.
export function toast(msg, kind = '', ms = 3800) {
  const words = String(msg), over = document.querySelector('.w-veil');
  if (kind === 'ok' && said?.isConnected && !over && words.length <= 110 && !words.includes('\n')) {
    said.textContent = said.title = words; said.classList.remove('show'); void said.offsetWidth; said.classList.add('show');
    clearTimeout(wait); wait = setTimeout(() => { said.textContent = ''; said.classList.remove('show'); }, ms * 2);
    return;
  }
  const time = kind === 'err' ? Math.max(ms, 8000) : ms, same = [...place().children].find((c) => c.words === words && c.kind === kind && !c.leaving);
  if (same) { same.times += 1; same.querySelector('em').textContent = `×${same.times}`; stay(same, time); return; }
  const card = h('div', { class: `m-card ${kind ? `is-${kind}` : ''}`, role: kind === 'err' ? 'alert' : 'status', title: 'Click to close', onclick: () => leave(card) }, kind ? icon(kind === 'ok' ? 'check' : 'info', 16) : null, h('span', {}, words), h('em'));
  Object.assign(card, { words, kind, times: 1 });
  moving((box) => box.append(card)); stay(card, time);
  const calm = [...stack.children].filter((c) => c.kind !== undefined && c.kind !== 'err' && !c.leaving);
  while (calm.length > 3) leave(calm.shift());
}

// ---- what went wrong
const log = [];
export const errors = () => log.slice();
export function reportError({ title, message, trace = '', context = null, retry = null }) {
  const same = log.find((e) => e.title === title && e.message === message);
  if (same) Object.assign(same, { count: same.count + 1, at: new Date(), retry: retry || same.retry });
  else log.push({ id: `${Date.now()}-${log.length}`, at: new Date(), title, message, trace, context, retry, count: 1 });
  show(); return same || log[log.length - 1];
}
// The same thing worked after all: its message goes by itself.
export function errorSettled(title) { const had = log.length; for (let i = log.length - 1; i >= 0; i--) if (log[i].title === title) log.splice(i, 1); if (log.length !== had) show(); }
export function dismissError(id) { const i = log.findIndex((e) => e.id === id); if (i >= 0) log.splice(i, 1); show(); }
const report = (e) => [`SmartFitter error · ${e.at.toLocaleString()}`, `${e.title}: ${e.message}`, e.context ? `Context: ${JSON.stringify(e.context)}` : '', e.trace ? `Trace:\n${e.trace}` : ''].filter(Boolean).join('\n');
const button = (label, run, cls = '') => h('button', { type: 'button', class: `u-btn ${cls}`, onclick: run }, label);
function errorCard(e) {
  const open = () => card.classList.toggle('open'), card = h('div', { class: 'm-card is-wrong', role: 'alert', 'data-error': e.id }, icon('info', 16),
    h('div', { class: 'm-words' }, h('b', {}, e.title, h('em')), h('span', {}, e.message),
      h('div', { class: 'u-row' }, e.retry ? button('Try again', async () => { dismissError(e.id); try { await e.retry(); } catch { /* says so itself */ } }, 'is-line') : null, button('Details', open), button('Copy', () => import('./export.js').then((m) => m.copyText(report(e), 'Details copied')).catch(() => {}))),
      h('pre', {}, report(e))),
    h('button', { type: 'button', class: 'u-icon', title: 'Close', 'aria-label': 'Close this message', onclick: () => dismissError(e.id) }, icon('close', 14)));
  return card;
}
function show() {
  if (!log.length && !stack) return;
  moving((box) => {
    const had = new Map([...box.querySelectorAll('[data-error]')].map((c) => [c.dataset.error, c])), last = log.slice(-4), hidden = log.length - last.length;
    for (const [id, c] of had) if (!last.some((e) => e.id === id)) c.remove();
    last.forEach((e) => { let c = had.get(e.id); if (!c) box.prepend(c = errorCard(e)); c.querySelector('em').textContent = e.count > 1 ? `×${e.count}` : ''; });
    box.querySelector('.m-more')?.remove(); if (hidden) box.append(h('small', { class: 'm-more' }, `and ${hidden} earlier`));
  });
}
