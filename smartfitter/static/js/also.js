// A tall window has room left under the open tool. More tools stand there, each in its own card, for as long as they fit.
// The open tool always comes first: the cards below give up their height, and go, when it needs the room.
const LEAST = 230, MOST = 2;

// Which tools go below the open one, best first. What the user picked comes before everything else.
const USUAL = { '1d': ['model', 'iters', 'start', 'info'], fitted: ['checks', 'model', 'iters', 'plan', 'info'], tt: ['windows', 'steps', 'process', 'info'], '2d': ['map', 'spots', 'cuts', 'info'] };
export function alsoList(kind, { fitted = false, open, picked = null, can = () => true }) {
  return [...new Set([picked, ...USUAL[kind === '1d' && fitted ? 'fitted' : kind]])].filter((id) => id && id !== open && can(id));
}

// side: the column of cards; make(id): the card. Returns the ids that found room.
export function fillBelow(side, ids, make) {
  const there = [], gap = parseFloat(getComputedStyle(side).rowGap) || 0, bottom = side.getBoundingClientRect().bottom;
  if (!side.clientHeight) return there;
  for (const id of ids.slice(0, MOST)) {
    const last = side.lastElementChild; if (last && bottom - last.getBoundingClientRect().bottom - gap < LEAST) break;
    const card = make(id); card.style.flexShrink = 1000 ** (there.length + 1); // the lowest card gives up its height first
    side.append(card); there.push(id);
  }
  return there;
}
