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
