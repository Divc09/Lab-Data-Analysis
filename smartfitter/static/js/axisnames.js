// The name of an axis on a small plot. One that would run out of the picture first moves along its axis, then gets
// smaller letters, then loses a remark in brackets, and at last only its unit is left. Only the picture on screen
// changes: what gets saved or copied is drawn from the figure itself.
const GAP = 3, CORNER = 20; // the name below keeps out of the corner where the one on the left stands

// The wordings to try, longest first.
export function wordings(full) {
  const unit = full.match(/\(([^()]+)\)$/)?.[1], brief = full.replace(/ \([^()]*\)(?= \([^()]*\)$)/, '');
  return [[full, 1], [full, .88], ...(brief !== full ? [[brief, 1], [brief, .88]] : []), ...(unit ? [[unit, 1]] : [])];
}

export function fitTitles(el) {
  const box = el.getBoundingClientRect();
  if (box.width < 40 || box.height < 40) return;
  for (const t of el.querySelectorAll('.xtitle, .ytitle, .cbtitle text')) {
    const full = t.dataset.unformatted || t.textContent;
    if (/[<$]/.test(full) || t.children.length) continue; // more than plain words
    t.style.translate = '';
    const size = t._size ??= parseFloat(getComputedStyle(t).fontSize) || 12;
    for (const [words, k] of wordings(full)) {
      if (t.textContent !== words) t.textContent = words;
      t.style.fontSize = `${size * k}px`;
      const r = t.getBoundingClientRect(), up = r.height > r.width, long = up ? r.height : r.width, from = up ? GAP : CORNER, room = (up ? box.height : box.width) - from - GAP;
      if (long > room) continue;
      const before = up ? r.top - box.top : r.left - box.left, after = up ? box.bottom - r.bottom : box.right - r.right;
      const by = before < from ? from - before : after < GAP ? after - GAP : 0;
      if (by) t.style.translate = up ? `0 ${by}px` : `${by}px 0`;
      break;
    }
  }
}
// From now on after every draw.
export const keepTitles = (el) => { if (!el._titles && el.on) { el._titles = true; el.on('plotly_afterplot', () => fitTitles(el)); fitTitles(el); } };
