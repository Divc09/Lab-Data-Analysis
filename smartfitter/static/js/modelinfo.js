// What a fitted model is called and the equation it stands for, in the names of its reported parameters.
// The equations are plain code (t or x is the plotted axis, in the file's own units) and are compared with the
// Python models in tests/test_model_equations.py.
const ECHO = 'y0 + A*exp(-(t/T2)**n)';
const DRIFT = ' + D*exp(-t/Td)';
const N14 = 'y0 + A*exp(-(t/tau)**n)*(cos(2*pi*(f - 2.16 MHz)*t + phi) + cos(2*pi*f*t + phi) + cos(2*pi*(f + 2.16 MHz)*t + phi))/3';
const N15 = 'y0 + A*exp(-(t/tau)**n)*cos(pi*(3.03 MHz)*t)*cos(2*pi*f*t + phi)';
const ONE = 'y0 + A*exp(-(t/tau)**n)*cos(2*pi*f*t + phi)';
export const MODELS = {
  T1Exp: ['Exponential rise', 'y0 + A*(1 - exp(-t/T1))'],
  T1Stretch: ['Stretched exponential rise', 'y0 + A*(1 - exp(-(t/T1)**n))'],
  T1DecayExp: ['Exponential decay', 'y0 + A*exp(-t/T1)'],
  T1DecayStretch: ['Stretched exponential decay', 'y0 + A*exp(-(t/T1)**n)'],
  T1NormExp: ['Exponential decay of 1 − data', 'y0 + A*exp(-t/T1)'],
  T1NormStretch: ['Stretched exponential decay of 1 − data', 'y0 + A*exp(-(t/T1)**n)'],
  SpinEcho: ['Stretched exponential decay', ECHO],
  ODMR: ['Lorentzian line', 'y0 + C*w**2/((x - x0)**2 + w**2)'],
  ODMRMulti: ['Lorentzian lines', 'y0 + sum(C_i*w_i**2/((x - x0_i)**2 + w_i**2))'],
  GaussianPeaks: ['Gaussian peaks', 'background + sum(amplitude_i*exp(-(x - center_i)**2/(2*sigma_i**2)))'],
  TimeTraceDecay: ['Exponential decay', 'background + amplitude*exp(-t/tau_s)'],
  RamseySimple: ['Damped cosine', ONE],
  RamseySimpleDrift: ['Damped cosine with a slow drift', ONE + DRIFT],
  RamseyHyperfine: ['Ramsey with ¹⁴N hyperfine lines', N14],
  RamseyHyperfineDrift: ['Ramsey with ¹⁴N hyperfine lines and a slow drift', N14 + DRIFT],
  RamseyHyperfineN15: ['Ramsey with ¹⁵N hyperfine lines', N15],
  RamseyHyperfineN15Drift: ['Ramsey with ¹⁵N hyperfine lines and a slow drift', N15 + DRIFT],
  RamseyExtended: ['Two damped cosines with a slow drift', 'B + D*exp(-t/Td) + exp(-(t/T2_star)**n)*(A1*cos(2*pi*f1*t + phi1) + A2*cos(2*pi*f2*t + phi2))'],
  Rabi: ['Damped sin² oscillation', 'y0 + m*t + A*(sin(pi*f*(t - t0)))**2*exp(-t/tau)'],
  RabiCosine: ['Damped cosine', 'y0 + A*exp(-(t/T)**beta)*cos(2*pi*f*t + phi)'],
  RabiLongDamped: ['Damped cosine', 'y0 + A*exp(-(t/T)**beta)*cos(2*pi*f*t + phi)'],
  RabiPhaseRamp: ['Damped cosine with a soft pulse start', 'y0 + A*exp(-(t/T)**beta)*cos(2*pi*f*(t - tau_ramp*(1 - exp(-t/tau_ramp))) + phi)'],
  RabiAdaptive: ['Damped cosine with a changing Rabi rate', 'y0 - A*exp(-((t - delay)/T)**beta)*cos(2*pi*(f0*(t - delay) + chirp1*(t - delay)**2/2 + chirp2*(t - delay)**3/3))'],
  RabiChirp: ['Damped cosine with a linear change of the Rabi rate', 'y0 + A*exp(-(t/T)**beta)*cos(2*pi*f*t + pi*alpha*t**2 + phi)'],
  RabiShifted: ['Damped cosine after a delay', 'y0 + m*t + A*cos(2*pi*f*(t - t0) + phi)*exp(-(t - t0)/tau)'],
  RabiDual: ['Two damped cosines', 'y0 + m*t + exp(-t/tau)*(A1*cos(2*pi*f1*t + phi1) + A2*cos(2*pi*f2*t + phi2))'],
};

const GREEK = { tau: 'τ', phi: 'φ', pi: 'π', alpha: 'α', beta: 'β', sigma: 'σ', chirp: 'chirp', sum: 'Σ' };
export const pretty = (code) => code.replace(/\*\*/g, '^').replace(/\^2(?![\d.])/g, '²').replace(/\^3(?![\d.])/g, '³')
  .replace(/T2_star/g, 'T2*').replace(/\btau_s\b/g, 'τ').replace(/\b(tau|phi|pi|alpha|beta|sigma|sum)(?=\d|_|\b)/g, (w) => GREEK[w])
  .replace(/(\S)\*(?=\S)/g, (m, a, i, s) => (s.slice(i - 1, i + 1) === 'T2' ? m : `${a}·`)).replaceAll('2·π·', '2π·').replace(/ - /g, ' − ').replace(/\(-/g, '(−');

export const modelName = (model, params = null) => {
  const name = MODELS[model]?.[0] || (model === 'CustomModel' ? 'Custom expression' : model);
  const n = model === 'ODMRMulti' || model === 'GaussianPeaks' ? Math.round(((params?.length || 0) - 1) / 3) : 0;
  return n === 1 ? name.replace(/s$/, '') : n > 1 ? `${n} ${name}` : name;
};
// The terms of an equation, so that a narrow card can break it between them: "y0 + A·(1 + x)" -> ["y0 ", "+ A·(1 + x)"].
export const equationTerms = (text) => {
  const terms = [''];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (!depth && /[+−]/.test(text[i]) && text[i - 1] === ' ') terms.push('');
    depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0;
    terms[terms.length - 1] += text[i];
  }
  return terms.map((t, i) => (i < terms.length - 1 ? `${t.trimEnd()}\u00a0` : t)).filter(Boolean);
};
// "" for a custom model, whose expression is in the Fit tab.
// One peak needs no sum: the bare formula of that peak.
export const modelEquation = (model, params = null) => {
  const eq = MODELS[model] ? pretty(MODELS[model][1]) : '';
  return model === 'GaussianPeaks' && params?.length === 4 ? eq.replace(/Σ\((.*)\)$/, '$1').replaceAll('_i', '') : eq;
};
