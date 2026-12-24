"""Asymmetric confidence intervals from the profile likelihood.

The usual ± error replaces the cost around the solution by a parabola. That is wrong where a value enters the model
strongly nonlinearly: a T1 from a scan that ends too early has a sharp lower limit and hardly an upper one. Here the
parameter is moved step by step, every other parameter is refitted at each step, and the interval ends where the cost
has risen by t^2 noise units (t from Student's distribution for the fit's degrees of freedom). For a parabolic cost
this gives back the ± error times t.
"""

from __future__ import annotations

import math
from dataclasses import replace

import numpy as np
from scipy.optimize import least_squares
from scipy.stats import t as student

from .fit_engine import _loss_psi

LEVELS = (0.6827, 0.9545)
MAX_STEPS = 60


class _Cost:
    def __init__(self, problem, fixed: int):
        self.p, self.fixed = problem, fixed
        self.free = np.asarray(problem.upper > problem.lower)
        self.free[fixed] = False
        self.root = np.sqrt(problem.weights)

    def residuals(self, params):
        return self.root * (self.p.model_func(self.p.x, *params) - self.p.y)

    def value(self, params) -> float:
        r = self.residuals(params)
        if self.p.loss == "linear":
            return 0.5 * float(r @ r)
        f = self.p.f_scale
        z = (r / f) ** 2
        rho = {"soft_l1": lambda: 2 * (np.sqrt(1 + z) - 1), "huber": lambda: np.where(z <= 1, z, 2 * np.sqrt(z) - 1),
               "cauchy": lambda: np.log1p(z), "arctan": lambda: np.arctan(z)}[self.p.loss]()
        return 0.5 * f**2 * float(np.sum(rho))

    def settle(self) -> np.ndarray:
        """The solution once every parameter, the profiled one included, may move within the limits given."""
        free = np.asarray(self.p.upper > self.p.lower)
        lo, hi = self.p.lower[free], self.p.upper[free]
        params = np.array(self.p.params, float)

        def fun(q):
            params[free] = q
            return self.residuals(params)

        start = np.clip(params[free], lo, hi)
        before = self.value(self.p.params)
        out = least_squares(fun, start, bounds=(lo, hi), loss=self.p.loss, f_scale=self.p.f_scale, x_scale="jac", max_nfev=2000)
        best = np.array(self.p.params, float)
        if out.cost < before * (1 - 1e-9):
            best[free] = out.x
        return best

    def minimize(self, at: float, start) -> tuple[float, np.ndarray]:
        """Lowest cost with the profiled parameter held at ``at``, starting the others from ``start``."""
        params = np.array(start, float)
        params[self.fixed] = at
        if not self.free.any():
            return self.value(params), params
        lo, hi = self.p.lower[self.free], self.p.upper[self.free]

        def fun(q):
            params[self.free] = q
            return self.residuals(params)

        out = least_squares(fun, np.clip(params[self.free], lo, hi), bounds=(lo, hi), loss=self.p.loss,
                            f_scale=self.p.f_scale, x_scale="jac", max_nfev=500)
        best = params.copy()
        best[self.free] = out.x
        return float(out.cost), best


def _noise(problem, n_free: int, dof: int, cost) -> float:
    """Cost unit for which a parabolic cost reproduces the fit's own standard errors (see robust_covariance)."""
    r = cost.residuals(problem.params)
    psi, dpsi = _loss_psi(r, problem.loss, problem.f_scale)
    mean_d = float(np.mean(dpsi))
    if problem.loss == "linear" or not mean_d > 0.05:
        return float(r @ r) / dof
    k = 1.0 + (n_free / r.size) * float(np.var(dpsi)) / mean_d**2
    return k**2 * float(psi @ psi) / (dof * mean_d)


def _linear_parameters(problem) -> np.ndarray:
    """Parameters the model is proportional to (amplitudes, offsets, slopes)."""
    p = problem.params
    base = problem.model_func(problem.x, *p)
    size = float(np.ptp(problem.y)) or 1.0
    out = np.zeros(len(p), bool)
    for i in range(len(p)):
        a, b = p.copy(), p.copy()
        step = abs(p[i]) or size
        a[i] += step
        b[i] += 2 * step
        fa, fb = problem.model_func(problem.x, *a), problem.model_func(problem.x, *b)
        out[i] = bool(np.all(np.isfinite(fb)) and np.max(np.abs(fb - 2 * fa + base)) <= 1e-8 * np.max(np.abs(fb - base)) > 0)
    return out


def profile_interval(result, name: str, levels=LEVELS, keep_limits=()) -> dict:
    """Interval of ``name`` at each confidence level; an end is None when the data set no limit on that side.

    The search limits that a fit puts on amplitudes and offsets are only there to guide it, so they are lifted here:
    otherwise an amplitude stopped by its limit would look like evidence on the lifetime. ``keep_limits`` names the
    parameters whose limits the user chose.
    """
    problem = result.problem
    if problem is None:
        raise ValueError("This fit does not keep what it minimized, so its cost cannot be explored.")
    names = list(result.param_names)
    i = names.index(name)
    order = np.arange(len(names)) if problem.order is None else np.asarray(problem.order, int)
    j = int(order[i])
    scale = 1.0 if problem.scale is None else float(problem.scale[i])
    free = np.asarray(problem.upper > problem.lower)
    if not free[j]:
        raise ValueError(f"{name} is locked.")
    dof = len(problem.y) - int(np.count_nonzero(free))
    if dof < 1:
        raise ValueError("No degrees of freedom are left to estimate the noise.")
    lift = free & _linear_parameters(problem)
    for k, other in enumerate(names):
        if other in keep_limits:
            lift[order[k]] = False
    lift[j] = False
    # A stretch exponent or frequency stopped by its search limit keeps that limit: the range then holds only under it.
    held = {n: float(result.params[k]) for k, n in enumerate(names)
            if result.bound_hits[k] and k != i and not lift[order[k]] and free[order[k]] and not n.startswith("phi")}
    problem = replace(problem, lower=np.where(lift, -np.inf, problem.lower), upper=np.where(lift, np.inf, problem.upper))
    cost = _Cost(problem, j)
    reported = float(problem.params[j])
    # Positive quantities move by factors, so a range open to infinity is crossed in a few steps.
    log = problem.lower[j] >= 0 and reported > 0
    to, back = (math.log, math.exp) if log else (float, float)
    floor = max(float(problem.lower[j]), 1e-6 * reported) if log else float(problem.lower[j])
    walls = {-1: to(floor), 1: to(float(problem.upper[j]))}

    centre = replace(problem, params=cost.settle())
    cost = _Cost(centre, j)
    best, base = to(min(max(float(centre.params[j]), floor), float(problem.upper[j]))), cost.value(centre.params)
    noise = _noise(centre, int(np.count_nonzero(free)), dof, cost)
    if not noise > 0:
        raise ValueError("The fit passes through every point, so there is no noise to measure an interval against.")
    targets = [float(student.ppf(0.5 + level / 2, dof)) for level in levels]
    error = float(result.errors[i]) / abs(scale)
    first = 0.5 * error / (reported if log else 1.0) if math.isfinite(error) and error > 0 else 0.05 * (1.0 if log else abs(best) or 1.0)
    if log:
        first = min(first, 0.5)
    better = []

    def rise(at, start):
        value, params = cost.minimize(back(at), start)
        z2 = 2.0 * (value - base) / noise
        if z2 < -0.05:
            better.append(back(at))
        return math.sqrt(max(z2, 0.0)), params

    curve, ends = [(best, 0.0)], {}
    for sign in (-1, 1):
        at, z, params, step = best, 0.0, centre.params, first
        steps = [(at, z, params)]
        for _ in range(MAX_STEPS):
            if (at - walls[sign]) * sign >= 0:
                break
            nxt = at + sign * step
            nxt = walls[sign] if (nxt - walls[sign]) * sign >= 0 else nxt
            new_z, params = rise(nxt, params)
            steps.append((nxt, new_z, params))
            step *= min(3.0, max(0.4, 0.5 / max(new_z - z, 1e-9)))
            at, z = nxt, new_z
            if z >= targets[-1]:
                break
        for level, target in zip(levels, targets):
            k = next((k for k, s in enumerate(steps) if s[1] >= target), None)
            if k is None:
                ends[sign, level] = None
                continue
            (a, za, pa), (b, zb, _) = steps[k - 1], steps[k]
            for _ in range(12):  # false position on the nearly straight z(value)
                if zb - za < 1e-3 or abs(b - a) <= 1e-6 * (1.0 if log else abs(best)):
                    break
                mid = a + (b - a) * min(0.9, max(0.1, (target - za) / (zb - za)))
                zm, pm = rise(mid, pa)
                curve.append((mid, zm))
                if zm < target:
                    a, za, pa = mid, zm, pm
                else:
                    b, zb = mid, zm
                if abs(zm - target) < 2e-3:
                    break
            ends[sign, level] = back(a + (b - a) * (target - za) / (zb - za) if zb > za else b)
        curve += [(v, zz) for v, zz, _ in steps[1:]]
    if better:
        raise ValueError(f"A lower cost exists near {name} = {better[0] * scale:.4g}: the fit had not reached its best solution. "
                         "Refit with more restarts.")
    curve.sort()
    down, up = (-1, 1) if scale > 0 else (1, -1)
    rows = [{"level": level, "t": target, **{side: None if ends[sign, level] is None else ends[sign, level] * scale
                                             for side, sign in (("low", down), ("high", up))}} for level, target in zip(levels, targets)]
    return {"name": name, "value": reported * scale, "best": back(best) * scale, "error": error * abs(scale) if math.isfinite(error) else None,
            "dof": dof, "levels": rows, "curve": {"value": [back(v) * scale for v, _ in curve], "rise": [z * z for _, z in curve]},
            "loss": problem.loss, "held": held}


def lifetime_intervals(result, keep_limits=()) -> dict:
    """Ranges of every decay time in a converged fit of unsmoothed data: {name: {"levels", "best", "held"} or {"error"}}."""
    out = {}
    for name in result.param_names if result.success else ():
        if name in ("T1", "T2", "T2_star", "tau", "tau_s") or (name == "T" and result.model_name.startswith("Rabi")):
            try:
                found = profile_interval(result, name, keep_limits=keep_limits)
                out[name] = {key: found[key] for key in ("levels", "best", "held")}
            except Exception as exc:
                out[name] = {"error": str(exc)}
    return out
