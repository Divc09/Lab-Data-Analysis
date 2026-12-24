from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

import numpy as np

from .photon_noise import FIT_RATIO, exceeds_shot_noise

ProfileName = Literal[
    "Ramsey",
    "Rabi",
    "SpinEcho",
    "DynamicDecoupling",
    "T1",
    "ODMR",
    "LineScan",
    "Scan2D",
    "TimeTrace",
    "DEERFrequency",
    "DEERDuration",
    "DEERDecay",
    "DEERPosition",
    "CustomSequence",
]


@dataclass(frozen=True)
class FitProfile:
    name: ProfileName
    mode: str
    bin_size: int
    smooth_window: int
    roi_head_fraction: float | None
    candidate_models: tuple[str, ...]
    r2_min: float
    max_bound_hits: int
    notes: str


PROFILES: dict[ProfileName, FitProfile] = {
    "TimeTrace": FitProfile(
        name="TimeTrace", mode="contrast", bin_size=1, smooth_window=1,
        roi_head_fraction=None, candidate_models=("TimeTraceDecay",), r2_min=0.60,
        max_bound_hits=2,
        notes="Measured midpoint time in seconds. Optional exponential drift/bleaching fit; fluorescence uses reference only.",
    ),
    "Ramsey": FitProfile(
        name="Ramsey",
        mode="contrast",
        bin_size=1,
        smooth_window=1,
        roi_head_fraction=None,
        candidate_models=(
            "RamseyAuto", "RamseySimple", "RamseySimpleDrift", "RamseyHyperfine", "RamseyHyperfineDrift",
            "RamseyHyperfineN15", "RamseyHyperfineN15Drift", "RamseyExtended",
        ),
        r2_min=0.80,
        max_bound_hits=3,
        notes="Use contrast and preserve early oscillations; robust multistart recommended.",
    ),
    "Rabi": FitProfile(
        name="Rabi",
        mode="contrast",
        bin_size=1,
        smooth_window=3,
        roi_head_fraction=None,
        candidate_models=("Rabi",),
        r2_min=0.75,
        max_bound_hits=2,
        notes="Moderate smoothing allowed; use adaptive pulse-area roots for pi/pi2 timing and reject low-R2 calibrations.",
    ),
    "SpinEcho": FitProfile(
        name="SpinEcho",
        mode="contrast",
        bin_size=1,
        smooth_window=3,
        roi_head_fraction=None,
        candidate_models=("SpinEcho",),
        r2_min=0.70,
        max_bound_hits=2,
        notes="Stretched exponential decay expected; check residuals for baseline drift.",
    ),
    "DynamicDecoupling": FitProfile(
        name="DynamicDecoupling",
        mode="contrast",
        bin_size=1,
        smooth_window=3,
        roi_head_fraction=None,
        candidate_models=("SpinEcho",),
        r2_min=0.70,
        max_bound_hits=2,
        notes="DD sequences are fit on total evolution time with a stretched exponential decay model.",
    ),
    "T1": FitProfile(
        name="T1",
        mode="contrast",
        bin_size=1,
        smooth_window=5,
        roi_head_fraction=None,
        candidate_models=("T1",),
        r2_min=0.70,
        max_bound_hits=2,
        notes="Support direct T1 and normalized 1-data T1 fits with exponential or stretched-exponential models.",
    ),
    "ODMR": FitProfile(
        name="ODMR",
        mode="contrast",
        bin_size=1,
        smooth_window=1,
        roi_head_fraction=None,
        candidate_models=("ODMR",),
        r2_min=0.70,
        max_bound_hits=2,
        notes="Fit ODMR line shape with automatic peak/dip polarity detection and center/linewidth extraction.",
    ),
    "LineScan": FitProfile(
        name="LineScan",
        mode="contrast",
        bin_size=1,
        smooth_window=1,
        roi_head_fraction=None,
        candidate_models=("GaussianPeaks",),
        r2_min=0.60,
        max_bound_hits=4,
        notes="Fit one or more Gaussian fluorescence peaks; widths use the scan axis units.",
    ),
    "CustomSequence": FitProfile(
        name="CustomSequence",
        mode="contrast",
        bin_size=1,
        smooth_window=1,
        roi_head_fraction=None,
        candidate_models=("CustomModel",),
        r2_min=0.60,
        max_bound_hits=2,
        notes="Pulse checks, trains and timing scans: plotted, not fitted, unless a model is chosen.",
    ),
    "Scan2D": FitProfile(
        name="Scan2D",
        mode="contrast",
        bin_size=1,
        smooth_window=1,
        roi_head_fraction=None,
        candidate_models=("LineScan",),
        r2_min=0.60,
        max_bound_hits=4,
        notes="Two-dimensional scans are displayed as plot-only maps.",
    ),
    "DEERFrequency": FitProfile(
        name="DEERFrequency",
        mode="contrast",
        bin_size=1,
        smooth_window=1,
        roi_head_fraction=None,
        candidate_models=("DEERFrequency",),
        r2_min=0.65,
        max_bound_hits=3,
        notes="DEER RF2 frequency sweeps use ODMR-style peak/dip fitting while preserving DEER metadata.",
    ),
    "DEERDuration": FitProfile(
        name="DEERDuration",
        mode="contrast",
        bin_size=1,
        smooth_window=3,
        roi_head_fraction=None,
        candidate_models=("DEERDuration",),
        r2_min=0.60,
        max_bound_hits=3,
        notes="DEER RF2 duration sweeps use Rabi-style oscillation fits and report DEER context.",
    ),
    "DEERDecay": FitProfile(
        name="DEERDecay",
        mode="contrast",
        bin_size=1,
        smooth_window=3,
        roi_head_fraction=None,
        candidate_models=("DEERDecay",),
        r2_min=0.60,
        max_bound_hits=3,
        notes="DEER tau/evolution sweeps use stretched-decay fits.",
    ),
    "DEERPosition": FitProfile(
        name="DEERPosition",
        mode="contrast",
        bin_size=1,
        smooth_window=1,
        roi_head_fraction=None,
        candidate_models=("LineScan",),
        r2_min=0.60,
        max_bound_hits=4,
        notes="DEER position scans are plot-only unless a physical model is defined later.",
    ),
}


# Numbers people read off a fit. When one of these stops at its limit the value is set by the limit, not by the data.
# Phases (cyclic), amplitudes and drift terms are left out: a zero there usually just means the term is not needed.
_REPORTED = re.compile(r"^(T1|T2|T2_star|T|tau|tau_s|n|beta|f|f0|f1|x0(_\d+)?|w\d*|center_\d+|sigma_\d+)$")


def reported_on_bound(param_names, bound_hits) -> list[str]:
    """T and beta only shape the decay of a Rabi oscillation: a short scan leaves them open while the pi time is fine."""
    param_names = list(param_names)
    skip = ("T", "beta") if "beta" in param_names else ()
    return [name for name, hit in zip(param_names, bound_hits) if hit and name not in skip and _REPORTED.match(name)]


# The lifetimes a scan is taken to measure. The decay time T of a Rabi fit is left out: the pi time does not need it.
_LIFETIMES = ("T1", "T2", "T2_star", "tau", "tau_s")


def undetermined(param_names, params, errors) -> list[str]:
    """Lifetimes, and the frequency of a Rabi fit, less than two standard errors from zero. (A Ramsey detuning may be
    zero, and in a chirped Rabi fit f is only the rate at the start.)"""
    rabi = "beta" in param_names and "f" in param_names and "alpha" not in param_names
    return [name for name, value, error in zip(param_names, params, errors)
            if (name in _LIFETIMES or (rabi and name == "f")) and np.isfinite(error) and 2 * error >= abs(value) > 0]


def _listed(names) -> str:
    names = list(names)
    return " and ".join([", ".join(names[:-1]), names[-1]] if len(names) > 1 else names)


_LOOKED_FOR = {"Rabi": "oscillation", "Ramsey": "oscillation", "DEERDuration": "oscillation", "ODMR": "resonance",
               "DEERFrequency": "resonance", "LineScan": "peak", "Scan2D": "peak", "DEERPosition": "peak", "CustomSequence": "signal"}


CLEAR_SIGNAL_BIC = 10.0  # pure noise beat a flat line by this much in 2 of 750 simulated Rabi, T1, echo and ODMR scans


def flat_line_gain(result) -> float:
    """BIC of the mean minus BIC of the fit, -[n ln(1 - R²) + (k - 1) ln n]: positive when the fit is worth its
    parameters; nan where there is nothing to compare."""
    n = len(np.asarray(result.y_fit))
    k = int(np.sum(result.free_mask)) if result.free_mask is not None else len(result.params)
    if n < 3 or k < 2 or not np.isfinite(result.r2):
        return float("nan")
    return float(-n * np.log(max(1.0 - float(result.r2), 1e-300)) - (k - 1) * np.log(n))


def nothing_found(result, profile: FitProfile) -> str:
    """What the fit looked for ("resonance", "decay", ...) when a flat line describes the points at least as well, else "".

    On pure noise this was the
    case for 94-98 % of simulated scans of 26 points or more and for about 80 % of those with 12-21 points.
    """
    return _LOOKED_FOR.get(profile.name, "decay") if flat_line_gain(result) < 0 else ""


def classify_status(*, r2: float, bound_hits: int, profile: FitProfile, on_bound=(), open_ended=(), shot=None, shape="", nothing="", gain=0.0) -> tuple[str, str]:
    """``on_bound``: names from ``reported_on_bound``; ``open_ended``: names from ``undetermined``; ``shot``:
    ``photon_noise.fit_check`` of a contrast fit (counts also move with the laser, so they are not judged by it);
    ``shape``: ``peak_top.compare_with_fit``, what the brightest position says against a peak fit;
    ``nothing``: ``nothing_found``; ``gain``: ``flat_line_gain``. A small signal that the photon noise fully accounts for
    and that clearly beats a flat line is a warning, not a failure."""
    if nothing:
        return "FAIL" if r2 < profile.r2_min else "WARN", f"No {nothing} found: a flat line describes these points as well as the fit does (R² {r2:.2f})"
    weak = r2 < profile.r2_min and shot is not None and shot["ratio"] <= FIT_RATIO and gain >= CLEAR_SIGNAL_BIC
    if r2 < profile.r2_min and not weak:
        noisy = f". The points scatter only {shot['ratio']:.3g}x their shot noise around it, so the signal is small rather than the model wrong" if shot and shot["ratio"] <= FIT_RATIO else ""
        return "FAIL", f"The fit explains too little of the data: R² {r2:.2f}, at least {profile.r2_min:.2f} is expected for this experiment{noisy}"
    if bound_hits > profile.max_bound_hits:
        return "WARN", f"{bound_hits} parameters stopped at their allowed limits, so the data do not determine them"
    if on_bound:
        return "WARN", f"{_listed(on_bound)} stopped at the allowed limit, so the data do not determine it"
    if open_ended:
        return "WARN", f"{_listed(open_ended)} is not determined by these data: it is less than two errors from zero"
    if shape:
        return "WARN", shape
    if weak:
        return "WARN", f"Weak signal: R² {r2:.2f}, but the points scatter only {shot['ratio']:.3g}x their shot noise around the fit and a flat line is clearly worse. More averaging would raise R²"
    if exceeds_shot_noise(shot):
        return "WARN", f"Points scatter {shot['ratio']:.3g}x their shot noise around the fit: the model misses something"
    return "PASS", "Quality checks passed"

