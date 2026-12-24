// Plot presentation model shared by every plot: defaults, user overrides, Plotly mapping.
import { fmt, fmtPm } from './util.js';
import { displayUnit, displayValue, parameterUnit, prettyUnit } from './unitdisplay.js';

export const PALETTES = {
  lab: ['#1F5FBF', '#E06A1B', '#0E8A7E', '#B5307A', '#7A4FD6', '#6B7380', '#C9A227', '#111111'],
  okabe: ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#F0E442', '#000000'],
  gray: ['#111111', '#555555', '#888888', '#AAAAAA', '#333333', '#777777', '#999999', '#CCCCCC'],
  tableau: ['#4E79A7', '#F28E2B', '#E15759', '#76B7B2', '#59A14F', '#EDC948', '#B07AA1', '#FF9DA7', '#9C755F', '#BAB0AC'],
  tol: ['#4477AA', '#EE6677', '#228833', '#CCBB44', '#66CCEE', '#AA3377', '#BBBBBB', '#111111'],
  dark2: ['#1B9E77', '#D95F02', '#7570B3', '#E7298A', '#66A61E', '#E6AB02', '#A6761D', '#666666'],
  set1: ['#E41A1C', '#377EB8', '#4DAF4A', '#984EA3', '#FF7F00', '#A65628', '#F781BF', '#999999'],
};
// Line-trace scales for overlaid iterations: two-colour ramps, early light -> late dark, both ends readable on white.
export const ITER_SCALES = {
  blues: '#a6c8e6,#08306b',
  reds: '#f4a9a0,#7f0000',
  greens: '#a8dba0,#00441b',
  purples: '#cbc3e3,#3f007d',
  'blue→red': '#2166ac,#b2182b',
};
// Ordered scales for comparison series, sampled first file -> last file; pale ends trimmed so lines stay readable on white.
export const SERIES_SCALES = {
  viridis: '#440154,#3b528b,#21918c,#5ec962,#a5db36', plasma: '#0d0887,#7e03a8,#cc4778,#f89540', magma: '#000004,#51127c,#b73779,#fc8961',
  inferno: '#000004,#56106e,#bb3754,#f98e09', cividis: '#00224e,#434e6c,#7c7b78,#bcaf6f', turbo: '#30123b,#4686fb,#1ae4b6,#faba39,#7a0403',
  coolwarm: '#3b4cc0,#8db0fe,#f49a7b,#b40426', ...ITER_SCALES,
};
// Colour at t in [0, 1] interpolated linearly between comma-separated hex stops.
export function rampColor(stopList, t) {
  const stops = stopList.split(',').map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  const u = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(u)), w = u - i;
  // Hex, not rgb(): colour inputs and hexA() only accept #rrggbb.
  return `#${stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * w).toString(16).padStart(2, '0')).join('')}`;
}
// The i-th series colour. Once the palette is used up its colours come back lighter, then darker (three distinct rounds).
export function cycleColor(colors, i) {
  const base = colors[i % colors.length], round = Math.floor(i / colors.length);
  if (!round) return base;
  const dark = parseInt(base.slice(1, 3), 16) + parseInt(base.slice(3, 5), 16) + parseInt(base.slice(5, 7), 16) < 120;
  return round % 2 ? rampColor(`${base},#ffffff`, dark ? 0.62 : 0.42) : rampColor(`${base},${dark ? '#ffffff' : '#000000'}`, dark ? 0.35 : 0.42);
}
// Discrete colours for any palette name; a scale is sampled at 8 evenly spaced points.
export function paletteColors(name) {
  if (PALETTES[name]) return PALETTES[name];
  if (SERIES_SCALES[name]) return Array.from({ length: 8 }, (_, i) => rampColor(SERIES_SCALES[name], i / 7));
  return PALETTES.lab;
}
export const PALETTE_OPTIONS = [
  ['lab', 'Lab default (blue, orange, teal, magenta)'], ['okabe', 'Colour-blind safe (Okabe–Ito)'], ['tol', 'Colour-blind safe (Tol bright)'],
  ['tableau', 'Tableau 10'], ['dark2', 'Dark2'], ['set1', 'Set1'], ['gray', 'Grayscale'],
  ...Object.keys(SERIES_SCALES).map((k) => [k, `Ordered scale · ${k} (first → last file)`]),
];

export const PRESETS = {
  presentation: { font: 'Arial', base: 14, width_in: 8.5, height_in: 5.5, line: 1.6, marker: 6 },
  paper: { font: 'Arial', base: 9, width_in: 3.4, height_in: 2.6, line: 1.0, marker: 4 },
  dense: { font: 'Arial', base: 11, width_in: 7.0, height_in: 4.0, line: 1.0, marker: 3 },
};

export function baseStyle(s = {}) {
  return {
    preset: 'presentation', font: 'Arial', base: 14, width_in: 8.5, height_in: 5.5, dpi: 300, title: '',
    grid: true, mirror: true, ticks: 'outside', bg: 'white', palette: 'lab', line: 1.6, marker: 6,
    legend: { pos: 'auto', frame: true, size: null, cols: 1, x: null, y: null },
    x: {}, y: {}, y2: {}, series: {},
    results: { pos: 'auto', format: 'pm', lines: {}, x: null, y: null, mode: 'compact' },
    shapes: [],
    ...s,
    legendFix: undefined,
  };
}

// Friendly axis names (same mapping as the original app).
const AXIS_NAMES = {
  duration: 'Pulse duration [ns]', 'pulse duration (ns)': 'Pulse duration [ns]', frequency: 'RF frequency [GHz]',
  'rf frequency': 'RF frequency [GHz]', 'stage x': 'Stage X [um]', 'stage y': 'Stage Y [um]', 'stage z': 'Stage Z [um]',
};
// With a resolved unit (core.describe info.x_unit / axis_units) the label is "<name> [<unit>]"; without one the map above applies.
// The acquisition names the swept time "duration"/"Pulse duration" for every pulsed sequence; only Rabi sweeps a pulse
// length. Name it by experiment (the loaded label stays in the file and exports).
// An echo file's axis is the delay of ONE arm (π/2 – τ – π – τ – π/2), so the total evolution is 2τ.
const DURATION_NAMES = { T1: 'Wait time τ', SpinEcho: 'Evolution time per arm τ', DynamicDecoupling: 'Evolution time τ', DEERDecay: 'Evolution time per arm τ', Ramsey: 'Free precession τ', DEERDuration: 'RF2 pulse duration' };
export const friendlyAxis = (label, unit, type) => {
  const key = (label || '').trim().toLowerCase();
  if (DURATION_NAMES[type] && /^(pulse )?duration( \(ns\))?$/.test(key)) label = DURATION_NAMES[type] + (unit ? '' : ' [ns]');
  if (type === 'DEERFrequency' && /^(rf )?frequency$/.test(key)) label = `RF2 frequency${unit ? '' : ' [GHz]'}`; // the second source is swept, not the NV's
  const pretty = (s) => s.replace(/\[([^\]]*)\]/, (m, u) => `[${prettyUnit(u)}]`);
  if (!unit) return pretty((DURATION_NAMES[type] && label.startsWith(DURATION_NAMES[type])) ? label : AXIS_NAMES[key] || label || 'X');
  const mapped = label.startsWith('RF2') || DURATION_NAMES[type] && label.startsWith(DURATION_NAMES[type]) ? null : AXIS_NAMES[key];
  const base = (mapped || label || 'X').replace(/\s*[\[(][^\])]*[\])]\s*$/, '').trim() || 'X';
  return `${base} [${prettyUnit(unit)}]`;
};

export const MODE_LABEL = { contrast: 'Contrast', signal: 'Signal', reference: 'Reference', difference: 'Difference' };

const TICKFORMAT = { auto: '', fixed1: '.1f', fixed2: '.2f', fixed3: '.3f', sci: '.2e', eng: '~s', percent: '.0%' };

export function axisLayout(st, ax, autoTitle, { range, type } = {}) {
  const a = st[ax] || {};
  const lay = {
    title: { text: a.title ?? autoTitle, standoff: 8 },
    showline: true, linecolor: '#1D2330', linewidth: 1, mirror: st.mirror ? (ax === 'y2' ? false : 'ticks') : false,
    ticks: st.ticks === 'none' ? '' : st.ticks, ticklen: 5, tickcolor: '#1D2330',
    showgrid: !!st.grid && ax !== 'y2', gridcolor: '#ECEEF2', zeroline: false,
    type: a.log ? 'log' : (type || 'linear'), automargin: true,
    tickformat: TICKFORMAT[a.format || 'auto'] || '',
    exponentformat: /\[[nµ]m\]/.test(autoTitle || '') ? 'none' : 'power', separatethousands: false, // positions in full: 10495.5, not 1.04955×10⁴
  };
  if (a.dtick) lay.dtick = a.dtick;
  if (a.ticks?.length) { lay.tickmode = 'array'; lay.tickvals = a.ticks.map((t) => t.value); lay.ticktext = a.ticks.map((t) => t.text); }
  else if (a.tick0 != null) lay.tick0 = a.tick0;
  if (a.minor) lay.minor = { ticks: st.ticks === 'none' ? '' : st.ticks, ticklen: 3, nticks: Number(a.minor) + 1, showgrid: false };
  const lo = a.min ?? range?.[0], hi = a.max ?? range?.[1];
  if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo && (!a.log || lo > 0)) { lay.range = a.log ? [Math.log10(lo), Math.log10(hi)] : [lo, hi]; lay.autorange = false; }
  else if (Number.isFinite(lo) !== Number.isFinite(hi) && (!a.log || (lo ?? hi) > 0)) { // one limit typed: the other follows the data
    const v = (e) => (Number.isFinite(e) ? (a.log ? Math.log10(e) : e) : null);
    lay.range = [v(lo), v(hi)]; lay.autorange = Number.isFinite(lo) ? 'max' : 'min';
    lay.uirevision = `${ax} ${lo ?? ''}..${hi ?? ''}`; // a new limit replaces the range Plotly kept from the last draw
  } else lay.autorange = true;
  return lay;
}

export function legendLayout(st) {
  const L = st.legend || {};
  const pos = {
    ur: { x: 0.99, y: 0.99, xanchor: 'right', yanchor: 'top' }, ul: { x: 0.01, y: 0.99, xanchor: 'left', yanchor: 'top' },
    lr: { x: 0.99, y: 0.01, xanchor: 'right', yanchor: 'bottom' }, ll: { x: 0.01, y: 0.01, xanchor: 'left', yanchor: 'bottom' },
    outside: { x: 1.02, y: 1, xanchor: 'left', yanchor: 'top' }, below: { x: 0.5, y: -0.18, xanchor: 'center', yanchor: 'top', orientation: 'h' },
  }[L.pos === 'auto' || !L.pos ? 'ur' : L.pos] || {};
  const lay = {
    ...pos, bgcolor: L.bg || 'rgba(255,255,255,0.92)', bordercolor: L.edge || '#D9DDE4', borderwidth: L.frame === false ? 0 : (L.borderwidth ?? 1),
    title: L.title ? { text: L.title } : undefined,
    font: { size: L.size || Math.round(st.base * 0.82), color: L.color || '#1D2330' }, itemclick: 'toggle', itemdoubleclick: false, tracegroupgap: 2,
  };
  if (L.x !== null && L.x !== undefined) { lay.x = L.x; lay.y = L.y; lay.xanchor = L.xanchor || 'left'; lay.yanchor = L.yanchor || 'top'; }
  if (L.cols > 1) { lay.orientation = 'h'; lay.entrywidthmode = 'fraction'; lay.entrywidth = 1 / L.cols; }
  return lay;
}

// Which boxes placement.js may move to the emptiest part of the plot: the ones set to Auto and not dragged.
export const autoBoxes = (st) => ({
  legend: (st.legend?.pos || 'auto') === 'auto' && st.legend?.x == null && !(st.legend?.cols > 1),
  results: (st.results?.pos || 'auto') === 'auto' && st.results?.x == null && st.results?.y == null,
});

export function baseLayout(st, extra = {}) {
  return {
    paper_bgcolor: st.bg === 'transparent' ? 'rgba(0,0,0,0)' : '#FFFFFF',
    plot_bgcolor: st.bg === 'transparent' ? 'rgba(0,0,0,0)' : '#FFFFFF',
    font: { family: `${st.font}, Helvetica, sans-serif`, size: st.base, color: '#1D2330' },
    title: st.title ? { text: st.title, x: 0.5, xanchor: 'center', font: { size: Math.round(st.base * 1.2) } } : undefined,
    margin: { l: 70, r: 24, t: st.title ? 50 : 18, b: 58 },
    hovermode: 'closest', hoverlabel: { font: { family: 'IBM Plex Mono, Consolas, monospace', size: 12 } },
    dragmode: 'zoom', showlegend: true, separators: '.',
    ...extra,
  };
}

// Series styling: defaults per key, then user overrides from style.series[key].
export function seriesStyle(st, key, def) {
  const o = (st.series || {})[key] || {};
  return {
    name: o.name ?? def.name, color: o.color ?? def.color, dash: o.dash ?? def.dash ?? 'solid',
    width: o.width ?? def.width ?? st.line, marker: o.marker ?? def.marker ?? 'circle', size: o.size ?? def.size ?? st.marker,
    opacity: o.opacity ?? def.opacity ?? 1, visible: o.visible ?? def.visible ?? true, legend: o.legend ?? def.legend ?? true,
    mode: o.mode ?? def.mode,
  };
}

export function scatterTrace(st, key, def, x, y, extra = {}) {
  const s = seriesStyle(st, key, def);
  const mode = s.mode || 'lines+markers';
  return {
    type: (x?.length || 0) > 4000 ? 'scattergl' : 'scatter', x, y, name: s.name, mode,
    line: { color: s.color, width: s.width, dash: s.dash }, marker: { color: s.color, size: s.size, symbol: s.marker },
    opacity: s.opacity, visible: s.visible === false ? 'legendonly' : true, showlegend: s.legend, meta: { key },
    hovertemplate: '%{x:.6g}, %{y:.6g}<extra>' + (s.name || '').replace(/</g, '') + '</extra>',
    ...extra,
  };
}

// ---- Results box ----
// Shown on the plot by default; the rest can be ticked in the plot editor.
const DEFAULT_ON = new Set(['pi_time_ns', 'pi_over_2_time_ns', 'rabi_freq_MHz', 'T2_star_ns', 'detuning_MHz', 'T2_ns', 'T2_dd_ns', 'T1_ns', 'center_freq_units', 'fwhm_units']);
const METRIC_LINES = {
  Rabi: [['pi_time_ns', 'π', 'ns'], ['pi_over_2_time_ns', 'π/2', 'ns'], ['rabi_freq_MHz', 'f_Rabi', 'MHz'], ['delay_ns', 'delay', 'ns'], ['programmed_pi_time_ns', 'π (programmed)', 'ns']],
  Ramsey: [['T2_star_ns', 'T2*', 'ns'], ['detuning_MHz', 'detuning', 'MHz'], ['stretch_n', 'n', '']],
  SpinEcho: [['T2_ns', 'T2', 'ns'], ['stretch_n', 'n', '']],
  DynamicDecoupling: [['T2_dd_ns', 'T2,DD', 'ns'], ['stretch_n', 'n', '']],
  T1: [['T1_ns', 'T1', 'ns'], ['stretch_n', 'n', '']],
  ODMR: [['center_freq_units', 'f0', ''], ['fwhm_units', 'FWHM', ''], ['num_peaks', 'peaks', ''], ['center_mean', 'mean center', '']],
  TimeTrace: [],
};

export function resultLines(fit, info) {
  if (!fit) return [];
  const lines = [];
  const fam = { DEERDuration: 'Rabi', DEERFrequency: 'ODMR', DEERDecay: 'SpinEcho' }[fit.experiment] || fit.experiment;
  const m = fit.metrics || {};
  for (const [k, lab, unit] of METRIC_LINES[fam] || []) {
    if (typeof m[k] === 'number') lines.push({ key: k, label: lab, value: m[k], err: m[`${k}_err`] ?? m[k.replace('_ns', '_ns_nominal') + '_err'], unit, defaultOff: !DEFAULT_ON.has(k) });
  }
  // The decay time in the fitted equation. The separate curve through the peaks (metric T2rho_ns, the envelope on the
  // plot) has a free floor and no error, and is often far off when the scan ends before the oscillation has decayed.
  const damping = fam === 'Rabi' && fit.model.startsWith('Rabi') && fit.params.find((p) => p.name === 'T' || p.name === 'tau');
  if (damping) lines.push({ key: 'T2rho_ns', label: 'Rabi decay', value: damping.value, err: damping.error, unit: damping.unit || info.x_unit || 'ns', defaultOff: true });
  if (fam === 'ODMR') for (const l of lines) if (['center_freq_units', 'fwhm_units', 'center_mean'].includes(l.key)) l.unit = info.x_unit || 'GHz';
  if (fit.model.startsWith('T1')) {
    const t1 = fit.params.find((p) => p.name === 'T1');
    const line = lines.find((l) => l.key === 'T1_ns');
    if (t1 && line) Object.assign(line, { value: t1.value, err: t1.error, unit: t1.unit || info.x_unit || 'ns' });
    for (const p of fit.params.filter((p) => p.name === 'A' || p.name === 'y0')) lines.push({ key: `p:${p.name}`, label: `${p.name}${fit.extras?.t1_prep_mode === 'normalized_1_minus_data' ? ' (norm.)' : ''}`, value: p.value, err: p.error, unit: p.unit, defaultOff: true });
  }
  if (fit.model === 'GaussianPeaks' || fit.model === 'TimeTraceDecay' || !lines.length) {
    // What the fit is for leads: the time constant of a decay, the position and width of a peak. The background comes last.
    const first = { TimeTraceDecay: 'tau_s' }[fit.model], one = fit.params.length === 4;
    const order = fit.model === 'GaussianPeaks' ? [...fit.params.slice(1), fit.params[0]] : [...fit.params].sort((a, b) => (b.name === first) - (a.name === first));
    for (const p of order) {
      let label = p.symbol || p.name, value = p.value, err = p.error, unit = p.unit === '-' ? '' : parameterUnit(p, info);
      if (p.name.startsWith('center_')) label = one ? 'Centre' : `Centre ${p.name.slice(7)}`;
      if (p.name.startsWith('sigma_')) { label = one ? 'FWHM' : `FWHM ${p.name.slice(6)}`; value = p.value * 2.354820045; err = p.error ? p.error * 2.354820045 : null; }
      if (p.name.startsWith('amplitude_')) continue;
      lines.push({ key: `p:${p.name}`, label, value, err, unit });
    }
    const top = fit.extras?.brightest; // measured, whatever the peak shape (nvfit/peak_top.py)
    if (top && !top.edge) lines.splice(-1, 0, { key: 'brightest', label: 'Brightest at', value: top.position, err: top.error, unit: info.x_unit || '' });
    if (typeof m.drop_percent === 'number') lines.push({ key: 'drop_percent', label: m.off_level != null ? 'Drop above the 488-off level' : 'Drop over the fit', value: m.drop_percent, err: m.drop_percent_err, unit: '%' });
  }
  // Derived metrics often omit errors. Reuse a matching fitted parameter (and exact linear factor), never invent covariance.
  const aliases = { T2_ns: ['T2', 1], T2_dd_ns: ['T2', 1], T2_star_ns: [fit.params.some((p) => p.name === 'T2_star') ? 'T2_star' : 'tau', 1], stretch_n: ['n', 1], center_freq_units: ['x0', 1], fwhm_units: ['w', 2], detuning_MHz: ['f', 1000], T2rho_ns: [damping?.name, 1] };
  // f_Rabi is the fitted frequency itself in most models; where it is derived in another way it keeps no error.
  const rate = lines.find((l) => l.key === 'rabi_freq_MHz'), f = rate && fit.params.find((p) => p.name === 'f' || p.name === 'f0');
  if (f && Math.abs(f.value * 1000 - rate.value) < 1e-9 * Math.abs(rate.value)) aliases.rabi_freq_MHz = [f.name, 1000];
  for (const l of lines) {
    const alias = aliases[l.key], p = alias && fit.params.find((p) => p.name === alias[0]);
    if (p && l.err == null) l.err = p.error == null ? null : p.error * alias[1];
  }
  for (const l of lines) {
    const p = fit.params.find((q) => q.name === (aliases[l.key]?.[0] || (l.key === 'T1_ns' ? 'T1' : l.key.replace(/^p:/, ''))));
    const found = p && fit.intervals?.[p.name]?.levels;
    if (found && p.value) l.ranges = found.map((r) => ({ level: r.level, low: r.low == null ? null : r.low * l.value / p.value, high: r.high == null ? null : r.high * l.value / p.value }));
  }
  if (fam === 'SpinEcho') {
    const arm = lines.find((l) => l.key === 'T2_ns');
    if (arm) {
      arm.note = 'per arm τ';
      lines.push({ key: 'T2_total_ns', label: 'T2 (total 2τ)', value: 2 * arm.value, err: arm.err == null ? null : 2 * arm.err, unit: arm.unit, note: '2 × the per-arm T2', defaultOff: true,
        ranges: arm.ranges?.map((r) => ({ ...r, low: r.low == null ? null : 2 * r.low, high: r.high == null ? null : 2 * r.high })) });
    }
  }
  if (fam === 'ODMR') for (const p of fit.params.filter((p) => /^(x0|w)_\d+$/.test(p.name))) {
    const width = p.name.startsWith('w_');
    lines.push({ key: `p:${p.name}`, label: width ? `FWHM ${p.name.slice(2)}` : `f0 ${p.name.slice(3)}`, value: p.value * (width ? 2 : 1), err: p.error == null ? null : p.error * (width ? 2 : 1), unit: info.x_unit || 'GHz', defaultOff: false });
  }
  lines.push({ key: 'r2', label: 'R²', value: fit.r2, unit: '', defaultOff: false });
  // Where a flat line does as well, the fitted values describe noise: they are written on plots only when ticked by hand.
  if (fit.nothing_found) for (const l of lines) if (l.key !== 'r2') l.defaultOff = true;
  // A standard error many orders below the value comes from a degenerate covariance; do not show it. The value of a
  // position (z 10489 µm, 2.87 GHz) is no measure for that; the server compares those with the peak width.
  for (const l of lines) if (l.err && !/^(p:(center|x0)|center_|brightest)/.test(l.key) && Math.abs(l.err) < 1e-6 * Math.abs(l.value)) l.err = null;
  return lines;
}

export function resultsAnnotation(st, fit, info, color = '#1D2330') {
  const lines = resultLines(fit, info);
  const cfg = st.results || {};
  const all = [...lines, ...(cfg.static || []).map((l) => ({ ...l, static: true }))];
  const order = cfg.order || [];
  const shown = all.filter((l) => (cfg.lines?.[l.key]?.plot ?? !l.defaultOff)).sort((a, b) => (order.includes(a.key) ? order.indexOf(a.key) : order.length + all.indexOf(a)) - (order.includes(b.key) ? order.indexOf(b.key) : order.length + all.indexOf(b)));
  if (!shown.length) return null;
  const txt = shown.map((l) => {
    const line = cfg.lines?.[l.key] || {}, label = line.label ?? l.label;
    if (l.static) return line.text ?? l.text ?? label;
    const open = !line.template && (line.format || cfg.format || 'pm') === 'pm' && openRange(l, line.units || 'auto', label, line.precision || cfg.precision);
    if (open) return open;
    const d = displayValue(l.value, l.err, l.unit, { format: line.format || cfg.format || 'pm', precision: line.precision || cfg.precision || 2, units: line.units || 'auto' });
    return (line.template || '{label} = {value} {unit}').replaceAll('{label}', label).replaceAll('{value}', d.text).replaceAll('{unit}', prettyUnit(d.unit)).trim();
  });
  if (fit?.nothing_found) txt.unshift(`No ${fit.nothing_found} found`);
  const pos = { ul: [0.01, 0.99, 'left', 'top'], ur: [0.99, 0.99, 'right', 'top'], ll: [0.01, 0.01, 'left', 'bottom'], lr: [0.99, 0.01, 'right', 'bottom'] }[cfg.pos] || [0.01, 0.99, 'left', 'top'];
  return {
    // A dragged box keeps the anchor it had during the drag (older saved styles: always its upper-left corner).
    xref: 'paper', yref: 'paper', x: cfg.x ?? pos[0], y: cfg.y ?? pos[1], xanchor: cfg.x != null ? cfg.xanchor || 'left' : pos[2], yanchor: cfg.y != null ? cfg.yanchor || 'top' : pos[3],
    text: txt.join('<br>'), showarrow: false, align: cfg.align || 'left', bgcolor: cfg.bg || 'rgba(255,255,255,0.92)', bordercolor: cfg.edge || '#D9DDE4', borderwidth: cfg.frame === false ? 0 : 1, borderpad: cfg.padding ?? 6,
    font: { family: 'IBM Plex Mono, Consolas, monospace', size: cfg.size || Math.round(st.base * 0.8), color: cfg.color || color }, name: 'results',
  };
}

// The confidence range of a decay time in words, in the unit its value is shown in ("397 to 584 ns", "above 2.8 µs").
export function rangeText(range, unit, units = 'auto', value = 0) {
  const d = displayUnit(value, unit, units), v = (x) => `${Number((x * d.scale).toPrecision(3))}`, u = d.unit ? ` ${prettyUnit(d.unit)}` : '';
  if (range.low == null && range.high == null) return 'no limit either way';
  return range.high == null ? `above ${v(range.low)}${u}` : range.low == null ? `below ${v(range.high)}${u}` : `${v(range.low)} to ${v(range.high)}${u}`;
}
// Both sides of an uneven 68 % range as text, rounded alike: {value: '43.0', up: '2.2', down: '3.6', unit: 'ns'}.
export function unevenError(l, units = 'auto', precision = 2) {
  const r = l.ranges?.[0];
  if (r?.low == null || r.high == null || !lopsided(r, l.value) || r.low >= l.value || r.high <= l.value) return null;
  const d = displayUnit(l.value, l.unit, units), up = (r.high - l.value) * d.scale, down = (l.value - r.low) * d.scale;
  const digits = Math.max(1, Math.min(8, Number(precision) || 2)), places = digits - 1 - Math.floor(Math.log10(Math.min(up, down)));
  const v = (x) => (places >= 0 ? x.toFixed(Math.min(places, 10)) : String(Math.round(x / 10 ** -places) * 10 ** -places));
  return { value: v(l.value * d.scale), up: v(up), down: v(down), unit: d.unit ? prettyUnit(d.unit) : '' };
}
// "T1 > 2.77 µs (68 %)" for a value the data limit on one side only, "T2* = 43.0 +2.2/−3.6 ns" when the two sides
// differ; null when they are alike, so ± is kept.
export function openRange(l, units = 'auto', label = l.label, precision = 2) {
  const r = l.ranges?.[0];
  if (!r) return null;
  if (r.low != null && r.high != null) {
    const e = unevenError(l, units, precision);
    return e && `${label} = ${e.value} +${e.up}/−${e.down}${e.unit ? ` ${e.unit}` : ''}`;
  }
  if (r.low == null && r.high == null) return `${label} not determined`;
  return `${label} ${rangeText(r, l.unit, units, l.value).replace('above', '>').replace('below', '<')} (68 %)`;
}
// True when a symmetric ± would mislead: one side open, or clearly longer than the other.
export function lopsided(range, value) {
  if (!range) return false;
  if (range.low == null || range.high == null) return true;
  const a = value - range.low, b = range.high - value;
  return Math.max(a, b) > 1.25 * Math.min(a, b);
}

// User-added shapes/annotations (Plot editor "Add to plot").
// `at` names the axes to draw on: maps repeat the items on every panel, above the image.
export function userDecorations(st, at = {}) {
  const { x = 'x', y = 'y', across = 'paper', up = 'paper', layer = 'below', shade = 0.12 } = at;
  const shapes = [], annotations = [];
  (st.shapes || []).forEach((d, i) => {
    const color = d.color || '#7A4FD6';
    if (d.kind === 'vline') {
      shapes.push({ type: 'line', xref: x, yref: up, x0: d.x, x1: d.x, y0: 0, y1: 1, line: { color, width: d.width || 1.4, dash: d.dash || 'dash' }, name: `u${i}` });
      if (d.text) annotations.push({ x: d.x, xref: x, y: 0.02, yref: up, text: d.text, showarrow: false, xanchor: 'left', xshift: 4, font: { color, size: Math.round(st.base * 0.8) }, name: `u${i}` });
    } else if (d.kind === 'hline') {
      shapes.push({ type: 'line', xref: across, yref: y, x0: 0, x1: 1, y0: d.y, y1: d.y, line: { color, width: d.width || 1.4, dash: d.dash || 'dash' }, name: `u${i}` });
      if (d.text) annotations.push({ x: 0.99, xref: across, y: d.y, yref: y, text: d.text, showarrow: false, xanchor: 'right', yanchor: 'bottom', font: { color, size: Math.round(st.base * 0.8) }, name: `u${i}` });
    } else if (d.kind === 'region') {
      shapes.push({ type: 'rect', xref: x, yref: up, x0: d.x0, x1: d.x1, y0: 0, y1: 1, fillcolor: color, opacity: d.opacity ?? shade, line: { width: 0 }, layer, name: `u${i}` });
      if (d.text) annotations.push({ x: (d.x0 + d.x1) / 2, xref: x, y: 0.98, yref: up, text: d.text, showarrow: false, yanchor: 'top', font: { color, size: Math.round(st.base * 0.8) }, name: `u${i}` });
    } else if (d.kind === 'hregion') {
      shapes.push({ type: 'rect', xref: across, yref: y, x0: 0, x1: 1, y0: d.y0, y1: d.y1, fillcolor: color, opacity: d.opacity ?? shade, line: { width: 0 }, layer, name: `u${i}` });
      if (d.text) annotations.push({ x: 0.99, xref: across, y: (d.y0 + d.y1) / 2, yref: y, text: d.text, showarrow: false, xanchor: 'right', font: { color, size: Math.round(st.base * 0.8) }, name: `u${i}` });
    } else if (d.kind === 'text' || d.kind === 'arrow') {
      annotations.push({ x: d.x, y: d.y, xref: x, yref: y, text: d.text || 'Text', showarrow: d.kind === 'arrow', ax: d.ax ?? -40, ay: d.ay ?? -40,
        arrowhead: 2, arrowcolor: color, font: { color: d.kind === 'arrow' ? color : (d.color || '#1D2330'), size: d.size || st.base }, name: `u${i}` });
    }
  });
  return { shapes, annotations };
}

export function plotConfig(extra = {}) {
  return {
    responsive: true, displaylogo: false, scrollZoom: true, doubleClick: 'reset+autosize',
    displayModeBar: false,
    edits: { titleText: true, axisTitleText: true, legendText: true, legendPosition: true, annotationPosition: true, annotationTail: true, shapePosition: true, annotationText: false },
    ...extra,
  };
}
