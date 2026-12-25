// Curves through a trend that say more than a straight line.
// Brightness against laser power for an emitter that saturates: y = A·P / (P + P_sat), through zero.
// Least squares with every point counted the same; errors (one sigma) come from the scatter around the curve.
export function fitSaturation(xs, ys) {
  const pts = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => x > 0 && Number.isFinite(y)), n = pts.length;
  if (n < 4) return null;
  // For a given P_sat the best A follows directly, so only one number has to be searched.
  const at = (p) => { let a = 0, b = 0; for (const [x, y] of pts) { const g = x / (x + p); a += g * y; b += g * g; } const A = a / b; return { A, p, chi2: pts.reduce((s, [x, y]) => s + (y - A * x / (x + p)) ** 2, 0) }; };
  const lo = Math.log(Math.min(...pts.map(([x]) => x)) / 100), hi = Math.log(Math.max(...pts.map(([x]) => x)) * 100), N = 120;
  let best = 0, all = []; for (let i = 0; i <= N; i++) { all.push(at(Math.exp(lo + (hi - lo) * i / N))); if (all[i].chi2 < all[best].chi2) best = i; }
  if (best === N || best === 0) return { saturates: false, chi2: all[best].chi2 }; // still a straight line at the highest power, or flat from the lowest one
  let a = lo + (hi - lo) * (best - 1) / N, b = lo + (hi - lo) * (best + 1) / N; const g = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 60; i++) { const c = b - g * (b - a), d = a + g * (b - a); at(Math.exp(c)).chi2 < at(Math.exp(d)).chi2 ? b = d : a = c; }
  const { A, p, chi2 } = at(Math.exp((a + b) / 2)); if (!(A > 0)) return null;
  let aa = 0, ab = 0, bb = 0; for (const [x] of pts) { const dA = x / (x + p), dP = -A * x / (x + p) ** 2; aa += dA * dA; ab += dA * dP; bb += dP * dP; }
  const s2 = chi2 / (n - 2), det = aa * bb - ab * ab, eA = Math.sqrt(s2 * bb / det), eP = Math.sqrt(s2 * aa / det);
  return { saturates: eP < p, A, p, eA, eP, chi2, n, y: (x) => A * x / (x + p) };
}
// The highest or lowest place of a trend, from a parabola: where a calibration such as contrast against pulse length has
// its best value. With an error bar on every point they weigh the points; the errors grow when the points scatter more.
export function fitPeak(xs, ys, es = []) {
  const n = xs.length, one = es.map((e) => (Array.isArray(e) ? (e[0] + e[1]) / 2 : e)), barred = one.length === n && one.every((e) => Number.isFinite(e) && e > 0);
  if (n < 5 || new Set(xs).size < 4) return null;
  const mid = xs.reduce((a, b) => a + b, 0) / n, wide = Math.max(...xs.map((x) => Math.abs(x - mid))), t = xs.map((x) => (x - mid) / wide), w = one.map((e) => (barred ? 1 / e ** 2 : 1));
  while (w.length < n) w.push(1);
  const m = [0, 1, 2].map((i) => [0, 1, 2].map((j) => t.reduce((s, v, k) => s + w[k] * v ** (i + j), 0))), r = [0, 1, 2].map((i) => t.reduce((s, v, k) => s + w[k] * ys[k] * v ** i, 0));
  const minor = (i, j) => { const [a, b] = [0, 1, 2].filter((q) => q !== i), [c, d] = [0, 1, 2].filter((q) => q !== j); return (m[a][c] * m[b][d] - m[a][d] * m[b][c]) * ((i + j) % 2 ? -1 : 1); };
  const det = [0, 1, 2].reduce((s, j) => s + m[0][j] * minor(0, j), 0); if (!(Math.abs(det) > 0)) return null;
  const inv = [0, 1, 2].map((i) => [0, 1, 2].map((j) => minor(j, i) / det)), [a, b, c] = inv.map((q) => q.reduce((s, v, k) => s + v * r[k], 0));
  const chi2 = t.reduce((s, v, k) => s + w[k] * (ys[k] - a - b * v - c * v * v) ** 2, 0), chi2r = chi2 / (n - 3), grow = barred ? Math.max(1, chi2r) : chi2r, cov = (i, j) => inv[i][j] * grow;
  const at = -b / (2 * c), db = -1 / (2 * c), dc = b / (2 * c * c), eAt = Math.sqrt(db * db * cov(1, 1) + 2 * db * dc * cov(1, 2) + dc * dc * cov(2, 2));
  const g = [1, at, at * at], top = a + b * at + c * at * at, eTop = Math.sqrt([0, 1, 2].reduce((s, i) => s + [0, 1, 2].reduce((q, j) => q + g[i] * g[j] * cov(i, j), 0), 0));
  // Only a clear bend whose top lies between the points, and is known better than the range covered, is a peak.
  return { found: Math.abs(c) > 4 * Math.sqrt(cov(2, 2)) && Math.abs(at) < 1 && eAt < .5, highest: c < 0, x0: mid + at * wide, e0: eAt * wide, top, eTop, chi2r: barred ? chi2r : null, n, y: (x) => { const v = (x - mid) / wide; return a + b * v + c * v * v; } };
}
