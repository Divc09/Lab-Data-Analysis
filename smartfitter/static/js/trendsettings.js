// Saved settings a Compare trend can use as its x axis: the numbers that differ between the compared files.
// Values are the ones each file stores. The one conversion is √power from a source level in dBm (see rfFields).

// Name and unit of the settings worth offering first, in this order. Units are those of the acquisition code.
const KNOWN = {
  dd_pulse_count: ['Number of π pulses', ''], played_rf_pulse_ns: ['RF pulse played', 'ns'], played_rf_pulse_count: ['RF pulses played', ''], pi_pulse_ns: ['π pulse', 'ns'], tau_ns: ['τ', 'ns'],
  RFAmplitude: ['RF amplitude', 'dBm'], rf_field_sqrt_mW: ['√RF power at the source', '√mW'], rf_frequency_ghz: ['RF frequency', 'GHz'],
  RF2Amplitude: ['RF2 amplitude', 'dBm'], rf2_field_sqrt_mW: ['√RF2 power at the source', '√mW'], rf2_frequency_ghz: ['RF2 frequency', 'GHz'], rf2_duration_ns: ['RF2 pulse', 'ns'],
  light488_before_J: ['488 light this place got before, at the laser', 'J'], light488_before_s: ['488 light this place got before', 's'], light488_since_min: ['Time since the last 488 light here', 'min'],
  laser488Power_mW: ['488 nm power', 'mW'], laser488_exposure_s: ['488 exposure', 's'], laser488_exposure_mW: ['488 exposure power (laser head)', 'mW'], stage_z_um: ['Stage z', 'µm'], stage_x_um: ['Stage x', 'µm'], stage_y_um: ['Stage y', 'µm'],
  stage_readback_x_um: ['Stage read-back − commanded, x', 'µm'], stage_readback_y_um: ['Stage read-back − commanded, y', 'µm'],
  stage_slip_x_um: ['Stage slip during the run, x', 'µm'], stage_slip_y_um: ['Stage slip during the run, y', 'µm'],
  completed_iterations: ['Iterations', ''], collection_duration_ns: ['Collection window', 'ns'], repolarization_ns: ['Repolarization', 'ns'],
  sequenceTimePerDataPoint: ['Time per point', 's'], flyDwell: ['Time per pixel of a fly scan', 's'], measured_run_seconds: ['Run time', 's'],
  recentring_move_x_um: ['Re-centring moved X', 'µm'], recentring_move_y_um: ['Re-centring moved Y', 'µm'], recentring_move_z_um: ['Re-centring moved Z (focus drift)', 'µm'],
};
// Counters of the run and display or tracking options: never a reason for a trend.
const HIDDEN = new RegExp('^(odometer|fly_smoothing|laser488_exposure_(off|first_s)|rf_amplitude_dbm|laser488_power_mW|seconds_per_point|(current|complete|target)_iterations?|checkpoint_count|acquired_raw_points|retried_raw_points|successful_retry_count|valid_iteration_points|iteration_capacity'
  + '|detector_count|analysis_dimension|counter_samples_per_point|time_trace_point_count|x_(min|max|offset)_ns|nPiPulses|nXY|setsXYN|scanNSteps|scanStepSize|nIterations|perSecond|boundsToUse'
  + '|nonInteractive|timeout\\w*|plot[A-Z]\\w*|save[A-Z]\\w*|use[A-Z]\\w*|reset\\w*|percentage\\w*|optimization\\w*|time(Per|Between)Op\\w*|timeTrace\\w*)$');
const UNITS = { ns: 'ns', us: 'µs', ms: 'ms', s: 's', ghz: 'GHz', mhz: 'MHz', um: 'µm', mW: 'mW' };

export function settingName(key) {
  if (KNOWN[key]) return KNOWN[key];
  const m = key.match(/^(.+)_(ns|us|ms|s|ghz|mhz|um|mW)$/);
  if (!/_/.test(key)) return [key, '']; // the acquisition's own name, as in the Info tab
  const words = (m ? m[1] : key).replace(/_/g, ' ');
  return [words.charAt(0).toUpperCase() + words.slice(1), m ? UNITS[m[2]] : ''];
}
export const settingTitle = (key) => { const [n, u] = settingName(key); return u ? `${n} [${u}]` : n; };

// The microwave field, and with it the resonant Rabi frequency, is proportional to √power: 10^(dBm/20) in √mW.
export function rfFields(settings) {
  const out = {};
  for (const [from, to] of [['RFAmplitude', 'rf_field_sqrt_mW'], ['RF2Amplitude', 'rf2_field_sqrt_mW']]) if (Number.isFinite(settings?.[from])) out[to] = 10 ** (settings[from] / 20);
  return out;
}
export const isRfField = (key) => /^rf2?_field_sqrt_mW$/.test(key || '');

export const canBeAxis = (key) => !HIDDEN.test(key);
const number = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// files: [{metadata, settings}] -> keys with at least two different values, the useful ones first.
export function varyingSettings(files) {
  const values = new Map();
  files.forEach((f, i) => {
    for (const src of [f?.metadata, f?.settings]) {
      for (const [k, raw] of Object.entries(src || {})) {
        const v = number(raw);
        if (v === null || HIDDEN.test(k)) continue;
        if (!values.has(k)) values.set(k, new Array(files.length).fill(null));
        values.get(k)[i] = v;
      }
    }
  });
  const varying = [...values].filter(([, v]) => new Set(v.filter((q) => q !== null)).size > 1);
  // params.piTime is the same number as pi_pulse_ns: offer it once, under the known name.
  const order = Object.keys(KNOWN), rank = (k) => { const i = order.indexOf(k); return i < 0 ? order.length : i; };
  varying.sort(([a], [b]) => rank(a) - rank(b) || settingName(a)[0].localeCompare(settingName(b)[0]));
  const seen = new Set();
  return varying.filter(([, v]) => { const id = JSON.stringify(v); if (seen.has(id)) return false; seen.add(id); return true; }).map(([k]) => k);
}
// The setting a set of runs was swept over: one that was dialled in comes before what only follows from the runs, such
// as the light a place had received, where the stage came to rest or how long it took. A reading that merely wobbles
// around one value is no sweep.
const FOLLOWS = /^light_?488_|_before_|^stage_|^recentring_|_seconds$|^completed_|^sequenceTime|exposure/;
export function sweptSetting(files, keys = varyingSettings(files)) {
  const wide = (k) => { const v = files.map((f) => settingValue(f, k)).filter(Number.isFinite), lo = Math.min(...v), hi = Math.max(...v); return v.length === files.length && hi - lo > .03 * Math.max(Math.abs(lo), Math.abs(hi)); };
  return keys.find((k) => !FOLLOWS.test(k) && wide(k)) || keys.find(wide) || keys[0] || '';
}
export const settingValue = (f, key) => number(f?.metadata?.[key]) ?? number(f?.settings?.[key]) ?? NaN;
