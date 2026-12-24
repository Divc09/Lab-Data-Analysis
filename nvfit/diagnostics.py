from __future__ import annotations

import numpy as np


def r_squared(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    ss_res = float(np.sum((y_true - y_pred) ** 2))
    ss_tot = float(np.sum((y_true - np.mean(y_true)) ** 2))
    if ss_tot <= 0:
        return float("nan")
    return 1.0 - ss_res / ss_tot


def rmse(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.sqrt(np.mean((y_true - y_pred) ** 2)))


def _deviance(y_true: np.ndarray, y_pred: np.ndarray, weights: np.ndarray | None) -> float:
    """-2·ln(maximum Gaussian likelihood) up to a constant: n·ln(RSS_w/n) - Σ ln w, for point variances ∝ 1/w."""
    w = np.ones(len(y_true)) if weights is None else np.asarray(weights, dtype=float)
    rss = max(float(np.sum(w * (y_true - y_pred) ** 2)), 1e-18)
    return float(len(y_true) * np.log(rss / len(y_true)) - np.sum(np.log(w[w > 0])))


def aic(y_true: np.ndarray, y_pred: np.ndarray, n_params: int, weights: np.ndarray | None = None) -> float:
    return _deviance(y_true, y_pred, weights) + 2 * n_params


def bic(y_true: np.ndarray, y_pred: np.ndarray, n_params: int, weights: np.ndarray | None = None) -> float:
    """Pass the weights the fit used, so models are compared by the quantity that was minimised."""
    return _deviance(y_true, y_pred, weights) + n_params * float(np.log(len(y_true)))


def durbin_watson(residuals: np.ndarray) -> float:
    diff = np.diff(residuals)
    den = np.sum(residuals**2)
    if den <= 0:
        return float("nan")
    return float(np.sum(diff**2) / den)


def bound_hit_flags(
    params: np.ndarray, lower: np.ndarray, upper: np.ndarray, atol: float = 1e-9, rtol: float = 1e-5
) -> list[bool]:
    """True where a parameter ended within ``rtol`` of the allowed range from a limit.

    The optimizer keeps its iterates strictly inside the limits, so a stuck parameter stops just short of one.
    """
    hits = []
    for p, lo, hi in zip(params, lower, upper):
        near = rtol * (hi - lo) if np.isfinite(lo) and np.isfinite(hi) else 0.0
        lo_hit = np.isfinite(lo) and abs(p - lo) <= max(near, atol * max(1.0, abs(lo)))
        hi_hit = np.isfinite(hi) and abs(p - hi) <= max(near, atol * max(1.0, abs(hi)))
        hits.append(bool(lo_hit or hi_hit))
    return hits

