// Everything that can be asked for by name: runs, commands, and the tools for the open file.
import { S, active, comparable } from './state.js';
import { h, mount, basename, dirname, icon } from './util.js';
import { dialog } from './dialogs.js';
import { iconBtn } from './ui.js';
import { rank } from './toolset.js';
import { runName, folderName } from './names.js';
import { picture } from './previews.js';
import { infoOf, openPath, setCompared } from './library.js';
import { markWords } from './marks.js';
import { nowKeys } from './keys.js';

let source = () => []; // app.js: () => [{ label, sub?, kbd?, words?, run }]
export const provide = (fn) => { source = fn; };
const best = (q, items, words) => items.map((it) => [rank(q, it.label, words(it)), it]).filter(([r]) => r >= 0).sort((a, b) => b[0] - a[0]);
// The options that match what is typed beside the runs: names only, so that a word from a file name does not bring them up.
export const optionsFor = (q, most = 4) => (q.length < 2 ? [] : best(q, source(), (o) => o.words || '').filter(([r]) => r > 0).slice(0, most).map(([, o]) => o));

function runsToFind() {
  const l = S.library, paths = new Set([...Object.keys(S.files), ...l.extra, ...(l.listing?.files || []).map((f) => f.path), ...(S.settings.recent_files || []).filter((p) => /\.mat$/i.test(p))]);
  return [...paths].map((p) => { const i = infoOf(p); return { path: p, label: runName(p, i), sub: folderName(basename(dirname(p))), words: `${basename(p)} ${dirname(p)} ${i.type || ''} ${i.tag || ''} ${i.notes || ''} ${markWords(p)}`, run: () => openPath(p) }; });
}
// Typed words narrow it down; arrows and Enter choose. A run can also be put on the plot of the open one, by its + or with Ctrl+Enter.
export function openFinder(start = '') {
  const field = h('input', { type: 'text', placeholder: 'Find a run or any option', 'aria-label': 'Find a run or any option', value: typeof start === 'string' ? start : '', spellcheck: 'false' }), out = h('div', { class: 'k-found', role: 'listbox' });
  let at = 0, items = [];
  const adds = (it) => { const main = active(); return it?.path && main && main.path !== it.path && !S.overlays.includes(it.path) && comparable(infoOf(it.path), main.info); };
  const go = (it, add) => { w.close(); add ? setCompared(it.path, true) : it.run(); };
  const one = (it) => { const i = items.indexOf(it); return h('div', { role: 'option', class: `k-one ${it.path ? 'is-run' : ''}`, onpointermove: () => { if (at !== i) { at = i; light(); } }, onclick: (e) => !e.target.closest('button') && go(it) },
    it.path ? picture(it.path, 'find') : null, h('span', {}, it.label), it.sub ? h('small', {}, it.sub) : null, it.kbd ? h('kbd', {}, nowKeys(it.kbd)) : null, adds(it) ? iconBtn('plus', 'Compare it on this plot (Ctrl+Enter)', () => go(it, true), { size: 14 }) : null); };
  const draw = () => {
    const q = field.value.trim(), runs = runsToFind(), options = source();
    const groups = q ? [['Runs', best(q, runs, (x) => x.words).slice(0, 30)], ['Options', best(q, options, (x) => x.words || '')]].sort((a, b) => (b[1][0]?.[0] ?? -1) - (a[1][0]?.[0] ?? -1)).map(([name, l]) => [name, l.map(([, it]) => it)])
      : [['Open now', runs.filter((x) => S.files[x.path]).slice(0, 5)], ['Options', options], ['Runs', runs.filter((x) => !S.files[x.path]).slice(0, 60)]];
    items = groups.flatMap(([, l]) => l); at = Math.max(0, Math.min(at, items.length - 1));
    mount(out, items.length ? groups.map(([name, l]) => (l.length ? [h('h4', {}, name), l.map(one)] : null)) : h('p', {}, 'Nothing by that name.')); light(true);
  };
  const light = (scroll) => out.querySelectorAll('.k-one').forEach((b, i) => { b.classList.toggle('on', i === at); b.setAttribute('aria-selected', String(i === at)); if (scroll && i === at) b.scrollIntoView({ block: 'nearest' }); });
  if (document.querySelector('.w-box.is-finder')) return;
  const w = dialog({ title: 'Find', name: 'finder', bare: true, width: 640, cls: 'is-finder', content: [h('label', { class: 'k-field' }, icon('search', 18), field), out] });
  field.addEventListener('input', () => { at = 0; draw(); });
  field.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key], it = items[at];
    if (step) { at = Math.max(0, Math.min(items.length - 1, at + step)); light(true); e.preventDefault(); } else if (e.key === 'Enter' && it) { e.preventDefault(); go(it, e.ctrlKey && adds(it)); }
    if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
  });
  draw(); field.focus(); field.select();
}
