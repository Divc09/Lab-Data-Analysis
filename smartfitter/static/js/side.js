// The right side: the result, the column of tools and the one that is open. Or all of them in one card, or in tabs.
import { S, active, emit, subscribe } from './state.js';
import { h, icon, mount, toast, fmt } from './util.js';
import { dialog } from './dialogs.js';
import { runName } from './names.js';
import { iconBtn, pick, note, menuAt, head, tidy } from './ui.js';
import { kindOf, refitSoon, xField } from './fitting.js';
import { setUi, motionOff, panelOpen, room } from './layout.js';
import { roll } from './morph.js';
import { alsoList, fillBelow } from './also.js';
import { GROUPS, HINTS, groupsOf, nameOfTool, reorder, reveal, toolList, toolOf } from './toolset.js';
import { resultCard } from './resultcard.js';
import { modelTool, startTool, resultTool } from './tool_fit.js';
import { checksTool, planTool, findings } from './tool_checks.js';
import { itersTool, processTool } from './tool_data.js';
import { compareTool } from './tool_compare.js';
import { windowsTool, stepsTool } from './tool_trace.js';
import { mapTool, cutsTool, spotsTool, mapcmpTool } from './tool_map.js';
import { lookTool } from './tool_look.js';
import { saveTool } from './tool_save.js';
import { infoTool } from './tool_info.js';
import { editorPanel } from './editpanel.js';
import { modelName } from './modelinfo.js';
import { comparisonFiles } from './seriescontrol.js';

const BUILD = { model: modelTool, start: startTool, result: resultTool, checks: checksTool, plan: planTool, iters: itersTool, process: processTool, compare: compareTool, look: lookTool, export: saveTool, info: infoTool,
  windows: windowsTool, steps: stepsTool, map: mapTool, cuts: cutsTool, spots: spotsTool, mapcmp: mapcmpTool };
const FIRST = { '1d': 'model', tt: 'windows', '2d': 'map' }, DRAG = 'application/x-sf-tool';
const last = {}; // kind of file -> tool used last, so that another file of the kind opens on it
const popped = (id) => S.ui.pops[`s:${id}`];

// Which tool is open for this file. A tool of another kind of file, or one that was put away, falls back.
export function shownTool(f) {
  const k = kindOf(f), can = (id) => id && toolList(k, S.ui).some(([t]) => t === id);
  if (!can(f.tab)) f.tab = [last[k], FIRST[k], toolList(k, S.ui)[0]?.[0]].find(can) || FIRST[k];
  return S.ui.panel === 'tools' && popped(f.tab) ? toolList(k, S.ui).find(([t]) => !popped(t))?.[0] || f.tab : f.tab; // the one in a popup leaves its place to the next
}
export function chooseTool(f, id) { f.tab = id; last[kindOf(f)] = id; }
export const toolBody = (f, id) => (BUILD[id] && toolOf(kindOf(f), id) ? tidy(h('div', { class: 't-body', 'data-tool': id }, BUILD[id](f))) : null);
// Opens a tool from anywhere; `at` are the first words of what to show in it.
export function openTool(id, at = '') {
  const f = active(); if (!f || !toolOf(kindOf(f), id)) return;
  const away = S.ui.away[kindOf(f)] || [];
  chooseTool(f, id); S.editor.open = false; S.view = 'analyze';
  setUi({ showTools: true, panelOpen: true, ...(away.includes(id) ? { away: { ...S.ui.away, [kindOf(f)]: away.filter((x) => x !== id) } } : {}) });
  if (!at) return;
  let left = 12; // some parts are filled in a moment after the tool is drawn
  const look = () => {
    const box = document.querySelector(popped(id) ? `.popup [data-tool="${id}"]` : `.inspector [data-tool="${id}"]`);
    if (active() !== f || (box && reveal(box, at))) return;
    if (left--) setTimeout(look, 120); else toast(['result', 'checks', 'plan'].includes(id) && !f.fit?.[f.detector] ? 'This needs a fit first (Ctrl+F).' : 'This run has nothing to show here.');
  };
  requestAnimationFrame(look);
}
export function liftOut(key, at = null) {
  const n = Object.keys(S.ui.pops).length;
  setUi({ pops: { ...S.ui.pops, [key]: { x: at?.x ?? innerWidth * .34 + n * 28, y: at?.y ?? 130 + n * 28, w: key[0] === 'v' ? 430 : 340, h: key[0] === 'v' ? 270 : null } } });
}

// ---- drawing it again: where it was scrolled to, the field being typed in and the digits that changed are kept
const scrolled = new WeakMap(), said = new WeakMap(), FIELDS = 'input, select, textarea, button';
export function held(box) {
  const at = document.activeElement, all = box && at && box.contains(at) ? [...box.querySelectorAll(FIELDS)] : null, i = all ? all.indexOf(at) : -1;
  return i < 0 ? null : { i, n: all.length, tag: at.tagName, label: at.getAttribute('aria-label'), value: at.value, from: at.selectionStart, to: at.selectionEnd };
}
export function giveBack(box, was) {
  if (!was) return;
  const all = [...box.querySelectorAll(FIELDS)], el = all.length === was.n ? all[was.i] : all.find((x) => x.tagName === was.tag && was.label && x.getAttribute('aria-label') === was.label);
  if (!el || el.tagName !== was.tag) return;
  el.focus({ preventScroll: true });
  if (el.tagName === 'INPUT' && el.value !== was.value && /^(text|search|)$/.test(el.type)) el.value = was.value; // typed but not yet accepted
  try { if (was.from != null) el.setSelectionRange(was.from, was.to); } catch { /* not a text field */ }
}
let shown = null; // { f, key } of what stands there now
export function renderSide(f, box) {
  refitSoon(f);
  const u = S.ui, style = u.panel === 'tools' ? 'tools' : u.panel, id = shownTool(f), key = S.editor.open ? 'editor' : style === 'tools' ? id : `${style}:${toolOf(kindOf(f), id)[3]}`;
  const was = held(box), old = box.querySelector('.t-scroll'), same = shown?.f === f && shown.key === key;
  if (old && shown?.f) { const m = scrolled.get(shown.f) || {}; m[shown.key] = old.scrollTop; scrolled.set(shown.f, m); }
  for (const el of shown?.f ? box.querySelectorAll('.is-also .t-scroll') : []) { const m = scrolled.get(shown.f) || {}; m[`also:${el.dataset.of}`] = el.scrollTop; scrolled.set(shown.f, m); }
  box.className = `inspector side is-${style}`;
  const result = S.editor.open && style !== 'tools' ? null : resultCard(f), parts = style === 'tools' ? withIcons(f, id, result) : inOne(f, id, result, style);
  mount(box, parts);
  const below = style === 'tools' && !S.editor.open && u.also && !room.tight ? more(f, id, box) : [];
  const now = box.querySelector('.t-scroll'); if (now) now.scrollTop = scrolled.get(f)?.[key] || 0;
  if (same) giveBack(box, was);
  if (!same && now && !motionOff() && shown) now.firstElementChild?.classList.add('comes');
  const num = box.querySelector('.rc-num'); if (num) { const text = num.textContent; roll(num, said.get(f)); said.set(f, text); }
  if (style === 'stack') openWhatFits(box.querySelector('.t-scroll'));
  if (!motionOff() && shown) for (const t of below) if (!shown.below?.includes(t)) box.querySelector(`.is-also [data-of="${t}"]`)?.closest('.t-card').classList.add('comes');
  shown = { f, key, below };
}
// The cards below the open tool.
function more(f, id, box) {
  const side = box.querySelector('.t-side'), k = kindOf(f), fit = f.fit?.[f.detector], list = toolList(k, S.ui); if (!side) return [];
  const can = (t) => list.some(([x]) => x === t) && !popped(t) && (t !== 'iters' || f.data[f.detector]?.iterations?.count > 1);
  const there = fillBelow(side, alsoList(k, { fitted: !!fit && !fit.nothing_found, open: id, picked: S.ui.below[k], can }), (t) => alsoCard(f, t, list.filter(([x]) => x !== id && can(x))));
  for (const t of there) { box.querySelector(`.t-column [data-tool-of="${t}"]`)?.classList.add('also'); const el = box.querySelector(`.is-also [data-of="${t}"]`); el.scrollTop = scrolled.get(f)?.[`also:${t}`] || 0; }
  return there;
}
function alsoCard(f, id, others) {
  const k = kindOf(f), name = nameOfTool(k, id), pick_ = (t) => { const below = { ...S.ui.below }; t ? below[k] = t : delete below[k]; setUi({ below }); };
  const menu = (e) => menuAt(e, 'also-menu', [...others.map(([t, label]) => ({ label, on: S.ui.below[k] === t, run: () => pick_(t) })), null, { label: 'Whatever suits the run', on: !S.ui.below[k], run: () => pick_(null) }, { label: 'Nothing below the open tool', run: () => { setUi({ also: false }); toast('Bring it back under Customize, Layout.'); } }], 'Below the open tool');
  return h('section', { class: 't-card is-also', 'aria-label': name }, h('header', { 'data-lift': `s:${id}` }, h('h2', {}, name), h('span', { class: 'u-gap' }), iconBtn('dots', 'What stands here', menu, { size: 14 }), outButton(id, name)), h('div', { class: 't-scroll', 'data-of': id }, toolBody(f, id)));
}

// ---- a column of icons and one tool
function badge(f, id) {
  if (id === 'checks') { const n = findings(f).filter(([s]) => s === 'care').length; return n ? h('em', { title: `${n} to look at` }, n) : null; }
  if (id === 'compare') { const n = comparisonFiles(f).length; return n > 1 ? h('em', { class: 'quiet' }, n) : null; }
  return null;
}
function column(f, id) {
  const u = S.ui, k = kindOf(f), own = !!u.order[k]?.length, open = panelOpen() && !S.editor.open; let group = '';
  const choose = (t) => { if (popped(t)) { const pops = { ...u.pops }; delete pops[`s:${t}`]; chooseTool(f, t); setUi({ pops, panelOpen: true }); return; } if (t === id && open) { setUi({ panelOpen: false }); return; } S.editor.open = false; chooseTool(f, t); setUi({ panelOpen: true }); };
  const drop = { ondragover: (e) => { if (!e.dataTransfer.types.includes(DRAG)) return; e.preventDefault(); const b = e.currentTarget.getBoundingClientRect(); e.currentTarget.dataset.into = e.clientY < b.top + b.height / 2 ? 'before' : 'after'; }, ondragleave: (e) => { delete e.currentTarget.dataset.into; } };
  const onDrop = (t) => (e) => { const from = e.dataTransfer.getData(DRAG), after = e.currentTarget.dataset.into === 'after'; delete e.currentTarget.dataset.into; if (!from || from === t) return; e.preventDefault(); e.stopPropagation(); const ids = toolList(k, u, true).map(([s]) => s), rest = ids.filter((s) => s !== from); setUi({ order: { ...u.order, [k]: reorder(ids, from, after ? rest[rest.indexOf(t) + 1] ?? null : t) } }); };
  return h('div', { class: 't-column', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': 'Tools' }, toolList(k, u).map(([t, name, ic, g]) => { const cut = group && group !== g && !own; group = g;
    return [cut ? h('hr') : null, h('button', { type: 'button', role: 'tab', class: `${t === id && open && !popped(t) ? 'on' : ''} ${popped(t) ? 'out' : ''}`, 'aria-selected': String(t === id && open), 'aria-label': name, 'data-tool-of': t, title: popped(t) ? `${name} stands in a popup\nClick to put it back` : u.names ? HINTS[t] : `${name}\n${HINTS[t]}`, draggable: 'true',
      onclick: () => choose(t), oncontextmenu: (e) => { e.preventDefault(); toolMenu(e, f, t, name); }, ondragstart: (e) => { e.dataTransfer.setData(DRAG, t); e.dataTransfer.effectAllowed = 'move'; }, ...drop, ondrop: onDrop(t) }, icon(ic, 19), h('span', {}, name), badge(f, t))]; }),
  h('span', { class: 'u-gap' }), h('button', { type: 'button', class: S.editor.open && panelOpen() ? 'on' : '', 'aria-label': 'Edit the plot', 'aria-pressed': String(S.editor.open), title: 'Edit the plot: each series, ticks, texts, arrows, insets', onclick: () => { S.editor.open = !(S.editor.open && panelOpen()); setUi({ panelOpen: true }); } }, icon('edit', 19), h('span', {}, 'Edit')));
}
function toolMenu(e, f, id, name) {
  const u = S.ui, k = kindOf(f), away = u.away[k] || [];
  menuAt(e, 'tool-menu', [{ label: 'Show as a popup', run: () => liftOut(`s:${id}`) }, { label: `Hide ${name}`, run: () => { setUi({ away: { ...u.away, [k]: [...away, id] } }); toast(`${name} is hidden. Right-click any tool to bring it back.`); } },
    ...(away.length ? [null, ...away.map((a) => ({ label: `Bring back ${nameOfTool(k, a) || a}`, run: () => setUi({ away: { ...u.away, [k]: away.filter((x) => x !== a) } }) }))] : []), null,
    ...(u.order[k]?.length ? [{ label: 'Usual order', run: () => { const order = { ...u.order }; delete order[k]; setUi({ order }); } }] : []),
    { label: 'Names under the icons', on: u.names, run: () => setUi({ names: !u.names }) }, { label: `Tools on the ${u.toolSide === 'right' ? 'left' : 'right'}`, run: () => setUi({ toolSide: u.toolSide === 'right' ? 'left' : 'right' }) },
    { label: 'All tools in one card', run: () => setUi({ panel: 'stack' }) }]);
}
const outButton = (id, name) => iconBtn('popout', `Show ${name} as a popup\nOr drag the title out`, () => liftOut(`s:${id}`), { size: 14 });
function withIcons(f, id, result) {
  const col = column(f, id); if (!panelOpen()) return [col];
  const name = nameOfTool(kindOf(f), id), out = popped(id);
  const card = S.editor.open ? h('section', { class: 't-card editor' }, editorPanel(f))
    : h('section', { class: 't-card', 'aria-label': name }, h('header', { 'data-lift': out ? null : `s:${id}` }, h('h2', {}, name), h('span', { class: 'u-gap' }), out ? null : outButton(id, name)), h('div', { class: 't-scroll' }, out ? h('div', { class: 't-body' }, note(`${name} stands in a popup.`)) : toolBody(f, id)));
  return [col, h('div', { class: 't-side' }, S.editor.open ? null : result, card)];
}

// ---- everything in one card, by group: folded under titles, or open one below the other
const words = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const needsFit = (f, id) => (id === 'result' || id === 'checks') && !f.fit?.[f.detector]; // nothing to show before the first fit
// What a folded tool is set to, in a few words.
function stateOf(f, id) {
  const p = f.proc || {}, s = f.fitSpec || {}, fit = f.fit?.[f.detector], it = f.data[f.detector]?.iterations;
  if (needsFit(f, id)) return 'after a fit';
  if (id === 'model') return fit && !fit.nothing_found ? modelName(fit.model, fit.params) : '';
  if (id === 'start') return s.range_min == null && s.range_max == null ? 'whole range' : ((ax) => `${s.range_min == null ? 'start' : fmt(ax.show(s.range_min), 4)} to ${s.range_max == null ? 'end' : fmt(ax.show(s.range_max), 4)} ${ax.unit}`)(xField(f));
  if (id === 'checks') { const n = findings(f).filter(([q]) => q === 'care').length; return !fit ? '' : n ? `${n} to look at` : 'nothing stands out'; }
  if (id === 'iters') return it ? `${it.selected.length} of ${it.count}` : '';
  if (id === 'process') return [p.bin > 1 ? `bin ${p.bin}` : '', p.smooth > 1 ? `smooth ${p.smooth}` : '', p.steps?.length ? words(p.steps.length, 'transform') : '', p.excluded?.length || p.exclusion_ranges?.length ? 'points left out' : ''].filter(Boolean).join(', ') || 'as measured';
  if (id === 'compare') { const n = comparisonFiles(f).length; return n > 1 ? words(n, 'run') : 'one run'; }
  if (id === 'spots') { const n = Object.values(f.spots || {}).reduce((a, r) => a + (r?.spots?.length || 0), 0); return n ? words(n, 'spot') : ''; }
  if (id === 'cuts') return { none: 'none', h: 'one', v: 'one', cross: 'two', line: 'any line' }[f.map.linecut] || '';
  if (id === 'map') return f.map.cmap;
  return '';
}
function inOne(f, id, result, style) {
  const k = kindOf(f), u = S.ui, group = toolOf(k, id)[3], list = toolList(k, u), inGroup = list.filter(([, , , g]) => g === group);
  if (S.editor.open) return h('section', { class: 't-card tall editor' }, editorPanel(f));
  const groups = pick(groupsOf(k).filter((g) => list.some(([, , , q]) => q === g)).map((g) => [g, GROUPS[g]]), group, (g) => { chooseTool(f, list.find(([, , , q]) => q === g)[0]); emit('insp'); }, { cls: 'wide', label: 'Tools' });
  const one = ([t, name]) => { if (popped(t)) return null;
    if (style === 'tabs') return h('section', { class: 't-plain' }, h('header', { 'data-lift': `s:${t}` }, h('span', { class: 't-ic' }, icon(toolOf(k, t)[2], 16)), h('h2', {}, name), h('span', { class: 'u-gap' }), outButton(t, name)), toolBody(f, t));
    const own = u.open[t], open = own === true, box = h('section', { class: `t-sect ${open ? 'open' : ''} ${own === undefined && !needsFit(f, t) ? 'auto' : ''}`, 'data-sect': t }, h('header', { 'data-lift': `s:${t}`, role: 'button', tabindex: '0', 'aria-expanded': String(open), title: HINTS[t],
      onclick: (e) => { if (e.target.closest('button') || e.currentTarget.dataset.dragged) return; fold(box, t); }, onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fold(box, t); } } }, h('span', { class: 't-ic' }, icon(toolOf(k, t)[2], 16)), h('h2', {}, name), h('small', {}, stateOf(f, t)), outButton(t, name), h('i', { class: 'u-chev' })), h('div', { class: 'u-fold' }, h('div', {}, toolBody(f, t))));
    return box; };
  return h('section', { class: 't-card tall' }, result, h('div', { class: 't-groups' }, groups), h('div', { class: 't-scroll' }, h('div', { class: 't-sects' }, inGroup.map(one)), inGroup.every(([t]) => popped(t)) ? note('These tools stand in popups.') : null));
}
function fold(box, id) { const on = !box.classList.contains('open'); box.classList.remove('auto'); box.classList.toggle('open', on); box.firstChild.setAttribute('aria-expanded', String(on)); setUi({ open: { ...S.ui.open, [id]: on } }, { redraw: false }); }
// As many sections open by themselves as there is room for.
function openWhatFits(box) {
  if (!box?.isConnected) return;
  if (box.clientHeight < 40) { requestAnimationFrame(() => openWhatFits(box)); return; }
  box.classList.add('still'); // without the folding motion, so that the heights can be measured
  box.querySelectorAll('.t-sect.auto').forEach((s, i) => { s.classList.add('open'); if (i && box.scrollHeight > box.clientHeight + 4) s.classList.remove('open'); s.firstChild.setAttribute('aria-expanded', String(s.classList.contains('open'))); });
  requestAnimationFrame(() => box.classList.remove('still'));
}

// ---- the fit settings of a run that is only compared
export function openFitSettings(o) {
  const w = dialog({ title: 'Its own fit settings', sub: runName(o.path, o.info), name: 'own-fit', free: true, of: o, width: 700, height: 560, cls: 'is-two', content: () => [h('div', { class: 't-body' }, head('Model'), modelTool(o)), h('div', { class: 't-body' }, head('Range'), startTool(o))], onClose: () => off() });
  const off = subscribe(() => w.redraw());
}
