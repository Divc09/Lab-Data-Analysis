// "Measured here": where the other scans of a map's folder were taken, from the stage position each file recorded.
// Map axes and stage positions are the same commanded stage coordinates (µm).
import { S, acquisitionTime } from './state.js';
import { friendlyAxis } from './plotstyle.js';
import { isCheckpoint, runFamily } from './util.js';

// Scans that stay on one spot. Maps and line scans move the stage, so their position says nothing about a spot.
export const POINT_TAGS = new Set(['T1', 'RABI', 'ODMR', 'RAMSEY', 'ECHO', 'DD', 'DEER', 'TT']);
const TAG_NAMES = { RABI: 'Rabi', RAMSEY: 'Ramsey', ECHO: 'Echo', TT: 'Time trace' };
export const tagName = (t) => TAG_NAMES[t] || t;
export const MERGE_UM = 0.5; // about one focus spot: closer scans share a marker
export const READBACK_UM = 0.1; // a larger difference in read-back means the spot is not where the marker says
export const DEPTH_UM = 5; // farther from the map's plane is another layer, or the sample was remounted

const folderOf = (p) => String(p).replace(/[\\/][^\\/]*$/, '').toLowerCase();
// A sample's folder and the run folders directly inside it (re-centering, AutoFind) belong together.
const sameSample = (a, b) => a === b || folderOf(a) === b || folderOf(b) === a;
const axisOf = (label) => { const m = friendlyAxis(label || '').match(/^\s*stage ([xyz])\b.*\[(µm|um|μm)\]/i); return m ? m[1].toLowerCase() : null; };

// Time from the map to the scan, in words.
export function sinceMap(ms) {
  if (!Number.isFinite(ms)) return '';
  const min = Math.abs(ms) / 60000, text = min < 90 ? `${Math.round(min)} min` : min < 2880 ? `${(min / 60).toFixed(1)} h` : `${(min / 1440).toFixed(1)} days`;
  return min < 0.5 ? 'at the same time' : `${text} ${ms < 0 ? 'before' : 'after'}`;
}

// [{x, y, scans: [{path, name, tag, dt, dz}]}] in the map's stored axes, scans in time order.
export function measuredHere(f) {
  const m = f.data?.[f.detector]?.map, ax = axisOf(m?.x_label), ay = axisOf(m?.y_label);
  if (!ax || !ay || ax === ay) return [];
  const depth = ['x', 'y', 'z'].find((a) => a !== ax && a !== ay), plane = f.info.stage?.[depth];
  const lim = (v) => { const a = v[0], b = v[v.length - 1], half = v.length > 1 ? Math.abs(v[1] - v[0]) / 2 : 0; return [Math.min(a, b) - half, Math.max(a, b) + half]; };
  const [x0, x1] = lim(m.x), [y0, y1] = lim(m.y), home = folderOf(f.path), t0 = acquisitionTime(f.info, f.path);
  const infos = { ...S.library.peeks };
  for (const o of Object.values(S.files)) infos[o.path] = { ...infos[o.path], ...o.info };
  const runs = new Map(); // a run and its checkpoints hold the same scan: keep the final file, else the latest checkpoint
  for (const [path, i] of Object.entries(infos)) {
    const st = i.stage, x = st?.[ax], y = st?.[ay];
    if (path === f.path || !POINT_TAGS.has(i.tag) || !sameSample(folderOf(path), home) || !(x >= x0 && x <= x1 && y >= y0 && y <= y1)) continue;
    const dz = Number.isFinite(plane) && Number.isFinite(st[depth]) ? st[depth] - plane : null;
    if (dz !== null && Math.abs(dz) > DEPTH_UM) continue;
    // Read-back minus commanded, scan against map: how far from its marker the scan really sat.
    const off = {};
    for (const a of [ax, ay]) { const v = i.readback?.[a] - f.info.readback?.[a]; if (Math.abs(v) >= READBACK_UM) off[a] = v; }
    const scan = { off, path, name: i.name || path.split(/[\\/]/).pop(), tag: i.tag, x, y, dz, dt: acquisitionTime(i, path) - t0, saved: i.mtime || 0 };
    const key = `${folderOf(path)}/${runFamily(scan.name)}`, had = runs.get(key), rank = (s) => (isCheckpoint(s.name) ? 0 : 1);
    if (!had || rank(scan) - rank(had) > 0 || (rank(scan) === rank(had) && scan.saved > had.saved)) runs.set(key, scan);
  }
  const scans = [...runs.values()];
  scans.sort((a, b) => a.dt - b.dt || a.name.localeCompare(b.name));
  const places = [];
  for (const s of scans) {
    let best = null, near = MERGE_UM;
    for (const p of places) { const d = Math.hypot(p.x - s.x, p.y - s.y); if (d <= near) { near = d; best = p; } }
    if (!best) { places.push({ x: s.x, y: s.y, depth, scans: [s] }); continue; }
    best.scans.push(s);
    for (const k of ['x', 'y']) best[k] = best.scans.reduce((a, q) => a + q[k], 0) / best.scans.length;
  }
  return places;
}

// "T1 ×3, Rabi"
export function kinds(scans) {
  const n = new Map();
  scans.forEach((s) => n.set(s.tag, (n.get(s.tag) || 0) + 1));
  return [...n].map(([t, k]) => `${tagName(t)}${k > 1 ? ` ×${k}` : ''}`).join(', ');
}

const offText = (off) => Object.entries(off || {}).map(([a, v]) => ` · read-back ${a} ${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} µm`).join('');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
export function placeHover(p, max = 6) {
  const short = (s) => { const n = s.name.replace(/\.mat$/i, ''); return n.length > 44 ? `${n.slice(0, 43)}…` : n; };
  const rows = p.scans.slice(0, max).map((s) => `${esc(short(s))}${Number.isFinite(s.dt) ? ` · ${sinceMap(s.dt)}` : ''}${s.dz === null || Math.abs(s.dz) < 0.05 ? '' : ` · ${p.depth} ${s.dz > 0 ? '+' : '−'}${Math.abs(s.dz).toFixed(2)} µm`}${offText(s.off)}`);
  return [`<b>${kinds(p.scans)}</b>`, ...rows, ...(p.scans.length > max ? [`and ${p.scans.length - max} more`] : []), 'Click to open'].join('<br>');
}

// One trace per panel: open pink squares, the number of scans beside places measured more than once.
export function markerTrace(places, swap, path, axes) {
  return { type: 'scatter', mode: 'markers+text', showlegend: false, ...axes, meta: { measured: true, path },
    x: places.map((p) => (swap ? p.y : p.x)), y: places.map((p) => (swap ? p.x : p.y)),
    text: places.map((p) => (p.scans.length > 1 ? `<b>${p.scans.length}</b>` : '')), textposition: 'top center', textfont: { color: '#FF7AC6', size: 12 },
    marker: { symbol: 'square-open', size: 13, color: '#FF7AC6', line: { color: '#FF7AC6', width: 2 } },
    hoverlabel: { bgcolor: '#1A1F29', bordercolor: '#FF7AC6', font: { color: '#FFFFFF', size: 11, family: 'Arial' }, align: 'left' },
    hovertext: places.map((p) => placeHover(p)), hoverinfo: 'text', cliponaxis: true };
}
