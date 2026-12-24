"""Does a fitted value depend on where the fit starts or stops?

Refit with points removed from either end. Where the model holds over the whole range, a value from fewer points
differs from the full one only by chance. For least squares on nested data the covariance of that difference is
C_subset - C_full (Hausman, Econometrica 46, 1251 (1978)), much less than C_subset alone, because the two fits
share most of their points. A shift beyond that means the model misses something near that end.

The refits give the values shown. The test uses the model linearized at the full fit for both the shift and its
spread: taking them from two separate nonlinear fits made one clean echo scan in three look wrong.
"""

from __future__ import annotations

import math

import numpy as np

from .planning import free_jacobian

FRACTIONS = (0.05, 0.1, 0.15, 0.2, 0.3, 0.4)
# |shift| / sigma that counts as a real change. The largest of about 12 correlated shifts is tested: 3.5 flags 1-2 % of
# simulated T1, echo and ODMR scans that do follow the model (3.0 flags 4-7 %).
LIMIT = 3.5


def cut_counts(n: int, n_params: int, fractions=FRACTIONS) -> list[int]:
    """How many points to drop from one end, keeping at least 5 more points than parameters."""
    return sorted({k for k in (int(round(f * n)) for f in fractions) if k >= 1 and n - k >= n_params + 5})


def subsets(x: np.ndarray, n_params: int):
    """(side, dropped, lowest x kept, highest x kept) for every refit."""
    ordered = np.sort(np.asarray(x, float))
    for k in cut_counts(len(ordered), n_params):
        yield "start", k, float(ordered[k]), float(ordered[-1])
        yield "end", k, float(ordered[0]), float(ordered[-1 - k])


def shift_scores(result, x, residuals, keep, sem=None) -> dict[str, float | None]:
    """Shift of every free parameter when only ``keep`` is fitted, divided by its chance size.

    ``residuals`` are data - fit of the full fit in the space it was fitted; ``sem`` only for SEM-weighted fits.
    """
    jac, free = free_jacobian(result, np.asarray(x, float))
    r = np.asarray(residuals, float)
    if sem is not None:
        jac, r = jac / np.asarray(sem, float)[:, None], r / np.asarray(sem, float)
    size = np.linalg.norm(jac, axis=0)
    names = [result.param_names[i] for i in free]
    if not np.all(np.isfinite(jac)) or np.any(size == 0):
        return dict.fromkeys(names)
    jac = jac / size
    keep = np.asarray(keep, bool)
    try:
        if np.linalg.cond(jac[keep]) > 1e8:
            return dict.fromkeys(names)
        cov_all = np.linalg.inv(jac.T @ jac)
        cov_sub = np.linalg.inv(jac[keep].T @ jac[keep])
    except np.linalg.LinAlgError:
        return dict.fromkeys(names)
    shift = cov_sub @ (jac[keep].T @ r[keep]) - cov_all @ (jac.T @ r)
    # Noise level from the smaller fit: a feature in the dropped points must not hide itself by inflating it.
    left = r[keep] - jac[keep] @ (cov_sub @ (jac[keep].T @ r[keep]))
    dof = int(keep.sum()) - len(free)
    noise = 1.0 if sem is not None else math.sqrt(float(left @ left) / dof) if dof > 0 else math.nan
    out = {}
    for i, name in enumerate(names):
        variance = cov_sub[i, i] - cov_all[i, i]
        ok = variance > 1e-6 * cov_all[i, i] and noise > 0
        out[name] = float(shift[i] / (noise * math.sqrt(variance))) if ok else None
    return out


def verdict(rows: list[dict], name: str) -> dict | None:
    """The largest shift of ``name`` relative to chance, or None when no refit could be compared."""
    tested = [r for r in rows if r.get("params", {}).get(name, {}).get("z") is not None]
    if not tested:
        return None
    worst = max(tested, key=lambda r: abs(r["params"][name]["z"]))
    z = worst["params"][name]["z"]
    return {"stable": abs(z) <= LIMIT, "z": z, "side": worst["side"], "dropped": worst["dropped"],
            "shift": worst["params"][name]["shift"], "tested": len(tested)}
