// The frame every page shares with Analyze: a large card in the middle, a strip of pictures below it, and on the right
// the column of icons with the one that is open. A page only says what stands in them.
import { S, emit } from './state.js';
import { h, icon, mount, fitToCard } from './util.js';
import { pick, note, tidy } from './ui.js';
import { setUi, motionOff, panelOpen, room } from './layout.js';
import { fillBelow } from './also.js';
import { held, giveBack } from './side.js';
import { shareRoom } from './dock.js';
import { dressed } from './screenlook.js';
import { placePanels, fitColorbars } from './plot2d.js';
import { keepTitles } from './axisnames.js';
import { snapshot, glide, stopGlide } from './morph.js';

const chosen = {}, scrolled = {};
let shown = '';
export const toolShown = (page, tools) => (tools.some(([id]) => id === chosen[page]) ? chosen[page] : tools[0]?.[0]);
export function showTool(page, id) { chosen[page] = id; S.editor.open = false; setUi({ showTools: true, panelOpen: true }); }

// tools: [[id, name, icon, build(), { hint, badge, quiet, right }]]; above: a card over the open tool, like the result in Analyze
export function pageSide(box, page, tools, { above = null } = {}) {
  tools = tools.filter(Boolean);
  const u = S.ui, id = toolShown(page, tools), key = `${page}:${u.panel === 'stack' ? 'all' : id}`, same = shown === key, was = held(box), old = box.querySelector('.t-scroll');
  if (old && shown) { scrolled[shown] = old.scrollTop; for (const el of box.querySelectorAll('.is-also .t-scroll')) scrolled[`also:${el.dataset.of}`] = el.scrollTop; }
  box.className = `inspector side is-${u.panel}`;
  const [, name, , build, o = {}] = tools.find(([t]) => t === id) || [], body = (make) => tidy(h('div', { class: 't-body' }, make?.()));
  const title = (words, extra, ic) => h('header', { class: 'stands' }, ic ? h('span', { class: 't-ic' }, icon(ic, 16)) : null, h('h2', {}, words), h('span', { class: 'u-gap' }), extra);
  if (u.panel === 'tools') {
    const open = panelOpen(), col = h('div', { class: 't-column', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': 'Tools' }, tools.map(([t, label, ic, , q = {}]) => h('button', { type: 'button', role: 'tab', class: t === id && open ? 'on' : '', 'aria-selected': String(t === id && open), 'aria-label': label, 'data-tool-of': t, title: u.names ? q.hint : `${label}\n${q.hint || ''}`,
      onclick: () => { if (t === id && open) { setUi({ panelOpen: false }); return; } chosen[page] = t; setUi({ panelOpen: true }); } }, icon(ic, 19), h('span', {}, label), q.badge ? h('em', { class: q.quiet ? 'quiet' : '' }, q.badge) : null)));
    mount(box, col, open ? h('div', { class: 't-side' }, above, h('section', { class: 't-card', 'aria-label': name }, title(name, o.right), h('div', { class: 't-scroll' }, body(build)))) : null);
  } else if (u.panel === 'tabs') {
    mount(box, h('section', { class: 't-card tall' }, above, h('div', { class: 't-groups' }, pick(tools.map(([t, label]) => [t, label]), id, (t) => { chosen[page] = t; emit(); }, { cls: 'wide', label: 'Tools' })), h('div', { class: 't-scroll' }, h('section', { class: 't-plain' }, title(name, o.right), body(build)))));
  } else mount(box, h('section', { class: 't-card tall' }, above, h('div', { class: 't-scroll' }, tools.map(([, label, ic, make, q = {}]) => h('section', { class: 't-plain' }, title(label, q.right, ic), body(make))))));
  if (u.panel === 'tools' && u.also && !room.tight && panelOpen()) { // the tools after it, for as long as there is room
    const i = tools.findIndex(([t]) => t === id), there = fillBelow(box.querySelector('.t-side'), [...tools.slice(i + 1), ...tools.slice(0, i)].map(([t]) => t), (t) => { const [, label, , make, q = {}] = tools.find(([x]) => x === t); return h('section', { class: 't-card is-also', 'aria-label': label }, title(label, q.right), h('div', { class: 't-scroll', 'data-of': `${page}:${t}` }, body(make))); });
    for (const el of box.querySelectorAll('.is-also .t-scroll')) el.scrollTop = scrolled[`also:${el.dataset.of}`] || 0;
    for (const t of there) box.querySelector('.t-column').children[tools.findIndex(([x]) => x === t)]?.classList.add('also');
  }
  const now = box.querySelector('.t-scroll'); if (now) now.scrollTop = scrolled[key] || 0;
  if (same) giveBack(box, was); else if (now && !motionOff() && shown) now.querySelector('.t-body')?.classList.add('comes');
  shown = key;
}

// parts: [[id, title, element, { weight, right }]] - pictures side by side, their shares of the width changed by dragging between them
export function pageDock(box, page, parts) {
  parts = parts.filter(Boolean);
  mount(box, h('div', { class: 'dock-row' }, parts.map(([id, title, el, o = {}], i) => { const key = `${page}:${id}`;
    return [i ? h('i', { class: 'dock-edge', title: 'Drag to share the room differently', onpointerdown: shareRoom }) : null,
      h('section', { class: 'tile p-tile', 'data-view': key, style: `flex:${S.ui.share[key] || o.weight || 1} 1 0` }, h('header', {}, typeof title === 'string' ? h('b', { class: 'ellip' }, title) : title, h('span', { class: 'u-gap' }), o.right), h('div', { class: 'tile-body' }, el))]; })));
}

// The card in the middle: name and a line about it, what is chosen on the right, the picture, and a row below.
export const sheet = ({ title, about, right = null, body, bar = null, drop = null, cls = '' }) => h('section', { class: `sheet p-sheet plots ${cls}`, 'data-drop': drop },
  h('header', { class: 'pc-head' }, h('div', { class: 'pc-name' }, h('h1', {}, title), about ? h('p', {}, about) : null), right ? h('div', { class: 'p-right' }, right) : null), body, bar ? h('div', { class: 'pc-bar p-bar' }, bar) : null);
// Nothing here yet: what this page is for in a sentence, and the way in.
export const nothing = (title, words, ...rest) => h('div', { class: 'p-none' }, h('h1', {}, title), words ? note(words) : null, rest);

// Cards with pictures are as large as the room allows without scrolling: a day with three runs shows three large ones.
const SIZES = [330, 290, 250, 215, 185, 158];
const watched = new WeakSet();
export function largeCards(room) {
  const fit = () => {
    const n = room.querySelectorAll('.d-card').length; if (!n || room.clientHeight < 40) return;
    for (const w of n > 60 ? [158] : SIZES) { room.style.setProperty('--card-w', `${w}px`); room.style.setProperty('--card-pic', `${Math.round(w * .54)}px`); if (room.scrollHeight <= room.clientHeight + 1) break; }
  };
  fit();
  if (!watched.has(room)) { watched.add(room); new ResizeObserver(fit).observe(room); }
}

// ---- a plot that belongs to a page: made once, drawn again with every change, dressed for the window
export const plotHost = () => fitToCard(h('div', { class: 'plot' }));
// fig is what gets saved or copied (kept in el.figure); move: points run to their new places
export function drawPlot(el, fig, { move = false, ...how } = {}) {
  const { view = '', edits = null, zoom = true, rename = null, drawn = null, ...room } = how;
  el.figure = fig; el.again = () => drawPlot(el, fig, how);
  const from = move && el.data ? snapshot(el) : null, d = dressed(fig, room); d.layout.uirevision = view;
  if (el.clientWidth > 40 && el.clientHeight > 40) Object.assign(d.layout, { width: el.clientWidth, height: el.clientHeight });
  // On a low plot the name of a colour scale stands beside it instead of taking its height, and it shows fewer numbers.
  if (el.clientHeight > 40 && el.clientHeight < 200) for (const o of [...Object.entries(d.layout).filter(([k]) => /^coloraxis/.test(k)).map(([, v]) => v), ...d.data]) if (o?.colorbar?.title?.text) o.colorbar = { ...o.colorbar, nticks: 4, title: { ...o.colorbar.title, text: o.colorbar.title.text.replace(/<br>/g, ' '), side: 'right' } };
  if (rename) for (const a of d.layout.annotations) if (rename.has(a.name)) a.text = rename.get(a.name); // small plots carry the name of their run
  const maps = !!d.layout.meta?.panelRoom; if (maps) placePanels(d, el.clientWidth, el.clientHeight); // maps side by side need room for their colour scales
  Plotly.react(el, d.data, d.layout, { responsive: false, displayModeBar: false, scrollZoom: zoom, doubleClick: 'reset', ...(edits ? { edits } : {}) }).then(() => { if (maps) fitColorbars(el); keepTitles(el); drawn?.(); });
  if (move) from ? glide(el, from) : stopGlide(el);
}
// Holds back every curve but those of one run; null brings all of them back.
export function pointOut(el, run) {
  for (const g of el.querySelectorAll('.scatterlayer .trace')) { const t = el._fullData?.[g.__data__?.[0]?.trace?.index]; g.style.transition = 'opacity .18s'; g.style.opacity = run == null || !t?.meta || t.meta.run === run ? '' : .13; }
}
// The run a mouse position over the plot belongs to is told by Plotly; `run` gets it, or null when the mouse leaves.
export function whenPointed(el, run) { if (el._pointed) return; el._pointed = true; el.on('plotly_hover', (e) => run(e.points?.[0]?.data?.meta?.run ?? null, e)); el.on('plotly_unhover', () => run(null)); }
