// The runs of the open folder: a picture, a readable name and the one fact that matters. Everything else about a run is in
// the card that comes up beside it; everything about the folder is behind its name, everything about the list behind Filter.
import { call } from './api.js';
import { byAcquisition, S, emit, active, comparable, subtractable } from './state.js';
import { filePresentation, makePrimary } from './seriescontrol.js';
import { h, mount, icon, fmtTime, fmtDate, basename, dirname, typeName, typeWords, mapSize } from './util.js';
import { btn, iconBtn, pick, list, switchLine, line, over, facts, row, gap, part, pop, closePop, menuAt } from './ui.js';
import { settingsText } from './libsearch.js';
import { runName, folderName } from './names.js';
import { rawRunLabel, runLabelMap } from './runlabels.js';
import { headline, headlineShort } from './headline.js';
import { picture } from './previews.js';
import { setUi } from './layout.js';
import { tagName } from './mapmarks.js';
import * as lib from './library.js';
import { rangeOf } from './series.js';
import { displayValue } from './unitdisplay.js';
import { SF_PATHS, infoOf, picked } from './library.js';
import { optionsFor } from './finder.js';
import { plotWindow } from './plotwindow.js';
import { copyText } from './export.js';
import { currentFigure } from './analyze.js';
import { nowKeys } from './keys.js';
import { markOf, markSign, markItems, markable, toggleMark, remarkPop } from './marks.js';

let root = null, box = null, focusOn = null, anchorAt = null;
const scrolls = {}; // folder -> { top, key, off }: how far its list is scrolled, and which row stood at the top
let runLabels = new Map();
export const nameOf = (p, info = infoOf(p)) => runLabels.get(p) || rawRunLabel(p, info);
function refreshLabels() { runLabels = runLabelMap(); }
const keep = () => S.library.folder || '';

// ---- what a row says
const detectors = (i) => (Array.isArray(i.detectors) ? i.detectors.length : i.detectors) || 1;
const share = (i) => String(i.iterations || '').split('/').map(Number);
const change = (i) => { const c = i.change?.[0]?.value; return Number.isFinite(c) ? `${c > 0 ? '+' : '−'}${Math.abs(c) < 10 ? Math.abs(c).toFixed(1) : Math.abs(c).toFixed(0)} %` : ''; };
export function keyFact(p, i) {
  const f = S.files[p], [done, target] = share(i);
  if (i.lists?.length) return `names ${i.lists.length} run${i.lists.length === 1 ? '' : 's'}`;
  if (i.error) return i.stopped ? 'stopped, no data' : 'cannot be read';
  const found = f && headlineShort(f);
  if (found) return found;
  if (target > 0 && done < target) return `${done} of ${target} iterations`;
  if (i.grid) return mapSize(i).split(' · ').pop();
  const n = i.points ?? f?.data[f.detector]?.raw?.x?.length;
  if (i.type === 'TimeTrace') return change(i) || (n ? `${n} points` : '');
  const level = i.level || S.library.peeks[p]?.level;
  if (n < 5 && Number.isFinite(level?.mean)) return displayValue(level.mean, level.sem, '').text.replace(/^-/, '−'); // one or two points: their mean says it all
  if (done > 1) return `${done} iterations`;
  return n ? `${n} points` : '';
}
// Colour of the dot on a picture, and what it means. Nothing is marked when nothing needs a look.
export function mark(p, i) {
  const f = S.files[p], fit = f?.fit?.[f.detector], failed = Object.keys(f?.info?.detector_errors || {}), [done, target] = share(i);
  if (i.error) return i.lists?.length ? null : ['bad', i.error];
  if (failed.length) return ['bad', `${failed.length} detector could not be read: ${Object.values(f.info.detector_errors).join('; ')}`];
  if (S.library.newSince[p]) return ['new', 'New since you last looked'];
  if (fit && f.fitStale) return ['warn', 'Settings changed since this fit'];
  if (fit?.status === 'FAIL' || fit?.status === 'WARN') return [fit.status === 'FAIL' ? 'bad' : 'warn', fit.reason || 'Look at this fit again'];
  if (target > 0 && done < target) return ['part', i.stopped ? `Stopped early: ${i.stopped}` : 'Fewer iterations than planned: stopped, or still running'];
  return null;
}

// ---- one run
function runRow({ file, of, step, own }, path = file.path) {
  const i = infoOf(path), f = S.files[path], main = active(), open = S.primary === path && S.view === 'analyze', over = !!main && main.path !== path && S.overlays.includes(path) && !!f && comparable(f.info, main.info);
  const fits = main && main.path !== path && comparable(i, main.info), dot = mark(path, i), color = over ? filePresentation(main, f).color : null, display = nameOf(path, i), name = (S.ui.fileNames !== 'file' && display === rawRunLabel(path, i) && own) || display;
  const when = file?.mtime ? fmtTime(lib.rowTime(file)) : f ? (f.info?.started ? fmtTime(f.info.started) : 'open') : '';
  return h('div', { class: `run ${open ? 'on' : ''} ${over ? 'laid' : ''} ${picked.has(path) ? 'picked' : ''} ${of || step || own ? 'child' : ''} ${f ? 'loaded' : ''} ${markOf(path).mark === 'out' ? 'left-out' : ''}`, 'data-path': path, tabindex: '0', role: 'option', 'aria-selected': String(open), 'aria-label': `${name}, ${when}, ${keyFact(path, i)}`, style: color ? `--series:${color}` : null, draggable: 'true',
    onfocus: () => { focusOn = path; },
    onkeydown: keys,
    onclick: (e) => {
      if (e.target.closest('button')) return;
      focusOn = path; hidePeek();
      if (e.ctrlKey || e.metaKey || e.shiftKey) return choose(path, e);
      picked.clear(); anchorAt = path;
      over ? makePrimary(main, f) : lib.openPath(path);
    },
    oncontextmenu: (e) => { e.preventDefault(); hidePeek(); runMenu(e, path); },
    onpointerenter: (e) => { if (e.pointerType === 'mouse') askPeek(e.currentTarget, path); }, onpointerleave: leavePeek,
    ondragstart: (e) => {
      const paths = picked.has(path) && picked.size > 1 ? [...picked] : [path]; hidePeek();
      e.dataTransfer.setData(SF_PATHS, JSON.stringify(paths)); e.dataTransfer.setData('text/plain', paths.join('\n')); e.dataTransfer.effectAllowed = 'copy';
      const c = e.currentTarget.querySelector('canvas'); if (c) e.dataTransfer.setDragImage(c, 20, 14);
    } },
  h('span', { class: 'run-pic' }, picture(path, step || of || own ? 'step' : 'run'), dot ? h('i', { class: `run-dot ${dot[0]}` }) : null, markSign(path), h('time', {}, when)),
  h('span', { class: 'run-text' }, h('b', { title: path }, name), h('small', {}, h('time', {}, when), of ? 'checkpoint' : h('span', { class: headlineShown(f) ? 'said' : '' }, keyFact(path, i))), markOf(path).remark ? h('small', { class: 'run-remark' }, markOf(path).remark) : null),
  fits ? h('button', { type: 'button', class: 'run-add', 'aria-pressed': String(over), 'aria-label': `${over ? 'Remove' : 'Compare'} ${name}`, title: over ? 'Take off the plot' : 'Compare: lay it over the open run', onclick: (e) => { e.stopPropagation(); lib.setCompared(path, !over); } }, icon(over ? 'close' : 'plus', 13)) : null);
}
const headlineShown = (f) => !!f && !!headline(f);

function choose(path, e) {
  const paths = [...box.querySelectorAll('.run[data-path]')].map((r) => r.dataset.path);
  if (e.shiftKey && paths.includes(anchorAt)) {
    const [a, b] = [paths.indexOf(anchorAt), paths.indexOf(path)].sort((x, y) => x - y);
    if (!e.ctrlKey && !e.metaKey) picked.clear();
    paths.slice(a, b + 1).forEach((q) => picked.add(q));
  } else { picked.has(path) ? picked.delete(path) : picked.add(path); anchorAt = path; }
  renderRuns();
}
export function focusRun(last = false) { const all = box?.querySelectorAll('.run, .run-option') || [], r = last ? all[all.length - 1] : all[0]; r?.focus(); r?.scrollIntoView({ block: 'nearest' }); return !!r; }
// The keys of the list act on the run they are pressed on, or on all chosen ones when it is one of them.
const MARK_KEYS = { s: 'star', x: 'out', r: 'remark' };
const meant = (p) => (picked.has(p) ? [...picked] : [p]);
function markFrom(el, what) { const p = el.dataset.path, all = meant(p); if (all.every(markable)) what === 'remark' ? remarkPop(el, all) : toggleMark(all, what); }
function keys(e) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const all = [...box.querySelectorAll('.run, .run-option')], i = all.indexOf(e.currentTarget), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
  if (to !== undefined) { if (to < 0) document.getElementById('lib-filter')?.focus(); else { all[Math.min(all.length - 1, to)]?.focus(); all[Math.min(all.length - 1, to)]?.scrollIntoView({ block: 'nearest' }); } }
  else if (e.key === 'Enter') e.currentTarget.click();
  else if (e.key === ' ') peekNow(e.currentTarget, e.currentTarget.dataset.path);
  else if (e.key.toLowerCase() in MARK_KEYS && e.currentTarget.dataset.path) { hidePeek(); markFrom(e.currentTarget, MARK_KEYS[e.key.toLowerCase()]); }
  else if (e.key === 'Backspace' && S.library.listing?.parent) lib.openFolder(S.library.listing.parent);
  else if (e.key === 'Escape' && (picked.size || card)) { picked.clear(); hidePeek(); renderRuns(); }
  else return;
  e.preventDefault(); e.stopPropagation();
}
// The next or previous run of the list, counted from the open one.
export function stepRun(by) {
  const paths = [...(box?.querySelectorAll('.run[data-path]') || [])].map((r) => r.dataset.path), i = paths.indexOf(S.primary), to = i < 0 ? (by > 0 ? 0 : paths.length - 1) : i + by;
  if (to >= 0 && to < paths.length) lib.openPath(paths[to]).then(() => box.querySelector(`.run[data-path="${CSS.escape(paths[to])}"]`)?.scrollIntoView({ block: 'nearest' }));
}
export function runMenu(e, p) {
  const main = active(), i = infoOf(p), f = S.files[p], over = S.overlays.includes(p) && !!f, fits = main && main.path !== p && comparable(i, main.info), same = lib.onSameParticle(p);
  menuAt(e, 'run-menu', [
    { label: over && fits ? 'Open on its own' : 'Open', ic: 'open', run: () => lib.openPath(p) },
    over && fits ? { label: 'Make it the main run', title: 'The comparison stays', ic: 'swap', run: () => makePrimary(main, f) } : undefined,
    fits ? { label: over ? 'Take off the plot' : 'Compare on this plot', ic: over ? 'minus' : 'plus', run: () => lib.setCompared(p, !over) } : undefined,
    same.length ? { label: `Compare all ${same.length} ${tagName(i.tag)} runs of this particle`, ic: 'compare', run: () => lib.compareRuns(same) } : undefined,
    { label: 'Add to the Compare page', ic: 'layers', run: () => lib.toCompareSet(p) },
    fits && (!f || subtractable(f, main)) ? { label: 'Subtract from the open run', title: 'As its baseline, point by point', ic: 'process', run: () => lib.asBaseline(p) } : undefined,
    null,
    ...markItems(meant(p), { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }),
    null,
    { label: 'Show in its folder', ic: 'folder', run: () => call('reveal', { path: p }) },
    { label: 'Copy path', ic: 'copy', run: () => copyText(p, 'Path copied') },
    f ? null : undefined,
    f ? { label: 'Close', ic: 'close', run: () => lib.closeFile(p) } : undefined,
    f && Object.keys(S.files).length > 1 ? { label: 'Close all open files…', risk: true, ic: 'trash', run: lib.closeAllFiles } : undefined,
  ], runName(p, i));
}

// ---- the card beside a run
let card = null, waiting = 0, warm = 0;
export function hidePeek() { clearTimeout(waiting); if (card) { card.remove(); card = null; warm = performance.now(); } }
const leavePeek = () => { clearTimeout(waiting); waiting = setTimeout(hidePeek, 90); };
// for a run shown anywhere else: its card comes up beside the picture
export const peeks = (p) => ({ onpointerenter: (e) => { if (e.pointerType === 'mouse') askPeek(e.currentTarget, p); }, onpointerleave: leavePeek });
function askPeek(el, p) { clearTimeout(waiting); if (!S.ui.peek) return; waiting = setTimeout(() => peekNow(el, p), card || performance.now() - warm < 200 ? 40 : 480); }
function peekNow(el, p) {
  if (!el.isConnected || document.querySelector('.u-pop, .w-veil') || document.body.classList.contains('dragging')) return;
  const i = infoOf(p), f = S.files[p], file = lib.listedFile(p), dot = mark(p, i), [done, target] = share(i), first = !card, at = i.stage;
  const stamp = (s) => `${fmtDate(s)}, ${new Date(s * 1000).toLocaleTimeString('en-GB')}`;
  card?.remove();
  card = h('aside', { class: 'peek', role: 'tooltip' }, h('div', { class: 'peek-pic' }, picture(p, 'peek')), h('b', {}, runName(p, i)), dot ? h('p', { class: `peek-say ${dot[0]}` }, dot[1]) : null,
    facts([['Result', f && headline(f)], ['Started', Number.isFinite(i.started ?? file?.started) ? stamp(i.started ?? file.started) : null], ['Saved', file?.mtime && stamp(file.mtime)],
      ['Points', i.grid ? null : i.points], ['Map', i.grid && mapSize(i)], ['Iterations', target > 0 ? (done < target ? `${done} of ${target}` : done) : null], ['Detectors', detectors(i) > 1 ? detectors(i) : null],
      ['Stage', at && ['x', 'y', 'z'].every((k) => Number.isFinite(at[k])) ? `${spot([at.x, at.y, at.z], 2)} µm` : null], ['Change', i.type === 'TimeTrace' ? change(i) : null], ['Settings', settingsText(i)], ['Notes', i.notes], ['Mark', { star: 'Starred', out: 'Left out of averages and trends' }[markOf(p).mark]], ['Remark', markOf(p).remark]]),
    h('small', {}, basename(p)));
  document.body.append(card);
  const r = el.getBoundingClientRect(), c = card.getBoundingClientRect(), left = S.ui.libSide === 'right' ? r.left - c.width - 10 : r.right + 10;
  card.style.left = `${Math.max(8, Math.min(innerWidth - c.width - 8, left))}px`; card.style.top = `${Math.max(8, Math.min(innerHeight - c.height - 10, r.top - 8))}px`;
  if (first) card.classList.add('fresh');
}
addEventListener('wheel', hidePeek, { capture: true, passive: true });

// ---- behind the folder's name
function crumbs(path) {
  const p = path.replace(/\//g, '\\'), start = p.match(/^(?:[A-Za-z]:\\|\\\\[^\\]+\\[^\\]+\\?)/)?.[0] || '', parts = p.slice(start.length).split('\\').filter(Boolean);
  let at = start;
  return h('nav', { class: 'crumbs', 'aria-label': 'Path of the folder' }, start ? h('button', { type: 'button', onclick: () => go(start) }, start.replace(/\\$/, '')) : null,
    parts.map((name, i) => { at = `${at.replace(/\\$/, '')}\\${name}`; const to = at; return [h('i', {}, '/'), h('button', { type: 'button', disabled: i === parts.length - 1, onclick: () => go(to) }, name)]; }));
}
const go = (p) => { closePop(); lib.openFolder(p).catch(() => {}); };
const folderRow = (p, name = basename(p) || p, small = '') => h('div', { class: `place ${p === S.library.folder ? 'on' : ''}` }, h('button', { type: 'button', title: p, onclick: () => go(p) }, icon('folder', 15), h('span', {}, folderName(name)), small ? h('small', {}, small) : null),
  h('button', { type: 'button', class: `u-icon star ${lib.favorites().includes(p) ? 'on' : ''}`, title: lib.favorites().includes(p) ? 'Remove from favourites' : 'Keep as a favourite', onclick: (e) => { lib.toggleFavorite(p); redrawPop?.(); e.stopPropagation(); } }, icon(lib.favorites().includes(p) ? 'starred' : 'star', 14)));
let redrawPop = null;
const upTo = (p) => dirname(p).split('\\').filter(Boolean).slice(-1).join(' / ');
export function folderPop(anchor) {
  pop(anchor, 'folder', (redraw) => {
    redrawPop = redraw;
    const l = S.library, here = l.listing, fav = lib.favorites(), recent = (S.settings.recent_folders || []).filter((p) => !fav.includes(p) && p !== l.folder).slice(0, 6), places = (title, rows) => (rows.length ? part(title, h('div', { class: 'places' }, rows)) : null), open = Object.keys(S.files).length;
    return [here ? h('header', {}, crumbs(here.path), here.parent ? iconBtn('up', 'Folder above (Backspace in the list)', () => go(here.parent)) : null) : null,
      row(btn('Choose folder…', () => { closePop(); lib.chooseFolder(); }, { kind: 'line', ic: 'folder' }), btn('Add files…', () => { closePop(); lib.openFilesDialog(true); }, { kind: 'line', ic: 'plus', title: 'Add files (Ctrl+Shift+O)' })),
      here ? part('While measuring', switchLine('Watch for new files', !!l.watching, (v) => { lib.setWatching(v); redraw(); }, { hint: 'While measuring: runs appear as they are saved' }),
        switchLine('Refit when a run grows', S.settings.auto_refit !== false, (v) => { S.settings.auto_refit = v; call('settings_set', { patch: { auto_refit: v } }, { quiet: true }).catch(() => {}); redraw(); })) : null,
      places('In this folder', (here?.folders || []).map((d) => folderRow(d.path, d.name))), places('Favourites', fav.map((p) => folderRow(p, undefined, upTo(p)))), places('Recent', recent.map((p) => folderRow(p, undefined, upTo(p)))),
      open ? h('footer', {}, btn(open === 1 ? 'Close the open file' : `Close ${open} open files`, () => { closePop(); lib.closeAllFiles(); }, { title: 'Nothing on the disk is deleted' })) : null];
  }, { cls: 'folders', end: S.ui.libSide === 'right' });
}
function filterPop(anchor) {
  pop(anchor, 'runfilter', (redraw) => {
    const l = S.library, set = (patch) => { lib.setNav(patch); redraw(); }, look = (patch) => { setUi(patch); redraw(); }, types = lib.typesHere(), many = lib.listRows().hiddenCheckpoints;
    return [part('Which runs', over('Show', pick(lib.KINDS, l.chip || 'all', (v) => set({ chip: v }), { cls: 'wide' })),
      types.length > 1 || (l.type && l.type !== 'all') ? line('Experiment', list([['all', 'Any'], ...[...new Set([...types, ...(l.type && l.type !== 'all' ? [l.type] : [])])].map((t) => [t, typeName(t)])], l.type || 'all', (v) => set({ type: v }), { id: 'lib-type', label: 'Experiment type' })) : null,
      line('Order', pick([['date', 'Newest'], ['name', 'Name'], ['type', 'Type']], l.sort || 'date', (v) => set({ sort: v })))),
      part('Put together', switchLine('Checkpoints of finished runs', !!l.checkpoints, (v) => set({ checkpoints: v }), { hint: many && !l.checkpoints ? `${many} left out` : null }),
      switchLine('Sweeps as one entry', l.mergeSeries !== false, (v) => set({ mergeSeries: v }), { hint: 'Runs that differ in one number' }),
      l.listing?.groups?.length ? switchLine('Rehone runs', l.mergeRehone !== false, (v) => set({ mergeRehone: v }), { hint: `${l.listing.groups.length} in this folder` }) : null),
      part('How they look', line('Shown as', pick([['rows', 'List'], ['grid', 'Cards'], ['text', 'Names']], S.ui.libView, (v) => look({ libView: v }))), line('Names', pick([['short', 'Readable'], ['file', 'As saved']], S.ui.fileNames, (v) => look({ fileNames: v })))),
      lib.filtered() ? h('footer', {}, btn('Show everything', () => { lib.clearFilter(); const s = document.getElementById('lib-filter'); if (s) s.value = ''; redraw(); }, { kind: 'line' })) : null];
  }, { cls: 'filters', end: S.ui.libSide !== 'right' });
}

// ---- rehone runs: one row for a whole folder of steps
const label = (g) => folderName(g.name.replace(/^rehone_?/i, '').replace(/_?\d{4}_\d{4}$/, ''));
const scanTag = (f) => infoOf(f.path).tag || (/_XY\d*[a-z]*\.mat$/i.test(f.name) ? 'XY' : /_Z\d*[a-z]*\.mat$/i.test(f.name) ? 'Z' : ''); // by the recorded axes; by name until the file has been read
const lastOf = (g, tag) => [...g.files].reverse().find((f) => scanTag(f) === tag);
const spot = (v, d = 3) => v.map((x) => x.toFixed(d)).join(', ').replaceAll('-', '−');
const um = (v) => `${v.map((x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}`).join(', ')} µm`, xyz = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite); // no particle found: no final position
function groupRow({ group: g, kids }) {
  const l = S.library, open = !!l.rehoneOpen?.[g.path], r = g.result, final = lastOf(g, 'XY') || g.files[g.files.length - 1], bad = r?.why && r.why !== 'converged';
  const flip = () => { l.rehoneOpen = { ...l.rehoneOpen, [g.path]: !open }; renderRuns(); };
  return h('div', { class: `run group ${open ? 'open' : ''}`, 'data-group': g.path, tabindex: '0', title: `${g.path}\n${g.files.length} scans${xyz(r?.final) ? `, final position ${spot(r.final)} µm` : ''}${kids.length < g.files.length ? `\n${kids.length} of them match the filter` : ''}`,
    onkeydown: (e) => { if ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open)) { e.preventDefault(); flip(); } else keys(e); },
    onclick: (e) => { if (!e.target.closest('button')) openRehone(g); },
    oncontextmenu: (e) => { e.preventDefault(); menuAt(e, 'group-menu', [{ label: 'Final map and Z scan', ic: 'zoom', run: () => openRehone(g) }, { label: open ? 'Hide the steps' : 'List every step', ic: 'iters', run: flip }, { label: 'Open this folder', ic: 'folder', run: () => lib.openFolder(g.path) }, { label: 'Show in its folder', ic: 'export', run: () => call('reveal', { path: g.path }) }]); } },
  h('span', { class: 'run-pic stack' }, picture(final.path, 'run'), bad ? h('i', { class: 'run-dot warn' }) : null, h('time', {}, fmtTime(g.end))),
  h('span', { class: 'run-text' }, h('b', {}, `Rehone${label(g) ? ` · ${label(g)}` : ''}`), h('small', {}, h('time', {}, fmtTime(g.end)), h('span', {}, bad ? r.why : xyz(r?.moved) ? `moved ${Math.hypot(...r.moved).toFixed(2)} µm` : `${g.files.length} scans`))),
  h('button', { type: 'button', class: 'run-more', 'aria-expanded': String(open), 'aria-label': open ? 'Hide the steps' : 'List every step', onclick: (e) => { e.stopPropagation(); flip(); } }, h('i', { class: 'u-chev' })));
}
// The runs of a sweep: a click compares them all, the arrow lists them.
function seriesRow({ series: s }) {
  const l = S.library, first = s.files.at(-1), flip = () => { l.seriesOpen = { ...l.seriesOpen, [s.key]: !s.open }; renderRuns(); }, compare = () => lib.openNamed(null, s.files.map((f) => f.path).reverse());
  return h('div', { class: `run group ${s.open ? 'open' : ''}`, 'data-group': s.key, tabindex: '0', title: `${s.name}\n${s.n} runs that differ in one number: ${rangeOf(s.own)}, from ${fmtTime(lib.rowTime(first))}\nClick to compare them`,
    onkeydown: (e) => { if ((e.key === 'ArrowRight' && !s.open) || (e.key === 'ArrowLeft' && s.open)) { e.preventDefault(); flip(); } else if (e.key === 'Enter') { e.preventDefault(); compare(); } else keys(e); },
    onclick: (e) => { if (!e.target.closest('button')) compare(); },
    oncontextmenu: (e) => { e.preventDefault(); menuAt(e, 'group-menu', [{ label: `Compare all ${s.n}`, ic: 'compare', run: compare }, { label: s.open ? 'Hide the runs' : 'List the runs', ic: 'iters', run: flip }, { label: 'Do not group sweeps', run: () => lib.setNav({ mergeSeries: false }) }]); } },
  h('span', { class: 'run-pic stack' }, picture(s.files[Math.floor(s.n / 2)].path, 'run'), h('i', { class: 'run-many' }, s.n)),
  h('span', { class: 'run-text' }, h('b', {}, s.name), h('small', {}, h('time', {}, fmtTime(lib.rowTime(first))), h('span', {}, rangeOf(s.own)))),
  h('button', { type: 'button', class: 'run-more', 'aria-expanded': String(s.open), 'aria-label': s.open ? 'Hide the runs' : 'List the runs', onclick: (e) => { e.stopPropagation(); flip(); } }, h('i', { class: 'u-chev' })));
}
// Final XY map and Z scan side by side; both stay open as normal files.
async function openRehone(g) {
  const { openFile } = await import('./state.js'), want = [lastOf(g, 'XY'), lastOf(g, 'Z')].filter(Boolean), got = [];
  if (!want.length) { lib.openPath(g.files[g.files.length - 1].path); return; }
  for (const m of want) try { got.push(await openFile(m.path, { primary: false })); } catch { /* said by the call */ }
  if (!got.length) return;
  lib.requestPeeks(got.map((f) => f.path));
  const r = g.result, times = `${fmtDate(g.end)}, ${fmtTime(Math.min(...g.files.map(lib.rowTime)))} to ${fmtTime(g.end)}`;
  const w = plotWindow({ title: `Rehone${label(g) ? ` · ${label(g)}` : ''}`, sub: times, name: 'rehone', width: 1040, height: 620, build: () => ({ side: true, figs: got.map((f) => currentFigure(f)).filter(Boolean),
    words: [r ? null : 'This folder has no readable RH_*_log.mat.'], below: r ? facts([['Ended', r.why], ['Moved', xyz(r.moved) && um(r.moved)], ['Final position', xyz(r.final) && `${spot(r.final)} µm`]]) : null }),
  foot: () => [...got.map((f) => btn(`Open ${runName(f.path, f.info)}`, () => lib.openPath(f.path), { kind: 'line' })), gap(), btn(`List all ${g.files.length} steps`, () => { S.library.rehoneOpen = { ...S.library.rehoneOpen, [g.path]: true }; w.close(); renderRuns(); })] });
}

// ---- the column
// A long list holds an empty place for each row far from view; the row is built when it comes near, or gets the focus.
const near = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((all) => all.forEach((e) => { if (e.isIntersecting) e.target.fill?.(); }), { rootMargin: '500px 0px' });
function place(x) {
  const path = x.file?.path, make = () => (x.group ? groupRow(x) : x.series ? seriesRow(x) : runRow(x));
  if (!near || path === S.primary) return make();
  const el = h('div', { class: `run ${x.of || x.step || x.own ? 'child' : ''}`, tabindex: '0', role: 'option', 'data-path': path, 'data-group': x.group?.path || x.series?.key, 'aria-label': path ? nameOf(path) : x.series?.name || 'Rehone', onfocus: () => el.fill()?.focus({ preventScroll: true }) });
  el.fill = () => { near.unobserve(el); if (!el.isConnected) return null; const row = make(); el.replaceWith(row); return row; };
  return el;
}
function fillSeen() { // the rows in view, at once
  const top = box.scrollTop - 200, end = box.scrollTop + box.clientHeight + 200, rows = [...box.querySelectorAll('.run')], y = (el) => el.offsetTop - box.offsetTop;
  let a = 0, b = rows.length; while (a < b) { const m = (a + b) >> 1; if (y(rows[m]) + rows[m].offsetHeight < top) a = m + 1; else b = m; }
  const now = []; for (let i = a; i < rows.length && y(rows[i]) < end; i++) now.push(rows[i]);
  now.forEach((el) => el.fill?.());
  for (const el of rows) if (el.fill && el.isConnected) near.observe(el);
}
const keyOf = (el) => el.dataset.path || el.dataset.group;
function rememberPlace(list) {
  const top = list.scrollTop, y = (el) => el.offsetTop - list.offsetTop, at = top > 0 ? [...list.querySelectorAll('.run')].find((el) => y(el) + el.offsetHeight > top) : null;
  scrolls[list.dataset.folder] = { top, key: at && keyOf(at), off: at ? y(at) - top : 0 };
}
function backToPlace() {
  const was = scrolls[keep()]; if (!was?.top) return fillSeen();
  const el = was.key && [...box.querySelectorAll('.run')].find((r) => keyOf(r) === was.key);
  box.scrollTop = el ? el.offsetTop - box.offsetTop - was.off : was.top; fillSeen();
}
// A run opened from somewhere else comes into view in the list.
let shownRun = null;
function showOpenRun() {
  if (S.primary === shownRun || !box.clientHeight) return;
  shownRun = S.primary; const row = [...box.querySelectorAll('.run')].find((el) => el.dataset.path === shownRun); if (!row) return;
  const y = row.offsetTop - box.offsetTop; if (y < box.scrollTop || y + row.offsetHeight > box.scrollTop + box.clientHeight - 20) { box.scrollTop = y - (box.clientHeight - row.offsetHeight) / 2; fillSeen(); }
}
function emptyWords(seen) {
  const l = S.library, here = l.listing;
  if (!here) return h('div', { class: 'runs-none' }, h('p', {}, Object.keys(S.files).length ? 'Open files are listed below. Choose a folder to browse more runs.' : 'Choose the folder with your runs, or drop .mat files anywhere on the window.'), btn('Choose folder…', lib.chooseFolder, { kind: 'main' }));
  if (!here.files.length && !here.groups?.length) return here.folders.length ? null : h('div', { class: 'runs-none' }, h('p', {}, 'No runs in this folder.'), btn('Choose another…', lib.chooseFolder, { kind: 'line' }));
  if (seen.rows.length || seen.elsewhere.length) return null;
  const by = [l.filter?.trim() && `“${l.filter.trim()}”`, l.type && l.type !== 'all' && typeName(l.type), l.chip && l.chip !== 'all' && lib.KINDS.find(([k]) => k === l.chip)?.[1].toLowerCase()].filter(Boolean).join(', ');
  return h('div', { class: 'runs-none' }, h('p', {}, `Nothing here matches ${by}.${here.files.some((f) => !l.peeks[f.path]) ? ' Some files are still being read.' : ''}`), btn('Show everything', () => { lib.clearFilter(); const s = document.getElementById('lib-filter'); if (s) s.value = ''; }, { kind: 'line' }));
}
const subfolders = (here) => { // the ones Rehone rows stand for are not repeated
  const all = (here?.folders || []).filter((d) => S.library.mergeRehone === false || !here.groups?.some((g) => g.path === d.path)), open = S.library.allFolders || !here?.files.length, few = open ? all : all.slice(0, 4);
  return all.length ? h('div', { class: 'runs-folders' }, few.map((d) => h('button', { type: 'button', title: d.path, onclick: () => lib.openFolder(d.path) }, icon('folder', 14), h('span', {}, folderName(d.name)))), all.length > few.length ? h('button', { type: 'button', class: 'dim', onclick: () => { S.library.allFolders = true; renderRuns(); } }, `${all.length - few.length} more folders`) : null) : null;
};
export const runsNarrow = () => S.libCollapsed ?? (innerWidth < 1120 && S.view === 'analyze' && !!active());

export function renderRuns(el = root) {
  if (!el) return;
  root = el;
  refreshLabels();
  const l = S.library, here = l.listing, side = !['analyze', 'home'].includes(S.view), narrow = side || runsNarrow(), held = el.contains(document.activeElement) ? document.activeElement : null, heldPath = held?.closest('.run')?.dataset.path, wasList = box;
  if (wasList?.clientHeight > 0 && wasList.dataset.folder) rememberPlace(wasList);
  el.className = `runs ${narrow ? 'narrow' : ''} as-${S.ui.libView}`;
  if (side) { // other pages: the open runs only, to click or to drag onto the page
    box = h('div', { class: 'runs-list', role: 'listbox', 'aria-label': 'Open runs' }, byAcquisition(Object.keys(S.files)).reverse().map((p) => runRow({ file: lib.listedFile(p) || { path: p } })));
    mount(el, iconBtn('folder', 'Back to all runs', () => { S.view = 'analyze'; S.libCollapsed = false; emit(); }), box); return;
  }
  const seen = lib.listRows(), words = l.filter?.trim(), found = words ? optionsFor(words, 4) : [], anyFilter = lib.filtered(), several = anyFilter && lib.foundRuns(seen), folders = subfolders(here), first = here && !here.files.length;
  box = h('div', { class: 'runs-list', role: 'listbox', 'aria-label': 'Runs', 'data-folder': keep() },
    found.length ? [h('h4', {}, 'Options'), found.map((o) => h('button', { type: 'button', class: 'run-option', onclick: () => { if (!seen.rows.length && !seen.elsewhere.length) { l.filter = ''; const f = document.getElementById('lib-filter'); if (f) { f.value = ''; f.blur(); } emit('runs'); } o.run(); }, onkeydown: keys }, h('span', {}, o.label), o.sub ? h('small', {}, o.sub) : null, o.kbd ? h('kbd', {}, nowKeys(o.kbd)) : null)), seen.rows.length ? h('h4', {}, 'Runs') : null] : null,
    first ? folders : null, seen.rows.map((x) => (x.day ? h('h4', {}, x.day) : place(x))), emptyWords(seen),
    seen.elsewhere.length ? [here ? h('h4', {}, 'From other folders') : null, seen.elsewhere.map((p) => { if (!l.peeks[p]) lib.requestPeeks([p]); return runRow({ file: { path: p } }); })] : null,
    !first && !words ? folders : null);
  mount(el, h('header', {},
    h('button', { type: 'button', class: 'runs-folder', title: here ? `${here.path}\nFolders, favourites, watching` : 'Choose a folder', 'data-pop': 'folder', 'aria-haspopup': 'dialog', onclick: (e) => folderPop(e.currentTarget) }, l.watching ? h('i', { class: 'live', title: 'Watching for new files' }) : null, h('b', {}, here ? folderName(here.name) : Object.keys(S.files).length ? 'Open files' : 'No folder'), h('i', { class: 'u-chev' })),
    iconBtn('filter', 'Filter and order', (e) => filterPop(e.currentTarget), { cls: anyFilter ? 'on' : '', size: 15, 'data-pop': 'runfilter' })),
  anyFilter && here ? h('p', { class: 'runs-count' }, `${seen.shown} of ${seen.total}`, h('button', { type: 'button', onclick: () => { lib.clearFilter(); const s = document.getElementById('lib-filter'); if (s) s.value = ''; } }, 'Clear')) : null,
  anyFilter && here && !picked.size && several ? h('div', { class: 'runs-found' }, btn(`Compare ${several.paths.length} ${typeWords(several.type)} runs`, () => lib.compareFound(several), { kind: 'line', ic: 'compare', title: 'Lays the runs found over each other, oldest first' })) : null,
  box,
  picked.size ? h('div', { class: 'runs-picked' }, h('b', {}, `${picked.size} chosen`), btn('Compare', lib.comparePicked, { kind: 'main', title: 'Lay them over each other, oldest first' }), iconBtn('close', 'Choose none', () => { picked.clear(); renderRuns(); }, { size: 13 })) : null);
  backToPlace(); showOpenRun();
  if (heldPath) box.querySelector(`.run[data-path="${CSS.escape(heldPath)}"]`)?.focus({ preventScroll: true });
}
