// Choosing runs to lay over the open one: pictures to click, the same kind of measurement first, nearest in time first.
import { call } from './api.js';
import { S, emit, comparable, addOverlay, removeOverlay, commit, acquisitionTime, active } from './state.js';
import { h, icon, basename, dirname, toast, typeName, fmtDate, isCheckpoint, runFamily } from './util.js';
import { btn, switchLine, note, row, gap, pop } from './ui.js';
import { runName, runKind, folderName } from './names.js';
import { picture } from './previews.js';

const same = (a, b) => a.replaceAll('/', '\\').toLowerCase() === b.replaceAll('/', '\\').toLowerCase();
const infoOf = (p) => S.files[p]?.info || S.library.peeks[p] || {};
const views = new Map(); // per run: what is searched and how many are shown
const viewOf = (f) => views.get(f.path) || views.set(f.path, { q: '', all: false, n: 12, busy: false }).get(f.path);
// Where chosen runs go: over the open run, or wherever `use` puts them (has, add, remove).
const onPlot = (f) => ({ has: (p) => S.overlays.includes(p), add: (paths) => layOver(f, paths), remove: (p) => { commit('compare runs'); removeOverlay(p); } });
async function learn(paths) {
  const missing = paths.filter((p) => !S.library.peeks[p] && !S.files[p]);
  if (!missing.length) return;
  (await call('peek', { paths: missing }, { quiet: true })).forEach((i) => { S.library.peeks[i.path] = i; });
}
export async function browseOverlays(f, use = onPlot(f)) {
  const paths = await call('dialog', { kind: 'open_files', title: 'Runs to compare', directory: S.library.folder || dirname(f.path) });
  if (!paths?.length) return;
  await learn(paths); await use.add(paths);
}
async function layOver(f, paths) {
  const v = viewOf(f); if (v.busy) return;
  commit('compare runs'); v.busy = true;
  for (const p of paths) { try { await addOverlay(p, f); } catch (e) { toast(`${basename(p)} cannot be laid over this run: ${e.message}`, 'err'); } }
  v.busy = false; emit();
}
// Every run that can be laid over f, in the order it should be offered.
export function comparableRuns(f, { q = '', all = false } = {}, use = null) {
  const mine = acquisitionTime(f.info, f.path), words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const every = [...new Set([...Object.keys(S.files), ...S.library.extra, ...S.overlays, ...(S.library.listing?.files || []).map((r) => r.path)])].filter((p) => use || !same(p, f.path)), finals = new Set([f.path, ...every].filter((p) => !isCheckpoint(p)).map(runFamily));
  return every.filter((p) => !isCheckpoint(p) || !finals.has(runFamily(p)) || (use ? use.has(p) : S.overlays.includes(p))).map((p) => ({ p, i: infoOf(p) }))
    .filter(({ p, i }) => !i.error && (f.info.type ? comparable(i, f.info) : i.dim && (use?.maps || i.dim !== 'scan2d')) && (all || !f.info.type || i.type === f.info.type) && words.every((w) => `${p} ${runName(p, i)} ${typeName(i.type)}`.toLowerCase().includes(w)))
    .map((r) => ({ ...r, away: Math.abs(acquisitionTime(r.i, r.p) - mine), on: use ? use.has(r.p) : S.overlays.includes(r.p) })).sort((a, b) => (a.away || 0) - (b.away || 0));
}
// The choice itself, for the Compare tool and the small window over the plot. draw() shows it again.
export function runPicker(f, draw, own = null) {
  const use = own || onPlot(f), v = viewOf(f), runs = comparableRuns(f, v, own), shown = runs.slice(0, v.n);
  const count = {}; for (const r of shown) count[dirname(r.p)] = (count[dirname(r.p)] || 0) + 1;
  const most = Object.keys(count).sort((a, b) => count[b] - count[a])[0]; // only runs from elsewhere say where they are
  learn((S.library.listing?.files || []).map((r) => r.path).slice(0, 400)).then(() => { if (!v.learned) { v.learned = true; draw(); } }).catch(() => {});
  const when = (r) => { const t = acquisitionTime(r.i, r.p); return Number.isFinite(t) ? `${fmtDate(t / 1000)} ${new Date(t).toTimeString().slice(0, 5)}` : ''; };
  const flip = async (r) => { if (v.busy) return; if (r.on) use.remove(r.p); else await use.add([r.p]); draw(); };
  const find = h('label', { class: 'u-find-in' }, icon('search', 14), h('input', { type: 'search', placeholder: 'Find a run', value: v.q, 'aria-label': 'Find a run to compare', oninput: (e) => { v.q = e.target.value; v.n = 12; draw(); } }));
  return [row(find, btn('From disk…', async () => { await browseOverlays(f, use); draw(); })),
    shown.length ? h('div', { class: 't-runs', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Runs to compare' }, shown.map((r) => h('button', { type: 'button', role: 'option', 'aria-selected': String(r.on), class: r.on ? 'on' : '', title: `${r.p}\n${when(r)}`, onclick: () => flip(r) },
      picture(r.p, 'pick'), h('b', {}, runName(r.p, r.i)), h('small', {}, [r.i.type !== f.info.type && !runKind(r.i) ? typeName(r.i.type) : '', dirname(r.p) !== most ? folderName(basename(dirname(r.p))) : '', when(r)].filter(Boolean).join(', ')))))
      : note(v.q ? 'No run fits these words.' : 'No other run of this kind in this folder.'),
    row(runs.length > shown.length ? btn(`Show more (${runs.length - shown.length})`, () => { v.n += 24; draw(); }) : null, shown.filter((r) => !r.on).length > 1 && v.q ? btn(`Add these ${shown.filter((r) => !r.on).length}`, async () => { await use.add(shown.filter((r) => !r.on).map((r) => r.p)); draw(); }) : null),
    f.info.type ? switchLine('Other kinds of measurement too', v.all, (all) => { v.all = all; v.n = 12; draw(); }) : null];
}
export function openOverlayPicker(f, anchor) {
  const at = anchor?.getBoundingClientRect ? anchor : document.querySelector('.pc-pair, .pc-head') || document.body;
  pop(at, 'runs-to-compare', (draw) => [h('div', { class: 'u-head' }, h('b', {}, 'Compare with'), gap(), S.overlays.length ? btn('Only this run', () => { commit('compare runs'); S.overlays = []; emit(); draw(); }) : null), ...runPicker(f, () => { if (active() === f) draw(); })], { cls: 'is-wide', focus: false })?.querySelector('input')?.focus();
}
