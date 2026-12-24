from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .fit_engine import (
    FitResult, UnderdeterminedFitError, fit_model_multistart, reduced_chi2, selection_score, sem_to_weights,
)
from .models import MODEL_REGISTRY
from .seeding import envelope, exponential_backgrounds, scan_damped_oscillation

MODEL_ALIASES = {
    "Simple damped cosine": "RamseySimple",
    "N14 hyperfine": "RamseyHyperfine",
    "N15 hyperfine": "RamseyHyperfineN15",
    "Damped cosine + drift": "RamseySimpleDrift",
    "N14 hyperfine + drift": "RamseyHyperfineDrift",
    "N15 hyperfine + drift": "RamseyHyperfineN15Drift",
    "Extended": "RamseyExtended",
}
MODEL_LABELS = {name: label for label, name in MODEL_ALIASES.items()}
# The isotope is a property of the sample, not something BIC can decide, so 15N is fitted only when asked for.
EXPLICIT_ONLY = {"RamseyHyperfineN15", "RamseyHyperfineN15Drift"}


RAMSEY_MAX_NFEV = 3000  # converging starts need far fewer; the rest wander between equivalent poor solutions


@dataclass
class RamseySelectionResult:
    best: FitResult
    candidates: list[FitResult]
    selected_by: str


def estimate_ramsey_frequency(x_ns: np.ndarray, y: np.ndarray, head_ns: float = 1200.0) -> float:
    # Adapt head to data span so short traces aren't degraded
    data_span = float(np.max(x_ns) - np.min(x_ns)) if len(x_ns) > 1 else head_ns
    effective_head = min(head_ns, 0.4 * data_span) if data_span > 0 else head_ns
    mask = x_ns <= (np.min(x_ns) + effective_head)
    xh = x_ns[mask]
    yh = y[mask]
    if len(xh) < 16:
        xh, yh = x_ns, y
    dt = float(np.median(np.diff(xh))) if len(xh) > 1 else 1.0
    if dt <= 0:
        dt = 1.0
    y0 = yh - np.mean(yh)
    freqs = np.fft.rfftfreq(len(y0), dt)
    mag = np.abs(np.fft.rfft(y0))
    if len(freqs) <= 1:
        return 0.002
    idx = int(np.argmax(mag[1:]) + 1)
    return max(float(freqs[idx]), 2e-4)


def _seed_ramsey_simple(x_ns: np.ndarray, y: np.ndarray, n_starts: int = 18) -> list[np.ndarray]:
    rng = np.random.default_rng(11)
    amp = 0.5 * (np.percentile(y, 95) - np.percentile(y, 5))
    y0 = float(np.median(y))
    f0 = estimate_ramsey_frequency(x_ns, y)
    tspan = float(np.max(x_ns) - np.min(x_ns))
    seeds: list[np.ndarray] = []
    for _ in range(n_starts):
        seeds.append(
            np.array(
                [
                    y0 + (rng.random() - 0.5) * 0.01,
                    max(1e-4, amp * (0.4 + 1.6 * rng.random())),
                    f0 * (0.6 + 1.8 * rng.random()),
                    (2 * rng.random() - 1) * np.pi,
                    200.0 + min(10000.0, tspan * (0.2 + 1.2 * rng.random())),
                    0.8 + 3.0 * rng.random(),
                ]
            )
        )
    return seeds


def _seed_ramsey_hyperfine(x_ns: np.ndarray, y: np.ndarray, n_starts: int = 18) -> list[np.ndarray]:
    # same parameterization as simple; model embeds fixed +/-2.16 MHz splitting
    return _seed_ramsey_simple(x_ns, y, n_starts=n_starts)


def _seed_ramsey_drift(x_ns: np.ndarray, y: np.ndarray, n_starts: int = 18) -> list[np.ndarray]:
    tspan = float(np.ptp(x_ns))
    return [np.r_[seed, 0.0, max(tspan, 1.0)] for seed in _seed_ramsey_simple(x_ns, y, n_starts=n_starts)]


def _seed_ramsey_extended(x_ns: np.ndarray, y: np.ndarray, n_starts: int = 24) -> list[np.ndarray]:
    rng = np.random.default_rng(17)
    amp = 0.5 * (np.percentile(y, 95) - np.percentile(y, 5))
    y0 = float(np.median(y))
    f0 = estimate_ramsey_frequency(x_ns, y)
    tspan = float(np.max(x_ns) - np.min(x_ns))
    seeds: list[np.ndarray] = []
    for _ in range(n_starts):
        seeds.append(
            np.array(
                [
                    max(1e-4, amp * (0.2 + 1.0 * rng.random())),  # A1
                    max(1e-4, amp * (0.1 + 1.2 * rng.random())),  # A2
                    120.0 + min(12000.0, tspan * (0.2 + 1.6 * rng.random())),  # T2*
                    0.8 + 3.0 * rng.random(),  # n
                    f0 * (0.7 + 1.8 * rng.random()),  # f1
                    f0 * (0.8 + 2.2 * rng.random()),  # f2
                    (2 * rng.random() - 1) * np.pi,  # phi1
                    (2 * rng.random() - 1) * np.pi,  # phi2
                    y0 + (rng.random() - 0.5) * 0.01,  # B
                    (rng.random() - 0.5) * 0.04,  # D
                    100.0 + min(9000.0, tspan * (0.2 + 2.0 * rng.random())),  # Td
                ]
            )
        )
    return seeds


# The fixed beat of each hyperfine multiplet: model = offset + envelope · beat · A cos(2πft + φ).
_BEATS = {
    "RamseySimple": None,
    "RamseyHyperfine": lambda t: (1.0 + 2.0 * np.cos(2 * np.pi * 0.00216 * t)) / 3.0,
    "RamseyHyperfineN15": lambda t: np.cos(np.pi * 0.00303 * t),
}


def _scanned_starts(name, x, y, weights, f_min, f_max) -> list[np.ndarray]:
    """Starts from a frequency × decay-time scan (see ``seeding``), best first, in the model's parameter order."""
    if name.endswith("Drift"):
        beat = _BEATS[name.removesuffix("Drift")]
        scored = [
            (g.rss, np.array([g.base[0], g.amplitude, g.f, g.phase, g.tau, g.n, g.base[1], td]))
            for td, background in exponential_backgrounds(x)
            for g in scan_damped_oscillation(x, y, f_min=f_min, f_max=f_max, weights=weights, count=3,
                                             background=background, modulation=None if beat is None else beat(x))
        ]
        return [seed for _, seed in sorted(scored, key=lambda item: item[0])]
    if name in _BEATS:
        beat = _BEATS[name]
        found = scan_damped_oscillation(x, y, f_min=f_min, f_max=f_max, weights=weights, count=5,
                                        modulation=None if beat is None else beat(x))
        return [np.array([g.base[0], g.amplitude, g.f, g.phase, g.tau, g.n]) for g in found]
    starts = []
    for td, background in exponential_backgrounds(x):
        for first in scan_damped_oscillation(x, y, f_min=f_min, f_max=f_max, weights=weights,
                                             background=background, count=2):
            # The second frequency is searched with the first one's oscillation free to re-adjust.
            e = envelope(x, first.tau, first.n)
            arg = 2 * np.pi * first.f * x
            both = np.column_stack([background, e * np.cos(arg), e * np.sin(arg)])
            for second in scan_damped_oscillation(x, y, f_min=f_min, f_max=f_max, weights=weights, background=both,
                                                  exponents=(first.n,), n_tau=6, count=1):
                b, d, c1, s1 = second.base
                seed = np.array([np.hypot(c1, s1), second.amplitude, first.tau, first.n, first.f, second.f,
                                 np.arctan2(-s1, c1), second.phase, b, d, td])
                starts.append((second.rss, seed))
    starts.sort(key=lambda item: item[0])
    return [seed for _, seed in starts]


def ramsey_weights(x, y, sem=None):
    weights = np.ones_like(y, dtype=float)
    weights[x > 2200] = 0.7
    weights[x > 3200] = 0.5
    w_sem = sem_to_weights(sem) if sem is not None and len(sem) == len(y) else None
    return weights if w_sem is None else weights * w_sem


def _order_components(result: FitResult) -> None:
    """Put the larger of the two oscillations first; the optimizer returns them in either order."""
    names, values = list(result.param_names), np.asarray(result.params, dtype=float)
    if values[names.index("A1")] >= values[names.index("A2")]:
        return
    swap = {"A1": "A2", "A2": "A1", "f1": "f2", "f2": "f1", "phi1": "phi2", "phi2": "phi1"}
    order = [names.index(swap.get(n, n)) for n in names]
    result.params, result.errors = values[order], np.asarray(result.errors)[order]
    result.bound_hits = [result.bound_hits[i] for i in order]
    if result.covariance is not None:
        result.covariance = result.covariance[np.ix_(order, order)]
    if result.free_mask is not None:
        result.free_mask = [result.free_mask[i] for i in order]


def ramsey_control_model(model):
    wanted = MODEL_ALIASES.get(model, model)
    return "RamseySimple" if wanted in ("Auto", "", None) else wanted


RIVAL_BIC = 6.0  # a BIC difference below this is not strong evidence for one model over the other
_READING = {"RamseySimple": "one line", "RamseyHyperfine": "a 14N triplet", "RamseyHyperfineN15": "a 15N doublet", "RamseyExtended": "two free lines"}


def _detunings(fit: FitResult) -> list[tuple[float, float]]:
    return [(float(v), float(e)) for n, v, e in zip(fit.param_names, fit.params, fit.errors) if n in ("f", "f1", "f2")]


def rival_detuning(best: FitResult, candidates: list[FitResult]) -> str:
    """Names the best other model that describes the scan about as well with another detuning, else "".

    One line and a hyperfine triplet have equally many parameters, so on a noisy scan chance picks between them and the
    detuning jumps by about the hyperfine splitting. In simulated scans with a signal 2.5 times the noise this caught 14
    of 18 wrong detunings of a single line and 17 of 33 of a triplet; at 7 times the noise it stayed silent.
    """
    ours = _detunings(best)
    for other in sorted((c for c in candidates if c is not best and c.success), key=selection_score):
        gap = selection_score(other) - selection_score(best)
        theirs = _detunings(other)
        if not gap < RIVAL_BIC:
            break
        if ours and theirs and all(abs(a - b) > 3 * np.hypot(ea, eb) for a, ea in ours for b, eb in theirs):
            read = lambda c, f: f"{f[0][0] * 1e3:.3g} ± {f[0][1] * 1e3:.2g} MHz with {_READING[c.model_name.removesuffix('Drift')]}"
            return (f"Two detunings fit about equally well: {read(best, ours)}, or {read(other, theirs)} "
                    f"(BIC differs by {gap:.2g}). More averaging or a longer scan would decide")
    return ""


def fit_ramsey_physics_first(
    x_ns, y, sem=None, *, multistart=None, locks=None, model="Auto", parameter_model=None
) -> RamseySelectionResult:
    """Fit the requested Ramsey candidate(s), retaining general parameter controls."""
    from .fit_engine import HELD_NOTE, held_candidates, parameter_controls

    x_ns, y = np.asarray(x_ns, float), np.asarray(y, float)
    weights = ramsey_weights(x_ns, y, sem)
    lo, hi = float(np.min(y)), float(np.max(y))
    span = max(hi - lo, 1e-9)
    tspan = max(float(np.ptp(x_ns)), 1.0)
    dx = float(np.min(np.diff(np.unique(x_ns)))) if len(np.unique(x_ns)) > 1 else 1.0
    maxfreq = max(0.5 / dx, 2.1e-4)
    short = ["y0", "A", "f", "phi", "tau", "n"]
    bounds = (
        [lo - 2 * span, 0.0, min(2e-4, maxfreq / 100), -2 * np.pi, max(dx / 10, 1e-6), 0.5],
        [hi + 2 * span, 4 * span, maxfreq, 2 * np.pi, max(12000.0, 20 * tspan), 5.0],
    )
    drift_names = [*short, "D", "Td"]
    drift_bounds = (
        [*bounds[0], -4 * span, max(dx / 10, 1e-6)],
        [*bounds[1], 4 * span, max(9000.0, 20 * tspan)],
    )
    definitions = [
        ("RamseySimple", short, *bounds, _seed_ramsey_simple, 18),
        ("RamseySimpleDrift", drift_names, *drift_bounds, _seed_ramsey_drift, 18),
        ("RamseyHyperfine", short, *bounds, _seed_ramsey_hyperfine, 18),
        ("RamseyHyperfineDrift", drift_names, *drift_bounds, _seed_ramsey_drift, 18),
        ("RamseyHyperfineN15", short, *bounds, _seed_ramsey_hyperfine, 18),
        ("RamseyHyperfineN15Drift", drift_names, *drift_bounds, _seed_ramsey_drift, 18),
        (
            "RamseyExtended",
            ["A1", "A2", "T2_star", "n", "f1", "f2", "phi1", "phi2", "B", "D", "Td"],
            [
                0.0,
                0.0,
                max(dx / 10, 1e-6),
                0.5,
                bounds[0][2],
                bounds[0][2],
                -2 * np.pi,
                -2 * np.pi,
                lo - 2 * span,
                -4 * span,
                max(dx / 10, 1e-6),
            ],
            [
                4 * span,
                4 * span,
                max(12000.0, 20 * tspan),
                5.0,
                maxfreq,
                maxfreq,
                2 * np.pi,
                2 * np.pi,
                hi + 2 * span,
                4 * span,
                max(9000.0, 20 * tspan),
            ],
            _seed_ramsey_extended,
            24,
        ),
    ]
    wanted = MODEL_ALIASES.get(model, model)
    if wanted not in ("Auto", "", None) and wanted not in {d[0] for d in definitions}:
        raise ValueError(f"Unknown Ramsey model: {model}")
    control_model = parameter_model or ramsey_control_model(wanted)
    candidates, skipped = [], []
    for name, names, lower, upper, seed_fn, default_starts in definitions:
        if (name in EXPLICIT_ONLY) if wanted in ("Auto", "", None) else (wanted != name):
            continue
        count = default_starts if multistart is None else int(multistart)
        if count < 1:
            raise ValueError("Multistart must be positive.")
        try:
            seeds = _scanned_starts(name, x_ns, y, weights, bounds[0][2], maxfreq) + seed_fn(x_ns, y, n_starts=count)
            with parameter_controls(locks, model_name=control_model):
                candidate = fit_model_multistart(
                    model_name=name,
                    model_func=MODEL_REGISTRY[name],
                    x=x_ns,
                    y=y,
                    param_names=names,
                    lower=lower,
                    upper=upper,
                    seeds=seeds[:count],
                    weights=weights,
                    x_scale="jac",
                    max_nfev=RAMSEY_MAX_NFEV,
                    stop_after_agreeing=3,
                )
        except UnderdeterminedFitError as exc:
            # Auto skips a candidate the data cannot identify (e.g. the 11-parameter extended model on few points).
            if wanted not in ("Auto", "", None):
                raise
            skipped.append(exc)
            continue
        if name == "RamseyExtended" and not locks:
            _order_components(candidate)
        if np.any(x_ns > 2200):
            candidate.extras["tail_weights"] = "0.7 beyond 2200 ns, 0.5 beyond 3200 ns"
        if sem is not None:
            nfree = sum(candidate.free_mask) if candidate.free_mask is not None else len(candidate.params)
            chi2 = reduced_chi2(y, candidate.y_fit, sem, nfree)
            if np.isfinite(chi2):
                candidate.extras.update(reduced_chi2=chi2, sem_weights_applied=True)
        candidates.append(candidate)
    if not candidates:
        raise skipped[0]
    # BIC charges each extra parameter, so noisy data keep the simplest adequate model. (An R² gate would instead
    # hand noisy data to whichever model has the most parameters.)
    held = held_candidates(candidates, (control_model, locks)) if len(candidates) > 1 else []
    pool = held or candidates
    best = min([c for c in pool if c.success] or pool, key=selection_score)
    selected_by = "locked_or_limited_parameters" if held else "lowest_bic_plus_10_per_bound_hit"
    if held:
        best.selection_note = "; ".join(filter(None, (best.selection_note, HELD_NOTE)))
    from .fit_workflows import describe_parameter_controls

    describe_parameter_controls(best, locks, control_model)
    note = "" if held else rival_detuning(best, candidates)
    if note:
        best.extras["shape_note"] = note
    return RamseySelectionResult(best=best, candidates=candidates, selected_by=selected_by)
