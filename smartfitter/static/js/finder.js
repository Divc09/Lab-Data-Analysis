// Everything that can be asked for by name: runs, commands, and the tools for the open file.
import { S } from './state.js';
import { h, mount, modal, basename, dirname, icon } from './util.js';
import { rank } from './toolset.js';
import { runName, folderName } from './names.js';
import { picture } from './previews.js';
import { infoOf, openPath } from './library.js';

let source = () => []; // app.js: () => [{ label, sub?, kbd?, words?, run }]
export const provide = (fn) => { source = fn; };
const best = (q, items, words) => items.map((it) => [rank(q, it.label, words(it)), it]).filter(([r]) => r >= 0).sort((a, b) => b[0] - a[0]);
// The options that match what is typed beside the runs: names only, so that a word from a file name does not bring them up.
export const optionsFor = (q, most = 4) => (q.length < 2 ? [] : best(q, source(), (o) => o.words || '').filter(([r]) => r > 0).slice(0, most).map(([, o]) => o));

function runsToFind() {
  const l = S.library, paths = new Set([...Object.keys(S.files), ...l.extra, ...(l.listing?.files || []).map((f) => f.path), ...(S.settings.recent_files || []).filter((p) => /\.mat$/i.test(p))]);
  return [...paths].map((p) => { const i = infoOf(p); return { path: p, label: runName(p, i), sub: folderName(basename(dirname(p))), words: `${basename(p)} ${dirname(p)} ${i.type || ''} ${i.tag || ''} ${i.notes || ''}`, run: () => openPath(p) }; });
}
export function openFinder(start = '') {
  if (document.querySelector('.modal.finder')) return;
  const field = h('input', { type: 'text', placeholder: 'Find a run or any option', 'aria-label': 'Find a run or any option', value: typeof start === 'string' ? start : '', spellcheck: 'false' }), out = h('div', { class: 'finder-list' });
  let at = 0, items = [];
  const go = (it) => { box.close(); it.run(); };
  const draw = () => {
    const q = field.value.trim(), runs = runsToFind(), options = source();
    const groups = q ? [['Runs', best(q, runs, (x) => x.words).slice(0, 30)], ['Options', best(q, options, (x) => x.words || '')]].sort((a, b) => (b[1][0]?.[0] ?? -1) - (a[1][0]?.[0] ?? -1)).map(([t, l]) => [t, l.map(([, it]) => it)])
      : [['Open now', runs.filter((x) => S.files[x.path]).slice(0, 5)], ['Options', options], ['Runs', runs.filter((x) => !S.files[x.path]).slice(0, 60)]];
    items = groups.flatMap(([, l]) => l); at = Math.max(0, Math.min(at, items.length - 1));
    mount(out, items.length ? groups.map(([title, l]) => (l.length ? [h('h4', {}, title), l.map((it) => { const i = items.indexOf(it); return h('button', { type: 'button', tabindex: '-1', class: `${it.path ? 'has-pic' : ''} ${i === at ? 'on' : ''}`, onpointermove: () => { if (at !== i) { at = i; light(); } }, onclick: () => go(it) },
      it.path ? picture(it.path, 'find') : null, h('span', {}, it.label), it.sub ? h('small', {}, it.sub) : null, it.kbd ? h('kbd', {}, it.kbd) : null); })] : null)) : h('p', { class: 'u-note' }, 'Nothing by that name.'));
    light(true);
  };
  const light = (scroll) => out.querySelectorAll('button').forEach((b, i) => { b.classList.toggle('on', i === at); if (scroll && i === at) b.scrollIntoView({ block: 'nearest' }); });
  const box = modal(h('div', { class: 'finder-in' }, h('label', {}, icon('search', 17), field), out), { className: 'finder' });
  field.addEventListener('input', () => { at = 0; draw(); });
  field.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (step) { at = Math.max(0, Math.min(items.length - 1, at + step)); light(true); e.preventDefault(); } else if (e.key === 'Enter' && items[at]) { e.preventDefault(); go(items[at]); }
    if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
  });
  draw(); field.focus();
}
