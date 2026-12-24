"""Shot noise of a scan from the photon counts saved with every measurement.

``Data.acquisitionDiagnostics`` holds, per scan point and iteration, the raw counts of the reference and signal gates
and how long each gate was open. ``Data.values`` holds the rates made from them (counts / seconds, or the counts
themselves). Counting N photons has a standard deviation of sqrt(N), the least noise a measurement can have, so these
counts give an error bar for one iteration and a yardstick for the scatter between several.
"""

from __future__ import annotations

import math

import numpy as np
from scipy.stats import chi2 as chi2_distribution

# Residuals this far above shot noise, with less than this chance from counting alone, mean the model misses something.
FIT_RATIO, FIT_CHANCE = 1.3, 1e-3
FIELDS = ("referenceCounts", "referenceSeconds", "signalCounts", "signalSeconds")


def _pick(value, detector: int) -> float:
    try:
        flat = np.asarray(value, dtype=float).ravel()
    except (TypeError, ValueError):
        return np.nan
    if not flat.size:
        return np.nan
    return float(flat[min(detector, flat.size - 1)]) if flat.size > 1 or detector == 0 else np.nan


def read_counts(data, values, detector: int = 0) -> dict[str, np.ndarray] | None:
    """Rates and their shot-noise variance, points x iterations, for the cells whose counts explain the saved value.

    ``detector`` is 0 or 1. A cell without counts, or whose counts do not reproduce its value, is NaN."""
    cells = getattr(data, "acquisitionDiagnostics", None)
    values = np.asarray(values, dtype=object)
    if cells is None:
        return None
    cells = np.asarray(cells, dtype=object)
    if cells.size != (values.size if values.dtype == object else -1) or not cells.size:
        return None
    rows = np.full((cells.size, 4), np.nan)
    pairs = np.full((cells.size, 2), np.nan)
    for i, (cell, value) in enumerate(zip(cells.ravel(), values.ravel())):
        if not hasattr(cell, "referenceCounts"):
            continue
        counts, seconds, sig_counts, sig_seconds = (getattr(cell, name, None) for name in FIELDS)
        rows[i] = _pick(counts, detector), _pick(seconds, 0), _pick(sig_counts, detector), _pick(sig_seconds, 0)
        pair = np.asarray(value, dtype=float).ravel() if value is not None else np.empty(0)
        if pair.size:
            pairs[i, : min(2, pair.size)] = pair[:2]
    # The file stores rates or plain counts; an empty gate reads 0 either way, so the filled ones decide.
    filled = (rows[:, 0] > 0) & (rows[:, 1] > 0)
    rates = bool(np.isclose(rows[filled, 0] / rows[filled, 1], pairs[filled, 0], rtol=1e-6).any())
    out: dict[str, np.ndarray] = {}
    shape = (cells.shape[0], -1)
    for name, value, counts, seconds in (("reference", pairs[:, 0], rows[:, 0], rows[:, 1]), ("signal", pairs[:, 1], rows[:, 2], rows[:, 3])):
        open_gate = seconds > 0
        scale = np.where(open_gate, seconds, np.nan) if rates else np.where(open_gate, 1.0, np.nan)
        good = np.isclose(counts / scale, value, rtol=1e-6, atol=1e-9)
        variance = np.where(good, np.maximum(counts, 1.0) / scale**2, np.nan)  # an empty gate still has about one count of doubt
        out[name] = np.where(good, value, np.nan).reshape(shape)
        out[f"{name}_var"] = variance.reshape(shape)
        out[f"{name}_counts"] = np.where(good, counts, np.nan).reshape(shape)
    return out if np.isfinite(out["reference_var"]).any() else None


def take(counts: dict[str, np.ndarray] | None, rows) -> dict[str, np.ndarray] | None:
    """The same table for the scan points ``rows``."""
    return None if counts is None else {key: value[rows] for key, value in counts.items()}


def cell_variance(counts: dict[str, np.ndarray], mode: str) -> np.ndarray:
    """Shot-noise variance of one measurement of the observable ``mode``."""
    ref, sig, var_ref, var_sig = (counts[k] for k in ("reference", "signal", "reference_var", "signal_var"))
    if mode == "reference":
        return var_ref
    if mode == "signal":
        return var_sig
    if mode == "difference":
        return var_ref + var_sig
    with np.errstate(divide="ignore", invalid="ignore"):  # contrast = (ref - sig) / ref
        return np.where(ref > 0, var_sig / ref**2 + sig**2 * var_ref / ref**4, np.nan)


def shot_sem(counts: dict[str, np.ndarray] | None, mode: str, columns=None, groups=None) -> np.ndarray | None:
    """Shot noise of the plotted mean: over the iterations ``columns``, then over each group of points.

    None unless every plotted point has its counts, so it never mixes with another kind of error bar."""
    if counts is None:
        return None
    variance = cell_variance(counts, mode)
    if columns is not None:
        variance = variance[:, columns]
    if not variance.shape[1]:
        return None
    if columns is None:  # an unfinished run: each point averages the iterations it has
        n = np.isfinite(variance).sum(axis=1)
        with np.errstate(divide="ignore", invalid="ignore"):
            point = np.where(n > 0, np.nansum(variance, axis=1) / n**2, np.nan)
    else:
        point = variance.sum(axis=1) / variance.shape[1] ** 2
    if groups is not None:
        point = np.array([point[g].sum() / len(g) ** 2 for g in groups])
    return np.sqrt(point) if point.size and np.all(np.isfinite(point) & (point > 0)) else None


def mean_columns(metadata: dict | None, mode: str, selected=None) -> list[int] | None:
    """Saved iterations behind a trace's own mean: the complete ones for contrast (or ``selected`` of them), else all."""
    ids = (metadata or {}).get("complete_iteration_indices") or []
    if selected is None and mode != "contrast":
        return None
    return [ids[i] - 1 for i in (range(len(ids)) if selected is None else selected)] or None


def fit_check(result, residuals, sigma) -> dict | None:
    """Residual scatter over the shot noise ``sigma`` of the points: about 1 when the model leaves only counting noise."""
    if sigma is None or len(sigma) != len(residuals):
        return None
    sigma, extras = np.asarray(sigma, float), result.extras or {}
    if extras.get("t1_prep_mode") == "normalized_1_minus_data":
        sigma = sigma / max(float(extras.get("t1_norm_span", 0.0)), 1e-12)
    elif extras.get("plot_y") is not None and "t1_prep_mode" not in extras:
        return None  # another transform of the data; its noise is not known here
    free = int(sum(result.free_mask)) if result.free_mask is not None else len(result.params)
    dof = len(residuals) - free
    if dof < 1:
        return None
    chi2 = float(np.sum((np.asarray(residuals, float) / sigma) ** 2))
    if not math.isfinite(chi2):
        return None
    return {"ratio": math.sqrt(chi2 / dof), "chi2": chi2 / dof, "dof": dof, "p": float(chi2_distribution.sf(chi2, dof)), "sigma": float(np.median(sigma))}


def exceeds_shot_noise(check: dict | None) -> bool:
    return bool(check) and check["ratio"] > FIT_RATIO and check["p"] < FIT_CHANCE


def excess_noise(matrix, counts: dict[str, np.ndarray] | None, mode: str, columns) -> dict | None:
    """Scatter between iterations over the shot noise: about 1 when only counting noise is present.

    ``ratio`` compares the variances pooled over the scan points; ``error`` is its sampling error for normal noise."""
    if counts is None or matrix is None:
        return None
    matrix = np.asarray(matrix, float)
    points, n = matrix.shape
    if n < 2:
        return None
    shot = cell_variance(counts, mode)[:, columns].mean(axis=1)
    seen = matrix.var(axis=1, ddof=1)
    use = np.isfinite(shot) & (shot > 0) & np.isfinite(seen)
    dof = int(use.sum()) * (n - 1)
    if not dof:
        return None
    ratio = float(np.sqrt(np.mean(seen[use] / shot[use])))
    # Iterations that move as a whole (laser power, focus) add the same offset to every point; report them apart.
    level = matrix[use].mean(axis=0)
    out = {"ratio": ratio, "error": ratio / np.sqrt(2 * dof), "dof": dof}
    if n > 2 and use.sum() > 2:
        within = matrix[use] - level
        steady = within.var(axis=1, ddof=1) * use.sum() / (use.sum() - 1)
        out["ratio_steady"] = float(np.sqrt(np.mean(steady / shot[use])))
    return out
