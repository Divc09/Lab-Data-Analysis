import { qualityOptions, assessSpot, acceptedSpots, spotSummary } from './spotquality.js';
// Maps: colours and view, cuts through them, spots found and fitted, two maps on top of each other.
import { S, commit, emit, detLabel } from './state.js';
import { call } from './api.js';
import { h, fmt, num, toast } from './util.js';
import { btn, line, switchLine, pick, list, cards, typed, facts, note, care, waits, row, gap, part, head, table, doing, more } from './ui.js';
import { MODE_LABEL, friendlyAxis } from './plotstyle.js';
import { displayValue } from './unitdisplay.js';
import { finiteExtent } from './numeric.js';
import { copyText } from './export.js';
import { ramp } from './previews.js';
import { mapAxes, mapPanels, peakCell, reportAngle, reportPair, setViewBound, visibleSpots } from './plot2d.js';
import { ensureOverlay, setCut, swapAxes, redrawPlot } from './analyze.js';

export const MAPS = ['viridis', 'parula', 'cividis', 'magma', 'inferno', 'plasma', 'turbo', 'coolwarm', 'RdBu', 'gray'];
const setting = (patch) => call('settings_set', { patch }, { quiet: true });
const sources = (f) => { const z = f.data[f.detector]?.map?.z; return [['value', MODE_LABEL[f.mode]], ...(z?.signal ? [['signal', 'Signal counts']] : []), ...(z?.reference ? [['reference', 'Reference counts']] : [])]; };
function axisNames(f) {
  const m = f.data[f.detector]?.map, names = [m?.x_label, m?.y_label].map((l, i) => friendlyAxis(l || '').replace(/^Stage |\s*\[.*$/g, '') || ['X', 'Y'][i]);
  return f.map.swap ? names.reverse() : names;
}
export function strip(name, reverse) { const c = document.createElement('canvas'), g = c.getContext('2d'), R = ramp(name); c.width = 64; c.height = 1; c.className = 't-ramp'; for (let i = 0; i < 64; i++) { g.fillStyle = `rgb(${R[4 * (reverse ? 63 - i : i)]})`; g.fillRect(i, 0, 1, 1); } return c; }

// ------------------------------------------------------------------ Map
export function mapTool(f) {
  const M = f.map, set = (patch) => { Object.assign(M, patch); emit(); }, src = sources(f), names = axisNames(f), many = mapPanels(f).filter((p) => p.kind === 'map').length > 1;
  const bound = (ax, i) => typed(M.bounds?.[ax]?.[i] ?? '', (v) => { if (!setViewBound(f, ax, i, num(v))) toast('The first value must be below the second.', 'err'); emit(); }, { numeric: true, placeholder: i ? 'end' : 'start', width: 84, 'aria-label': `${names[ax === 'x' ? 0 : 1]} ${i ? 'to' : 'from'}` });
  const limit = (det) => { const own = M.manual[det] || [null, null], end = (i) => typed(own[i] ?? '', (v) => { M.manual[det] = i ? [own[0], num(v)] : [num(v), own[1]]; emit(); }, { numeric: true, width: 84, placeholder: 'auto', 'aria-label': i ? 'Brightest value' : 'Darkest value' }); return h('div', { class: 'u-row' }, h('span', { class: 'u-label' }, det === 'shared' ? 'All maps' : detLabel(f, det)), gap(), end(0), h('span', { class: 't-to' }, 'to'), end(1)); };
  return [
    part('Colours', cards(MAPS.map((c) => [c, c === 'gray' ? 'grey' : c.toLowerCase(), strip(c, M.reverse)]), M.cmap, (v) => { set({ cmap: v }); setting({ colormap: v }); }, { label: 'Colours of the map', cls: 'ramps' }),
      switchLine('Reversed', M.reverse, (v) => set({ reverse: v })), src.length > 1 ? line('Shows', list(src, M.source || 'value', (v) => set({ source: v }), { label: 'What the map shows' })) : null, line('Scale', pick([[false, 'Even'], [true, 'Log']], M.log, (v) => set({ log: v })))),
    part('Limits', pick([['auto', 'Full range'], ['robust', 'Without extremes'], ['manual', 'Typed']], M.limits, (v) => set({ limits: v }), { cls: 'wide', label: 'Colour limits' }),
      M.limits === 'robust' ? row(h('span', { class: 'u-label' }, 'From'), typed(M.plo, (v) => set({ plo: num(v) ?? 1 }), { numeric: true, unit: '%', width: 72, 'aria-label': 'Lowest percentile' }), h('span', { class: 't-to' }, 'to'), typed(M.phi, (v) => set({ phi: num(v) ?? 99.5 }), { numeric: true, unit: '%', width: 72, 'aria-label': 'Highest percentile' }), h('span', { class: 't-to' }, 'of the values')) : null,
      M.limits === 'manual' ? (M.scale === 'shared' ? ['shared'] : f.info.detectors).map(limit) : null,
      many ? line('Each map', pick([['independent', 'its own'], ['shared', 'the same']], M.scale, (v) => set({ scale: v }))) : null),
    part(head('View', M.bounds ? btn('Whole map', () => set({ bounds: null })) : null), ['x', 'y'].map((ax, i) => row(h('span', { class: 'u-label' }, names[i]), gap(), bound(ax, 0), h('span', { class: 't-to' }, 'to'), bound(ax, 1))),
      line('Cells', pick([['physical', 'True size'], ['square', 'Square']], M.geometry, (v) => { set({ geometry: v }); setting({ pixel_geometry: v }); }), { title: 'True size keeps equal distances equal on both axes. A map is never stretched.' }),
      many ? [line('Maps', pick([['auto', 'Fit'], ['row', 'Beside'], ['column', 'Stacked']], M.arrange || 'auto', (v) => set({ arrange: v })), { title: 'Fit takes whichever draws them larger' }), switchLine('Zoom together', M.link !== false, (v) => set({ link: v }))] : null,
      row(btn(`Turn ${names[0]} and ${names[1]}`, () => swapAxes(f), { kind: 'line', ic: 'flip', title: 'Which axis runs across' }), gap(), btn('Titles, scale bar, marks…', () => { S.editor.open = true; emit(); }))),
  ];
}

// ------------------------------------------------------------------ Cuts
export function cutsTool(f) {
  const M = f.map, set = (patch) => { Object.assign(M, patch); emit(); }, names = axisNames(f), src = sources(f), unit = mapAxes(f.data[f.detector]?.map).units, across = M.swap ? [unit[1], unit[0]] : unit;
  const put = (dark) => { M.cursor = peakCell(f, f.detector, dark); if (M.linecut === 'none') M.linecut = 'h'; emit(); }, on = M.linecut !== 'none';
  return [
    part('Cut', pick([['none', 'None'], ['h', `Along ${names[0]}`], ['v', `Along ${names[1]}`], ['cross', 'Both'], ['line', 'Any', 'Click both ends on the map']], M.linecut, (v) => setCut(f, v), { cls: 'wide', label: 'Cut through the map' }),
      on ? null : note('A cut shows the values along a line. It is drawn beside the map and moves when you drag it.'),
      M.linecut === 'line' && !(M.line?.length > 1) ? note('Click both ends on the map.') : null,
      on && M.linecut !== 'line' && M.cursor ? ['x', 'y'].map((_, i) => ((i === 0 && M.linecut === 'h') || (i === 1 && M.linecut === 'v') ? null : line(`Through ${names[i]}`, typed(fmt(M.cursor[i], 6), (v) => { if (num(v) !== null) { M.cursor = i ? [M.cursor[0], num(v)] : [num(v), M.cursor[1]]; emit(); } }, { numeric: true, unit: across[i], width: 108 })))) : null,
      row(btn('At the brightest', () => put(false), { kind: 'line' }), btn('At the darkest', () => put(true), { kind: 'line' }))),
    on ? part('Drawn', line('Place', pick([['beside', 'Beside the map'], ['plot', 'Own plot']], M.cutStyle || 'beside', (v) => set({ cutStyle: v }))), src.length > 1 ? line('Values', list(src, M.cutSource || M.source || 'value', (v) => set({ cutSource: v }), { label: 'Values of the cut' })) : null,
      f.info.detectors.length > 1 ? switchLine('Each detector from 0 to 1', M.cutNorm !== false, (v) => set({ cutNorm: v }), { title: 'Compares the shape of the cuts when the detectors count differently' }) : null) : null,
  ];
}

// ------------------------------------------------------------------ Spots
const SOURCES = { signal: 'signal', reference: 'reference', difference: 'reference − signal' };
export async function findSpots(f) {
  if (f.spotBusy) return;
  commit('find spots'); f.spotBusy = true; emit('insp');
  try {
    const o = f.spotOpts;
    for (const det of o.scope === 'both' ? f.info.detectors : [f.detector]) f.spots[det] = await call('spots', { path: f.path, detector: det, mode: f.mode, opts: o }, { label: 'Finding spots' });
    f.spotRemoved = {}; f.spotSel = [];
  } finally { f.spotBusy = false; emit(); }
}
// A fitted spot with its position, errors and angle along the named axes of its map.
const placed = (ax, s, det) => ({ ...s, det, at: reportPair(ax, s.center_x, s.center_y), err: reportPair(ax, s.center_x_err, s.center_y_err), angle: reportAngle(ax, s.angle_deg) });
export const spotList = (f) => { const ax = mapAxes(f.data[f.detector]?.map); return f.info.detectors.flatMap((d) => visibleSpots(f, d).map((s) => placed(ax, s, d))); };
export function spotTable(f, rows) {
  const sorted = [...rows].sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]), { units: [ux, uy], names: [nx, ny] } = mapAxes(f.data[f.detector]?.map), u = (label, unit) => (unit ? `${label} (${unit})` : label), w = ux === uy ? ux : '';
  return [['Spot', 'Detector', u(nx, ux), u(`${nx} error`, ux), u(ny, uy), u(`${ny} error`, uy), u('FWHM major', w), u('FWHM minor', w), `Angle from ${nx} (°)`, 'SNR', 'R²', 'Map', 'Quality', 'Reasons'].join('\t'),
    ...sorted.map((r) => [r.spot_id, detLabel(f, r.det), fmt(r.at[0], 7), r.err[0] == null ? '' : fmt(r.err[0], 2), fmt(r.at[1], 7), r.err[1] == null ? '' : fmt(r.err[1], 2), fmt(r.fwhm_major, 3), fmt(r.fwhm_minor, 3), fmt(r.angle, 3), fmt(r.snr, 3), fmt(r.r_squared, 3), f.spots[r.det]?.map || '', assessSpot(r, qualityOptions(f)).accepted ? 'Accepted' : 'Flagged candidate', assessSpot(r, qualityOptions(f)).reasons.join('; ')].join('\t'))].join('\n');
}
const ORDER = { spot: (r) => `${r.det}:${String(r.spot_id).padStart(6, '0')}`, x: (r) => r.at[0], y: (r) => r.at[1], fwhm: (r) => r.fwhm_major, snr: (r) => r.snr, r2: (r) => r.r_squared };
export function spotsTool(f) {
  const o = f.spotOpts, M = f.map, set = (patch) => { Object.assign(o, patch); emit('insp'); }, two = f.info.detectors.length > 1, found = Object.keys(f.spots).length, show = (key) => (v) => { M[key] = v; emit(); };
  return [
    part(head('Find spots', two ? pick([['both', 'Both'], ['active', detLabel(f, f.detector)]], o.scope, (v) => set({ scope: v }), { label: 'Detectors' }) : null, doing(found ? 'Find again' : 'Find', f.spotBusy && 'Looking…', () => findSpots(f), { kind: found ? 'line' : 'main' })),
      found ? null : note('Looks for bright spots and fits a rotated Gaussian on a level background to each.'),
      more('spot-how', 'What to look for', line('On', list([['auto', 'the fluorescence'], ['value', 'what is shown'], ['signal', 'the signal'], ['reference', 'the reference'], ['difference', 'the difference']], o.source, (v) => set({ source: v }), { label: 'Map searched' })), line('Spots are', list([['Auto', 'whichever fits'], ['Bright', 'bright'], ['Dark', 'dark'], ['Bright and dark', 'bright or dark']], o.polarity, (v) => set({ polarity: v }), { label: 'Bright or dark' })),
        line('At most', typed(o.max_spots ?? '', (v) => set({ max_spots: num(v) }), { numeric: true, placeholder: '12', unit: 'per detector', width: 132 }), { title: 'The brightest are kept' }), line('Above the background by', typed(o.threshold, (v) => set({ threshold: num(v) || 3 }), { numeric: true, unit: 'σ', width: 72 })),
        line('No smaller than', typed(o.min_pixels, (v) => set({ min_pixels: num(v) || 4 }), { numeric: true, unit: 'cells', width: 92 })), line('Background from a square of', typed(o.bg_window || '', (v) => set({ bg_window: num(v) || 0 }), { numeric: true, placeholder: 'auto', unit: 'cells', width: 98 })))),
    found ? qualityTool(f) : null,
    found ? spotRows(f) : null,
    found ? part('On the map', h('div', { class: 't-tags', role: 'group', 'aria-label': 'Marks on the map' }, [['showShapes', 'Outlines'], ['showCenters', 'Centres'], ['showNumbers', 'Numbers']].map(([k, l]) => h('button', { type: 'button', class: M[k] ? 'on' : '', 'aria-pressed': String(!!M[k]), onclick: () => show(k)(!M[k]) }, l)))) : null,
    found && two ? offset(f) : null, found && two ? pairOf(f) : null,
  ];
}
function qualityTool(f) {
  const o = qualityOptions(f), q = spotSummary(f, f.info.detectors);
  const update = (patch) => {
    commit('spot quality screen'); f.map.spotQuality = { ...o, ...patch };
    const shown = new Set(f.info.detectors.flatMap((d) => visibleSpots(f, d).map((v) => `${d}:${v.spot_id}`)));
    f.spotSel = f.spotSel.filter((k) => shown.has(k)); f.spotHover = null; emit();
  };
  const threshold = (key, limit) => (v) => {
    const n = num(v);
    if (n !== null && n >= 0 && n <= limit) update({ [key]: n }); else emit('insp');
  };
  return part('Quality screen',
    facts([['Accepted', `${q.accepted} / ${q.candidates} candidates`], ['Flagged', String(q.flagged)], q.removed ? ['Manually hidden', String(q.removed)] : null, q.skipped ? ['Not fitted (candidate limit)', String(q.skipped)] : null]),
    line('Minimum fit SNR', typed(o.minSnr, threshold('minSnr', Infinity), { numeric: true, width: 82 })),
    line('Minimum fit R²', typed(o.minR2, threshold('minR2', 1), { numeric: true, width: 82 })),
    switchLine('Show flagged candidates', o.showFlagged, (v) => update({ showFlagged: v }), { hint: 'Includes flagged fits on the map and in the table' }),
    o.showFlagged ? note('Flagged overlays use orange dashed outlines and a ? beside their ID.') : null,
    note('Defaults: SNR ≥ 5, R² ≥ 0.90, successful fit, finite centre/width and centre errors, no fitter warnings. User-adjustable screening, not a test of single-NV identity or physical validity.'),
    q.flagged ? care('Flagged candidates remain stored; show them to inspect the reasons.') : null);
}
function spotRows(f) {
  const ax = mapAxes(f.data[f.detector]?.map), [ux, uy] = ax.units, [nx, ny] = ax.names, one = ux === uy ? ux : '', rows = spotList(f), sort = f.spotSort, two = f.info.detectors.length > 1, gone = Object.values(f.spotRemoved).some((a) => a.length), n = f.spotSel.length;
  if (sort && ORDER[sort.col]) { const g = ORDER[sort.col]; rows.sort((a, b) => { const A = g(a), B = g(b); return (A < B ? -1 : A > B ? 1 : 0) * sort.dir; }); }
  const by = (col, label, title) => [`${label}${sort?.col === col ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}`, title || 'Click to sort', () => { f.spotSort = sort?.col === col ? { col, dir: -sort.dir } : { col, dir: 1 }; emit('insp'); }];
  const at = (v, e) => (e ? displayValue(v, e, '').text : fmt(v, 6)), pos = (v, e) => (Number.isFinite(v) && e ? v.toFixed(Math.min(6, Math.max(0, -Math.floor(Math.log10(e))))) : fmt(v, 6)).replace('-', '−'); // to the digit the error reaches
  const choose = (key, e, r) => { const many = e.ctrlKey || e.shiftKey || e.metaKey, sel = new Set(many ? f.spotSel : []), was = f.spotSel.includes(key) && (many || n === 1); was ? sel.delete(key) : sel.add(key); f.spotSel = [...sel]; if (!many && !was) centreOn(f, r); emit(); };
  const cut = (label, make) => () => { commit(label); make(); f.spotSel = []; emit(); }, split = (k) => { const [det, id] = k.split(':'); return [det, Number(id)]; };
  const drop = cut('take spots off', () => f.spotSel.forEach((k) => { const [det, id] = split(k); f.spotRemoved[det] = [...(f.spotRemoved[det] || []), id]; }));
  const keep = cut('keep these spots', () => f.info.detectors.forEach((det) => { const stay = f.spotSel.map(split).filter(([d]) => d === det).map(([, id]) => id); f.spotRemoved[det] = (f.spots[det]?.spots || []).map((s) => s.spot_id).filter((id) => !stay.includes(id)); }));
  const done = f.info.detectors.filter((d) => f.spots[d]), maps = done.map((d) => f.spots[d].map).filter(Boolean), word = (m) => SOURCES[m] || MODE_LABEL[f.mode].toLowerCase();
  return part(head(`${rows.length} shown`, gone ? btn('Bring all back', cut('bring spots back', () => { f.spotRemoved = {}; })) : null, rows.length ? btn('Copy', () => copyText(spotTable(f, rows), 'Spots copied as a table'), { ic: 'copy' }) : null),
    rows.length ? table([by('spot', ''), by('x', ux ? `${nx} (${ux})` : nx), by('y', uy ? `${ny} (${uy})` : ny), by('fwhm', one ? `Width (${one})` : 'Width', 'Full width at half maximum, long and short axis. Click to sort.'), by('snr', 'SNR'), by('r2', 'R²'), ['Quality', 'Screening reasons']], rows.map((r) => { const key = `${r.det}:${r.spot_id}`, quality = assessSpot(r, qualityOptions(f)); return { on: f.spotSel.includes(key), run: (e) => choose(key, e, r), onmouseenter: () => hover(f, key), onmouseleave: () => hover(f, null),
      title: `${quality.reasons.length ? `${quality.reasons.join('; ')}\n` : 'Accepted by screen\n'}${nx} ${at(r.at[0], r.err[0])}, ${ny} ${at(r.at[1], r.err[1])}\n${fmt(r.contrast_percent, 3)} % over the background, long axis ${fmt(r.angle, 3)}° from ${nx} towards ${ny}`,
      cells: [two ? h('span', { class: 't-key', style: `--series:var(--d${f.info.detectors.indexOf(r.det) + 1})` }, h('i'), String(r.spot_id)) : h('span', { class: r.warning ? 'is-care' : '' }, String(r.spot_id)), pos(r.at[0], r.err[0]), pos(r.at[1], r.err[1]), `${fmt(r.fwhm_major, 2)} × ${fmt(r.fwhm_minor, 2)}`, fmt(r.snr, 2), h('span', { class: !Number.isFinite(r.r_squared) || r.r_squared < qualityOptions(f).minR2 ? 'is-care' : '' }, !Number.isFinite(r.r_squared) ? '–' : r.r_squared.toFixed(2)), h('span', { class: quality.accepted ? '' : 'is-care', title: quality.reasons.join('; ') }, quality.accepted ? 'Accepted' : 'Flagged')] }; }), { cls: 'values', label: 'Spots' }) : note(spotSummary(f, f.info.detectors).flagged ? 'No accepted candidates are shown. Show flagged candidates to inspect them.' : 'No spots are shown. Check the search settings or bring back manually hidden candidates.'),
    n ? row(btn(n > 1 ? `Take ${n} off` : 'Take off', drop, { kind: 'line' }), btn(n > 1 ? 'Keep only these' : 'Keep only this', keep, { kind: 'line' })) : null,
    maps.length ? note(maps.every((m) => m === maps[0]) ? `Fitted on the ${word(maps[0])} map.` : `Fitted on ${done.map((d) => `${detLabel(f, d)}: ${word(f.spots[d].map)}`).join(', ')}, so their brightness cannot be compared.`, done.filter((d) => f.spots[d].skipped).map((d) => ` ${f.spots[d].skipped} weaker in ${detLabel(f, d)} left out by the limit of ${f.spotOpts.max_spots || 12}.`)) : null);
}
// Centre the view on a spot. bounds are display coordinates (axes swapped when f.map.swap).
function centreOn(f, r) {
  const m = f.data[r.det]?.map || f.data[f.detector]?.map; if (!m || ![r.center_x, r.center_y].every(Number.isFinite)) return;
  const step = (a) => (a.length > 1 ? Math.abs(a[a.length - 1] - a[0]) / (a.length - 1) : 1), swap = !!f.map.swap, dx = swap ? m.y : m.x, dy = swap ? m.x : m.y, [cx, cy] = swap ? [r.center_y, r.center_x] : [r.center_x, r.center_y];
  const half = Math.max(3 * (r.fwhm_major || 0), 4 * Math.max(step(dx), step(dy)));
  const win = (c, a) => { const [lo, hi] = finiteExtent(a), pad = step(a) / 2, L = lo - pad, H = hi + pad, hw = Math.min(half, (H - L) / 2); let a0 = c - hw, a1 = c + hw; if (a0 < L) { a1 += L - a0; a0 = L; } if (a1 > H) { a0 -= a1 - H; a1 = H; } return [Math.max(a0, L), Math.min(a1, H)]; };
  f.map.bounds = { x: win(cx, dx), y: win(cy, dy) };
}
function hover(f, key) { if (f.spotHover !== key) { f.spotHover = key; redrawPlot(f); } }

// One shift between the detectors from every spot both of them see.
const round2 = (x) => Number(x.toPrecision(2)), told = (x, e, u) => displayValue(e == null ? round2(x) : x, e ?? null, u).withUnit.replace(/^-/, '−');
function offset(f) {
  const [d1, d2] = f.info.detectors, lists = [d1, d2].map((d) => acceptedSpots(f, d));
  if (lists.some((l) => l.length < 2)) return null;
  const key = JSON.stringify(lists.map((l) => l.map((s) => [s.center_x, s.center_y])));
  if (f.spotShiftKey !== key) { f.spotShiftKey = key; f.spotShift = undefined; call('spot_offset', { first: lists[0], second: lists[1] }, { quiet: true }).then((r) => { if (f.spotShiftKey === key) { f.spotShift = r; emit('insp'); } }); }
  const r = f.spotShift, ax = mapAxes(f.data[f.detector]?.map), [ux, uy] = ax.units, [nx, ny] = ax.names, name = `${detLabel(f, d2)} is shifted from ${detLabel(f, d1)}`;
  if (r === undefined) return part(name, waits('Matching the spots…'));
  if (!r) return part(name, note('Too few spots match. Both detectors must see at least two of the same spots completely.'));
  const n = r.pairs.length, d = reportPair(ax, r.dx, r.dy), de = reportPair(ax, r.dx_err, r.dy_err), c = r.change;
  const drift = c && (() => { const k = (c.along === 'x') !== ax.flip ? 0 : 1, a = reportPair(ax, ...c.from), b = reportPair(ax, ...c.to);
    return care(`The shift is not the same everywhere. Along ${ax.names[k]}, from ${fmt(c.range[0], 5)} to ${fmt(c.range[1], 5)} ${ax.units[k]}, it goes from ${told(a[0], null, ux)} to ${told(b[0], null, ux)} in ${nx} and from ${told(a[1], null, uy)} to ${told(b[1], null, uy)} in ${ny} (chance ${fmt(100 * c.p, 2)} % if it were constant). Drift during the scan or a tilt between the images would do this.`); })();
  return part(name, facts([[`In ${nx}`, told(d[0], de[0], ux)], [`In ${ny}`, told(d[1], de[1], uy)], ['Spots matched', `${n} of ${r.usable[0]} and ${r.usable[1]}`, r.pairs.map(([a, b]) => `${a} with ${b}`).join('\n')]]),
    n < 3 ? care('Only two spots matched, which can happen by chance. Check them on the map.') : null, r.rival >= n ? care(`Another shift matches ${r.rival} spots just as well. Treat this one as a guess.`) : null, drift || null,
    note('Mean over the matched spots, weighted by their errors. The ± includes how much they disagree. Spots cut by the edge are left out.'));
}
// Two spots, one of each detector, against each other.
function pairOf(f) {
  const rows = spotList(f), sel = f.spotSel.map((k) => rows.find((r) => `${r.det}:${r.spot_id}` === k)).filter(Boolean), names = f.info.detectors.map((d) => detLabel(f, d));
  const only = f.info.detectors.every((d) => acceptedSpots(f, d).length === 1), use = sel.length === 2 && sel[0].det !== sel[1].det ? sel : only ? f.info.detectors.map((d) => ({ ...acceptedSpots(f, d)[0], det: d })) : null;
  if (!use) return part('Two spots compared', note('Click a spot of one detector, then Ctrl-click one of the other.'));
  const key = use.map((s) => `${s.det}:${s.spot_id}`).join('|'), ask = (s) => ({ ...s, path: f.path, detector: s.det, source: f.spotOpts.source });
  if (f.spotCmpKey !== key) { f.spotCmpKey = key; f.spotCmp = null; call('compare_spots', { a: ask(use[0]), b: ask(use[1]), mode: f.mode }, { quiet: true }).then((r) => { if (f.spotCmpKey === key) { f.spotCmp = r; emit('insp'); } }); }
  const c = f.spotCmp, ax = mapAxes(f.data[f.detector]?.map), unit = ax.units[0] === ax.units[1] ? ax.units[0] : '', title = `Spot ${use[0].spot_id} and spot ${use[1].spot_id}`;
  if (!c) return part(title, waits('Comparing…'));
  const d = reportPair(ax, c.dx, c.dy), de = reportPair(ax, c.dx_err, c.dy_err);
  return part(title, use.some((s) => !assessSpot(s, qualityOptions(f)).accepted) ? care('This comparison includes a flagged candidate; inspect its fit before interpreting the result.') : null, facts([[`Apart in ${ax.names[0]}`, told(d[0], de[0], ax.units[0])], [`Apart in ${ax.names[1]}`, told(d[1], de[1], ax.units[1])], ['Distance', `${told(c.distance, c.distance_err, unit)}${c.distance_px ? ` (${fmt(c.distance_px, 2)} cells)` : ''}`], ['Widths', `× ${fmt(c.fwhm_major_ratio, 3)} and × ${fmt(c.fwhm_minor_ratio, 3)}`, 'Long and short axis, second spot over first'],
    ['Turned by', `${fmt(ax.flip ? -c.angle_diff : c.angle_diff, 3)}°`], ['Brightness', `× ${fmt(c.amplitude_ratio, 3)}`], ['Same shape', c.profile_correlation_note ? 'not known' : fmt(c.profile_correlation, 3), c.profile_correlation_note || 'Correlation of the cells around both spots: 1 is the same shape']]),
  note(`Second minus first, ${names.join(' and ')}. The ± is from the two fits; it leaves out drift of the stage.`));
}

// ------------------------------------------------------------------ Overlay
const PAIRS = [['Pink / teal', ['#ff0099', '#00ff99']], ['Green / magenta', ['#00f000', '#ff00ff']], ['Red / cyan', ['#ff2020', '#00ffff']]];
export function mapcmpTool(f) {
  const M = f.map, all = [...f.info.detectors.filter((d) => d !== f.detector).map((d) => [`${f.path}|${d}`, `${detLabel(f, d)}, this map`]), ...Object.values(S.files).filter((o) => o.path !== f.path && o.info.dim === 'scan2d').flatMap((o) => o.info.detectors.map((d) => [`${o.path}|${d}`, `${o.info.name.replace(/\.mat$/i, '')}, ${detLabel(o, d)}`]))];
  const now = M.compareWith ? `${M.compareWith.path}|${M.compareWith.detector}` : all[0]?.[0] || '', on = M.layout.includes('overlay');
  const show = async (patch) => { Object.assign(M, patch); await ensureOverlay(f); if (!M.layout.includes('overlay')) { M.prevLayout = M.layout; M.layout = 'maps+overlay'; } emit(); }, away = () => { M.layout = M.prevLayout || 'side'; M.prevLayout = null; emit(); }, set = (patch) => (on ? show(patch) : (Object.assign(M, patch), emit('insp')));
  if (!all.length) return [note('Two maps of the same plane can be laid over each other in two colours. Open a second map from the list first.')];
  return [
    part(head('On top', h('span', { class: `u-switch ${on ? 'on' : ''}`, role: 'switch', tabindex: '0', 'aria-checked': String(on), 'aria-label': 'Show the overlay', onclick: () => (on ? away() : show({})), onkeydown: (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); on ? away() : show({}); } } }, h('i'))),
      line('With', list(all, now, (v) => { const [path, detector] = v.split('|'); show({ compareWith: { path, detector } }); }, { label: 'Second map' }))),
    part('Colours', cards(PAIRS.map(([v, [a, b]]) => [v, v.replace(' / ', ', ').toLowerCase(), h('span', { class: 't-pair', style: `--a:${a};--b:${b}` }, h('i'), h('i'))]), M.palette, (v) => set({ palette: v }), { label: 'Two colours' }),
      line('Brightness', pick([['independent', 'Each its own'], ['shared', 'The same']], M.overlayScale, (v) => set({ overlayScale: v }))), line('Darkest part taken off', typed(M.background, (v) => set({ background: Math.min(100, Math.max(0, num(v) ?? 10)) }), { numeric: true, unit: '%', width: 76 }), { title: 'Everything below this percentile is drawn black' })),
    note('Where both are bright the colours mix to white. Different grids are drawn cell by cell, nothing is interpolated; what only one map covers stays empty in the other.'),
  ];
}
