"""Bootstrap parameter uncertainties for 1D fits.

Two resampling schemes:

* ``iterations`` (physically correct): an iteration matrix (points x iterations, NaN for
  invalid/missing) is resampled over its columns with replacement; the mean trace (and its
  SEM) of each resample is refit.  This propagates the real shot-to-shot noise.  A resampled mean of N
  iterations varies by only sqrt((N-1)/N) of the true SEM, so its distance from the measured mean is
  stretched by sqrt(N/(N-1)) (18% too small at N = 3 otherwise).
* ``residuals`` (fallback): residuals of the baseline fit are resampled with replacement
  and added back to the baseline curve (assumes independent residuals, ignores correlation).  Fitting p
  parameters shrinks the residuals of n points by sqrt((n-p)/n), so they are stretched back by the inverse.
  In an SEM-weighted fit the residuals are exchanged in units of each point's SEM.

See Davison & Hinkley, Bootstrap Methods and their Application (1997), sections 2.3 and 6.2-6.3.
"""
from __future__ import annotations

from typing import Callable

import numpy as np


def _mean_and_sem(matrix: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    valid = np.isfinite(matrix)
    n = valid.sum(axis=1)
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = np.where(n > 0, np.nansum(np.where(valid, matrix, 0.0), axis=1) / np.maximum(n, 1), np.nan)
        dev = np.where(valid, matrix - mean[:, None], 0.0)
        var = np.where(n > 1, np.sum(dev**2, axis=1) / np.maximum(n - 1, 1), np.nan)
        sem = np.sqrt(var / np.maximum(n, 1))
    return mean, sem, n


def _fitted_curve(base, y: np.ndarray) -> np.ndarray:
    """The baseline fit in the space of ``y``.

    A normalized T1 is fitted as ``extras["plot_y"]``, a straight-line function of the data; undo that line.
    """
    curve = np.asarray(base.y_fit, dtype=float)
    target = (getattr(base, "extras", None) or {}).get("plot_y")
    if target is None:
        return curve
    target = np.asarray(target, dtype=float)
    if target.shape != y.shape or np.ptp(target) == 0:
        raise ValueError("The fitted trace cannot be mapped back to the data, so residuals cannot be resampled.")
    slope, offset = np.polyfit(target, y, 1)
    if not np.allclose(offset + slope * target, y, atol=1e-6 * max(float(np.ptp(y)), 1e-300)):
        raise ValueError("The fitted trace is not a scaled copy of the data, so residuals cannot be resampled.")
    return offset + slope * curve


def bootstrap_fit(
    fit_callable: Callable[..., object],
    x,
    y,
    n_boot: int = 200,
    seed: int = 0,
    iteration_matrix=None,
    sem=None,
) -> dict:
    """Bootstrap ``fit_callable(x, y, sem)``.

    ``fit_callable`` returns an object with ``param_names``, ``params`` and ``y_fit``
    (a ``FitResult``).  ``sem`` is the per-point SEM of the resampled mean trace for
    iteration resampling and ``None`` for residual resampling.  ``iteration_matrix`` has
    shape (len(x), n_iterations).  ``sem`` is the per-point SEM the fit was weighted with (None if
    unweighted), used by residual resampling.  Fewer optimizer starts per refit (e.g. multistart 4)
    should be configured inside ``fit_callable``.

    Returns {"method", "n_boot", "n_success", "baseline": {name: value},
    "params": {name: {median, p16, p84, std}}} (units are those of the fitted parameters).
    """
    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=float)
    rng = np.random.default_rng(seed)
    base = fit_callable(x, y, None)
    names = list(base.param_names)
    out = {"baseline": {n: float(v) for n, v in zip(names, base.params)}, "n_boot": int(n_boot)}
    if not bool(getattr(base, "success", True)):
        out["warning"] = "The baseline fit did not converge; bootstrap spread describes an unconverged fit."

    matrix = None
    if iteration_matrix is not None:
        matrix = np.asarray(iteration_matrix, dtype=float)
        if matrix.ndim != 2 or matrix.shape[0] != len(x) or matrix.shape[1] < 2:
            matrix = None
    method = "iterations" if matrix is not None else "residuals"
    if matrix is not None:
        full_mean, full_sem, count = _mean_and_sem(matrix)
        stretch = np.sqrt(count / np.maximum(count - 1.0, 1.0))
        out["n_iterations"] = int(matrix.shape[1])
    else:
        curve = _fitted_curve(base, y)
        unit = np.ones(len(x))
        if sem is not None:
            sem = np.asarray(sem, dtype=float)
            good = np.isfinite(sem) & (sem > 0)
            if good.any():
                unit = np.where(good, sem, np.median(sem[good]))
        free_mask = getattr(base, "free_mask", None)
        n_free = sum(free_mask) if free_mask is not None else len(names)
        resid = (y - curve) / unit
        resid = resid[np.isfinite(resid)]
        if len(resid) <= n_free:
            raise ValueError("Too few points beyond the fitted parameters to resample residuals.")
        resid = (resid - np.mean(resid)) * np.sqrt(len(resid) / (len(resid) - n_free))

    draws = []
    n_unconverged = 0
    for _ in range(int(n_boot)):
        try:
            if matrix is not None:
                cols = rng.integers(0, matrix.shape[1], matrix.shape[1])
                mean, spread, _ = _mean_and_sem(matrix[:, cols])
                mean = full_mean + stretch * (mean - full_mean)
                # A resample that drew one iteration only has no spread of its own.
                spread = np.where(np.isfinite(spread) & (spread > 0), spread, full_sem)
                ok = np.isfinite(mean)
                if ok.sum() < 5:
                    continue
                res = fit_callable(x[ok], mean[ok], spread[ok])
            else:
                yb = curve + unit * rng.choice(resid, size=len(x), replace=True)
                res = fit_callable(x, yb, None)
            if list(res.param_names) != names:
                continue  # model selection flipped; not the same parameter set
            if not bool(getattr(res, "success", True)):
                n_unconverged += 1
                continue  # an unconverged optimizer is not a valid draw
            p = np.asarray(res.params, dtype=float)
            if np.all(np.isfinite(p)):
                draws.append(p)
        except Exception:
            continue

    out.update({"method": method, "n_success": len(draws), "n_unconverged": n_unconverged})
    stats = {}
    if draws:
        d = np.vstack(draws)
        p16, med, p84 = np.percentile(d, [16, 50, 84], axis=0)
        std = np.std(d, axis=0, ddof=1) if len(d) > 1 else np.full(d.shape[1], np.nan)
        for i, n in enumerate(names):
            stats[n] = {"median": float(med[i]), "p16": float(p16[i]), "p84": float(p84[i]), "std": float(std[i])}
    else:
        for n in names:
            stats[n] = {"median": float("nan"), "p16": float("nan"), "p84": float("nan"), "std": float("nan")}
    out["params"] = stats
    return out
