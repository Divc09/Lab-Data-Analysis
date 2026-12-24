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


def residual_check(residuals: np.ndarray, jac: np.ndarray, x: np.ndarray) -> dict | None:
    """Do the residuals look like independent noise, and is any single point out of line?

    ``residuals`` and ``jac`` (n x p, d model / d params) carry the same sqrt-weights the fit used.

    Durbin-Watson d is taken in x order. Its mean for white noise is 2 only without a fitted model; fitting p
    parameters shifts it, so d is compared with the exact mean and variance for this Jacobian (Durbin & Watson,
    Biometrika 37, 409 (1950)) through their beta approximation. ``p_low`` is the chance of a d this small from
    white noise. Outliers are externally studentized residuals, with p-values multiplied by n (Bonferroni).
    Both treat the model as linear near the optimum.
    """
    from scipy.stats import beta, t as student

    r, J, x = np.asarray(residuals, float), np.asarray(jac, float), np.asarray(x, float)
    n, p = J.shape
    dof = n - p
    rss = float(np.sum(r**2))
    if dof < 3 or not rss > 0 or not np.all(np.isfinite(J)) or not np.all(np.isfinite(r)):
        return None
    order = np.argsort(x, kind="stable")
    r, J, x = r[order], J[order], x[order]
    scale = np.linalg.norm(J, axis=0)
    u, s, _ = np.linalg.svd(J[:, scale > 0] / scale[scale > 0], full_matrices=False)
    q = u[:, s > 1e-9 * s[0]] if s.size else u  # orthonormal basis of the fitted directions
    dof = n - q.shape[1]

    # d = r'Ar / r'r with A the second-difference matrix; only its action on q is needed.
    aq = 2.0 * q
    aq[0] -= q[0]
    aq[-1] -= q[-1]
    aq[1:] -= q[:-1]
    aq[:-1] -= q[1:]
    qaq = q.T @ aq
    tr1 = 2.0 * (n - 1) - float(np.trace(qaq))
    tr2 = (6.0 * n - 8.0) - 2.0 * float(np.sum(aq**2)) + float(np.sum(qaq**2))
    mean = tr1 / dof
    var = 2.0 * (tr2 - tr1 * mean) / (dof * (dof + 2))
    d = durbin_watson(r)
    out = {"dw": d, "dw_expected": mean, "dw_sd": float(np.sqrt(max(var, 0.0))), "p_low": None, "p_high": None,
           "dof": dof, "outliers": []}
    if 0 < mean < 4 and var > 0:
        total = mean * (4.0 - mean) / var - 1.0
        if total > 0:
            a = 0.25 * mean * total
            out["p_low"] = float(beta.cdf(d / 4.0, a, total - a))
            out["p_high"] = float(beta.sf(d / 4.0, a, total - a))

    leverage = np.clip(1.0 - np.sum(q**2, axis=1), 1e-12, None)
    inner = np.minimum(r**2 / (leverage * rss / dof), dof * (1 - 1e-12))
    t = np.sign(r) * np.sqrt(inner * (dof - 1) / (dof - inner))
    p_out = np.minimum(1.0, n * 2.0 * student.sf(np.abs(t), dof - 1))
    # A point the model passes through exactly (leverage 1) carries no residual information.
    flagged = np.flatnonzero((p_out < 0.01) & (leverage > 1e-6))
    out["outliers"] = [{"x": float(x[i]), "t": float(t[i]), "p": float(p_out[i])} for i in flagged[np.argsort(p_out[flagged])]]
    return out


def residual_warning(check: dict | None) -> str:
    """One line for tables: what ``residual_check`` found wrong, or '' (same 1 % limits as the fit panel)."""
    if not check:
        return ""
    parts = []
    if check.get("p_low") is not None and check["p_low"] < 0.01:
        parts.append("neighbouring residuals follow each other, so the model may miss a feature or drift")
    elif check.get("p_high") is not None and check["p_high"] < 0.01:
        parts.append("residuals alternate more than noise does")
    n = len(check.get("outliers") or [])
    if n:
        parts.append(f"{n} point{'s' if n > 1 else ''} far from the fit")
    return "; ".join(parts)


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

