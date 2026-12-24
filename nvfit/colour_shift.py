"""Whether the colour of the emission changes along a scan, from its two detectors.

``shift = (D2/D1 of the signal gate) / (D2/D1 of the reference gate)``, the acquisition code's "Colour Shift". It equals
(1 - C2) / (1 - C1) for the contrasts C1 and C2 of the detectors, so it also varies when a single process shows up more
strongly on one of them (more background on the other, say). One process gives both contrasts the same course,
C2 = a + b C1; a departure from that line means at least two processes with different colours, for example spin
relaxation and NV0 turning into NV- in the dark.
"""

from __future__ import annotations

import numpy as np
from scipy.optimize import minimize_scalar
from scipy.stats import chi2 as chi2_distribution

from .photon_noise import shot_sem


def colour_shift(first, second) -> dict | None:
    """``first`` and ``second``: the traces of detector 1 and 2 of one scan. Errors are the shot noise of the counts."""
    x = np.asarray(first.x_ns, float)
    if len(x) < 2 or not np.array_equal(x, np.asarray(second.x_ns, float)) or first.signal is None or second.signal is None:
        return None
    s1, r1, s2, r2 = (np.asarray(v, float) for v in (first.signal, first.reference, second.signal, second.reference))
    with np.errstate(divide="ignore", invalid="ignore"):
        shift = (s2 / s1) / (r2 / r1)
        shift = np.where(np.isfinite(shift) & (shift > 0), shift, np.nan)
    if not np.isfinite(shift).any():
        return None
    out = {"x": x, "shift": shift, "sem": None}
    parts = [shot_sem(t.photon_counts, mode) for t in (first, second) for mode in ("signal", "reference")]
    if all(p is not None and len(p) == len(x) for p in parts):
        with np.errstate(divide="ignore", invalid="ignore"):
            sem = shift * np.sqrt(sum((p / v) ** 2 for p, v in zip(parts, (s1, r1, s2, r2))))
        good = np.isfinite(shift) & np.isfinite(sem) & (sem > 0)
        out["sem"] = np.where(good, sem, np.nan)
        if good.sum() > 1:
            out |= _tests(x[good], shift[good], sem[good])
        c1, c2 = 1 - s1 / r1, 1 - s2 / r2
        e1, e2 = shot_sem(first.photon_counts, "contrast"), shot_sem(second.photon_counts, "contrast")
        if e1 is not None and e2 is not None:
            out["same_course"] = same_course(c1, c2, e1, e2)
    return out


def same_course(c1, c2, e1, e2) -> dict | None:
    """Straight line C2 = a + b C1 with errors in both: scatter over shot noise and its chance if one process drives both."""
    good = np.isfinite(c1) & np.isfinite(c2) & (e1 > 0) & (e2 > 0)
    c1, c2, e1, e2 = (np.asarray(v, float)[good] for v in (c1, c2, e1, e2))
    dof = len(c1) - 2
    if dof < 3:
        return None
    scale = np.std(c2) / max(np.std(c1), 1e-300)

    def cost(angle):  # the slope as an angle covers every line, the steep ones too
        b = np.tan(angle) * scale
        w = 1 / (e2**2 + (b * e1) ** 2)
        d = c2 - b * c1
        return float(np.sum(w * (d - np.sum(w * d) / w.sum()) ** 2))

    grid = np.linspace(-np.pi / 2, np.pi / 2, 181)[1:-1]
    k = int(np.argmin([cost(a) for a in grid]))
    best = minimize_scalar(cost, bounds=(grid[max(k - 1, 0)], grid[min(k + 1, len(grid) - 1)]), method="bounded")
    return {"slope": float(np.tan(best.x) * scale), "chi2": float(best.fun) / dof, "dof": dof, "p": float(chi2_distribution.sf(best.fun, dof))}


def _tests(x, y, sem) -> dict:
    """The mean shift with its error, and how likely counting noise alone gives this much change along the scan."""
    w = 1 / sem**2
    mean, dof = float(np.sum(w * y) / w.sum()), len(y) - 1
    chi2 = float(np.sum(w * (y - mean) ** 2))
    # The ends of the scan (a quarter of the points each) in the order of x, to say which way it goes.
    order, n = np.argsort(x, kind="stable"), max(1, len(x) // 4)
    ends = []
    for part in (order[:n], order[-n:]):
        ends.append([float(np.sum(w[part] * y[part]) / w[part].sum()), float(w[part].sum() ** -0.5)])
    return {"mean": mean, "mean_err": float(w.sum() ** -0.5), "chi2": chi2 / dof, "dof": dof, "p": float(chi2_distribution.sf(chi2, dof)), "ends": ends}
