// What you think of a run: a star, "left out", a remark. Kept with the app's settings, never in the data file.
import { call } from './api.js';
import { S, emit } from './state.js';
import { h, icon, pathRunKey, toast } from './util.js';
import { btn, iconBtn, pop, closePop, row, gap } from './ui.js';

let marks = {};
let anchored = new Map();
const NONE = { mark: '', remark: '' };
const identityOf = (path) => (S.files[path]?.info || S.library.peeks[path])?.mark_identity;
// Prefer the recorded acquisition identity. Until metadata is available, the exact path can recover the mark.
// If a file is replaced by a different recorded run, never borrow the old run's acquisition key.
export const markKey = (path) => identityOf(path) || (marks[pathRunKey(path)] ? pathRunKey(path) : anchored.get(pathRunKey(path))) || pathRunKey(path);
export const markOf = (path) => marks[markKey(path)] || marks[pathRunKey(path)] || NONE;
export const isStarred = (path) => markOf(path).mark === 'star';
export const isOut = (path) => markOf(path).mark === 'out';
export const markable = (path) => !!path && !path.startsWith('combined:');
export const starredRuns = () => Object.entries(marks).filter(([key, m]) => !key.startsWith('legacy:') && m.mark === 'star' && m.path && (!identityOf(m.path) || markKey(m.path) === key || key === pathRunKey(m.path))).map(([, m]) => m).sort((a, b) => b.at - a.at).map((m) => m.path);
export const markWords = (path) => { const m = markOf(path); return [m.mark === 'star' && 'starred', m.mark === 'out' && 'left out', m.remark].filter(Boolean).join(' '); };
export function takeMarks(all) {
  marks = all || {}; anchored = new Map();
  for (const [key, m] of Object.entries(marks)) if (key.startsWith('run:') && m.path) {
    const path = pathRunKey(m.path);
    anchored.set(path, anchored.has(path) ? null : key); // ambiguous when a path has been reused
  }
}
export async function loadMarks() { takeMarks(await call('marks_read', {}, { quiet: true }).catch(() => ({}))); }

export async function setMarks(paths, patch) {
  const runs = paths.filter(markable).map((path) => ({ key: markKey(path), path, ...patch }));
  if (!runs.length) return;
  const before = marks;
  const next = { ...marks }; for (const r of runs) {
    const fallback = pathRunKey(r.path);
    next[r.key] = { ...NONE, ...next[fallback], ...next[r.key], ...patch, at: Date.now() / 1000, path: r.path };
    if (fallback !== r.key) delete next[fallback];
    if (!next[r.key].mark && !next[r.key].remark) delete next[r.key];
  }
  takeMarks(next);
  emit();
  try { takeMarks(await call('marks_set', { runs })); } catch { takeMarks(before); }
  emit();
}
// The same key or entry again takes the mark away; of several runs, all get it unless all have it.
export function toggleMark(paths, mark) {
  const all = paths.every((p) => markOf(p).mark === mark), n = paths.length;
  if (mark === 'out' && !all) toast(`${n > 1 ? `${n} runs are` : 'This run is'} left out of averages and trends. The file${n > 1 ? 's stay' : ' stays'} as ${n > 1 ? 'they are' : 'it is'}.`);
  return setMarks(paths, { mark: all ? '' : mark });
}

export function remarkPop(anchor, paths, opts = {}) {
  const now = paths.length === 1 ? markOf(paths[0]).remark : '';
  const field = h('textarea', { class: 'u-input w-remark', rows: '3', maxlength: '2000', placeholder: 'What should you know about this run later?', 'aria-label': 'Remark' }); field.value = now;
  let over = false;
  const keep = () => { if (over) return; over = true; if (field.value.trim() !== now) setMarks(paths, { remark: field.value }); };
  const drop = () => { over = true; closePop(); };
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); keep(); closePop(); } else if (e.key === 'Escape') { e.preventDefault(); drop(); } e.stopPropagation(); });
  pop(anchor, 'remark', () => [h('h4', {}, paths.length > 1 ? `Remark on ${paths.length} runs` : 'Remark'), field,
    row(h('small', { class: 'dim' }, 'Kept in SmartFitter, not in the file'), gap(), now ? iconBtn('trash', 'Delete the remark', () => { field.value = ''; keep(); closePop(); }, { size: 14 }) : null, btn('Keep', () => { keep(); closePop(); }, { kind: 'main' }))], { cls: 'remark', done: keep, ...opts });
  field.focus(); field.setSelectionRange(now.length, now.length);
}
// For a run's menu: `at` is where the remark opens.
export function markItems(paths, at) {
  const star = paths.every(isStarred), out = paths.every(isOut), n = paths.length > 1 ? ` ${paths.length} runs` : '';
  return paths.every(markable) ? [
    { label: star ? 'Take the star off' : `Star${n}`, ic: star ? 'starred' : 'star', key: 'S', run: () => toggleMark(paths, 'star') },
    { label: out ? 'Count it again' : `Leave${n || ' it'} out`, title: 'Of averages, trends and the values of the day. The file stays as it is.', ic: 'exclude', key: 'X', run: () => toggleMark(paths, 'out') },
    { label: paths.length === 1 && markOf(paths[0]).remark ? 'Change the remark…' : 'Write a remark…', ic: 'remark', key: 'R', run: () => setTimeout(() => remarkPop(at, paths)) },
  ] : [];
}
// The small sign on a picture.
export const markSign = (path) => { const m = markOf(path).mark; return m ? h('i', { class: `run-mark is-${m}`, 'aria-label': m === 'star' ? 'Starred' : 'Left out' }, icon(m === 'star' ? 'starred' : 'exclude', 11)) : null; };
