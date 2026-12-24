// What the 488 switch log saved with a time trace says: when the light was on, at which setpoint and filter,
// and when the stage was being re-centred. Nothing here is read from file names.
import { h, fmt } from './util.js';

export const lightOf = (f) => f.data[f.detector]?.time?.light || Object.values(f.data || {}).find((d) => d?.time?.light)?.time.light || null;

// "488 nm 30 mW · NoFilter": the setpoint is at the laser head, before the filter.
export function lightName(light) {
  const powers = [...new Set((light?.intervals || []).map((i) => i.setpoint_mW).filter(Number.isFinite))];
  return ['488 nm', powers.length ? `${powers.map((p) => fmt(p, 4)).join('/')} mW` : '', light?.note ? `· ${light.note}` : ''].filter(Boolean).join(' ');
}

// When the 488 came on, in seconds on the trace's own axis; null when it was not switched.
export const lightStart = (f) => lightOf(f)?.intervals?.[0]?.start ?? null;
// Seconds from a compared trace's 488 to the main one's, and by how much it is moved on the plot.
const lightLag = (f, o) => { const a = lightStart(f), b = lightStart(o); return a === null || b === null ? 0 : a - b; };
export const alignBy = (f, o) => (f.tt.align === false ? 0 : lightLag(f, o));
// Seconds at which the 488 was switched: a mean must not reach across them.
export const lightEdges = (f) => (lightOf(f)?.intervals || []).flatMap((i) => [i.start, i.end]).filter((t) => t !== null);
// The main trace's window, at the same time after the light came on in a compared one.
export const windowFor = (f, o, key) => f.tt.windows[key]?.map((t) => t - lightLag(f, o)) || null;

export function lightSummary(f) {
  const light = lightOf(f), green = f.info.metadata?.laser_532_on;
  const bits = [];
  if (light?.intervals?.length) bits.push(`${lightName(light)}, on ${fmt(light.exposure_s, 4)} s${light.intervals.length > 1 ? ` in ${light.intervals.length} parts` : ''}`);
  else if (light?.scheduled) bits.push('488 nm never on');
  if (green === false) bits.push('532 off');
  return bits.join(' · ');
}

// Start and end of the light, or of the trace when nothing was switched. A and B are its first and last part.
export function defaultWindows(light, x) {
  if (!x?.length) return null;
  const spans = light?.spans || [];
  const lo = spans.length ? spans[0][0] : Math.min(0, x[0]), hi = spans.length ? spans[spans.length - 1][1] : x[x.length - 1];
  const w = Math.min(60, (hi - lo) / 4);
  if (!(w > 0)) return null;
  const a = [lo, lo + w], b = [Math.max(lo, hi - w), hi];
  if (spans.length) { a[1] = Math.min(a[1], spans[0][1]); b[0] = Math.max(b[0], spans[spans.length - 1][0]); }
  return { a, b };
}

// Windows A and B start out on the first and last part, once the trace is loaded.
export function ensureWindows(f) {
  if (!f.tt.windows.a && !f.tt.windows.b) Object.assign(f.tt.windows, defaultWindows(lightOf(f), f.data[f.detector]?.raw?.x) || {});
}

export function lightShapes(light, scale, xEnd) {
  const shapes = [], annotations = [];
  if (!light) return { shapes, annotations };
  const band = (t0, t1, color, opacity) => shapes.push({ type: 'rect', xref: 'x', yref: 'paper', x0: t0 * scale, x1: t1 * scale, y0: 0, y1: 1, fillcolor: color, opacity, line: { width: 0 }, layer: 'below' });
  const label = (t, text, color) => annotations.push({ x: t * scale, xref: 'x', y: 0.005, yref: 'paper', xanchor: 'left', yanchor: 'bottom', text, showarrow: false, font: { color, size: 11 } });
  light.intervals.forEach((i, k) => {
    band(i.start, i.end ?? xEnd, '#2A8CFF', 0.10);
    if (!k) label(i.start, `${lightName(light)} on`.replace(/[<>&]/g, ' '), '#1F5FBF');
  });
  light.tracking.forEach((p, k) => {
    band(p.start, p.end, '#E0A400', 0.22);
    if (!k && !light.intervals.length) label(p.start, 're-centring', '#8A6500');
  });
  return { shapes, annotations };
}

const pct = (v) => (v == null || !Number.isFinite(v) ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(100 * v).toFixed(1)} %`);

// One row per stretch between re-centrings or switches, per detector: what the live log prints as SEG lines.
export function segmentsCard(f, stats, detLabel, counts) {
  const dets = f.info.detectors.filter((det) => (stats[det]?.segments || []).length > 1);
  if (!dets.length) return null;
  const n = stats[dets[0]].segments[0].edge_n, recentred = lightOf(f)?.tracking?.length;
  return h('div', { class: 'card pad', style: 'display:flex;flex-direction:column;gap:6px' },
    h('span', { style: 'font-weight:600' }, recentred ? 'Between re-centrings' : 'Each time the 488 was on'),
    dets.map((det) => h('div', {}, dets.length > 1 ? h('span', { class: 'lbl' }, detLabel(f, det)) : null,
      h('table', { class: 'tbl tight' }, h('tr', {}, ['From–to (s)', 'Start', 'End', 'Change', 'Back'].map((t) => h('th', {}, t))),
        stats[det].segments.map((s) => h('tr', { title: `${s.n} samples, mean ${counts(s.mean)}` }, h('td', {}, `${fmt(s.t0, 3)}–${fmt(s.t1, 3)}`),
          h('td', {}, counts(s.start)), h('td', {}, counts(s.end)), h('td', {}, pct(s.change)), h('td', {}, pct(s.recovery))))))),
    h('div', { class: 'note' }, `Start and end are means of up to ${n} samples. “Back” compares a start with the end before it: fluorescence that returns after ${recentred ? 're-centring was lost to drift, not to bleaching' : 'a dark pause'}.`));
}
