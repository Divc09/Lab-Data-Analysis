// Which scans were taken at the same place of the sample, i.e. on the same particle, from the recorded stage positions.
// Same rule as nvfit/light_dose.py: the place is followed from run to run, because re-centring on a drifting particle
// moves the stage by up to a micrometre over a few hours.
import { isCheckpoint, runKey } from './util.js';
import { POINT_TAGS } from './mapmarks.js';

export const REACH_UM = 1;

// files: [{path, info}] -> Map path -> {n, x, y, paths}; n counts the places in the order they were first visited.
export function followPlaces(files) {
  const usable = files.filter(({ info }) => POINT_TAGS.has(info?.tag) && Number.isFinite(info.started) && Number.isFinite(info.stage?.x) && Number.isFinite(info.stage?.y))
    .sort((a, b) => a.info.started - b.info.started || (a.path < b.path ? -1 : 1));
  const places = [], out = new Map();
  for (const { path, info: { stage: { x, y } } } of usable) {
    let best = null, near = REACH_UM;
    for (const p of places) { const d = Math.hypot(p.x - x, p.y - y); if (d <= near) { near = d; best = p; } }
    if (!best) places.push(best = { n: places.length + 1, paths: [] });
    Object.assign(best, { x, y }); best.paths.push(path); out.set(path, best);
  }
  return out;
}

// What the operator called each place: the parts found in every label of that place and in no label of another ("M5s1").
// Only a hint beside the measured position. names: Map path -> label (runLabel).
export function placeNames(places, names) {
  const parts = new Map(), owners = new Map();
  for (const place of new Set(places.values())) {
    const lists = place.paths.map((p) => new Set((names.get(p) || '').replace(/\.mat$/i, '').split(/[_\s]+/).filter((w) => /[a-z]/i.test(w))));
    const all = new Set(lists.flatMap((s) => [...s])); all.forEach((w) => owners.set(w, (owners.get(w) || 0) + 1));
    parts.set(place, [...(lists[0] || [])].filter((w) => lists.every((s) => s.has(w))));
  }
  return new Map([...parts].map(([place, words]) => [place, words.filter((w) => owners.get(w) === 1).slice(0, 2).join(' ')]));
}

// The label of a run: the one its saved notes start with ("M5s1_MEA_First60s: 488 200 mW ..."), else its file name.
export const runLabel = (info, name) => (info?.notes || '').match(/^\s*([\w.+-]+):\s/)?.[1] || name;

// The runs of one kind at the place of `path`, oldest first; a checkpoint only while it has no finished file.
export function sameParticle(path, infos) {
  const all = Object.entries(infos).map(([p, info]) => ({ path: p, info })), tag = infos[path]?.tag;
  return finishedOnly((followPlaces(all).get(path)?.paths || []).filter((p) => infos[p].tag === tag), infos);
}

// Without the checkpoints whose finished run is there too.
export function finishedOnly(paths, infos) {
  const finished = new Set(paths.filter((p) => !isCheckpoint(p)).map((p) => runKey(p, infos[p])));
  return paths.filter((p) => !(isCheckpoint(p) && finished.has(runKey(p, infos[p]))));
}
