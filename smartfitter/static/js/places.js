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

// The runs of one kind at the place of `path`, oldest first; a checkpoint only while it has no finished file.
export function sameParticle(path, infos) {
  const all = Object.entries(infos).map(([p, info]) => ({ path: p, info })), tag = infos[path]?.tag;
  const paths = (followPlaces(all).get(path)?.paths || []).filter((p) => infos[p].tag === tag);
  const finished = new Set(paths.filter((p) => !isCheckpoint(p)).map((p) => runKey(p, infos[p])));
  return paths.filter((p) => !(isCheckpoint(p) && finished.has(runKey(p, infos[p]))));
}
