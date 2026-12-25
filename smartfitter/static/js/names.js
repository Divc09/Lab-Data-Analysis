// Readable names for runs and folders. The acquisition writes date, time, scan type, iterations and settings into a file
// name; the list already shows those from the values saved in the file, so only the words the user typed are left.
const TYPES = { T1: 'T1', Rabi: 'Rabi', Ramsey: 'Ramsey', ODMR: 'ODMR', SpinEcho: 'Echo', DynamicDecoupling: 'Decoupling', DEERFrequency: 'DEER frequency', DEERDuration: 'DEER duration', DEERDecay: 'DEER decay', DEERPosition: 'DEER position', TimeTrace: 'Time trace', CustomSequence: 'Sequence' };
const KEPT = /^(?:ND|OD|NV|T|D|XY|DEER|CPMG|XY8|UDD)\d+$/; // short codes stay together: ND2, OD3, T1

const UNITS = 'mW|uW|µW|nm|um|µm|ms|us|µs|ns|MHz|GHz|kHz|min|mT|K|s';
export function readable(text) {
  return text.replace(/n(\d+)dbm/ig, '_−$1dbm').replace(/([A-Za-z]{2})(T[12])(?!\d)/g, '$1_$2').replace(/([A-Z]{3,})(488|532)/g, '$1_$2').replace(/ODMR(?=[A-Za-z])/, 'ODMR_').replace(/(^|[^A-Za-z])([Nn]o|In|After|Before|With)(?=[A-Z\d])/g, '$1$2_').replace(/_(\d)_(\d)(?=turn)/, '_$1.$2').replace(/(488|532)on(?![a-z])/ig, '$1_on')
    .replace(/(^|_)([XYZxyz])[nm-](?=\d)/g, '$1$2−').replace(/(^|_)([XYZxyz]−?\d{2,})_(\d)(?=_|$)/g, '$1$2.$3').replace(/(\d)p0+(?!\d)/g, '$1') // a position: Xn1224_8, ym1130, z10492p00
    .replace(/(\d)(OD\d)/g, '$1 $2').replace(/(\d)mw(?![a-z])/g, '$1mW').replace(/(^|[^A-Za-z])OD(\d)_(\d)(?!\d)/g, '$1OD$2.$3').replace(/_+/g, ' ').replace(/(\d)p(\d)/g, '$1.$2')
    .replace(new RegExp(`(?<!(?:^|[^a-zµ])[A-Z]\\d{0,2})(\\d)(${UNITS})(?=[ \\d]|[A-Z][a-zA-Z]|$)`, 'g'), '$1 $2 ')
    .replace(/([a-z])([A-Z])(?=[a-z])/g, '$1 $2').replace(/([a-z]{2,})([A-Z]{2,})/g, '$1 $2').replace(/([A-Z])([A-Z][a-z]{2,})/g, '$1 $2')
    .replace(/(\d)([A-Z]?[a-z]{3,}|[A-Z][a-z]{2,})/g, '$1 $2').replace(/([A-Za-z]{3,})(\d)/g, (m, w, d) => (KEPT.test(w + d) || (/^[A-Z]{3,4}$/.test(w) && w !== 'ODMR') ? m : `${w} ${d}`))
    .replace(/(\d) ?d ?bm\b/ig, '$1 dBm').replace(/ um\b/g, ' µm').replace(/ us\b/g, ' µs').replace(/\s+/g, ' ').trim();
}
const NAMES = /^(?:Rabi|Ramsey|Hahn|Di)$/;
const calm = (s) => s.replace(/\bauto find\b/ig, 'AutoFind').replace(/(?<=\S )[A-Z][a-z]+(?= |$)/g, (w) => (NAMES.test(w) || w === 'AutoFind' ? w : w.toLowerCase())); // "Initial Search" -> "Initial search"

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
  let own = stem.replace(/^\d{4}(?:_(?:\d{4}(?:\d\d)?_)?(?=[A-Za-z\d])|(?=2DScan))/, '').replace(/^\d{1,3}_(?=AutoFind|Rehone|XYScan_FindND)/, '').replace(/(?:^|_)\d{8}_\d{6}(?=_|$)/, '_').replace(/_?checkpoint\d*$/i, '');
  own = own.replace(/_?\d+iter(?:ations?|s(?=_|$))?(?:sequencetime\d+)?/ig, '').replace(/_?sequencetime\d+/ig, '');
  if (kind) own = own.replace(/(?:^|_)(?:2D_?Scan|[XYZ]{1,2}_?Scan|LineScan|TimeTrace|SpinEcho|T1|Rabi|Ramsey|ODMR|DEER(?:Frequency|Duration|Decay|Position)?)(?=_|$)/i, '_').replace(/TimeTrace/i, '_');
  if (info.dim === 'scan2d') { const sides = (info.extent || []).map(([a, b]) => String(Number(Math.abs(b - a).toPrecision(2)))); own = own.replace(/^_?[XYZ]{2}_?map(\d+)(?=_)/i, 'No. $1').replace(/^_?[XYZ]{2}(?:_?map)?_?(?=\d|_|$)/i, '').replace(/(^|_)(\d+)um(?=_|$)/, (m, a, s) => (sides.includes(s) ? '' : m)); }
  own = own.replace(/(^|_)Track[XYZ](?=_)/, '$1Track');
  if (Number.isFinite(info.power_mw)) own = own.replace(new RegExp(`_?${info.power_mw}mW(?=_|$)`, 'i'), '');
  own = readable(own);
  // What the kind says already is not said again: "1740_RoughRabi" is "Rabi · Rough", "1720_ZScanFineRef" is "Z scan · Fine ref".
  const again = SAYS[info.dim === 'scan2d' ? 'Map' : info.type]; if (kind && again) own = own.replace(again, ' ').replace(/\s+/g, ' ').trim();
  // The filter and power of the laser stand in most names of a day: what tells the runs apart goes first.
  own = own.replace(/^((?:FAST )?)((?:\d{3} )?OD[\d.]+(?: [\d.]+ mW)?) (?!\d+ m?s$)(.+)$/, '$3 $1$2').replace(/ +/g, ' ');
  own = calm(own); if (kind) own = own.charAt(0).toUpperCase() + own.slice(1);
  return kind ? (own ? `${kind} · ${own}` : kind) : own || stem;
}
export const folderName = (name) => calm(readable(name)) || name;

/**
 * Presentation only: give identical display words enough context to distinguish distinct files.
 * Unique labels and identical paths stay unchanged. Never use these labels as identity or mark keys.
 * Use the shortest distinguishing parent suffix, then acquisition time/checkpoint and, if necessary,
 * the original filename/full path. A label may be longer rather than hiding the only difference.
 */
export function distinguishRunLabels(items) {
  const labels = items.map(({ path, info, label }) => label ?? runName(path, info));
  const groups = new Map();
  for (const [i, label] of labels.entries()) {
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(i);
  }
  const parts = (p) => String(p).split(/[\\/]/).filter(Boolean);
  const file = (p) => parts(p).at(-1)?.replace(/\.mat$/i, '') || String(p);
  const folder = (p) => parts(p).slice(0, -1);
  const stamp = ({ path, info = {} }) => {
    if (Number.isFinite(info.started)) {
      const d = new Date(info.started * 1000), two = (n) => String(n).padStart(2, '0');
      if (Number.isFinite(d.getTime())) return [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join('-') + ' ' + [d.getHours(), d.getMinutes(), d.getSeconds()].map(two).join(':');
    }
    const name = file(path), full = name.match(/(?:^|[^\d])(20\d{2})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})(\d{2})(?!\d)/);
    if (full) return full.slice(1, 4).join('-') + ' ' + full.slice(4).join(':');
    const short = name.match(/^(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})?(?!\d)/);
    return short ? short.slice(1, 3).join('-') + ' ' + short.slice(3).filter(Boolean).join(':') : '';
  };
  const checkpoint = (p) => /__?checkpoint(\d*)$/i.exec(file(p));
  for (const [label, ids] of groups) {
    const unique = [...new Map(ids.map(i => [items[i].path, i])).values()];
    if (unique.length < 2) continue;
    const parents = new Map(unique.map(i => [items[i].path, folder(items[i].path)]));
    const paths = unique.map(i => items[i].path);
    const dirs = [...new Set(paths.map(p => parents.get(p).join('/')))];
    const suffix = (p) => {
      const f = parents.get(p), dir = f.join('/');
      if (dirs.length < 2) return '';
      for (let n = 1; n <= f.length; n++) {
        const bit = f.slice(-n).join('/');
        if (!dirs.some(d => d !== dir && d.split('/').slice(-n).join('/') === bit)) return bit;
      }
      return dir || '(root)';
    };
    const context = new Map(paths.map(p => [p, suffix(p)]));
    const needsTime = p => paths.some(q => q !== p && context.get(q) === context.get(p));
    for (const i of ids) {
      const item = items[i], p = item.path, c = checkpoint(p);
      const bits = [context.get(p), needsTime(p) ? stamp(item) : '', c ? 'checkpoint' + (c[1] ? ' ' + c[1] : '') : ''].filter(Boolean);
      labels[i] = bits.length ? label + ' · ' + bits.join(' · ') : label;
    }
    // Same recorded time or no time: filename then full path must win over an ambiguous short label.
    const collisions = i => unique.some(j => items[j].path !== items[i].path && labels[j] === labels[i]);
    const more = ids.filter(collisions);
    for (const i of more) labels[i] += ' · ' + file(items[i].path);
    const full = ids.filter(collisions);
    for (const i of full) labels[i] += ' · ' + items[i].path;
  }
  return labels;
}
