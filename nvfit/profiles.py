from __future__ import annotations

from dataclasses import dataclass
from typing import Literal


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
        candidate_models=("RamseyAuto", "RamseySimple", "RamseyHyperfine", "RamseyHyperfineN15", "RamseyExtended"),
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


def classify_status(*, r2: float, bound_hits: int, profile: FitProfile) -> tuple[str, str]:
    if r2 < profile.r2_min:
        return "FAIL", f"R^2 below profile minimum ({r2:.3f} < {profile.r2_min:.3f})"
    if bound_hits > profile.max_bound_hits:
        return "WARN", f"Many bound hits ({bound_hits})"
    return "PASS", "Quality checks passed"

