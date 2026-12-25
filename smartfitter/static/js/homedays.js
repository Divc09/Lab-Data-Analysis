// The calendar on the start page: on which days was measured, darker for more runs. A click opens that day.
import { S, emit } from './state.js';
import { call } from './api.js';
import { h } from './util.js';
import { menuAt } from './ui.js';
import { folderName } from './names.js';
import { openFolder } from './library.js';
import { D } from './dayset.js';
import { motionOff } from './layout.js';

const WEEKS = 26, DAY = 864e5;
let days = [], asked = '', at = 0, came = false;
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const long = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), runs = (n) => `${n} run${n === 1 ? '' : 's'}`;

function want(folders) {
  const key = JSON.stringify(folders); if (!folders.length || (key === asked && Date.now() - at < 60000)) return;
  asked = key; at = Date.now();
  call('measuring_days', { folders }, { quiet: true }).then((r) => { days = r; if (S.view === 'home') emit(); }, () => {});
}
async function go(day, folder) { await openFolder(folder); Object.assign(D, { folder: S.library.folder, day: day.toDateString() }); S.view = 'day'; emit(); }

// Whole weeks up to this one, Monday on top. Pure, for the tests.
export function weeksOf(list, today = new Date(), most = WEEKS) {
  const by = new Map(list.map((d) => [d.day, d])), monday = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7);
  const last = monday(today), first = list.length ? monday(new Date(`${list[0].day}T12:00`)) : last, n = Math.min(most, Math.max(8, Math.round((last - first) / DAY / 7) + 1));
  return Array.from({ length: n }, (_, w) => Array.from({ length: 7 }, (_, i) => { const d = new Date(last.getFullYear(), last.getMonth(), last.getDate() - 7 * (n - 1 - w) + i); return { date: d, late: d > today, ...(by.get(isoOf(d)) || { n: 0 }) }; }));
}
export function measuringDays(folders) {
  want(folders); if (days.length < 2) return null;
  const weeks = weeksOf(days), most = Math.max(...weeks.flat().map((d) => d.n), 1), level = (n) => (n ? Math.max(1, Math.ceil(4 * Math.sqrt(n / most))) : 0), says = h('span', { class: 'cal-says' }), moves = !came && !motionOff(); came = true;
  const total = weeks.flat().filter((d) => d.n), usual = `${total.length} days, ${runs(total.reduce((a, d) => a + d.n, 0))}`, tell = (d) => { says.textContent = d ? `${long(d.date)}: ${runs(d.n)} in ${d.folders.map((f) => folderName(f.name)).join(', ')}` : usual; };
  tell(null);
  const cell = (d, w) => (d.late ? h('span', {}) : d.n ? h('button', { type: 'button', class: `is-${level(d.n)}`, 'aria-label': `${long(d.date)}, ${runs(d.n)}`, onpointerenter: () => tell(d), onpointerleave: () => tell(null), onfocus: () => tell(d), onblur: () => tell(null),
    onclick: (e) => (d.folders.length === 1 ? go(d.date, d.folders[0].path) : menuAt(e, 'day-folders', d.folders.slice(0, 8).map((f) => ({ label: `${folderName(f.name)}, ${runs(f.n)}`, ic: 'folder', run: () => go(d.date, f.path) })), long(d.date))) }) : h('i', {}));
  return h('section', { class: 'cal' }, h('header', {}, h('h2', {}, 'Days you measured'), says), h('div', { class: `cal-weeks ${moves ? 'comes' : ''}`, style: `--n:${weeks.length}` }, weeks.map((week, w) => { const first = week.find((d) => d.date.getDate() === 1), name = first && !first.late ? first.date : w === 0 && !weeks[1]?.some((d) => d.date.getDate() === 1) ? week[0].date : null;
    return h('div', { class: 'cal-week', style: `--w:${w}` }, h('small', {}, name ? name.toLocaleDateString('en-GB', { month: 'short' }) : ''), week.map((d) => cell(d, w))); })));
}
