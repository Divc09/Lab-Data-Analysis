// The Stacks page: maps of one place on top of each other, in order of height or of time. Look through them, follow a spot
// from one to the next, or measure how far the picture drifted.
import { S, emit } from './state.js';
import { h, icon, num, fmt, fmtPm, fmtDate, fmtTime, basename, mapSize } from './util.js';
import { btn, iconBtn, pick, list, line, switchLine, typed, note, care, row, gap, table, facts, doing, more } from './ui.js';
import { pageSide, pageDock, sheet, nothing, plotHost, drawPlot } from './pageframe.js';
import { big } from './resultcard.js';
import { land } from './fly.js';
import { picture } from './previews.js';
import { renderImage, copyImage } from './export.js';
import { nameOf, peeks } from './runs.js';
import { followPlaces, placeNames, runLabel } from './places.js';
import * as lib from './library.js';
import * as P from './stackplots.js';
import * as K from './stackset.js';

const { ST } = K;
export { hasStackResults, saveStackResults, copyStackResults } from './stackset.js';

let map = null, chart = null, query = '', shown = 24, playing = 0;
const slices = () => ST.stack?.slices || [], goTo = (i) => { ST.idx = Math.max(0, Math.min(slices().length - 1, i)); emit(); };
const height = (s) => `${ST.stack.third_axis} ${fmt(s.third_value, 7)}`, minus = (t) => String(t).replace(/(^|[\s(])-(?=[\d.])/g, '$1−');
const pathOf = (s) => ST.sel.find((p) => basename(p) === s.file_name) || ST.sel[0];

export function renderStack({ main, side, dock }) {
  K.checkSources();
  const all = K.candidates(); ST.sel = ST.sel.filter((p) => K.is2d(p));
  const missing = K.listedFiles().filter((f) => !S.library.peeks[f.path]).length;
  if (!ST.sel.length) return welcome(main, side, dock, all, missing);
  K.buildSoon();
  map ??= plotHost(); chart ??= plotHost();
  const sl = slices(), n = sl.length, now = sl[ST.idx = Math.min(ST.idx, Math.max(0, n - 1))], charts = chartsNow(), notes = K.warnings(), said = K.remarks(), skipped = ST.stack?.skipped || [];
  if (!charts.some(([id]) => id === ST.chart)) ST.chart = charts[0]?.[0] || '';
  const about = now && ST.look === 'one' ? [nameOf(pathOf(now)), `${now.shape[1]} × ${now.shape[0]} px`, ...(K.zKind(now.third_source) === 'metadata' ? [] : [h('em', { title: 'The file does not record the stage position' }, 'height from the file name')])] : [`${ST.sel.length} maps`, n ? `${ST.stack.third_axis} from ${fmt(sl[0].third_value, 7)} to ${fmt(sl[n - 1].third_value, 7)} µm` : ''];
  main.replaceChildren(sheet({
    title: now && ST.look === 'one' ? `${height(now)} µm` : `${ST.sel.length} map${ST.sel.length === 1 ? '' : 's'}`, about: about.filter(Boolean).flatMap((q, i) => (i ? [' · ', q] : [q])),
    right: n > 1 ? [pick([['one', 'One'], ['all', 'All', 'Every map next to the others']], ST.look, (v) => { ST.look = v; stop(); emit(); }, { label: 'Shown' }), ST.look === 'one' ? iconBtn('copy', 'Copy the picture', () => renderImage(structuredClone(map.figure), { width_in: 6, height_in: 5, dpi: 300 }).then(copyImage)) : null] : null,
    body: !n ? loose(skipped) : ST.look === 'all' ? contact(sl) : h('section', { class: 'plotcard' }, map),
    bar: n > 1 && ST.look === 'one' ? [iconBtn(playing ? 'pause' : 'play', playing ? 'Stop' : 'Run through the maps', play), strip(sl), h('button', { type: 'button', class: `pc-layer ${ST.same ? 'on' : ''}`, 'aria-pressed': String(!!ST.same), title: 'The same colours stand for the same values in every map', onclick: () => { ST.same = !ST.same; emit(); } }, 'Same colours')] : null }));
  if (now && ST.look === 'one') drawPlot(map, P.mapFigure(now, { same: ST.same }), { view: `${ST.built}`, left: 54, bottom: 42, top: 8, right: 10, drawn: () => land(map, pathOf(now), { pile: true }) });
  pageSide(side, 'stack', [
    ['maps', 'Maps', 'stack', () => mapsTool(all, missing), { hint: 'Which maps are taken together', badge: ST.sel.length, quiet: true }],
    ['how', 'Settings', 'process', howTool, { hint: 'Detector, what is looked at, and how a spot is recognised' }],
    ['numbers', 'Numbers', 'table', numbersTool, { hint: 'Slopes, offsets, drift and the values of every map' }],
    notes.length || skipped.length || said.length ? ['notes', 'Notes', 'info', () => notesTool(notes, skipped, said), { hint: 'What to keep in mind', badge: notes.length + skipped.length || null }] : null,
  ], { above: summary(n) });
  if (!charts.length) { dock.replaceChildren(); return; }
  const [, name, figure] = charts.find(([id]) => id === ST.chart), fig = figure();
  pageDock(dock, 'stack', [['chart', h('div', { class: 'c-axes' }, charts.length > 1 ? pick(charts.map(([id, label]) => [id, label]), ST.chart, (v) => { ST.chart = v; emit(); }, { label: 'Plot' }) : h('b', {}, name), legend(fig)), h('section', { class: 'plotcard' }, chart),
    { right: iconBtn('copy', 'Copy the picture', () => renderImage(structuredClone(chart.figure), { width_in: 8.5, height_in: 4, dpi: 300 }).then(copyImage)) }]]);
  drawPlot(chart, fig, { view: `${ST.built}|${ST.chart}`, bottom: 36, top: 8, left: 54 });
  if (!chart._clicks) { chart._clicks = true; chart.on('plotly_click', (e) => { const i = slices().findIndex((s) => s.file_name === e.points?.[0]?.customdata); if (i >= 0) { ST.look = 'one'; goTo(i); } }); }
}
const chartsNow = () => { const ok = !!ST.traj && K.followed(); return [
  ok && ['position', 'Position', P.positionFigure], ok && ['size', 'Size', P.sizeFigure], ok && K.offsetRows().length && ['offset', 'Detector offset', P.offsetFigure],
  (ST.drift?.drift || []).filter((d) => d.drift).length > 1 && ['drift', 'Drift', P.driftFigure], slices().length > 1 && ['bright', 'Brightness', P.brightFigure]].filter(Boolean); };
const legend = (fig) => { const seen = fig.data.filter((t) => t.name && t.showlegend !== false && t.marker); return seen.length > 1 ? h('span', { class: 'd-key' }, seen.map((t) => h('span', { style: `--series:${t.marker.color}` }, h('i', { class: /open/.test(t.marker.symbol || '') ? 'is-open' : '' }), t.name))) : null; };

// ---- going through the maps
function strip(sl) {
  const el = h('div', { class: 's-strip', role: 'listbox', 'aria-label': 'Maps in order of height', onkeydown: (e) => { const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (by) { e.preventDefault(); e.stopPropagation(); goTo(ST.idx + by); requestAnimationFrame(() => document.querySelector('.s-strip .on')?.focus()); } } },
    sl.map((s, i) => h('button', { type: 'button', role: 'option', class: i === ST.idx ? 'on' : '', 'aria-selected': String(i === ST.idx), title: `${s.file_name}\n← and → step through the maps`, onclick: () => { stop(); goTo(i); } }, picture(pathOf(s), 'strip'), h('span', {}, fmt(s.third_value, 7)))));
  requestAnimationFrame(() => { const on = el.querySelector('.on'); if (on) el.scrollLeft = on.offsetLeft - el.clientWidth / 2 + on.offsetWidth / 2; });
  return el;
}
const stop = () => { clearInterval(playing); playing = 0; };
function play() { if (playing) stop(); else playing = setInterval(() => { if (S.view !== 'stack' || slices().length < 2) { stop(); return; } goTo((ST.idx + 1) % slices().length); }, 420); emit(); }
const contact = (sl) => h('div', { class: 's-all' }, sl.map((s, i) => h('button', { type: 'button', class: i === ST.idx ? 'on' : '', title: s.file_name, onclick: () => { ST.look = 'one'; goTo(i); } }, picture(pathOf(s), 'contact'), h('b', {}, `${height(s)} µm`), h('small', {}, nameOf(pathOf(s))))));
// Maps that make no stack: without a height, or not built yet.
function loose(skipped) {
  const noZ = !!skipped.length && skipped.every((s) => /no z|z-axis|z value/i.test(s.reason)), wait = !!ST.busy || (K.stale() && ST.sel.length <= K.AT_ONCE);
  return h('div', { class: 's-loose' }, wait ? null : skipped.length ? h('p', {}, noZ ? 'These maps do not say at which height they were taken, so they cannot be put in order of z. How far the picture drifted can still be measured: that goes by the time of each map.' : `No stack could be made: ${[...new Set(skipped.map((s) => s.reason))].join('; ')}.`)
    : ST.sel.length > K.AT_ONCE ? row(h('p', {}, `${ST.sel.length} maps are a lot to read at once.`), btn('Read them', K.build, { kind: 'main' })) : null,
  h('div', { class: 's-all' }, ST.sel.slice(0, 60).map((p) => h('button', { type: 'button', ...peeks(p), onclick: () => lib.openPath(p) }, picture(p, 'contact'), h('b', {}, nameOf(p)), h('small', {}, K.started[p] ? `${fmtDate(K.started[p])}, ${fmtTime(K.started[p])}` : '')))));
}

// ---------------------------------------------------------------- the card on top
const NM = (w) => fmtPm(w.slope * 1000, w.se === null ? null : w.se * 1000);
function summary(n) {
  const two = ST.sel.length > 1, walk = K.walkRows().filter((w) => w.det === ST.det), dr = K.driftRows(), lost = !!ST.traj && !K.followed(), one = !!ST.stack && n === 1, long = K.hoursOf() > 1, mixed = ST.traj && walk.length ? K.heightAndTime() : 0;
  const [first, second] = [doing(ST.traj ? 'Follow again' : 'Follow a spot', ST.busy === 'Following the spot' && 'Following…', K.follow, { kind: ST.traj || ST.drift || long ? '' : 'main', disabled: !two || !n || one || !!ST.busy, title: 'The brightest spot, from map to map: position, width and height against z' }), doing(ST.drift ? 'Drift again' : 'Measure drift', ST.busy === 'Measuring the drift' && 'Measuring…', K.measureDrift, { kind: (n && !long) || ST.drift || ST.traj ? '' : 'main', disabled: !two || !!ST.busy, title: 'How far the spots moved from map to map, against time' })];
  const done = walk.length || dr.length, clock = dr.length && (mixed || (long && !walk.length)), heading = walk.length && !clock ? big(`${walk[0].key} moves with ${ST.traj.third_axis}`, ...split(NM(walk[0])), 'nm per µm') : dr.length ? big(`Drift along ${dr[0].key}`, ...split(K.nmText(dr[0])), 'nm per min') : big('Taken together', String(ST.sel.length), '', two ? 'maps' : 'map', { right: two ? [n > 1 && !long ? first : second] : [] });
  return h('section', { class: 'rc', role: 'status', 'aria-label': 'Result' }, heading,
    facts([...(clock ? dr.slice(1).map(driftLine) : []), ...walk.slice(clock ? 0 : 1).map((w) => [`${w.key} moves with ${ST.traj.third_axis}`, minus(`${NM(w)} nm per µm`)]), ...(clock ? [] : walk.length ? dr : dr.slice(1)).map(driftLine)]),
    mixed ? care(`The height went one way during these ${fmt(mixed, 2)} h, so what moves with ${ST.traj.third_axis} may just as well be drift.`) : null,
    lost ? care(`No spot could be followed: ${Object.entries(ST.traj.detectors).map(([d, r]) => `${d.replace('detector', 'detector ')} has one in ${K.linkedCount(r)} of ${r.points.length} maps that belong together`).join(', ')}. If you can see the spot, lower the brightness limit or allow longer steps in Settings.`) : null,
    ST.drift && !(ST.drift.drift || []).some((d, i) => i && d.drift) ? care('No drift to tell: no spot of the first map was found again in the next one. Do the maps cover the same place?') : null,
    two ? null : note('Choose a second map to follow a spot or to measure drift.'), done ? row(first, second) : two && n > 1 ? row(long ? first : second) : null);
}
const driftLine = (d) => [`Drift along ${d.key}`, minus(`${K.nmText(d)} nm per min`)];
const split = (t) => { const [v, e] = minus(t).split(' ± '); return [v, e ? `± ${e}` : '']; };

// ---------------------------------------------------------------- Maps
function mapsTool(all, missing) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), says = (p) => `${basename(p)} ${nameOf(p)} ${K.started[p] ? fmtDate(K.started[p]) : ''}`.toLowerCase(), found = all.filter((p) => words.every((w) => says(p).includes(w)));
  const place = ST.sel.length ? all.filter((p) => K.samePlace(K.peekOf(ST.sel[0]), K.peekOf(p))) : [], xy = found.filter(K.isXY), ordered = [...found].sort((a, b) => ST.sel.includes(b) - ST.sel.includes(a)), some = ordered.slice(0, Math.max(shown, ST.sel.length)), same = place.length > 1 && place.some((p) => !ST.sel.includes(p));
  const flip = (p) => K.choose(ST.sel.includes(p) ? ST.sel.filter((q) => q !== p) : [...ST.sel, p]);
  return [
    row(h('label', { class: 'u-find-in' }, icon('search', 14), h('input', { type: 'search', id: 'stack-find', placeholder: 'Name or date', value: query, 'aria-label': 'Find a map', oninput: (e) => { query = e.target.value; shown = 24; emit(); } }))),
    row(same ? btn(`All ${place.length} of this place`, () => K.choose(place), { kind: 'line', title: `The maps that cover the same place as ${nameOf(ST.sel[0])}, by the coordinates saved in each file` }) : null, xy.length > 1 && xy.length <= 200 && !(ST.sel.length === xy.length) ? btn(`All ${xy.length} XY maps`, () => K.choose(xy), { title: words.length ? 'Every XY map found' : 'Every XY map of the folder' }) : null, ST.sel.length ? btn('None', () => K.choose([])) : null),
    some.length ? h('div', { class: 't-runs is-maps', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Maps' }, some.map((p) => { const on = ST.sel.includes(p), info = K.peekOf(p) || {};
      return h('button', { type: 'button', role: 'option', 'aria-selected': String(on), class: on ? 'on' : '', title: `${p}\n${mapSize(info)}`, onclick: () => flip(p) }, picture(p, 'pick'), h('b', {}, nameOf(p)), h('small', {}, K.started[p] ? `${fmtDate(K.started[p])}, ${fmtTime(K.started[p])}` : '')); }))
      : note(all.length ? 'No map fits these words.' : missing ? '' : 'No maps in this folder.'),
    ordered.length > some.length ? row(btn(`Show more (${ordered.length - some.length})`, () => { shown += 48; emit(); })) : null, missing ? note(`Still reading ${missing} file${missing === 1 ? '' : 's'}.`) : null];
}

// ---------------------------------------------------------------- Settings
function howTool() {
  const n = Math.max(1, ...ST.sel.map((p) => K.detectorCount(K.peekOf(p)))), set = (patch) => { Object.assign(ST, patch); emit(); }, value = (key, title) => typed(ST[key], (v) => set({ [key]: num(v) ?? 3 }), { numeric: true, width: 74, title });
  return [
    n > 1 ? line('Detector', pick(Array.from({ length: n }, (_, i) => [`detector${i + 1}`, String(i + 1)]), ST.det, (v) => set({ det: v }))) : null,
    line('Shown', list(K.OBSERVABLES, ST.source, (v) => set({ source: v }), { label: 'What the maps show' })),
    h('h3', { class: 'd-title' }, 'What counts as a spot'),
    line('Spots are', list([['Auto', 'found out'], ['Bright', 'bright'], ['Dark', 'dark'], ['Bright and dark', 'bright or dark']], ST.polarity, (v) => set({ polarity: v }), { label: 'Spots are' })),
    line('Brighter than', h('span', { class: 'u-row nowrap' }, value('threshold', 'How far a spot stands out from the background, in units of its noise'), h('span', { class: 't-to' }, '× noise'))),
    h('h3', { class: 'd-title' }, 'What belongs together'),
    line('Longest step in z', h('span', { class: 'u-row nowrap' }, value('maxJump', 'Following a spot: it may move at most this many of its own widths (FWHM) from one map to the next'), h('span', { class: 't-to' }, 'widths'))),
    line('Longest step in time', h('span', { class: 'u-row nowrap' }, value('gate', 'Drift: a spot is looked for within this many of its own widths (FWHM) in the next map'), h('span', { class: 't-to' }, 'widths'))),
    n > 1 ? switchLine('Both detectors', ST.both, (v) => set({ both: v }), { hint: 'Also gives the offset between them' }) : null,
    ST.traj || ST.drift ? note('A change here counts from the next time you follow a spot or measure the drift.') : null];
}

// ---------------------------------------------------------------- Numbers
function numbersTool() {
  const walk = K.walkRows(), off = K.offsetRows(), dr = K.driftRows(), rows = K.sliceRows(), rest = ST.drift?.drift_rate_rest || {}, staged = Object.keys(rest).length > 0, [a, b] = K.keysOf(), many = new Set(walk.map((w) => w.det)).size > 1, pos = (v, e) => (Number.isFinite(v) ? minus(fmtPm(v, e)) : '–');
  if (!walk.length && !dr.length && !rows.length) return note('Slopes, offsets and drift stand here once a spot has been followed or the drift was measured.');
  const mine = rows.filter((r) => !ST.traj || r.det === ST.det), title = (t) => h('h3', { class: 'd-title' }, t);
  return [
    walk.length ? [title(`Moves with ${ST.traj.third_axis}`), table([many ? 'Detector' : null, 'Along', 'nm per µm', 'Maps'].filter(Boolean), walk.map((w) => [...(many ? [w.det.replace('detector', '')] : []), w.key, minus(NM(w)), w.n])), note('From a straight line through the positions; the error comes from the scatter about it.')] : null,
    off.length ? [title('Between the detectors'), table(['Along', 'Offset (µm)', 'nm per µm'], off.map((r) => [r.key, minus(K.meanOffset(r.key)), minus(fmtPm(r.slope * 1000, r.slope_se === null ? null : r.slope_se * 1000))])), note(`${ST.traj.offset.definition}.`)] : null,
    dr.length ? [title('Drift'), table(['Along', 'nm per min', staged ? ['Without stage', 'Less the shift that is expected because the stage did not stand exactly where it was sent'] : null, 'Maps'].filter(Boolean), dr.map((r) => [r.key, minus(K.nmText(r)), ...(staged ? [rest[r.key] ? minus(K.nmText(rest[r.key])) : '–'] : []), r.n])),
      staged ? note(h('span', { title: 'Checked against December 2026 maps in x, where the image moved by 1.10 ± 0.06 times the change in the reading. y has not varied enough to check.' }, 'The stage reading saved with each map tells how far off its target the stage stood. That moves the picture, not the sample.')) : null, ST.drift.time_note ? note(ST.drift.time_note) : null] : null,
    mine.length ? [title('Every map'), table([[ST.stack?.third_axis || 'z', 'µm'], ...(ST.traj ? [[a, 'µm'], [b, 'µm'], ['FWHM', 'µm']] : ['Map'])], mine.map((r) => { const i = slices().findIndex((s) => s.file_name === r.file_name);
      return { cells: [fmt(r.z, 7), ...(ST.traj ? (r.linked ? [pos(r.pos?.[a], r.err?.[a]), pos(r.pos?.[b], r.err?.[b]), fmt(r.fwhm, 3)] : ['no spot', '', '']) : [r.file_name.replace(/\.mat$/i, '')])], on: i === ST.idx && i >= 0, title: `${r.file_name}\n${K.zKind(r.z_source) === 'metadata' ? 'Height recorded by the stage' : `Height from: ${K.zKind(r.z_source)}, not verified`}`, run: () => i >= 0 && goTo(i) }; }), { label: 'Every map', cls: 's-each' })] : null,
    row(btn('Save as CSV', () => K.saveCsv().catch(() => {}), { title: 'Ctrl+S' }), btn('Copy', K.copyStackResults, { ic: 'copy', title: 'Ctrl+Shift+C' }))];
}
function notesTool(notes, skipped, said) {
  return [said.map((w) => note(w)), notes.length ? notes.map((w) => care(w)) : null,
    skipped.length ? [h('h3', { class: 'd-title' }, `Left out, ${skipped.length}`), [...new Set(skipped.map((s) => s.reason))].map((reason) => more(`s-${reason}`, `${reason.charAt(0).toUpperCase()}${reason.slice(1)} (${skipped.filter((s) => s.reason === reason).length})`, note(skipped.filter((s) => s.reason === reason).map((s) => basename(s.path)).join(', '))))] : null];
}

// ---------------------------------------------------------------- nothing chosen yet
let sorted = null, single = false;
// What the operator called the particle there, from the runs taken on it.
function placesHere(xy) {
  const key = `${S.library.folder}|${xy.length}|${Object.keys(S.library.peeks).length}`; if (sorted?.key === key) return sorted.list;
  const runs = Object.entries(S.library.peeks).map(([path, info]) => ({ path, info })), spots = followPlaces(runs), called = placeNames(spots, new Map(runs.map((r) => [r.path, runLabel(r.info, basename(r.path))])));
  const list_ = K.placesOf(xy.map((path) => ({ path, info: K.peekOf(path) }))).filter((p) => p.paths.length > 1);
  for (const p of list_) { p.at = K.middleOf(p.last); const near = [...called].filter(([s]) => Math.hypot(s.x - p.at.x, s.y - p.at.y) < Math.min(1, p.size / 2)).sort(([a], [b]) => Math.hypot(a.x - p.at.x, a.y - p.at.y) - Math.hypot(b.x - p.at.x, b.y - p.at.y))[0]; p.name = near?.[1] || ''; }
  sorted = { key, list: list_.sort((a, b) => b.paths.length - a.paths.length) }; return sorted.list;
}
function placeCard(p) {
  const n = p.paths.length, ends = [p.paths[0], p.paths[n - 1]].map((q) => K.started[q]), z = p.paths.map((q) => K.peekOf(q)?.stage?.z).filter(Number.isFinite), high = z.length ? Math.max(...z) - Math.min(...z) : 0, same = fmtDate(ends[0]) === fmtDate(ends[1]), where = ['x', 'y'].map((k) => `${k} ${p.at[k].toFixed(1)}`).join(', ').replaceAll('-', '−');
  return h('button', { type: 'button', class: 's-place', title: `${n} maps around ${where} µm\nTake them together`, onclick: () => K.choose(p.paths) },
    h('span', { class: 's-pile' }, [...new Set([p.paths[0], p.paths[n >> 1], p.paths[n - 1]])].map((q) => picture(q, 'pile'))), h('b', {}, p.name || where), h('span', {}, `${n} maps${high >= 0.1 ? `, ${fmt(high, 2)} µm in z` : ''}`), h('small', {}, p.name ? `${where} µm` : '', p.name ? h('br') : null, ends[0] ? `${fmtDate(ends[0])}, ${fmtTime(ends[0])} – ${same ? '' : `${fmtDate(ends[1])}, `}${fmtTime(ends[1])}` : ''));
}
function welcome(main, side, dock, all, missing) {
  const xy = all.filter(K.isXY), places = placesHere(xy), byPlace = places.length > 0 && !single, words = query.toLowerCase().split(/\s+/).filter(Boolean), found = places.filter((p) => words.every((w) => `${p.name} ${fmtDate(K.started[p.paths[0]])} ${nameOf(p.paths[0])}`.toLowerCase().includes(w))), typing = document.activeElement?.id === 'stack-find' ? document.activeElement.selectionStart : null;
  main.replaceChildren(sheet({ title: 'Stacks', body: nothing('Follow a spot through a set of maps', 'Maps at different heights show how a spot moves and spreads with z. Maps of one place taken one after another show how far the sample drifts.',
    row(xy.length > 1 && xy.length <= K.AT_ONCE ? btn(`Take the ${xy.length} XY maps of this folder`, () => K.choose(xy), { kind: places.length > 1 ? 'line' : 'main' }) : null, S.library.listing ? null : btn('Choose folder…', lib.chooseFolder, { kind: 'main', ic: 'folder' }),
      places.length ? pick([['place', `${places.length} place${places.length === 1 ? '' : 's'}`, 'Maps that cover the same place, by the coordinates saved in each file'], ['map', `${all.length} maps`, 'Choose them one by one']], single ? 'map' : 'place', (v) => { single = v === 'map'; emit(); }, { label: 'Choose by' }) : null, gap()),
    byPlace ? h('div', { class: 'p-choose' }, places.length > 8 ? h('label', { class: 'u-find-in' }, icon('search', 14), h('input', { type: 'search', id: 'stack-find', placeholder: 'Particle, name or date', value: query, 'aria-label': 'Find a place', oninput: (e) => { query = e.target.value; emit(); } })) : null,
      found.length ? h('div', { class: 's-places' }, found.slice(0, 80).map(placeCard)) : note('No place fits these words.'), missing ? note(`Still reading ${missing} file${missing === 1 ? '' : 's'}.`) : null)
      : h('div', { class: 'p-choose' }, S.library.listing ? mapsTool(all, missing) : null)) }));
  dock.replaceChildren(); side.replaceChildren();
  if (typing !== null) { const el = document.getElementById('stack-find'); el?.focus({ preventScroll: true }); el?.setSelectionRange(typing, typing); }
}
