// Look: how the plot is drawn and saved. The full plot editor has the rest.
import { S, commit, emit, errorBars } from './state.js';
import { call } from './api.js';
import { h, num, toast } from './util.js';
import { btn, iconBtn, line, switchLine, pick, list, cards, typed, note, row, gap, part, head, more, pop, actions } from './ui.js';
import { kindOf } from './fitting.js';
import { baseStyle, PRESETS } from './plotstyle.js';
import { xTitle, yTitle } from './plot1d.js';
import { unitOptions } from './unitdisplay.js';
import { isNormalizedT1, isDirectT1, t1Normalization, displaySpace } from './fitdisplay.js';
import { applyPreset, applyStyle, portableStyle } from './ploteditor.js';
import { noiseText } from './science.js';

const DRAWN = [['both', 'Both'], ['pts', 'Points'], ['line', 'Line']];
// A tiny plot in the proportions and weights of a preset.
function presetPicture(p) {
  const W = 72, H = 46, k = Math.min(W / p.width_in, H / p.height_in) * .96, w = p.width_in * k, ht = p.height_in * k, x0 = (W - w) / 2 + 5, y0 = (H + ht) / 2 - 5, X = (t) => x0 + 3 + t * (w - 11), Y = (t) => y0 - 3 - (1 - Math.exp(-3 * t)) * (ht - 13), r = p.marker / 4;
  const dots = Array.from({ length: 9 }, (_, i) => (i + .5) / 9).map((t, i) => `<circle cx="${X(t).toFixed(1)}" cy="${(Y(t) + (i % 2 ? 1.4 : -1.3)).toFixed(1)}" r="${r}" fill="var(--d1)"/>`).join('');
  return h('span', { class: 't-preset plots', html: `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="M${x0} ${(H - ht) / 2 + 2}V${y0}H${x0 + w - 6}" fill="none" stroke="var(--mute)" stroke-width="${p.base / 14}"/>${dots}<path d="M${Array.from({ length: 20 }, (_, i) => i / 19).map((t) => `${X(t).toFixed(1)} ${Y(t).toFixed(1)}`).join('L')}" fill="none" stroke="var(--dfit)" stroke-width="${p.line * .9}"/></svg>` });
}
export const presetCards = (f) => cards(Object.entries(PRESETS).map(([v, p]) => [v, { presentation: 'Slides', paper: 'Paper', dense: 'Dense' }[v] || v, presetPicture(p), `${p.width_in} × ${p.height_in} in`]), baseStyle(f.style).preset, (v) => applyPreset(f, v), { label: 'Style' });
// What the error bars are, and how they are drawn. Also used by the plot editor.
export function errorLines(f) {
  const p = f.data[f.detector]?.proc, noise = f.data[f.detector]?.noise, set = (patch) => { commit('error bars'); Object.assign(f, patch); f.layers.band = true; emit(); };
  if (!p?.sem && !p?.shot) return [note('This file has neither iterations nor photon counts, so there is no error to draw.')];
  return [line('Error drawn as', pick([['none', 'Nothing'], ['band', 'Band'], ['bars', 'Bars']], f.layers.band ? f.errorMode : 'none', (v) => { if (v === 'none') { commit('error bars'); f.layers.band = false; emit(); } else set({ errorMode: v }); })),
    p.sem && p.shot ? line('It is', pick([['sem', 'the spread'], ['shot', 'shot noise']], errorBars(f.data[f.detector], f.errorSource).kind, (errorSource) => set({ errorSource })), { title: 'The spread: how much the iterations differ, so drift counts too, but rough with few iterations.\nShot noise: from the photons counted at each point, the least error possible.' }) : null,
    noise ? note(noiseText(noise)) : null];
}
let copied = null;
const setTemplates = async (next) => { S.settings = await call('settings_set', { patch: { style_templates: next } }, { quiet: true }); emit(); };
function styles(f) {
  const own = S.settings.style_templates || {}, names = Object.keys(own), same = Object.values(S.files).filter((o) => o !== f && kindOf(o) === kindOf(f));
  const menu = (e) => pop(e.currentTarget, 'styles', (draw) => [actions([
    { label: 'Copy this style', run: () => { copied = portableStyle(f.style); toast('Style copied'); } }, copied ? { label: 'Paste the copied style', run: () => applyStyle([f], copied) } : null,
    same.length ? { label: `Use it for the ${same.length} other open plot${same.length > 1 ? 's' : ''} of this kind`, run: () => { applyStyle(same, f.style, 'style for all'); toast(`Style applied to ${same.length} open plot${same.length > 1 ? 's' : ''}`, 'ok'); } } : null, null,
    ...names.map((n) => ({ label: n, note: 'saved', run: () => applyStyle([f], own[n], `style ${n}`) }))].filter((x, i, a) => x || (x === null && names.length && i < a.length - 1))),
    row(typed('', (v) => { const name = v.trim(); if (name) setTemplates({ ...own, [name]: portableStyle(f.style) }).then(() => { toast(`Style saved as ${name}`, 'ok'); draw(); }); }, { placeholder: 'Save as…', width: 150, 'aria-label': 'Name of the saved style' })),
    names.length ? more('styles-gone', 'Forget a saved style', names.map((n) => line(n, iconBtn('close', `Forget ${n}`, () => { const next = { ...own }; delete next[n]; setTemplates(next).then(draw); }, { size: 13 })))) : null], { end: true });
  return btn('Styles', menu, { title: 'Copy, paste and save the look of a plot. Titles and limits stay with their plot.' });
}
function placeOfLegend(f, s) {
  const now = !f.layers.legend ? 'hidden' : s.legend.x != null ? 'own' : s.legend.pos || 'auto';
  const set = (v) => { commit('legend'); if (v === 'hidden') f.layers.legend = false; else { f.layers.legend = true; f.style.legend = { ...(f.style.legend || {}), pos: v, x: null, y: null }; } emit(); };
  return line('Legend', list([['auto', 'where there is room'], ['ul', 'upper left'], ['ur', 'upper right'], ['ll', 'lower left'], ['lr', 'lower right'], ['outside', 'beside the plot'], ['hidden', 'hidden'], ...(now === 'own' ? [['own', 'where you put it']] : [])], now, (v) => v !== 'own' && set(v), { label: 'Legend' }), { title: 'You can also drag it on the plot' });
}
export function lookTool(f) {
  const st = f.style, s = baseStyle(st), k = kindOf(f), one = k === '1d', set = (patch) => { commit('look of the plot'); Object.assign(st, patch); emit(); }, axis = (a, patch) => set({ [a]: { ...(st[a] || {}), ...patch } }), flip = (key, label, o) => switchLine(label, !!f.layers[key], (v) => { commit(label); f.layers[key] = v; emit(); }, o);
  const fit = f.fit[f.detector], t1 = isNormalizedT1(fit) || isDirectT1(fit), D = (f.display ||= {}), shown = (patch) => { commit('display'); Object.assign(D, patch); emit(); };
  const end = (a, i) => typed(st[a]?.[i ? 'max' : 'min'] ?? '', (v) => axis(a, { min: st[a]?.min ?? null, max: st[a]?.max ?? null, [i ? 'max' : 'min']: num(v) }), { numeric: true, width: 84, placeholder: 'auto', 'aria-label': `${a.toUpperCase()} ${i ? 'to' : 'from'}` });
  const limits = (a, label) => row(h('span', { class: 'u-label' }, label), gap(), end(a, 0), h('span', { class: 't-to' }, 'to'), end(a, 1));
  return [
    part(null, line('Data as', pick(DRAWN, f.styleMode, (v) => { commit('data drawn as'); f.styleMode = v; emit(); })),
      one ? line('X in', list(unitOptions(f.info.x_unit), D.xunit || 'auto', (xunit) => shown({ xunit }), { label: 'Unit of the x axis' }), { title: 'Only drawn so. The fit stays in the unit of the file.' }) : null,
      t1 ? line('T1 shown', pick([['original', 'As measured', '', !isDirectT1(fit) && !t1Normalization(fit)], ['normalized', isDirectT1(fit) ? 'As a decay' : 'From 1 to 0']], displaySpace(f), (v) => { commit('T1 shown as'); f.display = { ...f.display, t1: v }; f.yrange = null; if (st.y) { st.y.min = null; st.y.max = null; } emit(); }), { title: 'Only drawn so. The fit does not change.' }) : null),
    one ? part(null, errorLines(f)) : null,
    part('Titles', line('Title', typed(st.title || '', (title) => set({ title }), { placeholder: 'none', width: 190 })), line('Along x', typed(st.x?.title ?? '', (title) => axis('x', { title: title || undefined }), { placeholder: xTitle(f), width: 190 })), line('Along y', typed(st.y?.title ?? '', (title) => axis('y', { title: title || undefined }), { placeholder: k === 'tt' ? 'automatic' : yTitle(f), width: 190 })),
      note('Or double-click a title on the plot.')),
    part(head('Axes', st.x?.min != null || st.x?.max != null || st.y?.min != null || st.y?.max != null ? btn('Automatic', () => set({ x: { ...(st.x || {}), min: null, max: null }, y: { ...(st.y || {}), min: null, max: null } })) : null), limits('x', 'X from'), limits('y', 'Y from'),
      switchLine('Grid', s.grid, (grid) => set({ grid })), switchLine('Ticks on all sides', s.mirror, (mirror) => set({ mirror }))),
    part('On the plot', placeOfLegend(f, s), one ? line('Results', pick([['off', 'Off'], ['compact', 'Short'], ['pm', 'With errors']], !f.layers.results ? 'off' : s.results.format === 'pm' ? 'pm' : 'compact', (v) => { commit('results on the plot'); f.layers.results = v !== 'off'; st.results = { ...(st.results || {}), format: v === 'pm' ? 'pm' : 'sig4' }; emit(); })) : null,
      one ? flip('res', 'Residuals below', { title: 'What is left after the curve is taken away' }) : null),
    part(head('Style', styles(f)), presetCards(f),
      row(h('span', { class: 'u-label' }, 'Size when saved'), gap(), typed(s.width_in, (v) => set({ width_in: num(v) || 8.5 }), { numeric: true, width: 52, 'aria-label': 'Width in inches' }), h('span', { class: 't-to' }, '×'), typed(s.height_in, (v) => set({ height_in: num(v) || 5.5 }), { numeric: true, unit: 'in', width: 66, 'aria-label': 'Height in inches' })),
      line('Sharpness', typed(s.dpi, (v) => set({ dpi: num(v) || 300 }), { numeric: true, unit: 'dpi', width: 82 }))),
    one ? more('look-display', 'Turn over, scale and shift', switchLine('Upside down', !!D.invert, (invert) => shown({ invert }), { title: 'Draws dips as peaks and peaks as dips' }), line('Stretch x by', typed(D.xscale ?? 1, (v) => shown({ xscale: num(v) || 1 }), { numeric: true, unit: '×', width: 82 })), line('Shift x by', typed(D.xoffset ?? 0, (v) => shown({ xoffset: num(v) ?? 0 }), { numeric: true, unit: f.info.x_unit || '', width: 104 })), note('Only drawn so. The fit and all saved numbers stay in the unit of the file.')) : null,
    row(btn('Everything else…', () => { S.editor.open = true; emit(); }, { kind: 'line', ic: 'edit', title: 'The plot editor: each series, ticks, texts, arrows, insets' })),
  ];
}
