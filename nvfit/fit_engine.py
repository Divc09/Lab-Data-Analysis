from __future__ import annotations

from dataclasses import dataclass, field
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Callable, Iterable

import numpy as np
from scipy.optimize import least_squares

from .diagnostics import aic, bic, bound_hit_flags, durbin_watson, r_squared, residual_check, rmse


@dataclass(frozen=True)
class FitProblem:
    """What one fit minimized, for tools that explore the same cost around the solution (profile_interval.py).

    A reported parameter i is ``scale[i] * params[order[i]]``; both are None when the fit reports them unchanged.
    """

    model_func: Callable
    x: np.ndarray
    y: np.ndarray
    weights: np.ndarray
    lower: np.ndarray
    upper: np.ndarray
    params: np.ndarray
    loss: str
    f_scale: float
    scale: np.ndarray | None = None
    order: np.ndarray | None = None


@dataclass
class FitResult:
    model_name: str
    param_names: list[str]
    params: np.ndarray
    errors: np.ndarray
    y_fit: np.ndarray
    r2: float
    rmse: float
    aic: float
    bic: float
    durbin_watson: float
    bound_hits: list[bool]
    success: bool
    message: str
    selection_note: str = ""
    extras: dict[str, object] = field(default_factory=dict)
    covariance: np.ndarray | None = None
    free_mask: list[bool] | None = None
    uncertainty: dict[str, object] = field(default_factory=dict)
    model_func: Callable | None = field(default=None, repr=False, compare=False)
    residual_check: dict | None = None  # diagnostics.residual_check of this fit
    problem: FitProblem | None = field(default=None, repr=False, compare=False)


# Built-in models whose phi* enters only as a phase in radians (custom expressions may use phi differently).
_COSINE_MODELS = {
    "RabiCosine", "RabiLongDamped", "RabiPhaseRamp", "RabiChirp", "RamseySimple", "RamseySimpleDrift",
    "RamseyHyperfine", "RamseyHyperfineDrift", "RamseyHyperfineN15", "RamseyHyperfineN15Drift", "RamseyExtended",
}

# Each parameter stuck on a bound costs a candidate this much BIC. A BIC difference of 10 is conventionally "very
# strong" evidence, so a bound hit loses near-ties but cannot make Auto pick a clearly worse description of the data.
BOUND_HIT_BIC_COST = 10.0


def selection_score(result: FitResult) -> float:
    """Lower is better: BIC plus a fixed cost per parameter on a bound. Used by the Auto model choices."""
    if not np.isfinite(result.bic):
        return float("inf")
    return float(result.bic) + BOUND_HIT_BIC_COST * sum(result.bound_hits)


class UnderdeterminedFitError(ValueError):
    """The data cannot identify the model's free parameters (raised before optimizing)."""


def check_fit_readiness(model_name: str, x, n_free: int) -> None:
    """Fail early, with a fixable explanation, when a fit cannot be identified by the data.

    Fewer finite points (or distinct x values) than free parameters leaves the model unidentifiable.
    Exactly as many is a saturated fit: it runs, but parameter errors are reported as unavailable.
    """
    x = np.asarray(x, dtype=float)
    n_points = int(np.count_nonzero(np.isfinite(x)))
    n_distinct = int(np.unique(x[np.isfinite(x)]).size)
    hint = "widen the fit range, reduce binning, lock parameters, or choose a simpler model"
    if n_points < n_free:
        raise UnderdeterminedFitError(f"{n_points} points can't identify {n_free} free parameters of {model_name}; {hint}.")
    if n_distinct < n_free:
        raise UnderdeterminedFitError(
            f"{n_distinct} distinct x values can't identify {n_free} free parameters of {model_name}; {hint}."
        )


_controls = ContextVar("fit_parameter_controls", default=None)


def current_parameter_controls(model_name):
    scope = _controls.get()
    if scope is None or scope[0] != model_name:
        return None
    return scope[1]


HELD_NOTE = "Auto kept this model because its parameters have locked values or limits"


def held_candidates(candidates, scope=None):
    """Candidates of the model whose parameters carry a lock or a limit; empty when none do.

    Automatic selection chooses among these first: another model would silently ignore what was entered.
    ``scope`` is (model name, controls) and defaults to the active ``parameter_controls``.
    """
    model_name, controls = scope or _controls.get() or (None, None)
    names = {
        name for name, (value, locked, lo, hi) in (controls or {}).items()
        if lo is not None or hi is not None or (locked and value is not None and np.isfinite(value))
    }
    return [c for c in candidates if names and c is not None and c.model_name == model_name and names <= set(c.param_names)]


@contextmanager
def parameter_controls(controls, *, model_name):
    """Apply controls only to the named model, never to nested/fallback models."""
    token = _controls.set((model_name, controls))
    try:
        yield
    finally:
        _controls.reset(token)


def apply_parameter_controls(names, lower, upper, seed, controls):
    for i, name in enumerate(names):
        if not controls or name not in controls:
            continue
        value, locked, lo, hi = controls[name]
        if lo is not None:
            lower[i] = lo
        if hi is not None:
            upper[i] = hi
        if value is not None and np.isfinite(value):
            seed[i] = value
            if locked:
                lower[i] = upper[i] = value


def _estimate_covariance(jac: np.ndarray, cost: float, dof: int) -> np.ndarray:
    """Parameter covariance from the Jacobian.

    Columns are equilibrated to unit norm first so parameters with wildly
    different units (e.g. T in ns vs. chirp2 in ns^-2) do not make J^T J
    numerically singular, which previously made ``pinv`` silently discard
    real directions and return fake, tiny variances.  Parameters that remain
    unidentifiable (numerically null Jacobian direction) get NaN variance.
    """
    s_sq = (2.0 * cost) / max(1, dof)
    jac = np.asarray(jac, dtype=float)
    n = jac.shape[1]
    norms = np.linalg.norm(jac, axis=0)
    ok = np.isfinite(norms) & (norms > 0.0)
    cov = np.full((n, n), np.nan)
    if not np.any(ok):
        return cov
    idx = np.flatnonzero(ok)
    js = jac[:, idx] / norms[idx]
    # full_matrices so an underdetermined Jacobian (fewer rows than parameters) keeps its
    # null directions; their singular values are zero and mark those parameters NaN below.
    _, sv, vt = np.linalg.svd(js, full_matrices=js.shape[0] < js.shape[1])
    sv = np.concatenate([sv, np.zeros(vt.shape[0] - len(sv))])
    keep = sv > sv[0] * 1e-8
    inv_s2 = np.where(keep, 1.0 / np.where(keep, sv, 1.0) ** 2, 0.0)
    cov_s = (vt.T * inv_s2) @ vt
    # a parameter is unidentifiable if it loads on a dropped (null) direction
    null_load = np.sum(vt[~keep, :] ** 2, axis=0) if not np.all(keep) else np.zeros(len(idx))
    cov_s[np.ix_(null_load > 1e-2, np.ones(len(idx), bool))] = np.nan
    cov_s[np.ix_(np.ones(len(idx), bool), null_load > 1e-2)] = np.nan
    cov[np.ix_(idx, idx)] = s_sq * cov_s / np.outer(norms[idx], norms[idx])
    return cov


def _loss_psi(residuals: np.ndarray, loss: str, f_scale: float) -> tuple[np.ndarray, np.ndarray]:
    """psi(r) = d(loss)/dr and psi'(r) for SciPy's least_squares losses (rho applied to z = (r/f)^2)."""
    r = np.asarray(residuals, dtype=float)
    if loss == "linear":
        return r, np.ones_like(r)
    z = (r / f_scale) ** 2
    if loss == "soft_l1":
        return r / np.sqrt(1.0 + z), (1.0 + z) ** -1.5
    if loss == "huber":
        inside = z <= 1.0
        return np.where(inside, r, f_scale * np.sign(r)), inside.astype(float)
    if loss == "cauchy":
        return r / (1.0 + z), (1.0 - z) / (1.0 + z) ** 2
    if loss == "arctan":
        return r / (1.0 + z**2), (1.0 - 3.0 * z**2) / (1.0 + z**2) ** 2
    raise ValueError(f"Unsupported loss for covariance: {loss}")


def numeric_jacobian(fun: Callable[[np.ndarray], np.ndarray], x: np.ndarray) -> np.ndarray:
    """Central-difference d fun / d x with steps relative to each parameter's size."""
    x = np.asarray(x, dtype=float)
    cols = []
    for i in range(x.size):
        step = 1e-6 * abs(x[i]) if x[i] != 0 else 1e-8
        hi, lo = x.copy(), x.copy()
        hi[i] += step
        lo[i] -= step
        cols.append((np.asarray(fun(hi), float) - np.asarray(fun(lo), float)) / (2.0 * step))
    return np.column_stack(cols) if cols else np.zeros((0, 0))


def robust_covariance(jac: np.ndarray, residuals: np.ndarray, dof: int, loss: str = "linear",
                      f_scale: float = 1.0) -> tuple[np.ndarray, dict[str, float | str]]:
    """Parameter covariance for an M-estimator (Huber 1981, "H1"; the default of statsmodels' RLM).

    ``jac`` is the plain (weighted, not loss-rescaled) Jacobian of the residuals at the solution. With
    psi = d loss / dr:  cov = K^2 * [sum psi^2 / dof] / mean(psi')^2 * (J^T J)^-1,  K = 1 + (p/n) var(psi') / mean(psi')^2.
    For the linear loss this is exactly s^2 (J^T J)^-1 with s^2 = RSS / dof (ordinary least squares).
    SciPy's ``res.jac`` must not be used here: for robust losses it is already down-weighted by the loss, and mixing it
    with an unweighted residual variance inflated errors by ~1.2-1.8x on lab data.
    """
    r = np.asarray(residuals, dtype=float)
    n, p = r.size, int(np.asarray(jac).shape[1])
    psi, dpsi = _loss_psi(r, loss, f_scale)
    mean_d = float(np.mean(dpsi))
    if loss == "linear" or not np.isfinite(mean_d) or mean_d <= 0.05:
        # Linear loss, or so many points in the loss's flat region that the correction is unstable: plain OLS.
        cov = _estimate_covariance(jac, 0.5 * float(np.sum(r**2)), dof)
        return cov, {"method": "least squares", "loss": loss, "f_scale": float(f_scale)}
    k = 1.0 + (p / max(n, 1)) * float(np.var(dpsi)) / mean_d**2
    factor = k**2 / mean_d**2
    cov = _estimate_covariance(jac, 0.5 * float(np.sum(psi**2)), dof) * factor
    return cov, {"method": "robust sandwich (Huber H1)", "loss": loss, "f_scale": float(f_scale),
                 "mean_psi_prime": mean_d, "k": k}


def counting_covariance(jac, residuals, level, dof: int, loss: str, f_scale: float, smoothing: float = 1.0):
    """Covariance of an unweighted fit to counted light, whose variance follows its ``level`` (the fitted curve).

    robust_covariance takes the scatter as equal everywhere, which makes the errors of a narrow bright peak on a dark
    background about two times too small. The size of the variance comes from the residuals, so noise beyond counting
    is included. ``smoothing``: see ``fly_smoothing`` in io_mat."""
    psi, dpsi = _loss_psi(np.asarray(residuals, dtype=float), loss, f_scale)
    level = np.maximum(level, 0.02 * float(np.max(level)))
    mean_d = float(np.mean(dpsi))
    norms = np.linalg.norm(jac, axis=0)
    if dof < 1 or not float(np.min(level)) > 0 or mean_d <= 0.05 or not np.all(np.isfinite(norms) & (norms > 0)):
        return None
    scaled = jac / norms
    try:
        inverse = np.linalg.inv(scaled.T @ scaled)
    except np.linalg.LinAlgError:
        return None
    variance = level * float(np.sum(psi**2 / level)) / dof * smoothing
    cov = inverse @ (scaled.T * variance) @ scaled @ inverse / mean_d**2 / np.outer(norms, norms)
    return cov, {"method": "sandwich with photon-counting variance", "loss": loss, "f_scale": float(f_scale)}


def sem_to_weights(sem) -> np.ndarray | None:
    """Relative inverse-variance weights (1/sem^2, median-normalised) from per-point SEM.

    Non-finite or non-positive SEM entries are replaced by the median valid SEM (and
    SEM is floored at 1e-3 of that median) so one bad point cannot dominate.  Returns
    None when fewer than half of the entries are usable.
    """
    if sem is None:
        return None
    sem = np.asarray(sem, dtype=float).ravel()
    good = np.isfinite(sem) & (sem > 0)
    if sem.size == 0 or np.count_nonzero(good) < 0.5 * sem.size:
        return None
    med = float(np.median(sem[good]))
    sem = np.where(good, np.maximum(sem, 1e-3 * med), med)
    w = 1.0 / np.square(sem)
    return w / float(np.median(w))


def reduced_chi2(y, y_fit, sem, n_free: int) -> float:
    """sum((y - y_fit)^2 / sem^2) / dof with absolute weights; NaN if SEM unusable."""
    y, y_fit, sem = (np.asarray(v, dtype=float).ravel() for v in (y, y_fit, sem))
    ok = np.isfinite(y) & np.isfinite(y_fit) & np.isfinite(sem) & (sem > 0)
    dof = int(np.count_nonzero(ok)) - int(n_free)
    if dof < 1:
        return float("nan")
    return float(np.sum(((y - y_fit)[ok] / sem[ok]) ** 2) / dof)


def fit_model_multistart(
    *,
    model_name: str,
    model_func: Callable[..., np.ndarray],
    x: np.ndarray,
    y: np.ndarray,
    param_names: list[str],
    lower: Iterable[float],
    upper: Iterable[float],
    seeds: list[np.ndarray],
    weights: np.ndarray | None = None,
    loss: str = "soft_l1",
    f_scale: float | None = None,
    max_nfev: int = 20000,
    x_scale: str | np.ndarray | float = 1.0,
    selection_note: str = "",
    jac_func: Callable[..., np.ndarray] | None = None,
    stop_after_agreeing: int | None = None,
    counting: float | None = None,
) -> FitResult:
    """``jac_func(x, *params)``, when given, returns d model / d params (n_points x n_params) and replaces the
    finite-difference Jacobian; it must match ``model_func`` exactly.

    ``stop_after_agreeing=k`` skips the remaining starts once k of them reached the same best cost. Use it only when
    the first starts already cover the parameter space (e.g. a grid scan), so agreement means the optimum was found.

    ``counting``: ``y`` is counted light; the number is the ``smoothing`` of ``counting_covariance`` (1 for none). It
    changes the errors only, and only without ``weights``."""
    lower_arr = np.asarray(list(lower), dtype=float)
    upper_arr = np.asarray(list(upper), dtype=float)
    seeds = [np.asarray(seed, dtype=float).copy() for seed in seeds]
    if not seeds:
        raise ValueError("At least one optimizer start is required.")
    apply_parameter_controls(param_names, lower_arr, upper_arr, seeds[0], current_parameter_controls(model_name))
    if np.any(upper_arr < lower_arr):
        wrong = [f"{name} (min {lo:.4g}, max {hi:.4g})" for name, lo, hi in zip(param_names, lower_arr, upper_arr) if hi < lo]
        raise ValueError(f"The lower limit is above the upper limit: {', '.join(wrong)}. Set both limits; one left empty keeps the usual one.")
    # A locked parameter arrives as lower == upper.  least_squares needs a strictly positive
    # interval, so optimize only the free parameters and re-insert the fixed values.
    fixed = upper_arr == lower_arr
    free = ~fixed
    if not np.any(free):
        raise ValueError("All fit parameters are locked; unlock at least one parameter to fit.")
    check_fit_readiness(model_name, x, int(np.count_nonzero(free)))
    fixed_vals = lower_arr.copy()

    def full(p_free: np.ndarray) -> np.ndarray:
        p = fixed_vals.copy()
        p[free] = p_free
        return p

    weighted = weights is not None
    if weights is None:
        weights = np.ones_like(y, dtype=float)
    w_sqrt = np.sqrt(weights)
    if f_scale is None:
        y_span = float(np.percentile(y, 95) - np.percentile(y, 5))
        f_scale = max(1e-6, 0.08 * y_span)
    if not isinstance(x_scale, str):
        xs = np.asarray(x_scale, dtype=float)
        x_scale = xs[free] if xs.ndim == 1 and xs.size == len(free) else x_scale

    best = None
    best_cost = np.inf
    failed_attempts: list[str] = []
    attempted = 0
    agreeing = 0
    for seed in seeds:
        attempted += 1
        seed = np.asarray(seed, dtype=float)
        seed = np.clip(seed, lower_arr, upper_arr)
        try:
            res = least_squares(
                lambda p: w_sqrt * (model_func(x, *full(p)) - y),
                seed[free],
                jac=(lambda p: w_sqrt[:, None] * jac_func(x, *full(p))[:, free]) if jac_func is not None else "2-point",
                bounds=(lower_arr[free], upper_arr[free]),
                loss=loss,
                f_scale=f_scale,
                max_nfev=max_nfev,
                x_scale=x_scale,
            )
        except Exception as exc:
            failed_attempts.append(str(exc))
            continue
        close = 1e-5 * max(abs(res.cost), 1e-300)
        agreeing = agreeing + 1 if abs(res.cost - best_cost) <= close else (1 if res.cost < best_cost else agreeing)
        if res.cost < best_cost:
            best_cost = res.cost
            best = res
        if stop_after_agreeing and agreeing >= stop_after_agreeing:
            break

    if best is None:
        detail = failed_attempts[-1] if failed_attempts else "no optimizer attempts were available"
        raise RuntimeError(f"All {attempted} fit attempts failed: {detail}")

    p_opt = full(best.x)
    y_fit = model_func(x, *p_opt)
    n_free = int(np.count_nonzero(free))
    dof = len(y) - n_free
    p_err = np.zeros(len(p_opt))  # locked parameters are exact, not estimated
    covariance = np.zeros((len(p_opt), len(p_opt)))
    cov_info: dict[str, float | str] = {"method": "unavailable (no residual degrees of freedom)", "loss": loss}
    checked = None
    if dof >= 1:
        # The plain residual Jacobian, not best.jac (which SciPy has already rescaled by the robust loss).
        if jac_func is not None:
            plain_jac = w_sqrt[:, None] * jac_func(x, *p_opt)[:, free]
        else:
            plain_jac = numeric_jacobian(lambda p: w_sqrt * model_func(x, *full(p)), best.x)
        cov, cov_info = robust_covariance(plain_jac, best.fun, dof, loss=loss, f_scale=float(f_scale))
        counted = counting_covariance(plain_jac, best.fun, y_fit, dof, loss, float(f_scale), counting) if counting and not weighted else None
        cov, cov_info = counted or (cov, cov_info)
        # A parameter held by its limit was not free to follow the data, so its direction is not a fitted one.
        inside = ~np.asarray(bound_hit_flags(p_opt, lower_arr, upper_arr), dtype=bool)[free]
        checked = residual_check(-best.fun, plain_jac[:, inside], x)  # best.fun is fit - data
        covariance[np.ix_(free, free)] = cov
        p_err[free] = np.sqrt(np.maximum(np.diag(cov), 0.0))  # NaN propagates for unidentifiable parameters
    else:
        # no residual degrees of freedom: the data cannot estimate parameter uncertainty
        p_err[free] = np.nan
        covariance[np.ix_(free, free)] = np.nan
    hits = bound_hit_flags(p_opt, lower_arr, upper_arr)
    hits = [bool(h and not f) for h, f in zip(hits, fixed)]
    # cos(... + phi) repeats every 2 pi; report the equivalent phase in (-pi, pi] so repeated fits agree.
    controls = current_parameter_controls(model_name) or {}
    for i, name in enumerate(param_names):
        if name in ("phi", "phi1", "phi2") and not fixed[i] and name not in controls and model_name in _COSINE_MODELS:
            p_opt[i] = np.pi - (np.pi - p_opt[i]) % (2 * np.pi)

    message = str(best.message)
    if failed_attempts:
        message += f"; retained best result after {len(failed_attempts)} of {attempted} starts failed"

    return FitResult(
        model_name=model_name,
        param_names=param_names,
        params=p_opt,
        errors=p_err,
        y_fit=y_fit,
        r2=r_squared(y, y_fit),
        rmse=rmse(y, y_fit),
        aic=aic(y, y_fit, n_free, weights),
        bic=bic(y, y_fit, n_free, weights),
        durbin_watson=durbin_watson(y - y_fit),
        bound_hits=hits,
        success=bool(best.success),
        message=message,
        selection_note=selection_note,
        extras={"fixed_params": [n for n, f in zip(param_names, fixed) if f]} if np.any(fixed) else {},
        covariance=covariance,
        free_mask=free.tolist(),
        model_func=model_func,
        residual_check=checked,
        problem=FitProblem(model_func, x, y, weights, lower_arr, upper_arr, full(best.x), loss, float(f_scale)),
        uncertainty={
            **cov_info,
            "scale": "relative (estimated from the residuals)",
            "weighted": weighted,
            "dof": dof,
            "n_observations": len(y),
            "band": "1-sigma model-mean confidence; excludes prediction noise",
        },
    )
