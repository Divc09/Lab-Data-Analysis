// The first start: a welcome, and a walk through the app on simulated practice runs. What was open before is put aside and
// comes back when the walk ends. What each stop says is in tourstops.js.
import { S, emit, swapHistory } from './state.js';
import { h, mount, icon, toast } from './util.js';
import { btn, iconBtn, pick } from './ui.js';
import { setUi, motionOff } from './layout.js';
import { THEMES, setTheme, setMode, themeNow, themeOf } from './themes.js';
import { skin } from './customize.js';
import { openFolder, chooseFolder } from './library.js';
import { CHAPTERS, STOPS, practiceFolder } from './tourstops.js';
import { ST as SEARCH } from './searchset.js';
import { D } from './dayset.js';

let layer = null, at = 0, busy = false, kept = null, frame = 0, ticked = false, side = '';
export const touring = () => !!kept;
// The practice runs without the walk.
export async function openPractice() { try { await openFolder(await practiceFolder(), { remember: false }); S.view = 'analyze'; S.libCollapsed = false; emit(); } catch { /* the failed call has said why */ } }

// ---- your own work, put aside
const SETTINGS = ['showLib', 'showTools', 'showDock', 'panelOpen', 'pops', 'panel'];
const PLACES = ['folder', 'listing', 'filter', 'chip', 'type', 'extra', 'watching', 'sort', 'seriesOpen', 'peeks'];
const copyOf = (o, keys = Object.keys(o)) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const putBack = (o, was) => { for (const k of Object.keys(o)) if (!(k in was)) delete o[k]; Object.assign(o, was); };
function putAside() {
  const box = document.querySelector('.runs-list');
  kept = { files: S.files, results: S.results, overlays: S.overlays, primary: S.primary, view: S.view, libCollapsed: S.libCollapsed, compare: S.compare, figure: S.figure, batch: S.batch, stack: copyOf(S.stack), day: copyOf(D), search: copyOf(SEARCH),
    library: copyOf(S.library, PLACES), ui: structuredClone(copyOf(S.ui, SETTINGS)), history: swapHistory(), scroll: box?.scrollTop || 0 };
  Object.assign(S, { files: {}, results: {}, overlays: [], primary: null, compare: { set: [], norm: 'max', layout: 'overlaid', param: '', against: 'time', results: {}, trendSel: null }, figure: { ...S.figure, panels: [], sel: null }, batch: { ...S.batch, rows: [] } });
  Object.assign(S.library, { filter: '', chip: 'all', type: 'all', extra: [], peeks: {}, watching: false, sort: 'date' }); Object.assign(S.stack, { sel: [], stack: null, traj: null, drift: null }); S.editor.open = false;
}
function bringBack() {
  if (!kept) return;
  const k = kept; kept = null;
  Object.assign(S, { files: k.files, results: k.results, overlays: k.overlays, primary: k.primary, view: k.view, libCollapsed: k.libCollapsed, compare: k.compare, figure: k.figure, batch: k.batch });
  putBack(S.stack, k.stack); putBack(D, k.day); putBack(SEARCH, k.search); putBack(S.library, { ...S.library, ...k.library }); S.editor.open = false; swapHistory(k.history); setUi(k.ui);
}
// The practice runs are read like any others, so what was read of them goes too: a map of theirs must never stand for a real place.
// Somebody who has nothing open yet may go on with the practice runs.
const keepPractice = () => { if (!kept) return; const { ui } = kept; swapHistory(); kept = null; setUi(ui); };

// ---- the welcome
// A decay that is measured point by point, and the curve that is then laid through it.
const hero = () => {
  const x = (i) => 14 + i * 9.4, y = (t) => 74 - 46 * Math.cos(t / 23) * Math.exp(-t / 190), wob = [3, -4, 1, 5, -3, -1, 4, -5, 2, 0, -3, 4, -2, 3, -4, 2, 5, -2, 1, -4, 3, -1, 4, -3, 0, 2, -4, 3, -2, 1, 4, -3, 2, -1, 3, -4, 1, 2, -3, 0];
  const line = Array.from({ length: 188 }, (_, i) => `${i ? 'L' : 'M'}${(14 + i * 2).toFixed(1)} ${y(i * 2).toFixed(1)}`).join('');
  return h('div', { class: 'wel-art', 'aria-hidden': 'true', html: `<svg viewBox="0 0 400 140" preserveAspectRatio="none"><g class="g">${[28, 74, 120].map((q) => `<path d="M0 ${q}H400"/>`).join('')}</g></svg><svg viewBox="0 0 400 140">${wob.map((w, i) => `<circle cx="${x(i).toFixed(1)}" cy="${(y(i * 9.4) + w).toFixed(1)}" r="2.7" style="animation-delay:${(200 + i * 34)}ms"/>`).join('')}<path class="c" pathLength="1" d="${line}"/></svg>` });
};
const SHOWN = ['mist', 'porcelain', 'dusk', 'nebula', 'solar', 'blueprint', 'phosphor', 'ember'];
export function openWelcome() {
  if (layer) return;
  const box = h('section', { class: 'wel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Welcome to SmartFitter', tabindex: '-1' }), art = hero();
  const later = (state) => { setUi({ tour: state }, { redraw: false }); leave(); };
  const draw = () => mount(box, art, h('div', { class: 'wel-in' }, h('h1', {}, 'Welcome to SmartFitter'), h('p', {}, 'Open a run, fit it, compare it, put it on a page. A short tour shows every part on practice runs, so nothing of yours is touched.'),
    h('div', { class: 'wel-looks' }, h('div', {}, SHOWN.map(themeOf).map((t) => h('button', { type: 'button', class: t.id === themeNow().id ? 'on' : '', title: `${t.name}: ${t.says}`, 'aria-pressed': String(t.id === themeNow().id), onclick: (e) => { setTheme(t.id, e); setTimeout(draw, 30); } }, skin(t), h('span', {}, t.name)))),
      h('div', { class: 'wel-mode' }, pick([['light', 'Light'], ['dark', 'Dark'], ['auto', 'As Windows']], S.settings.theme || 'dark', (v) => { setMode(v); setTimeout(draw, 30); }), h('small', {}, `${THEMES.length} themes, and your own, are under Customize`))),
    h('footer', {}, btn('Show me around', () => { leave(); startTour(); }, { kind: 'main' }), btn('Open my own runs', async () => { later('later'); if (await chooseFolder()) { S.view = 'analyze'; S.libCollapsed = false; emit(); } }, { kind: 'line' }), h('span', { class: 'u-gap' }), btn('Skip', () => { later('later'); toast('The tour is in the menu at the top right whenever you want it.'); }))));
  draw();
  layer = h('div', { class: 'tour is-welcome' }, box); document.body.append(layer);
  const keys = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); later('later'); } else if (!box.contains(document.activeElement)) box.focus(); };
  addEventListener('keydown', keys, true); layer.done = () => removeEventListener('keydown', keys, true);
  box.focus({ preventScroll: true });
}
function leave() {
  if (!layer) return;
  const el = layer; layer = null; el.done?.(); cancelAnimationFrame(frame); el.style.pointerEvents = 'none';
  if (motionOff()) el.remove(); else el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' }).onfinish = () => el.remove();
}

// ---- the walk
export async function startTour(chapter = '') {
  if (touring()) { if (chapter) goTo(STOPS.findIndex((s) => s.of === chapter)); return; }
  leave(); let folder;
  try { folder = await practiceFolder(); } catch { return; } // the failed call has said why
  putAside(); setUi({ showLib: true, showTools: true, showDock: true, panelOpen: true, panel: 'tools', pops: {} }, { redraw: false });
  try { await openFolder(folder, { remember: false }); } catch { bringBack(); return; }
  const hole = h('i', { class: 'tour-hole' }), dim = h('div', { class: 'tour-dim' }), card = h('section', { class: 'tour-card', role: 'dialog', 'aria-label': 'Tour', tabindex: '-1' });
  layer = h('div', { class: 'tour' }, dim, hole, card); document.body.append(layer);
  addEventListener('keydown', keys, true); layer.done = () => removeEventListener('keydown', keys, true);
  side = ''; await goTo(Math.max(0, STOPS.findIndex((s) => s.of === chapter))); watch();
}
function keys(e) {
  if (e.key === 'Escape' && !document.querySelector('.u-pop')) { e.preventDefault(); e.stopPropagation(); endTour(); return; }
  if (e.ctrlKey || e.altKey || e.metaKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  const to = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (to) { e.preventDefault(); e.stopPropagation(); goTo(at + to); }
}
async function goTo(i) {
  if (busy || !layer || i < 0) return;
  if (i >= STOPS.length) { finish(); return; }
  busy = true; layer.classList.add('waits');
  const old = STOPS[at], stop = STOPS[i];
  try { await old?.leave?.(); await stop.go?.(); } catch (e) { toast(e.message, 'err'); }
  busy = false; if (!layer) return;
  at = i; ticked = false; side = ''; layer.classList.remove('waits', 'is-end'); drawCard();
}
const words = (text) => text.split(/(\[[^\]]+\])/).map((s) => (s[0] === '[' ? s.slice(1, -1).split(' ').map((k) => h('kbd', {}, k)) : s));
function drawCard() {
  const stop = STOPS[at], card = layer.querySelector('.tour-card'), n = CHAPTERS.findIndex(([k]) => k === stop.of), mine = STOPS.filter((s) => s.of === stop.of), k = mine.indexOf(stop);
  mount(card, h('nav', { 'aria-label': 'Parts of the tour' }, CHAPTERS.map(([id, name], i) => h('button', { type: 'button', title: name, 'aria-label': name, 'aria-current': i === n ? 'step' : null, onclick: () => goTo(STOPS.findIndex((s) => s.of === id)) }, h('i', { style: `--full:${i < n ? 1 : i > n ? 0 : (k + 1) / mine.length}` })))),
    h('header', {}, h('small', {}, CHAPTERS[n][1]), iconBtn('close', 'End the tour (Esc)', () => endTour())),
    h('div', { class: 'tour-say' }, h('h2', {}, stop.title), stop.text.split('\n').map((p) => h('p', {}, words(p))),
      stop.attempt ? h('div', { class: `tour-try ${ticked ? 'is-done' : ''}` }, h('i', {}, icon(ticked ? 'check' : 'pointer', 13)), h('span', {}, words(ticked ? stop.well || 'That is it.' : stop.attempt[0])), ticked || !stop.attempt[1] ? null : btn('Do it for me', async (e) => { e.currentTarget.disabled = true; try { await stop.attempt[1](); } catch (x) { toast(x.message, 'err'); } })) : null),
    h('footer', {}, h('small', {}, `${at + 1} of ${STOPS.length}`), h('span', { class: 'u-gap' }), at ? btn('Back', () => goTo(at - 1)) : null, btn(at === STOPS.length - 1 ? 'Finish' : 'Next', () => goTo(at + 1), { kind: 'main', title: 'Next (→)' })));
  if (!motionOff()) card.querySelector('.tour-say').animate([{ opacity: 0, transform: 'translateY(7px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
}
// The light follows the part it stands on, also while that moves or is drawn again.
const boxOf = (what) => {
  const all = [what].flat().flatMap((q) => (typeof q === 'function' ? [q()] : [document.querySelector(q)])).filter((e) => e?.offsetParent !== undefined && e.getClientRects().length).map((e) => e.getBoundingClientRect());
  if (!all.length) return null;
  const l = Math.max(4, Math.min(...all.map((r) => r.left)) - 5), t = Math.max(4, Math.min(...all.map((r) => r.top)) - 5);
  return { l, t, w: Math.min(innerWidth - 4, Math.max(...all.map((r) => r.right)) + 5) - l, h: Math.min(innerHeight - 4, Math.max(...all.map((r) => r.bottom)) + 5) - t };
};
let last = '';
function watch() {
  if (!layer || !touring()) return;
  frame = requestAnimationFrame(watch);
  if (layer.classList.contains('is-end')) return;
  const stop = STOPS[at], b = stop.at && boxOf(stop.at), hole = layer.querySelector('.tour-hole'), dim = layer.querySelector('.tour-dim'), card = layer.querySelector('.tour-card'), key = JSON.stringify([b, at, card.offsetHeight, innerWidth, innerHeight]);
  if (stop.attempt?.[2] && !ticked && !busy && stop.attempt[2]()) { ticked = true; drawCard(); }
  if (key === last) return;
  last = key; hole.classList.toggle('none', !b);
  if (b) Object.assign(hole.style, { left: `${b.l}px`, top: `${b.t}px`, width: `${b.w}px`, height: `${b.h}px` });
  dim.style.clipPath = b ? `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0ZM${b.l} ${b.t}V${b.t + b.h}H${b.l + b.w}V${b.t}Z")` : '';
  place(card, b);
}
// Beside the light where there is most room; inside its lower corner when it fills the window.
function place(card, b) {
  const w = card.offsetWidth, t = card.offsetHeight, m = 14, clamp = (v, hi) => Math.max(m, Math.min(v, hi - m));
  let x = (innerWidth - w) / 2, y = (innerHeight - t) / 2;
  if (b) {
    const free = { right: innerWidth - b.l - b.w - w - 2 * m, left: b.l - w - 2 * m, below: innerHeight - b.t - b.h - t - 2 * m, above: b.t - t - 2 * m };
    if (!side || free[side] < 0) side = Object.entries(free).filter(([, v]) => v >= 0).sort((p, q) => q[1] - p[1])[0]?.[0] || 'inside';
    const midX = clamp(b.l + b.w / 2 - w / 2, innerWidth - w), midY = clamp(b.t + Math.min(b.h / 2, 260) - t / 2, innerHeight - t);
    [x, y] = { right: [b.l + b.w + m, midY], left: [b.l - w - m, midY], below: [midX, b.t + b.h + m], above: [midX, b.t - t - m], inside: [b.l + b.w - w - m, clamp(b.t + b.h - t - m, innerHeight - t)] }[side];
  }
  card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`; requestAnimationFrame(() => card.classList.add('stands'));
}
async function endTour() {
  if (!touring()) return;
  const done = at > STOPS.length - 3; await STOPS[at]?.leave?.(); leave(); bringBack(); setUi({ tour: done || S.ui.tour === 'done' ? 'done' : 'later' });
  if (!done) toast('The tour is in the menu at the top right whenever you want it.');
}
async function finish() {
  await STOPS[at]?.leave?.(); setUi({ tour: 'done' }, { redraw: false });
  const card = layer.querySelector('.tour-card'), empty = !Object.keys(kept.files).length, away = async (then) => { leave(); bringBack(); await then?.(); };
  layer.classList.add('is-end'); layer.querySelector('.tour-hole').classList.add('none'); layer.querySelector('.tour-dim').style.clipPath = ''; last = '';
  mount(card, h('div', { class: 'tour-say' }, h('h2', {}, 'That is the app'), h('p', {}, words('Nothing you do here changes a data file. [Ctrl Z] takes a step back, [Ctrl K] finds everything, and [?] lists the shortcuts.'))),
    h('div', { class: 'tour-next' }, btn('Open my own runs', () => away(async () => { if (await chooseFolder()) { S.view = 'analyze'; S.libCollapsed = false; emit(); } }), { kind: 'main' }), empty ? btn('Stay with the practice runs', () => { leave(); keepPractice(); }, { kind: 'line' }) : btn('Back to my work', () => away(), { kind: 'line' }), btn('Customize the window', () => away(() => import('./customize.js').then((m) => m.openCustomize('theme'))), { kind: 'line' })),
    h('footer', {}, btn('Back', () => { layer.classList.remove('is-end'); goTo(at); }), h('span', { class: 'u-gap' }), btn('Close', () => away())));
  place(card, null); card.querySelector('.is-main')?.focus();
}
