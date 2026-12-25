// Readable names for runs and folders. The acquisition writes date, time, scan type, iterations and settings into a file
// name; the list already shows those from the values saved in the file, so only the words the user typed are left.
const TYPES = { T1: 'T1', Rabi: 'Rabi', Ramsey: 'Ramsey', ODMR: 'ODMR', SpinEcho: 'Echo', DynamicDecoupling: 'Decoupling', DEERFrequency: 'DEER frequency', DEERDuration: 'DEER duration', DEERDecay: 'DEER decay', DEERPosition: 'DEER position', TimeTrace: 'Time trace', CustomSequence: 'Sequence' };
const KEPT = /^(?:ND|OD|NV|T|D|XY|DEER|CPMG|XY8|UDD)\d+$/; // short codes stay together: ND2, OD3, T1

const UNITS = 'mW|uW|µW|nm|um|µm|ms|us|µs|ns|MHz|GHz|kHz|min|mT|K|s';
export function readable(text) {
  return text.replace(/(^|[^A-Za-z])OD(\d)_(\d)(?!\d)/g, '$1OD$2.$3').replace(/_+/g, ' ').replace(/(\d)p(\d)/g, '$1.$2')
    .replace(new RegExp(`(\\d)(${UNITS})(?=[ \\d]|[A-Z][a-zA-Z]|$)`, 'g'), '$1 $2 ')
    .replace(/([a-z])([A-Z])(?=[a-z])/g, '$1 $2').replace(/([a-z]{2,})([A-Z]{2,})/g, '$1 $2').replace(/([A-Z])([A-Z][a-z]{2,})/g, '$1 $2')
    .replace(/(\d)([A-Z][a-z]{2,})/g, '$1 $2').replace(/([A-Za-z]{3,})(\d)/g, (m, w, d) => (KEPT.test(w + d) ? m : `${w} ${d}`))
    .replace(/ um\b/g, ' µm').replace(/ us\b/g, ' µs').replace(/\s+/g, ' ').trim();
}
const NAMES = /^(?:Rabi|Ramsey|Hahn|Di)$/;
const calm = (s) => s.replace(/(?<=\S )[A-Z][a-z]{2,}(?= |$)/g, (w) => (NAMES.test(w) ? w : w.toLowerCase())); // "Initial Search" -> "Initial search"

const SAYS = { Map: /\b(?:2D|[XYZ]{1,2}) ?scan\b/i, LineScan: /\b[XYZ] ?scan\b/i, Rabi: /\bRabi\b/i, Ramsey: /\bRamsey\b/i, ODMR: /\bODMR\b/i, SpinEcho: /\b(?:spin )?echo\b/i };
export function runKind(info = {}) {
  const axes = (info.axes || []).map((a) => String(a).trim().toLowerCase()), size = info.extent && axes.length === 2 && axes.every((a) => /^[xyz]$/.test(a));
  if (info.dim === 'scan2d') {
    if (!size) return 'Map';
    const w = info.extent.map(([a, b]) => Number(Math.abs(b - a).toPrecision(2))), o = axes[0] > axes[1] ? [1, 0] : [0, 1];
    return `${w[o[0]]} × ${w[o[1]]} µm ${axes.includes('z') ? `${axes[o[0]].toUpperCase()}${axes[o[1]].toUpperCase()} ` : ''}map`;
  }
  if (info.type === 'LineScan') return /^[XYZ]$/.test(info.tag || '') ? `${info.tag} scan` : 'Line scan';
  return TYPES[info.type] || '';
}
export function runName(file, info = {}) {
  const stem = String(file).replace(/^.*[\\/]/, '').replace(/\.mat$/i, ''), kind = runKind(info);
  let own = stem.replace(/^\d{4}(?:_(?:\d{4}_)?(?=[A-Za-z\d])|(?=2DScan))/, '').replace(/(?:^|_)\d{8}_\d{6}(?=_|$)/, '_').replace(/_?checkpoint\d*$/i, '');
  own = own.replace(/_?\d+iter(?:ations?|s(?=_|$))?(?:sequencetime\d+)?/ig, '').replace(/_?sequencetime\d+/ig, '');
  if (kind) own = own.replace(/(?:^|_)(?:2D_?Scan|[XYZ]{1,2}_?Scan|LineScan|TimeTrace|SpinEcho|T1|Rabi|Ramsey|ODMR|DEER(?:Frequency|Duration|Decay|Position)?)(?=_|$)/i, '_').replace(/TimeTrace/i, '_');
  if (Number.isFinite(info.power_mw)) own = own.replace(new RegExp(`_?${info.power_mw}mW(?=_|$)`, 'i'), '');
  own = readable(own);
  // What the kind says already is not said again: "1740_RoughRabi" is "Rabi · Rough", "1720_ZScanFineRef" is "Z scan · Fine ref".
  const again = SAYS[info.dim === 'scan2d' ? 'Map' : info.type]; if (kind && again) own = own.replace(again, ' ').replace(/\s+/g, ' ').trim();
  own = calm(own); if (kind) own = own.charAt(0).toUpperCase() + own.slice(1);
  return kind ? (own ? `${kind} · ${own}` : kind) : own || stem;
}
export const folderName = (name) => calm(readable(name)) || name;
