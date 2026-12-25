// The AutoFind page: a particle search on one map. Play it through, pick a spot it looked at, and see below what it saw there.
import { S, emit } from './state.js';
import { h, icon, fmt, fmtDate, basename } from './util.js';
import { btn, iconBtn, pick, list, line, switchLine, toggle, note, care, row, gap, table, facts, doing, more, menuAt, part } from './ui.js';
import { pageSide, pageDock, sheet, nothing, plotHost, drawPlot } from './pageframe.js';
import { big } from './resultcard.js';
import { picture } from './previews.js';
import { folderName } from './names.js';
import { renderImage, copyImage, copyText } from './export.js';
import * as P from './searchplots.js';
import * as K from './searchset.js';

const { ST } = K;
export { canExportAutoFind, exportAutoFind } from './searchset.js';
const MODES = [['metric', 'What the search used'], ['det1', 'Detector 1'], ['det2', 'Detector 2'], ['ratio', 'Times the background']];
const SCALES = [['linear', 'As measured'], ['log', 'Logarithmic'], ['live', 'Logarithmic from 1, like the live plot']];
const minus = (t) => String(t).replace(/(^|[\s(])-(?=[\d.])/g, '$1−'), at = (pos, d = 2) => minus(pos.map((v) => (Number.isFinite(v) ? v.toFixed(d) : '–')).join(', ')), whole = (v) => Math.round(v).toLocaleString('en-US').replace('-', '−');
let map = null, near = null, focus = null, ratio = null, showing = 'all', playing = 0, hovered = null;

export function renderAutoFind({ main, side, dock }) {
  const folder = S.library.folder || '';
  if (ST.looked === null && folder) queueMicrotask(() => { if (ST.looked === null) K.discover(folder); });
  if (!ST.run) return welcome(main, side, dock);
  map ??= host(); const run = ST.run, both = ST.together && ST.chosen.length > 1, spots = K.spotsOf(run), spot = spots.find((p) => p.id === ST.spot) || null, state = K.mapsState(ST.source), maps = K.mapsOf(ST.source), warnings = notesOf(run, maps, state);
  const drawn = ST.loaded.slice(0, K.AT_ONCE);
  main.replaceChildren(sheet({
    title: both ? `${ST.chosen.length} searches` : K.nameOfRun(run), about: both ? `In the coordinates of the stage, each in its own colours${ST.chosen.length > K.AT_ONCE ? `; the first ${K.AT_ONCE} are drawn` : ''}` : h('span', { class: 'a-about', title: run.folder }, moment(run) || K.outcome(run)),
    right: [ST.chosen.length > 1 ? pick([[false, 'One'], [true, 'Together']], ST.together, (v) => { stop(); ST.together = v; emit(); if (v) K.loadTogether(); }, { label: 'Shown' }) : null, list(MODES, ST.mode, K.setMode, { label: 'What the map shows', title: 'What the map shows' }), iconBtn('copy', 'Copy the picture', () => copyPicture(map, 6.5, 5.5))],
    body: h('section', { class: 'plotcard' }, map, !both && !maps.length && state?.done ? h('div', { class: 'a-none' }, note('No tile can be shown: the files are missing, or a later search wrote over them. The outlines come from the log.')) : null, both ? key(drawn) : null),
    bar: both ? null : [iconBtn(playing ? 'pause' : 'play', playing ? 'Stop' : 'Play the search from the start', play), band(run)] }));
  if (both) drawPlot(map, P.togetherFigure(drawn, K.mapsOf), { view: `both|${ST.chosen}`, left: 54, bottom: 42, top: 8, right: 14 }); else drawMap();
  pageSide(side, 'autofind', [
    ['spots', 'Spots', 'autofind', () => spotsTool(spots), { hint: 'Everything the search looked at more closely', badge: spots.length, quiet: true }],
    ['runs', 'Searches', 'folder', runsTool, { hint: 'The searches of this folder, and which are compared', right: iconBtn('refresh', 'Look for new searches and scans', K.refresh, { disabled: !!ST.busy }) }],
    ['map', 'Map', 'process', () => mapTool(spots), { hint: 'Colours, and what is drawn on the map' }],
    ['time', 'Time', 'clock', () => timeTool(run), { hint: 'What the time went into' }],
    ['how', 'Settings', 'filter', () => (both ? differsTool() : settingsTool(run)), { hint: 'The settings the search ran with' }],
    ['log', 'Log', 'table', () => logTool(run), { hint: 'What it decided when, and every scan' }],
    warnings.length ? ['notes', 'Notes', 'info', () => warnings.map((w) => care(w)), { hint: 'What to keep in mind', badge: warnings.length }] : null,
    ['save', 'Save', 'export', saveTool, { hint: 'Pictures and tables as files' }],
  ], { above: both ? null : summary(run, spot) });
  if (both) return togetherDock(dock);
  if (spot) spotDock(dock, run, spot); else dock.replaceChildren();
}
// A plot whose clicks pick the spot under the mouse; the right button offers the scan.
function host() {
  const el = plotHost(), wire = () => { if (el._wired || !el.on) return; el._wired = true;
    el.on('plotly_click', (e) => { if (e.event?.button) return; const id = e.points?.map((p) => p.customdata).find((c) => typeof c === 'string'); if (id) choose(id); });
    el.on('plotly_hover', (e) => { hovered = e.points; }); el.on('plotly_unhover', () => { hovered = null; }); };
  el.wire = wire;
  el.addEventListener('contextmenu', (e) => { const id = hovered?.map((p) => p.data?.meta?.scan).find((s) => s !== undefined), s = ST.run?.scans.find((q) => q.id === id), pt = hovered?.[0]; if (!pt) return; e.preventDefault();
    menuAt(e, 'a-map', [s ? { label: `Open ${K.stepName(s).toLowerCase()} in Analyze`, run: () => K.openScan(s) } : undefined, Number.isFinite(pt.x) ? { label: `Copy ${at([pt.x, pt.y], 3)} µm`, run: () => copyText(`${pt.x}\t${pt.y}`, 'Position copied') } : undefined, { label: 'Copy the picture', run: () => copyPicture(map, 6.5, 5.5) }]); });
  return el;
}
const copyPicture = (el, width_in, height_in) => renderImage(structuredClone(el.figure), { width_in, height_in, dpi: 300 }).then(copyImage);
const drawMap = () => { drawPlot(map, P.mapFigure(ST.run, K.mapsOf(ST.source), { until: ST.until, spot: ST.spot, hide: ST.hide }), { view: `${ST.source}`, left: 54, bottom: 42, top: 8, right: 10 }); map.wire(); };
const choose = (id) => { const p = K.spotsOf(ST.run).find((q) => q.id === id); if (p && ST.until !== null && p.from > ST.until) ST.until = null; K.openSpot(id); };
const key = (runs) => h('div', { class: 'd-key a-key' }, runs.map((r, i) => h('span', { style: `--series:${P.RUN_COLOR[i]}` }, h('i'), K.nameOfRun(r))));

// ---------------------------------------------------------------- the search in time
const scanAt = (run, t) => run.scans.filter((s) => s.start_t <= t).at(-1);
const moment = (run) => { if (ST.until === null) return ''; const s = scanAt(run, ST.until); return `After ${K.long(ST.until)}${s ? ` · ${(/T\d+C\d+/.exec(s.label || '') || [s.tile ? `Tile ${s.tile}` : ''])[0]}${s.kind === 'coarse' ? '' : `, ${K.stepName(s).toLowerCase()}`}` : ''}`; };
// Every scan as a piece of the strip, in the colour of its kind. Drag along it to see the map as it was at that moment.
function band(run) {
  const T = run.duration_s || Math.max(...run.scans.map((s) => s.end_t), 1), pct = (t) => `${(100 * Math.min(1, Math.max(0, t / T))).toFixed(3)}%`, on = K.spotsOf(run).find((p) => p.id === ST.spot);
  const el = h('div', { class: `a-band ${ST.until === null ? '' : 'is-past'}`, role: 'slider', tabindex: '0', 'aria-label': 'Time in the search', 'aria-valuemin': 0, 'aria-valuemax': Math.round(T), 'aria-valuenow': Math.round(ST.until ?? T), 'aria-valuetext': moment(run) || 'The whole search',
    title: 'Drag to see the map as it was then\nDouble-click: the whole search', onpointerdown: drag, ondblclick: () => { stop(); ST.until = null; emit(); },
    onkeydown: (e) => { const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (by) { e.preventDefault(); e.stopPropagation(); stop(); step(by); document.querySelector('.a-band')?.focus(); } else if (e.key === 'End') { ST.until = null; emit(); } } },
  h('div', { class: 'a-scans' }, run.scans.map((s) => h('i', { style: `left:${pct(s.start_t)};width:max(1px, ${pct(s.duration_s)});--series:${P.KIND_COLOR[s.kind]}`, class: on?.scans.includes(s) ? 'on' : '' })), on?.pursuit?.time_range ? h('b', { style: `left:${pct(on.scans[0]?.start_t ?? on.from)};width:max(3px, ${pct(on.pursuit.time_range[1] - (on.scans[0]?.start_t ?? on.from))})` }) : null), h('u', { style: `left:${pct(ST.until ?? T)}` }));
  function drag(e) {
    if (e.button) return; stop(); el.setPointerCapture(e.pointerId); el.classList.add('is-held'); let asked = false;
    const go = (ev) => { const r = el.getBoundingClientRect(), f = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)); ST.until = f > 0.998 ? null : f * T; if (asked) return; asked = true; requestAnimationFrame(() => { asked = false; light(el, run); }); };
    const end = () => { el.removeEventListener('pointermove', go); el.classList.remove('is-held'); emit(); };
    el.addEventListener('pointermove', go); el.addEventListener('pointerup', end, { once: true }); el.addEventListener('pointercancel', end, { once: true }); go(e);
  }
  return el;
}
// While the time runs only the map, the marker and the line under the title change.
function light(el, run) {
  const T = run.duration_s || 1; el.classList.toggle('is-past', ST.until !== null); el.querySelector('u').style.left = `${100 * Math.min(1, (ST.until ?? T) / T)}%`;
  const about = document.querySelector('.a-about'); if (about) about.textContent = moment(run) || K.outcome(run);
  drawMap();
}
const step = (by) => { const run = ST.run, ends = run.scans.map((s) => s.end_t), now = ST.until ?? Infinity, next = by > 0 ? ends.find((t) => t > now + 1e-6) : ends.filter((t) => t < now - 1e-6).at(-1); ST.until = next ?? (by > 0 ? null : ends[0]); emit(); };
const stop = () => { clearInterval(playing); playing = 0; };
function play() {
  if (playing) { stop(); emit(); return; }
  const run = ST.run, ends = run.scans.map((s) => s.end_t); let i = ST.until === null ? 0 : ends.findIndex((t) => t > ST.until);
  playing = setInterval(() => { const el = document.querySelector('.a-band'); if (S.view !== 'autofind' || ST.run !== run || !el || i >= ends.length || i < 0) { stop(); ST.until = null; emit(); return; } ST.until = ends[i++]; light(el, run); }, Math.max(60, Math.min(260, 12000 / ends.length)));
  ST.until = 0; emit();
}

// ---------------------------------------------------------------- the card on top: the spot that is chosen
function summary(run, p) {
  const wanted = run.params?.nParticles;
  if (!p) return h('section', { class: 'rc', role: 'status' }, big('Spots looked at', '0', '', ''), note('Nothing stood out from the background enough for a closer look.'));
  const wide = K.widthOf(p.best), blob = K.scanOf(p.best)?.blob?.extent;
  const q = p.particle, why = q ? K.whyNot(q) : K.plain(p.pursuit?.reason), kind = q ? [K.classOf(q), K.classWhy(q)] : [];
  const value = p.counts !== null ? [whole(p.counts), 'counts/s above background'] : Number.isFinite(p.ratio) ? [fmt(p.ratio, 3), '× background'] : ['–', 'no count rate saved'];
  return h('section', { class: 'rc', role: 'status', 'aria-label': 'Chosen spot' },
    big(p.id, value[0], '', value[1], { right: [h('span', { class: `a-state is-${p.state}` }, h('i'), K.WORDS[p.state])] }),
    facts([p.at ? ['Position', h('button', { type: 'button', class: 'a-pos', title: 'Click to copy x, y and z in µm', onclick: () => copyText(p.at.slice(0, 3).map(K.um4).join('\t'), 'Position copied') }, `${at(p.at.slice(0, 3))} µm`)] : null,
      p.counts !== null && Number.isFinite(p.ratio) ? ['Peak', `${fmt(p.ratio, 3)} × background`] : null, Number.isFinite(q?.zFWHM) ? ['Width in z', `${fmt(q.zFWHM, 3)} µm`, 'FWHM of the last search for the focus'] : null, kind[0] ? ['Kind', kind[0], kind[1]] : null]),
    q && wide > 40 && Number.isFinite(blob?.[0]) && Math.max(...blob) > 5 ? care(`This need not be one particle: its last map had grown to ${fmt(wide, 3)} µm and the bright place in it is ${fmt(blob[0], 2)} × ${fmt(blob[1], 2)} µm.`) : null,
    why ? (q ? note(`Does not count towards the ${wanted ?? 'number'} wanted: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`) : note(why)) : null,
    row(p.best ? btn('Open in Analyze', () => K.openScan(p.best), { kind: 'main', disabled: !K.canOpen(p.best), title: p.best.file_name }) : null, q ? btn('Copy move', () => copyText(K.moveCommand(p.at), 'Move command copied. Check z before you run it.'), { title: 'A MATLAB command that sends the stage here (needs ex in the workspace).\nIt does not check the limits in z: look at z before you run it.' }) : null));
}

// ---------------------------------------------------------------- Spots
function spotsTool(spots) {
  const groups = [['all', 'All', spots], ['kept', 'Particles', spots.filter((p) => p.particle)], ['rest', 'Set aside', spots.filter((p) => !p.particle)]].filter((g, i) => !i || g[2].length), [, , mine] = groups.find(([k]) => k === showing) || groups[0];
  if (!spots.length) return note('The search never took a closer look at anything.');
  return [groups.length > 2 ? pick(groups.map(([k, name, l]) => [k, `${name} ${l.length}`]), groups.some(([k]) => k === showing) ? showing : 'all', (v) => { showing = v; emit(); }, { cls: 'wide', label: 'Spots shown' }) : null,
    h('div', { class: 'a-spots', role: 'listbox', 'aria-label': 'Spots', onkeydown: (e) => { const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!by) return; e.preventDefault(); const next = mine[mine.findIndex((p) => p.id === ST.spot) + by]; if (next) { choose(next.id); requestAnimationFrame(() => document.querySelector('.a-spots .on')?.focus()); } } },
      mine.map((p) => h('button', { type: 'button', role: 'option', class: p.id === ST.spot ? 'on' : '', 'aria-selected': String(p.id === ST.spot), title: p.pursuit?.reason || '', onclick: () => choose(p.id), ondblclick: () => K.openScan(p.best) },
        h('span', { class: 'a-pic' }, p.best?.path ? picture(p.best.path, 'spot') : icon('autofind', 18)), h('span', { class: 'a-what' }, h('b', {}, p.id), h('small', { class: `a-state is-${p.state}` }, h('i'), K.WORDS[p.state])),
        h('span', { class: 'a-much' }, p.counts !== null ? h('b', {}, whole(p.counts)) : null, h('small', {}, p.counts !== null ? 'counts/s' : Number.isFinite(p.ratio) ? `${fmt(p.ratio, 2)} ×` : ''))))),
    spots.some((p) => p.particle) ? row(btn('Copy all particles', K.copyParticles, { ic: 'copy', title: 'Position, count rate, width and kind of every particle, as a table to paste' })) : null];
}

// ---------------------------------------------------------------- Searches
function sketch(source, dot = 1) {
  const s = K.sketches.get(source); if (!s?.tiles.length) return h('span', { class: 'a-sketch' });
  const xs = s.tiles.flatMap((t) => [t[0], t[1]]).concat(s.pins.map((p) => p[0])), ys = s.tiles.flatMap((t) => [t[2], t[3]]).concat(s.pins.map((p) => p[1])), x0 = Math.min(...xs), y1 = Math.max(...ys), w = Math.max(...xs) - x0 || 1, t = y1 - Math.min(...ys) || 1, k = Math.min(60 / w, 40 / t), X = (v) => ((60 - w * k) / 2 + (v - x0) * k + 3).toFixed(1), Y = (v) => ((40 - t * k) / 2 + (y1 - v) * k + 3).toFixed(1);
  const el = h('span', { class: 'a-sketch', 'aria-hidden': 'true' });
  el.innerHTML = `<svg viewBox="0 0 66 46"><g>${s.tiles.map(([a, b, c, d]) => `<rect x="${X(a)}" y="${Y(d)}" width="${((b - a) * k).toFixed(1)}" height="${((d - c) * k).toFixed(1)}"/>`).join('')}</g>${s.pins.toSorted((a) => (a[2] === 'sure' ? 1 : -1)).map(([x, y, st]) => `<circle class="is-${st}" cx="${X(x)}" cy="${Y(y)}" r="${(st === 'sure' ? 2.6 : 1.4) * dot}"/>`).join('')}</svg>`;
  return el;
}
function runsTool() {
  return [h('div', { class: 'a-folder' }, h('button', { type: 'button', class: 't-folder', title: `${ST.root}\nClick to choose another folder`, onclick: K.browse }, icon('folder', 15), h('span', { class: 'ellip' }, basename(ST.root) || ST.root)), S.library.folder && S.library.folder !== ST.root ? btn('This folder', () => K.discover(S.library.folder), { title: S.library.folder }) : null),
    h('div', { class: 'a-runs', role: 'listbox', 'aria-label': 'Searches' }, ST.runs.map((r) => { const on = r.source === ST.source && !ST.together, picked = ST.chosen.includes(r.source);
      return h('div', { class: `${on ? 'on' : ''} ${picked ? 'is-picked' : ''}` }, h('button', { type: 'button', role: 'option', 'aria-selected': String(on), title: `${r.run_id}\n${r.name}`, onclick: () => { stop(); K.openRun(r.source); } }, sketch(r.source),
        h('span', { class: 'a-what' }, h('b', {}, K.nameOfRun(r)), h('small', {}, [r.particles ? `${r.definitive || r.particles} ${r.definitive ? '' : 'uncertain '}found` : 'nothing found', K.long(r.duration_s)].join(' · ')), h('small', {}, [K.plural(r.tiles, 'tile'), K.plural(r.scans, 'scan'), r.has_log ? '' : 'no log'].filter(Boolean).join(' · ')))),
      ST.runs.length > 1 ? iconBtn(picked ? 'check' : 'plus', picked ? 'Take out of the comparison' : 'Compare with others', () => { if (!ST.chosen.length && !picked && r.source !== ST.source) ST.chosen = [ST.source]; K.toggleChosen(r.source); }, { on: picked, size: 14 }) : null); })),
    ST.busy ? note(`${ST.busy}…`) : null, ST.errors.length ? more('a-errors', `Could not be read (${ST.errors.length})`, ST.errors.map((e) => note(e))) : null];
}

// ---------------------------------------------------------------- Map
const mark = (state) => h('span', { class: `a-pin is-${state}` });
function mapTool(spots) {
  const set = (patch) => { Object.assign(ST, patch); emit(); }, layer = (id, label, sign, title) => line(h('span', { class: 'a-layer' }, sign, label), toggle(!ST.hide[id], (v) => { ST.hide = { ...ST.hide, [id]: !v }; emit(); }, { label }), { title }), has = (s) => spots.filter((p) => p.state === s).length, share = K.coverage(K.mapsOf(ST.source));
  return [line('Values', list(MODES, ST.mode, K.setMode, { label: 'Values', title: 'What the search used: the detector, or both taken together, as set in its log.\nTimes the background: every line divided by its own background, as the search does it.' })), line('Colours', list(SCALES, ST.scale, (v) => set({ scale: v }), { label: 'Colours' })),
    ST.mode === 'ratio' ? switchLine('Lines at its limits', ST.contours, (v) => set({ contours: v }), { hint: 'Where a spot is worth a closer look' }) : null,
    h('h3', { class: 'd-title' }, 'On the map'), ['sure', 'maybe', 'range', 'no', 'none'].filter(has).map((s) => layer(s, `${K.WORDS[s]}, ${has(s)}`, mark(s))),
    layer('finds', 'Everything that stands out', mark('finds'), 'Found again here with the limits of the search. The log does not hold this list.'), layer('outlines', 'Outlines of the scans', mark('outline')), layer('path', 'Way from tile to tile', mark('path')), layer('ends', 'Start and end', mark('ends')),
    note(`${P.quantity(K.mapsOf(ST.source)[0]).name}. Every pixel is drawn as it was measured, x and y to the same scale.${share !== null && share < 0.995 ? ` ${fmt(100 * share, 3)} % of the planned tiles was measured; the search leaves a tile early when it finds something.` : ''}`)];
}

// ---------------------------------------------------------------- Time
function timeTool(run) {
  const rows = Object.entries(run.activity_seconds || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), T = rows.reduce((s, [, v]) => s + v, 0) || 1, found = run.summary.definitive || 0, guess = run.scans.some((s) => s.duration_source !== 'L.diag.seconds');
  return [h('div', { class: 'a-times' }, rows.map(([k, v]) => h('div', { style: `--series:${P.KIND_COLOR[k] || 'color-mix(in srgb, var(--ink) 22%, transparent)'}` }, h('b', {}, P.KIND_NAME[k] || k), h('span', {}, K.long(v)), h('em', {}, `${fmt(100 * v / T, 2)} %`), h('i', {}, h('u', { style: `width:${100 * v / rows[0][1]}%` }))))),
    facts([['Whole search', K.long(run.duration_s)], ['Scans', run.scans.length], ['Tiles', run.summary.tiles], found ? ['Time for each particle', K.long(run.duration_s / found)] : null, run.candidate_detections == null ? null : ['Stood out', `${run.candidate_detections} times`, 'Counted over all tiles; one spot can count more than once']]),
    guess ? note('Some scans do not say how long they took. They are drawn from the end of the scan before, so moving and deciding is in them.') : null];
}

// ---------------------------------------------------------------- Settings
function settingsTool(run) {
  const p = run.params || {}, known = new Set(K.SETTINGS.flatMap(([, l]) => l.map(([k]) => k))), rest = Object.keys(p).filter((k) => !known.has(k));
  if (!Object.keys(p).length) return note('This search has no log, so its settings are not known.');
  return [K.SETTINGS.map(([name, l]) => { const mine = l.filter(([k]) => p[k] !== undefined && p[k] !== null && p[k] !== ''); return mine.length ? part(name, facts(mine.map(([k, words, unit]) => [words, `${K.settingText(p[k])}${unit ? ` ${unit}` : ''}`, k]))) : null; }),
    rest.length ? more('a-rest', `All other settings (${rest.length})`, table(null, rest.map((k) => [k, K.settingText(p[k])]), { cls: 'words' })) : null];
}
function differsTool() {
  const runs = ST.loaded, d = K.differingSettings(runs);
  return [h('div', { class: 'd-key a-key is-side' }, runs.map((r, i) => h('span', { style: `--series:${P.RUN_COLOR[i] || 'var(--mute)'}` }, h('i'), K.nameOfRun(r)))), d.length ? d.map(([k, v]) => { const [, words, unit] = K.SETTINGS.flatMap(([, l]) => l).find(([q]) => q === k) || [k, k]; return h('div', { class: 'a-differs', title: k }, h('b', {}, words), v.map((q, i) => h('span', { style: `--series:${P.RUN_COLOR[i] || 'var(--mute)'}` }, h('i'), `${q}${unit && q !== '–' ? ` ${unit}` : ''}`))); }) : note('These searches used the same settings.')];
}

// ---------------------------------------------------------------- Log
function logTool(run) {
  const [k, u] = K.timeScale(run.duration_s), then = (t) => { stop(); ST.until = t; emit(); }, log = run.has_console ? () => { const L = K.readLog(); return L.error ? note(L.error) : L.text === undefined ? note('Reading…') : [row(btn('Copy', () => copyText(L.text, 'Log copied'), { ic: 'copy' })), h('pre', { class: 'a-text', tabindex: 0 }, L.short)]; } : null;
  return [run.events.length ? table([[u, 'Time in the search'], 'Decision'], run.events.map((e) => ({ cells: [fmt(e.t / k, 3), minus(String(e.message || e.type).replace(/\bum\b/g, 'µm'))], title: `${e.type}\nClick to see the map as it was then`, run: () => then(e.t), on: ST.until === e.t })), { cls: 'words a-events' }) : note('No decisions were saved.'),
    more('a-scans', `Every scan (${run.scans.length})`, table([[u, 'Finished'], 'Scan', [' ', ''], ['s', 'Took']], run.scans.map((s) => ({ cells: [fmt(s.end_t / k, 3), s.label || s.file_name, s.evidence_unavailable ? h('small', {}, 'overwritten') : !s.path ? h('small', {}, 'missing') : s.logged ? '' : h('small', { title: 'Found in the folder' }, 'not in the log'), fmt(s.duration_s, 3)], title: K.canOpen(s) ? `${s.file_name}\nClick to open in Analyze` : '', run: K.canOpen(s) ? () => K.openScan(s) : null })), { cls: 'words' })),
    log ? more('a-console', 'What MATLAB printed', log) : null];
}
function notesOf(run, maps, state) { return [...(run.warnings || []), ...new Set(maps.flatMap((m) => m.notes || [])), ...(state?.errors || []), run.error ? `The search ended with an error: ${run.error}` : '', run.simulated ? 'This search was simulated: no stage moved.' : ''].filter(Boolean); }

// ---------------------------------------------------------------- Save
function saveTool() {
  return [line('Folder', h('button', { type: 'button', class: 't-folder', title: ST.exportDir || 'Choose a folder outside the measured data', onclick: K.chooseExportDir }, icon('folder', 15), h('span', { class: 'ellip' }, ST.exportDir ? basename(ST.exportDir) : 'Choose…'))),
    row(doing(ST.together ? `Save ${ST.chosen.length} searches` : 'Save the pictures', ST.busy === 'Writing the pictures' && 'Writing…', K.exportAutoFind, { kind: 'main', title: 'Ctrl+S' })),
    note('The map, the time line and every spot as white pictures with 300 DPI, the tables as CSV, and a file that says where it all comes from. They go into a new folder.'),
    ST.exported ? [note(`${ST.exported.pngs.length} pictures are in ${basename(ST.exported.directory)}.`), ST.exported.errors.length ? ST.exported.errors.map((e) => note(typeof e === 'string' ? e : JSON.stringify(e))) : null] : null,
    h('h3', { class: 'd-title' }, 'To paste'), row(btn('Particles', K.copyParticles, { ic: 'copy' }), btn('Map', () => copyPicture(map, 6.5, 5.5), { ic: 'copy' }), gap())];
}

// ---------------------------------------------------------------- below the map: what it saw at this spot
function spotDock(dock, run, p) {
  near ??= plotHost(); focus ??= plotHost(); ratio ??= plotHost();
  const xy = p.scans.filter((s) => s.type !== 'z'), zs = p.scans.filter((s) => s.type === 'z'), s = xy.find((q) => q.id === ST.step) || p.best || xy.at(-1), tags = [...new Set(zs.map(K.focusTag))], passes = zs.filter((q) => K.focusTag(q) === ST.focus), g = p.pursuit;
  const m = K.scanOf(s), seen = passes.map(K.scanOf).filter((q) => q?.values), why = (d) => h('div', { class: 'a-none' }, note(d ? d.unavailable || 'Nothing was measured here.' : 'Reading…')), copy = (el, w) => iconBtn('copy', 'Copy the picture', () => copyPicture(el, w, 4));
  const choice = (all, value, name, run2) => (all.length > 1 ? (all.length < 4 ? pick : list)(all.map((q) => [q, name(q)]), value, run2, { label: 'Scan' }) : h('b', {}, all.length ? name(all[0]) : ''));
  pageDock(dock, 'autofind', [
    s ? ['near', choice(xy.map((q) => q.id), s.id, (id) => K.stepName(xy.find((q) => q.id === id)), (id) => { ST.step = id; emit(); }), m?.values ? h('section', { class: 'plotcard' }, near) : why(m), { right: [iconBtn('analyze', 'Open this scan in Analyze', () => K.openScan(s), { disabled: !K.canOpen(s) }), copy(near, 5)] }] : null,
    tags.length ? ['focus', choice(tags, ST.focus, (t) => `Focus ${t}`, (t) => { ST.focus = t; emit(); }), seen.length ? h('section', { class: 'plotcard' }, focus) : why(passes.length ? K.scanOf(passes[0]) : null), { right: [iconBtn('analyze', 'Open this scan in Analyze', () => K.openScan(passes.at(-1)), { disabled: !K.canOpen(passes.at(-1)) }), copy(focus, 6)] }] : null,
    g?.ratios?.length > 1 ? ['ratio', 'Peak over time', h('section', { class: 'plotcard' }, ratio), { right: copy(ratio, 6) }] : null]);
  const pos = p.particle?.position;
  if (m?.values) drawPlot(near, P.nearFigure(m, pos, run), { view: `${ST.source}|${s.id}`, bottom: 34, top: 6, left: 50 });
  if (seen.length) drawPlot(focus, P.focusFigure(seen, pos?.[2]), { view: `${ST.source}|${p.id}|${ST.focus}`, bottom: 36, top: 8, left: 50 });
  if (g?.ratios?.length > 1) drawPlot(ratio, P.ratioFigure(g), { view: `${ST.source}|${p.id}`, bottom: 36, top: 8, left: 46 });
}
function togetherDock(dock) {
  pageDock(dock, 'autofind-both', [['table', 'What each one did', table(['Search', 'Took', 'Tiles', 'Scans', 'Looked closer', 'Particles', 'Certain', 'Ended'], ST.loaded.map((r, i) => ({ cells: [h('span', { class: 'd-key' }, h('span', { style: `--series:${P.RUN_COLOR[i] || 'var(--faint)'}` }, h('i'), K.nameOfRun(r))), K.long(r.summary.duration_s), r.summary.tiles, r.summary.scans, r.summary.pursued, r.summary.particles, r.summary.definitive, K.ended(r.summary)], run: () => K.openRun(r.source), title: `${r.run_id}\nClick to open it` })), { cls: 'a-each' })]]);
}

// ---------------------------------------------------------------- nothing open yet
// A folder with searches: where the longest of them went.
const nearCard = (r) => h('button', { type: 'button', class: 'a-near', title: r.folder, onclick: () => K.discover(r.folder, r.source) }, sketch(r.source, .55), h('b', {}, folderName(r.name)),
  h('small', {}, `${K.plural(r.n, 'search').replace('searchs', 'searches')}, ${fmtDate(r.first)}${fmtDate(r.first) === fmtDate(r.last) ? '' : ` – ${fmtDate(r.last)}`}`));
function welcome(main, side, dock) {
  const folder = ST.root || S.library.folder || '', looked = ST.looked !== null && !ST.busy;
  if (looked) queueMicrotask(K.lookAround); const near = ST.near.filter((r) => r.folder !== ST.root);
  main.replaceChildren(sheet({ title: 'AutoFind', body: nothing('See what a particle search did', 'Where it looked, what it looked at more closely, and which particles it kept, from its log and its scans.',
    ST.busy ? note(`${ST.busy} in ${basename(folder)}…`) : null, looked && !ST.runs.length ? care(ST.errors[0] || `There is no search in ${basename(folder) || 'this folder'}.`) : null,
    row(doing('Choose a folder…', false, K.browse, { kind: 'main', disabled: !!ST.busy, title: 'One search, or a folder that holds several' }), S.library.folder && S.library.folder !== ST.root && looked ? btn(`Look in ${basename(S.library.folder)}`, () => K.discover(S.library.folder)) : null, gap()),
    looked && near.length ? h('div', { class: 'p-choose' }, h('h2', {}, 'Searches so far'), h('div', { class: 'a-nears' }, near.map(nearCard))) : null) }));
  dock.replaceChildren(); side.replaceChildren();
}
