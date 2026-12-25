import { parseNumber } from './numeric.js';
// Small DOM + formatting helpers shared by every view.

// Views pass optional children (cond ? node : null) and arrays to append(); make the
// native Element.append skip null/false and flatten arrays instead of printing "null".
const nativeAppend = Element.prototype.append;
Element.prototype.append = function append(...nodes) {
  nativeAppend.apply(this, nodes.flat(Infinity).filter((n) => n !== null && n !== undefined && n !== false));
};

export function h(tag, props = {}, ...children) {
  const el = tag === 'frag' ? document.createDocumentFragment() : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k === 'disabled') el.disabled = !!v;
    else if (k === 'selected') el.selected = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(target, ...children) {
  target.replaceChildren();
  append(target, children);
}

export const $ = (sel, root = document) => root.querySelector(sel);

// SVG icons (inline stroke icons, currentColor)
const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  folder: '<path d="M3 7h6l2 2h10v10H3z"/>',
  open: '<path d="M3 7h6l2 2h10v10H3z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  filter: '<path d="M4 6.500h16M7 12h10M10 17.500h4"/>', dots: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
  zoom: '<circle cx="10" cy="10" r="6"/><path d="M20 20l-5.5-5.5M10 7v6M7 10h6"/>',
  pan: '<path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3"/>',
  measure: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>', swap: '<path d="M8 4v15M4.500 15.500L8 19l3.500-3.500M16 20V5M12.500 8.500L16 5l3.500 3.500"/>',
  chevL: '<path d="M15 18l-6-6 6-6"/>',
  chevR: '<path d="M9 18l6-6-6-6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  refresh: '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  logo: '<rect x="2.5" y="2.5" width="19" height="19" rx="5"/><path d="M5.5 14c1.5-6 3-6 4.5 0s3 6 4.5 0 3-6 4-1"/>',
  clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>',
  star: '<path d="M12 4l2.500 5.200 5.700.800-4.100 4 1 5.700-5.100-2.700-5.100 2.700 1-5.700-4.100-4 5.700-.800z"/>',
  starred: '<path fill="currentColor" d="M12 4l2.500 5.200 5.700.800-4.100 4 1 5.700-5.100-2.700-5.100 2.700 1-5.700-4.100-4 5.700-.800z"/>',
  analyze: '<path d="M4 4v16h16"/><path d="M7 15c2-7 4-8 6-4s3 3 6-4"/>',
  compare: '<path d="M4 17c3-9 6-11 9-6 2 3 4 3 7-2"/><path d="M4 20c4-5 8-6 16-5" opacity=".55"/>',
  figure: '<rect x="3.5" y="4" width="7.5" height="16" rx="1.5"/><rect x="14" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="14" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  day: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  play: '<path d="M8 5.500v13l11-6.500z"/>', pause: '<path d="M8.500 5.500v13M15.500 5.500v13"/>',
  stack: '<path d="M12 4l8.5 4.5L12 13 3.500 8.500z"/><path d="M4 13l8 4.200 8-4.200"/><path d="M4 17l8 4 8-4" opacity=".55"/>',
  autofind: '<circle cx="12" cy="12" r="6.500"/><path d="M12 2.500v5M12 16.500v5M2.500 12h5M16.500 12h5"/>',
  batch: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 6l1.200 1.200L7.500 5M4 12l1.200 1.200L7.500 11M4 18l1.200 1.200L7.500 17"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600L7 7M17 17l1.400 1.400M5.600 18.400L7 17M17 7l1.400-1.400"/>',
  moon: '<path d="M20 14.500A8 8 0 119.500 4a6.500 6.500 0 0010.500 10.500z"/>',
  model: '<path d="M3 19C8 19 8 6 20 5"/>', result: '<path d="M4 18h16M7 13l3-5 3 3 4-7"/>', start: '<path d="M6 4v16M18 4v16M6 12h12"/><path d="M9 9l-3 3 3 3M15 9l3 3-3 3"/>',
  checks: '<path d="M5 12.500l4.500 4.500L19 7"/>', plan: '<circle cx="12" cy="13" r="7.500"/><path d="M12 9v4.500l3 1.500M9 2.500h6"/>', iters: '<path d="M4 6h16M4 10h16M4 14h16M4 18h10"/>',
  process: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.500"/><circle cx="8" cy="17" r="2.500"/>', look: '<path d="M5 4v15h15"/><path d="M9.500 15v-4M13.500 15V8M17.500 15v-6"/>', layers: '<path d="M12 4l8.500 4.500L12 13 3.500 8.500z"/><path d="M4 13l8 4.200 8-4.200"/>',
  exclude: '<path stroke-dasharray="3 2.5" d="M4 5h16v14H4z"/><path d="M9.500 9.500l5 5M14.500 9.500l-5 5"/>', table: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M4 14.500h16M10 5v14"/>',
  export: '<path d="M12 15V4M8 8l4-4 4 4M5 14v5h14v-5"/>', info: '<circle cx="12" cy="12" r="8.500"/><path d="M12 11.500V16M12 8v.01"/>', windows: '<path d="M4 5h5v14H4zM15 5h5v14h-5z"/>', steps: '<path d="M3 7h6v5h6v5h6"/>',
  mapshow: '<rect x="4" y="4" width="16" height="16" rx="1.500"/><path d="M4 12h16M12 4v16"/>', cuts: '<path d="M4 9h16M9 4v16"/>', customize: '<path d="M4 20l9-9"/><path d="M14.500 4.500l1 2.500 2.500 1-2.500 1-1 2.500-1-2.500-2.500-1 2.500-1z"/><path d="M19.500 13v3M18 14.500h3"/>',
  paneL: '<rect x="3.500" y="5" width="17" height="14" rx="3"/><path d="M9.500 5v14"/>', paneR: '<rect x="3.500" y="5" width="17" height="14" rx="3"/><path d="M14.500 5v14"/>', paneB: '<rect x="3.500" y="5" width="17" height="14" rx="3"/><path d="M3.500 13.500h17"/>', popout: '<path d="M10 5H5v14h14v-5"/><path d="M14 4h6v6M20 4l-9 9"/>', flip: '<path d="M7 7h13M17 4l3 3-3 3M17 17H4M7 14l-3 3 3 3"/>',
  drag: '<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01"/>',
};
export function icon(name, size = 16, stroke = 'currentColor') {
  const span = document.createElement('span');
  span.style.display = 'inline-flex';
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return span;
}

// ---- formatting ----
export function fmt(v, digits = 4) {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  if (typeof v !== 'number') return String(v);
  if (!Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(Math.max(1, digits - 2)).replace('e', 'e');
  return Number(v.toPrecision(digits)).toString();
}
export function fmtFixed(v, d = 2) { return v === null || v === undefined || !Number.isFinite(v) ? '–' : v.toFixed(d); }
// Value with uncertainty, rounded to the uncertainty's first two significant digits.
export function fmtPm(v, e) {
  if (v === null || v === undefined) return '–';
  if (!e || !Number.isFinite(e) || e <= 0) return fmt(v, 5);
  const p = Math.floor(Math.log10(e)) - 1;
  if (Math.abs(v) >= 1e6 || Math.max(Math.abs(v), e) < 1e-3 || p < -8) return `${v.toExponential(3)} ± ${e.toExponential(1)}`;
  const d = Math.max(0, -p);
  return `${v.toFixed(d)} ± ${e.toFixed(d)}`;
}
export function fmtCounts(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(1) + 'k';
  return Number(v.toPrecision(4)).toString();
}
// Times are 24-hour everywhere, like the stamps in the file names and the plot axes.
export function fmtTime(sec) {
  const d = new Date(sec * 1000);
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
// "2026-12-17 01:41:05" (local): sorts as text and spreadsheets read it as a time.
export function fmtStamp(sec) {
  const d = new Date(sec * 1000), two = (v) => String(v).padStart(2, '0');
  return Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}` : '';
}
export function fmtDate(sec) {
  const d = new Date(sec * 1000);
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
export const basename = (p) => (p || '').split(/[\\/]/).pop();
// File names without the "_…" parts that all of them end in (and, with `both`, start with): 1218_0238_Dry1… and
// 1218_0240_DBLK1… for two long names that differ in one word.
export function dropShared(names, both = false) {
  const split = names.map((n) => String(n).split('_')), distinct = new Set(names).size, least = Math.min(...split.map((s) => s.length));
  if (distinct < 2) return [...names];
  const run = (at) => { let k = 0; while (k < least - 1 && new Set(split.map((s) => at(s, k))).size === 1) k++; return k; };
  const tail = run((s, k) => s[s.length - 1 - k]), head = both ? Math.min(run((s, k) => s[k]), least - 1 - tail) : 0;
  const out = split.map((s) => `${head ? '…' : ''}${s.slice(head, s.length - tail).join('_')}${tail ? '…' : ''}`);
  return new Set(out).size === distinct ? out : [...names];
}
// Names of at most about `max` characters, longer where needed so that different names stay different. What they
// share goes first; only then are they cut in the middle.
export function shortNames(full, max = 26) {
  const fits = (list) => list.every((n) => n.length <= max);
  const names = [full, dropShared(full), dropShared(full, true)].find(fits) || dropShared(full, true);
  const cut = (n, m) => (n.length <= m ? n : `${n.slice(0, Math.ceil((m - 1) * 0.55))}…${n.slice(-Math.floor((m - 1) * 0.45))}`);
  const all = [...new Set(names)];
  for (let m = max; ; m += 4) {
    const short = new Map(all.map((n) => [n, cut(n, m)]));
    if (new Set(short.values()).size === all.length) return names.map((n) => short.get(n));
  }
}
export const dirname = (p) => { const parts = (p || '').split(/[\\/]/); parts.pop(); return parts.join('\\'); };
export const stem = (p) => basename(p).replace(/\.[^.]+$/, '');
export const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
export const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const num = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/[^\d.eE+\-−]/g, '').replace('−', '-')); return Number.isFinite(n) ? n : null; };

// ---- feedback ----
// Short "it worked" messages go to one line in the status bar, where they cover nothing. Everything else pops up.
let okLine = null, okTimer = 0;
export const statusLine = () => (okLine = okLine || h('span', { class: 'status-msg', role: 'status' }));
export function toast(msg, kind = '', ms = 3800) {
  if (kind === 'ok' && okLine?.isConnected && !document.querySelector('.modal-back') && String(msg).length <= 110 && !String(msg).includes('\n')) {
    okLine.textContent = String(msg); okLine.title = String(msg);
    okLine.classList.remove('show'); void okLine.offsetWidth; okLine.classList.add('show'); // restart the highlight
    clearTimeout(okTimer); okTimer = setTimeout(() => { okLine.textContent = ''; okLine.classList.remove('show'); }, ms * 2);
    return;
  }
  let box = document.querySelector('.toasts');
  if (!box) { box = h('div', { class: 'toasts' }); document.body.appendChild(box); }
  // Repeats of a visible message refresh it (with a ×n count) instead of stacking; at most 3 non-error notices show.
  const same = [...box.children].find((c) => c.dataset.msg === String(msg) && c.dataset.kind === kind);
  if (same) {
    same.dataset.count = String(Number(same.dataset.count || 1) + 1);
    same.textContent = `${msg} ×${same.dataset.count}`;
    clearTimeout(same._timer); same._timer = setTimeout(() => same.remove(), kind === 'err' ? Math.max(ms, 8000) : ms);
    return;
  }
  const t = h('div', { class: `toast ${kind}`, role: kind === 'err' ? 'alert' : 'status', title: 'Click to dismiss', onclick: () => t.remove() }, msg);
  t.dataset.msg = String(msg); t.dataset.kind = kind;
  box.appendChild(t);
  const calm = [...box.children].filter((c) => c.dataset.kind !== 'err');
  while (calm.length > 3) calm.shift().remove();
  t._timer = setTimeout(() => t.remove(), kind === 'err' ? Math.max(ms, 8000) : ms);
}

// Persistent error tray: failed operations stay listed until dismissed, with Details (server message and
// trace), Copy diagnostics, and Retry when the caller can redo the whole user action (not just the request).
const errorLog = [];
export const errors = () => errorLog.slice();
export function reportError({ title, message, trace = '', context = null, retry = null }) {
  const entry = { id: `${Date.now()}-${errorLog.length}`, at: new Date(), title, message, trace, context, retry };
  const same = errorLog.find((e) => e.title === title && e.message === message);
  if (same) { same.count = (same.count || 1) + 1; same.at = entry.at; same.retry = retry || same.retry; }
  else errorLog.push(entry);
  renderErrorTray();
  return same || entry;
}
export function dismissError(id) {
  const i = errorLog.findIndex((e) => e.id === id);
  if (i >= 0) errorLog.splice(i, 1);
  renderErrorTray();
}
function diagnostics(e) {
  return [`SmartFitter error · ${e.at.toLocaleString()}`, `${e.title}: ${e.message}`,
    e.context ? `Context: ${JSON.stringify(e.context)}` : '', e.trace ? `Trace:\n${e.trace}` : ''].filter(Boolean).join('\n');
}
function renderErrorTray() {
  let tray = document.querySelector('.error-tray');
  if (!errorLog.length) { tray?.remove(); return; }
  if (!tray) { tray = h('div', { class: 'error-tray', role: 'region', 'aria-label': 'Errors' }); document.body.appendChild(tray); }
  tray.replaceChildren(...errorLog.slice(-4).map((e) => {
    const details = h('pre', { class: 'error-details', hidden: true }, diagnostics(e));
    return h('div', { class: 'error-item', role: 'alert' },
      h('div', { class: 'error-head' }, h('b', {}, e.title), e.count > 1 ? h('span', { class: 'dim' }, ` ×${e.count}`) : null, h('span', { class: 'sp' }),
        h('button', { class: 'btn sm', title: 'Dismiss', 'aria-label': 'Dismiss error', onclick: () => dismissError(e.id) }, '×')),
      h('div', { class: 'error-msg' }, e.message),
      h('div', { class: 'row', style: 'gap:6px' },
        e.retry ? h('button', { class: 'btn sm primary', onclick: async () => { dismissError(e.id); try { await e.retry(); } catch { /* a new entry reports it */ } } }, 'Retry') : null,
        h('button', { class: 'btn sm', onclick: () => { details.hidden = !details.hidden; } }, 'Details'),
        h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(diagnostics(e)).then(() => toast('Diagnostics copied'), () => {}) }, 'Copy')),
      details);
  }), errorLog.length > 4 ? h('div', { class: 'dim', style: 'font-size:11px' }, `${errorLog.length - 4} earlier error(s) hidden`) : '');
}

export function modal(content, { onClose, className = '' } = {}) {
  const back = h('div', { class: 'modal-back' });
  const before = document.activeElement;
  const box = h('div', { class: `modal ${className}`, role: 'dialog', 'aria-modal': 'true', tabindex: '-1' });
  box.append(content);
  back.append(box);
  const close = () => {
    if (!back.isConnected) return;
    back.remove(); document.removeEventListener('keydown', esc, true); onClose && onClose();
    if (before?.isConnected) before.focus?.({ preventScroll: true });
  };
  // Keys belong to the window on top: Esc closes only that one, and Tab stays inside it.
  const esc = (e) => {
    if ([...document.querySelectorAll('.modal-back')].pop() !== back) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key !== 'Tab') return;
    const all = [...box.querySelectorAll('button,input,select,textarea,summary,a[href]')].filter((x) => !x.disabled && x.offsetParent);
    const end = e.shiftKey ? all[0] : all[all.length - 1];
    if (all.length && (document.activeElement === end || !box.contains(document.activeElement))) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0]).focus(); }
  };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', esc, true);
  document.body.append(back);
  const title = box.querySelector('h2');
  if (title) box.setAttribute('aria-label', title.textContent);
  box.focus({ preventScroll: true });
  return { close, box };
}

// Every window over the page starts the same way: what it is, its own actions, and a cross.
export const dialogHead = (title, close, { sub = '', actions = null } = {}) => h('div', { class: 'dlg-head' },
  h('div', { class: 'dlg-title' }, h('h2', { class: 'ellip', title }, title), sub ? h('div', { class: 'ellip dim', title: sub }, sub) : null), actions,
  h('button', { class: 'ibtn', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => close() }, icon('close', 14)));

// A question before something is lost. `buttons` are [label, run, kind]; Cancel comes first and holds the focus.
export function confirmBox(title, text, buttons) {
  const cancel = h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel');
  const m = modal(h('div', { class: 'dlg' }, h('h2', {}, title), h('div', { class: 'dlg-text' }, text),
    h('div', { class: 'dlg-foot' }, cancel, buttons.map(([label, run, kind = '']) => h('button', { class: `btn ${kind}`, onclick: () => { m.close(); run(); } }, label)))), { className: 'confirm' });
  cancel.focus();
  return m;
}

export function contextMenu(x, y, items) {
  document.querySelectorAll('.ctx').forEach((m) => m.remove());
  const menu = h('div', { class: 'ctx', style: { left: `${x}px`, top: `${y}px` } },
    items.filter(Boolean).map((it) => h('button', { disabled: !!it.disabled, onclick: () => { menu.remove(); it.run(); } }, h('span', {}, it.label), it.kbd ? h('span', { class: 'kbd' }, it.kbd) : null)));
  document.body.append(menu);
  // Up and Down walk the menu, Enter runs the item, Esc closes it.
  menu.addEventListener('keydown', (e) => {
    const all = [...menu.querySelectorAll('button:not(:disabled)')], i = all.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i < 0 ? all.length - 1 : i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === 'Escape') menu.remove(); else if (to === undefined || !all.length) return; else all[(to + all.length) % all.length].focus();
    e.preventDefault(); e.stopPropagation();
  });
  menu.tabIndex = -1; menu.focus({ preventScroll: true });
  const r = menu.getBoundingClientRect();
  if (r.right > innerWidth) menu.style.left = `${innerWidth - r.width - 8}px`;
  if (r.bottom > innerHeight) menu.style.top = `${innerHeight - r.height - 8}px`;
  setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', off); } }), 0);
}

// segmented control
export function seg(options, value, onChange, { disabled = [] } = {}) {
  return h('div', { class: 'seg', role: 'group' }, options.map((o) => {
    const [val, label, title] = Array.isArray(o) ? o : [o, o];
    return h('button', { class: val === value ? 'on' : '', title, disabled: disabled.includes(val), onclick: () => onChange(val) }, label);
  }));
}

export function select(options, value, onChange, props = {}) {
  return h('select', { class: 'field', ...props, onchange: (e) => onChange(e.target.value) },
    options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: String(v) === String(value) }, l); }));
}

// text/number input committing on Enter or blur (keeps focus stable during re-renders)
// props.numeric validates the text before committing (see parseNumber); props.unit is the field's native unit,
// so a compatible typed unit is converted. Invalid text stays visible with an inline error and is not applied.
// Long paths: show the end, which names the folder.
export function tailInput(el) {
  const end = () => { el.scrollLeft = el.scrollWidth; };
  requestAnimationFrame(end); el.addEventListener('blur', () => setTimeout(end)); el.title = el.value;
  return el;
}
export function input(value, onCommit, props = {}) {
  const { numeric, unit, tail, ...rest } = props;
  const el = h('input', { class: 'field', value: value ?? '', ...rest });
  if (tail) tailInput(el);
  // Enter commits and then blurs; remembering the committed text stops the blur from committing it a second time.
  let committed = String(value ?? '');
  const commit = () => {
    if (el.value === committed) return;
    if (!numeric) { committed = el.value; onCommit(el.value); return; }
    const r = parseNumber(el.value, unit);
    el.classList.toggle('invalid', !!r.error);
    el.setAttribute('aria-invalid', r.error ? 'true' : 'false');
    el.setCustomValidity(r.error || '');
    if (r.error) { el.title = r.error; el.reportValidity(); return; }
    if (r.note) { toast(r.note); el.value = String(r.value); } // show the native value that was applied
    committed = el.value;
    onCommit(r.value === null ? '' : String(r.value));
  };
  el.addEventListener('input', () => { if (el.classList.contains('invalid')) { el.classList.remove('invalid'); el.setCustomValidity(''); } });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); el.blur(); }
    // Ctrl+F, Ctrl+S and the rest work from inside a field too, with what was just typed.
    if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); else if (/^[fs]$/i.test(e.key)) commit(); });
  el.addEventListener('blur', commit);
  return el;
}

export function check(label, value, onChange, props = {}) {
  return h('label', { class: 'ck', title: props.title }, h('input', { type: 'checkbox', checked: value, disabled: props.disabled, 'aria-label': props['aria-label'], onchange: (e) => onChange(e.target.checked) }), label);
}

export function field(label, control, props = {}) {
  const single = control.matches('input,select,textarea');
  if (control.matches('select') && !control.getAttribute('aria-label')) control.setAttribute('aria-label', label);
  return h(single ? 'label' : 'div', { class: 'f', ...(single ? {} : { role: 'group', 'aria-label': label }), ...props }, h('span', { class: 'lbl' }, label), control);
}

// What a workspace shows before it has anything to show: purpose, steps, and the buttons that start it.
export function startPanel(title, purpose, steps, ...actions) {
  return h('section', { class: 'card start-panel' }, h('h2', {}, title), h('p', {}, purpose),
    steps.length ? h('ol', {}, steps.map((s) => h('li', {}, s))) : null, actions.length ? h('div', { class: 'row wrap' }, actions) : null);
}

// Run families: "X__checkpoint.mat", "X__checkpoint2.mat" and the final "X.mat" are one acquisition run.
export const isCheckpoint = (name) => /__?checkpoint\d*(\.mat)?$/i.test(name);
// One key per run: a checkpoint carries the start time of its finished run (same in all 29 December pairs); older files go by name.
export const runKey = (path, info) => (Number.isFinite(info?.started) ? `@${Math.round(info.started)}` : runFamily(path));
export const runFamily = (name) => basename(name).replace(/\.mat$/i, '').replace(/__?checkpoint\d*$/i, '').toLowerCase();

export const TAG_COLORS = {
  RABI: ['#3A2A18', '#FFC78A'], ODMR: ['#182A3C', '#8EC5FF'], RAMSEY: ['#26213A', '#C4B5FF'], ECHO: ['#1F2E22', '#9FE0AC'],
  DD: ['#1F2E22', '#9FE0AC'], T1: ['#2F2A1A', '#E8D38A'], DEER: ['#2A1E2E', '#E3A6F0'], Z: ['#1E3330', '#8FE3CF'],
  X: ['#1E3330', '#8FE3CF'], Y: ['#1E3330', '#8FE3CF'], XZ: ['#2A2240', '#C9B6FF'], YZ: ['#2A2240', '#C9B6FF'],
  XY: ['#2A2240', '#C9B6FF'], TT: ['#33261E', '#F2B48C'], RH: ['#1E2A3A', '#9CC8F0'], SEQ: ['#2B2F38', '#C9D1DD'], '?': ['#3A1B1B', '#FF8A80'],
};
// Type names as shown; the others read well as they are.
// Experiment types in words; the code names stay in files and settings.
const TYPE_NAMES = { CustomSequence: 'Custom sequence', Scan2D: '2D map', LineScan: 'Line scan', TimeTrace: 'Time trace', SpinEcho: 'Spin echo', DynamicDecoupling: 'Dynamical decoupling',
  DEERFrequency: 'DEER frequency', DEERDuration: 'DEER duration', DEERDecay: 'DEER decay', DEERPosition: 'DEER position', Unreadable: 'No readable data', GaussianPeaks: 'Peak' };
// "5 × 5 µm · 26 × 26 px" of a map, x before y whichever way it was scanned.
export function mapSize(info) {
  if (!info?.grid) return '';
  const axes = (info.axes || []).map((a) => String(a).toLowerCase()), stage = axes.length === 2 && axes.every((a) => /^[xyz]$/.test(a));
  const span = (i) => { const w = info.extent[i][1] - info.extent[i][0]; return `${Number(w.toPrecision(3))}`; };
  const order = stage && axes[0] > axes[1] ? [1, 0] : [0, 1]; // the first axis runs along the columns of the grid
  return `${stage && info.extent ? `${order.map(span).join(' × ')} µm · ` : ''}${order.map((i) => info.grid[1 - i]).join(' × ')} px`;
}
export const typeName = (t) => TYPE_NAMES[t] || t;
// A file name that keeps its end when there is no room: runs of one evening mostly differ there.
export function fileLabel(name, props = {}) {
  const text = String(name).replace(/\.mat$/i, ''), cut = text.length > 22 ? text.length - Math.min(12, Math.round(text.length * 0.3)) : text.length;
  return h('div', { ...props, class: `fname split ${props.class || ''}` }, h('span', { class: 'ellip' }, text.slice(0, cut)), cut < text.length ? h('span', {}, text.slice(cut)) : null);
}
export function tag(t) {
  const [bg, fg] = TAG_COLORS[t] || ['#2A2F3A', '#C9D1DD'];
  return h('span', { class: 'tag', style: `--tb:${bg};--tf:${fg}` }, t || '…');
}

export function download(name, dataUrlOrText, mime = 'text/plain') {
  const a = document.createElement('a');
  a.href = dataUrlOrText.startsWith('data:') ? dataUrlOrText : URL.createObjectURL(new Blob([dataUrlOrText], { type: mime }));
  a.download = name;
  a.click();
}

// Plots are drawn as soon as they are mounted, before layout, and Plotly's `responsive` only follows window resizes: an
// observer refits them to their card. The redraw places the legend for the new size; resizing alone leaves it on the data.
export function fitToCard(el) {
  new ResizeObserver(() => {
    const L = el._fullLayout;
    if (!el.data || el.clientWidth <= 40 || el.clientHeight <= 40 || (L && Math.abs(L.width - el.clientWidth) < 1 && Math.abs(L.height - el.clientHeight) < 1)) return;
    Plotly.Plots.resize(el).then(() => Plotly.redraw(el)).catch(() => {});
  }).observe(el);
  return el;
}

// Constant (withSlope false) or straight line through (x, y) for weights w.
function weightedLine(xs, ys, w, withSlope) {
  const W = w.reduce((a, b) => a + b, 0), mean = (v) => v.reduce((s, q, i) => s + w[i] * q, 0) / W;
  const mx = mean(xs), my = mean(ys), sxx = xs.reduce((s, x, i) => s + w[i] * (x - mx) ** 2, 0);
  const slope = withSlope ? xs.reduce((s, x, i) => s + w[i] * (x - mx) * (ys[i] - my), 0) / sxx : 0;
  return { W, sxx, my, slope, intercept: my - slope * mx, chi2: ys.reduce((s, y, i) => s + w[i] * (y - my - slope * (xs[i] - mx)) ** 2, 0) };
}

// The same fit with weights 1/(e² + spread²): `spread` is the scatter between the points that their error bars do not
// explain, chosen so that chi2 equals its degrees of freedom (Paule & Mandel 1982); 0 when the bars explain it all.
// Without it, points that really differ would be averaged in favour of whichever has the smallest error bar.
function spreadLine(xs, ys, es, withSlope) {
  const dof = xs.length - (withSlope ? 2 : 1), at = (v) => weightedLine(xs, ys, es.map((e) => 1 / (e * e + v)), withSlope);
  const plain = at(0);
  if (dof < 1 || !(plain.chi2 > dof)) return { ...plain, chi2r: dof < 1 ? null : plain.chi2 / dof, spread: 0 };
  let lo = 0, hi = Math.min(...es) ** 2;
  while (at(hi).chi2 > dof) hi *= 4;
  for (let k = 0; k < 80; k++) { const mid = (lo + hi) / 2; if (at(mid).chi2 > dof) lo = mid; else hi = mid; }
  return { ...at(hi), chi2r: plain.chi2 / dof, spread: Math.sqrt(hi) };
}

// Error of y for a line passing `off` above it, from its uneven bars [down, up]: `up` where the line runs a full bar
// above the point, `down` a full bar below, linear in between (Barlow's variable sigma, arXiv:physics/0406120).
const facingError = ([down, up], off) => (down === up ? down : (2 * down * up + (up - down) * Math.max(-down, Math.min(up, off))) / (down + up));
function barLine(xs, ys, bars, withSlope) {
  let line = spreadLine(xs, ys, bars.map(([down, up]) => facingError([down, up], 0)), withSlope);
  for (let k = 0; k < 100 && bars.some(([down, up]) => down !== up); k++) {
    const before = line;
    line = spreadLine(xs, ys, bars.map((b, i) => facingError(b, before.intercept + before.slope * xs[i] - ys[i])), withSlope);
    if (Math.abs(line.my - before.my) <= 1e-9 * Math.abs(line.my) && Math.abs(line.slope - before.slope) <= 1e-9 * Math.abs(line.slope)) break;
  }
  return line;
}

// Line through the origin, y = k·x, for values that must be proportional (Rabi frequency against √power). The error
// grows with √chi2r when the points scatter more than their bars; without bars it comes from the scatter alone.
export function throughZero(xs, ys, es) {
  const n = xs.length, usable = n > 0 && es.every((e) => [e].flat().every((v) => Number.isFinite(v) && v > 0));
  const bars = es.map((e) => (Array.isArray(e) ? e : [e, e]));
  let k = 0, sxx = 0, chi2 = 0;
  for (let step = 0; step < 100; step++) {
    const before = k, w = ys.map((y, i) => (usable ? 1 / facingError(bars[i], step ? k * xs[i] - y : 0) ** 2 : 1));
    sxx = w.reduce((s, v, i) => s + v * xs[i] ** 2, 0);
    if (!(sxx > 0)) return null;
    k = w.reduce((s, v, i) => s + v * xs[i] * ys[i], 0) / sxx;
    chi2 = w.reduce((s, v, i) => s + v * (ys[i] - k * xs[i]) ** 2, 0);
    if (step && Math.abs(k - before) <= 1e-9 * Math.abs(k)) break;
  }
  const chi2r = n > 1 ? chi2 / (n - 1) : null;
  return { slope: k, err: chi2r === null && !usable ? null : Math.sqrt((usable ? Math.max(1, chi2r ?? 1) : chi2r) / sxx), chi2r: usable ? chi2r : null };
}

// Straight line and constant through (x, y ± e); an error can also be a pair [down, up]. With an error bar on every point both are weighted by their errors
// and the spread between the points; chi2r says how well each describes the points within the error bars alone.
// Without error bars the line is ordinary least squares.
export function trendStats(xs, ys, es = [], weighted = true) {
  const n = xs.length;
  const usable = weighted && n > 0 && ys.every((_, i) => [es[i]].flat().every((e) => Number.isFinite(e) && e > 0));
  const bars = es.map((e) => (Array.isArray(e) ? e : [e, e]));
  const out = { n, weighted: usable, mean: NaN, mean_err: null, mean_chi2r: null, spread: null, slope: null, slope_err: null, intercept: null, chi2r: null };
  const fit = (withSlope) => (usable ? barLine(xs, ys, bars, withSlope) : weightedLine(xs, ys, ys.map(() => 1), withSlope));
  const flat = fit(false);
  out.mean = flat.my;
  if (n > 1) {
    out.mean_err = Math.sqrt((usable ? 1 : flat.chi2 / (n - 1)) / flat.W);
    if (usable) { out.mean_chi2r = flat.chi2r; out.spread = flat.spread; }
  }
  if (n < 2 || !(flat.sxx > 0)) return out;
  const line = fit(true);
  out.slope = line.slope; out.intercept = line.intercept;
  if (usable) { out.chi2r = line.chi2r; out.slope_err = Math.sqrt(1 / line.sxx); }
  else if (n > 2) out.slope_err = Math.sqrt(line.chi2 / (n - 2) / line.sxx);
  return out;
}
