from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
import re
from types import SimpleNamespace
from typing import Any, Literal

import numpy as np
from scipy.io import loadmat

from .matlab_objects import decode_loaded
from .photon_noise import read_counts, take
from .run_history import exposure_summary, recentring_on, run_timing
from .run_lists import NoMeasurement
from .run_log import stop_reason
from .pulse_sequence import describe_sequence, read_sequence


DataMode = Literal["contrast", "signal", "reference", "difference", "raw_signal"]
DetectorId = Literal["detector1", "detector2"]

DETECTOR_LABELS: dict[str, str] = {
    "detector1": "Detector 1",
    "detector2": "Detector 2",
}


@dataclass
class ExperimentTrace:
    source_path: str
    file_name: str
    experiment_type: str
    scan_axes: tuple[str, ...]
    scan_dim: Literal["time", "scan1d", "scan2d"]
    fit_allowed: bool
    x_ns: np.ndarray
    signal: np.ndarray
    reference: np.ndarray
    y: np.ndarray
    y_label: str
    x_label: str
    mode: DataMode
    raw_x: np.ndarray | None = None
    raw_x_label: str | None = None
    metadata: dict[str, object] | None = None
    x2d: np.ndarray | None = None
    y2d: np.ndarray | None = None
    z2d: np.ndarray | None = None
    y_sem: np.ndarray | None = None
    iteration_contrast: np.ndarray | None = None
    iteration_signal: np.ndarray | None = None
    iteration_reference: np.ndarray | None = None
    iteration_valid: np.ndarray | None = None
    signal2d: np.ndarray | None = None
    reference2d: np.ndarray | None = None
    detector_id: str = "detector1"
    detector_label: str = "Detector 1"
    available_detectors: tuple[str, ...] = ("detector1",)
    sample_index: np.ndarray | None = None  # position of each point in the saved arrays
    photon_counts: dict[str, np.ndarray] | None = None  # photon_noise.read_counts, one row per point
    y_shot: np.ndarray | None = None  # shot noise of y, set for a fit


@dataclass(frozen=True)
class DetectorLoadFailure:
    detector_id: str
    detector_label: str
    message: str
    run_status: str = ""
    error_identifier: str = ""
    error_message: str = ""


@dataclass
class ExperimentDataset:
    source_path: str
    file_name: str
    detector_mode: str
    available_detectors: tuple[str, ...]
    detectors: dict[str, ExperimentTrace]
    detector_errors: dict[str, DetectorLoadFailure]
    metadata: dict[str, object]


class MatDataError(ValueError):
    """Structured MAT loading failure with acquisition and detector context."""

    def __init__(
        self,
        message: str,
        *,
        detector_id: str = "",
        run_status: str = "",
        error_identifier: str = "",
        error_message: str = "",
    ) -> None:
        super().__init__(message)
        self.detector_id = detector_id
        self.run_status = run_status
        self.error_identifier = error_identifier
        self.error_message = error_message


def _clean_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        try:
            return value.decode("utf-8", errors="ignore").strip()
        except Exception:
            return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, np.ndarray):
        if value.dtype.kind in {"U", "S"}:
            return "".join(np.asarray(value).astype(str).ravel()).strip()
        if value.dtype.kind in {"i", "u"} and value.ndim == 1:
            try:
                return "".join(chr(int(v)) for v in value.ravel() if int(v) != 0).strip()
            except Exception:
                return str(np.asarray(value).ravel().tolist()).strip()
    return str(value).strip()


def _keyword_match(text: str, keywords: tuple[str, ...]) -> bool:
    tl = text.lower()
    return any(k in tl for k in keywords)


def _canonical_mode(mode: DataMode | str) -> DataMode:
    text = str(mode).strip().lower()
    if text == "raw_signal":
        return "signal"
    if text in {"contrast", "signal", "reference", "difference"}:
        return text  # type: ignore[return-value]
    raise ValueError(f"Unsupported observable mode: {mode}")


_STAGE_KEYWORDS = ("stage x", "stage y", "stage z", "stage_x", "stage_y", "stage_z")
_STAGE_AXIS_NAMES = {"x", "y", "z"}


def is_stage_scan(scan_types: tuple[str, ...] = (), *, parameter: str = "", identifier: str = "") -> bool:
    """True when the saved scan axes say the stage was moved (PI stage x/y/z), whatever the file is called."""
    axes = [str(s).strip().lower() for s in scan_types if str(s).strip()]
    parameter_l, identifier_l = parameter.strip().lower(), identifier.strip().lower()
    if any(_keyword_match(v, _STAGE_KEYWORDS) for v in (*axes, parameter_l, identifier_l)):
        return True
    if "stage" in identifier_l and (parameter_l in _STAGE_AXIS_NAMES or (axes and all(a in _STAGE_AXIS_NAMES for a in axes))):
        return True
    return bool(axes) and all(a in _STAGE_AXIS_NAMES for a in axes)


def _sequence_type_from_text(text: str) -> str | None:
    """Sequence keyword in free text (saved scan notes, scan axis names, or a file name), or None."""
    t = text.lower()
    if not t.strip():
        return None
    if "elapsed time" in t or "time trace" in t or "time_trace" in t:
        return "TimeTrace"
    if "deer" in t:
        if "position" in t:
            return "DEERPosition"
        if "decay" in t or "scan axis: tau" in t:
            return "DEERDecay"
        if "duration" in t:
            return "DEERDuration"
        return "DEERFrequency"
    if _keyword_match(t, ("xy8", "cpmg", "dynamic decoupling", "dynamical decoupling")):
        return "DynamicDecoupling"
    if "ramsey" in t:
        return "Ramsey"
    if re.search(r"(?:^|[^a-z0-9])t\s*1(?:[^a-z0-9]|$)", t) or "longitudinal relaxation" in t:
        return "T1"
    if _keyword_match(t, ("spin echo", "spinecho", "hahn echo", "t2 decay")):
        return "SpinEcho"
    if "rabi" in t:
        return "Rabi"
    if "odmr" in t:
        return "ODMR"
    return None


def infer_experiment_type(
    file_name: str,
    scan_types: tuple[str, ...] = (),
    *,
    notes: str = "",
    parameter: str = "",
    identifier: str = "",
    played: dict | None = None,
) -> str:
    """Experiment type from the file's own metadata first; the file name is only a fallback.

    Order: (1) time-trace / DEER descriptions in the saved metadata, (2) stage axes (a stage scan is a
    LineScan/map whatever its name says), (3) sequence keywords in the saved scan notes / axis names,
    (4) the pulse sequence that ran (``played``, see pulse_sequence.describe_sequence): a swept RF pulse is a
    Rabi scan; anything else its notes do not name (pi-pulse checks, pulse trains, laser timing) is a
    CustomSequence, (5) sequence keywords in the file name (files without a saved sequence), (6) generic axis
    names ("frequency" -> ODMR, "duration" -> Rabi), (7) LineScan.  Previously the file name was mixed into
    one keyword search, so a stage scan named e.g. "...AfterODMR..." or "..._After488_T1_..." was
    loaded as ODMR or T1.
    """
    scan_types_l = [str(s).lower() for s in scan_types]
    parameter_l, identifier_l = parameter.lower(), identifier.lower()
    meta_text = " ".join([notes, parameter, identifier, *map(str, scan_types)])

    from_meta = _sequence_type_from_text(meta_text)
    if from_meta in ("TimeTrace", "DEERPosition", "DEERDecay", "DEERDuration", "DEERFrequency"):
        return from_meta
    if is_stage_scan(tuple(scan_types), parameter=parameter, identifier=identifier):
        return "LineScan"
    if from_meta:
        return from_meta

    from_name = _sequence_type_from_text(file_name)
    if played and played.get("swept"):
        shape = played.get("type")
        if shape == "Rabi" or (shape and (shape == from_name or not notes.strip())):
            return shape
        return "CustomSequence"
    if from_name:
        return from_name

    if any("rf frequency" in s or "frequency" in s for s in scan_types_l) or "frequency" in parameter_l:
        return "ODMR"
    if any("pulse duration" in s or "duration" in s for s in scan_types_l) or "duration" in parameter_l:
        return "Rabi"
    if "echo" in meta_text.lower() or "echo" in file_name.lower() or re.search(
            r"(?:^|[^a-z0-9])t\s*2(?:[^a-z0-9]|$)", (meta_text + " " + file_name).lower()):
        return "SpinEcho"
    return "LineScan"


def _as_scan_list(loaded_scan) -> list:
    if isinstance(loaded_scan, np.ndarray):
        flat = loaded_scan.ravel()
        return [s for s in flat if hasattr(s, "nsteps")]
    return [loaded_scan]


def _pick_scan_axis(loaded_scan) -> tuple[float, float, int]:
    scans = _as_scan_list(loaded_scan)
    if not scans:
        raise ValueError("loadedScan array does not contain scan structs")
    nvals = [int(np.asarray(s.nsteps, dtype=float).ravel()[0]) if np.asarray(s.nsteps).size else 0 for s in scans]
    loaded_scan = scans[int(np.argmax(nvals))]

    starts = np.asarray(loaded_scan.starts, dtype=float).ravel()
    ends = np.asarray(loaded_scan.ends, dtype=float).ravel()
    nsteps = np.asarray(loaded_scan.nsteps, dtype=float).ravel()

    if nsteps.size == 0:
        raise ValueError("loadedScan.nsteps is empty")
    if nsteps.size == 1:
        idx = 0
    else:
        idx = int(np.argmax(nsteps))
        if nsteps[idx] <= 1:
            idx = int(np.argmax(np.abs(ends - starts)))

    n = int(nsteps[idx]) if idx < len(nsteps) else int(nsteps[0])
    start = float(starts[idx] if idx < len(starts) else starts[0])
    end = float(ends[idx] if idx < len(ends) else ends[0])
    return start, end, n


def _scan_axis_info(one_scan) -> tuple[str, np.ndarray]:
    axis_type = str(np.asarray(getattr(one_scan, "type", ["Axis"])).ravel()[0])
    starts = np.asarray(one_scan.starts, dtype=float).ravel()
    ends = np.asarray(one_scan.ends, dtype=float).ravel()
    nsteps = np.asarray(one_scan.nsteps, dtype=float).ravel()
    if nsteps.size == 0:
        raise ValueError("nsteps missing in loadedScan entry")
    n = int(nsteps[0])
    start = float(starts[0]) if len(starts) else 0.0
    end = float(ends[0]) if len(ends) else start
    axis = np.linspace(start, end, n)
    return axis_type, axis


def _extract_vectors(saved_data) -> tuple[np.ndarray, np.ndarray]:
    if hasattr(saved_data, "signal") and hasattr(saved_data, "reference"):
        signal = np.asarray(saved_data.signal, dtype=float).ravel()
        reference = np.asarray(saved_data.reference, dtype=float).ravel()
    elif hasattr(saved_data, "signalVector") and hasattr(saved_data, "referenceVector"):
        signal = np.asarray(saved_data.signalVector, dtype=float).ravel()
        reference = np.asarray(saved_data.referenceVector, dtype=float).ravel()
    else:
        raise ValueError("Could not find signal/reference vectors in savedData.")
    return signal, reference


def _compose_observable(signal: np.ndarray, reference: np.ndarray, mode: DataMode) -> tuple[np.ndarray, str]:
    resolved_mode = _canonical_mode(mode)
    if resolved_mode == "signal":
        return signal.copy(), "Signal [counts]"
    if resolved_mode == "reference":
        return reference.copy(), "Reference [counts]"
    if resolved_mode == "difference":
        return (reference - signal), "Difference [reference - signal]"
    ref = reference.copy()
    ref[ref == 0] = np.nan
    return (reference - signal) / ref, "Contrast"


def _stage_axis_count(scan_axes: tuple[str, ...]) -> int:
    return sum(1 for a in scan_axes if _keyword_match(a, ("stage x", "stage y", "stage z")))


def _plot_only_scan_type(experiment_type: str) -> bool:
    return experiment_type in {"LineScan", "Scan2D", "DEERPosition"}


# Experiments whose pulses hold no refocusing train.
_NO_REFOCUSING = {"LineScan", "Scan2D", "TimeTrace", "ODMR", "Rabi", "Ramsey", "T1"}


def _finalize_trace(
    *,
    mat_path: Path,
    experiment_type: str,
    scan_axes: tuple[str, ...],
    scan_vectors: list[np.ndarray],
    x_ns: np.ndarray,
    signal: np.ndarray,
    reference: np.ndarray,
    y: np.ndarray,
    y_label: str,
    x_label: str,
    mode: DataMode,
    raw_x: np.ndarray | None = None,
    raw_x_label: str | None = None,
    metadata: dict[str, object] | None = None,
    y_sem: np.ndarray | None = None,
    iteration_contrast: np.ndarray | None = None,
    iteration_signal: np.ndarray | None = None,
    iteration_reference: np.ndarray | None = None,
    iteration_valid: np.ndarray | None = None,
) -> ExperimentTrace:
    signal_full = np.asarray(signal, dtype=float).copy()
    reference_full = np.asarray(reference, dtype=float).copy()
    y_full = np.asarray(y, dtype=float).copy()

    if metadata and experiment_type in _NO_REFOCUSING:
        # A name such as "D2_XY1" is a spot label, not a decoupling sequence.
        metadata = {k: v for k, v in metadata.items() if k not in ("sequence_name", "dd_pulse_count")}

    lengths = [len(x_ns), len(y), len(signal), len(reference)]
    if raw_x is not None:
        lengths.append(len(raw_x))
    L = min(lengths)
    x_ns = np.asarray(x_ns, dtype=float).ravel()[:L]
    signal = signal_full[:L]
    reference = reference_full[:L]
    y = y_full[:L]
    raw_x_use = None if raw_x is None else np.asarray(raw_x, dtype=float).ravel()[:L]
    y_sem_use = None if y_sem is None else np.asarray(y_sem, dtype=float).ravel()[:L]
    contrast_iters_use = None if iteration_contrast is None else np.asarray(iteration_contrast, dtype=float)[:L]
    signal_iters_use = None if iteration_signal is None else np.asarray(iteration_signal, dtype=float)[:L]
    reference_iters_use = None if iteration_reference is None else np.asarray(iteration_reference, dtype=float)[:L]
    valid_iters_use = None if iteration_valid is None else np.asarray(iteration_valid, dtype=bool)[:L]

    valid = np.isfinite(x_ns) & np.isfinite(y)
    if y_sem_use is not None:
        valid &= np.isfinite(y_sem_use)
    sample_index = np.arange(L)[valid]  # original sample positions, kept aligned through filter/sort
    x_ns = x_ns[valid]
    signal = signal[valid]
    reference = reference[valid]
    y = y[valid]
    if raw_x_use is not None:
        raw_x_use = raw_x_use[valid]
    if y_sem_use is not None:
        y_sem_use = y_sem_use[valid]
    if contrast_iters_use is not None:
        contrast_iters_use = contrast_iters_use[valid, :]
    if signal_iters_use is not None:
        signal_iters_use = signal_iters_use[valid, :]
    if reference_iters_use is not None:
        reference_iters_use = reference_iters_use[valid, :]
    if valid_iters_use is not None:
        valid_iters_use = valid_iters_use[valid, :]

    order = np.argsort(x_ns)
    sample_index = sample_index[order]
    x_ns = x_ns[order]
    signal = signal[order]
    reference = reference[order]
    y = y[order]
    if raw_x_use is not None:
        raw_x_use = raw_x_use[order]
    if y_sem_use is not None:
        y_sem_use = y_sem_use[order]
    if contrast_iters_use is not None:
        contrast_iters_use = contrast_iters_use[order, :]
    if signal_iters_use is not None:
        signal_iters_use = signal_iters_use[order, :]
    if reference_iters_use is not None:
        reference_iters_use = reference_iters_use[order, :]
    if valid_iters_use is not None:
        valid_iters_use = valid_iters_use[order, :]

    if len(x_ns) == 0 or len(y) == 0:
        raise ValueError(f"No valid data points remain after loading {mat_path.name} in {mode} mode.")

    scan_dim: Literal["time", "scan1d", "scan2d"] = "time"
    fit_allowed = True
    x2d = y2d = z2d = None
    signal2d = reference2d = None
    has_stage_axes = _stage_axis_count(scan_axes)

    if (has_stage_axes >= 2 or (_plot_only_scan_type(experiment_type) and len(scan_vectors) >= 2)) and len(scan_vectors) >= 2:
        ax0 = scan_vectors[0]
        ax1 = scan_vectors[1]
        nx, ny = len(ax0), len(ax1)
        L2 = nx * ny
        if len(y_full) >= L2:
            z = y_full[:L2].reshape(ny, nx)
            signal_map = signal_full[:L2].reshape(ny, nx)
            reference_map = reference_full[:L2].reshape(ny, nx)
            xv, yv = np.meshgrid(ax0, ax1)
            x2d, y2d, z2d = xv, yv, z
            signal2d, reference2d = signal_map, reference_map
            scan_dim = "scan2d"
            fit_allowed = False
            x_ns = ax0.copy()
            y = np.nanmean(z2d, axis=0)
            signal = np.nanmean(signal2d, axis=0)
            reference = np.nanmean(reference2d, axis=0)
            raw_x_use = None
            y_sem_use = None
            contrast_iters_use = None
            signal_iters_use = None
            reference_iters_use = None
            valid_iters_use = None
    elif has_stage_axes == 1 or (_plot_only_scan_type(experiment_type) and len(scan_vectors) >= 1):
        scan_dim = "scan1d"
        fit_allowed = experiment_type == "LineScan"
        if scan_vectors:
            ax = np.asarray(scan_vectors[0], dtype=float).ravel()
            # Look up each retained sample's own stage coordinate; a prefix of the scan
            # vector would shift values onto the wrong positions once samples were dropped.
            keep = sample_index < len(ax)
            x_ns = ax[sample_index[keep]]
            sample_index = sample_index[keep]
            y = y[keep]
            signal = signal[keep]
            reference = reference[keep]
            raw_x_use = None if raw_x_use is None else raw_x_use[keep]
            y_sem_use = None if y_sem_use is None else y_sem_use[keep]
            contrast_iters_use = None if contrast_iters_use is None else contrast_iters_use[keep]
            signal_iters_use = None if signal_iters_use is None else signal_iters_use[keep]
            reference_iters_use = None if reference_iters_use is None else reference_iters_use[keep]
            valid_iters_use = None if valid_iters_use is None else valid_iters_use[keep]

    if scan_dim == "scan2d" and experiment_type == "LineScan":
        experiment_type = "Scan2D"

    metadata_out = dict(metadata or {})
    if experiment_type == "TimeTrace":
        fit_allowed = len(x_ns) > 3
    elif experiment_type == "CustomSequence":
        fit_allowed = False  # no model follows from the sequence; one can still be chosen
    metadata_out.setdefault("x_min_ns", float(np.min(x_ns)))
    metadata_out.setdefault("x_max_ns", float(np.max(x_ns)))
    try:
        _annotate_axis_units(metadata_out, tuple(scan_axes), x_label)
    except Exception:
        pass
    return ExperimentTrace(
        source_path=str(mat_path.resolve()),
        file_name=mat_path.name,
        experiment_type=experiment_type,
        scan_axes=scan_axes,
        scan_dim=scan_dim,
        fit_allowed=fit_allowed,
        x_ns=x_ns,
        signal=signal,
        reference=reference,
        y=y,
        y_label=y_label,
        x_label=x_label,
        mode=mode,
        raw_x=raw_x_use,
        raw_x_label=raw_x_label,
        metadata=metadata_out,
        x2d=x2d,
        y2d=y2d,
        z2d=z2d,
        y_sem=y_sem_use,
        iteration_contrast=contrast_iters_use,
        iteration_signal=signal_iters_use,
        iteration_reference=reference_iters_use,
        iteration_valid=valid_iters_use,
        signal2d=signal2d,
        reference2d=reference2d,
        sample_index=sample_index,
    )


def resolve_axis_unit(identifier: str = "", parameter: str = "", legacy_type: str = "") -> tuple[str | None, str | None]:
    """Return (label, unit) for a scan axis. MATLAB files store no unit field; units are implied by the instrument
    (PI stage config conversionFactor mm->um, SRS RF in GHz, PulseBlaster durations in ns, time in s). Unknown -> (None, None)."""
    ident = (identifier or "").strip().lower()
    par = (parameter or "").strip().lower()
    leg = (legacy_type or "").strip().lower()
    text = f"{ident} {par} {leg}"
    for axis in ("x", "y", "z"):
        if f"stage {axis}" in leg or (("pi stage" in ident or "stage" in ident) and re.search(rf"(^|[^a-z]){axis}($|[^a-z])", par)) \
                or f"stage {axis}" in par:
            return f"Stage {axis.upper()}", "µm"
    if "srs" in ident or "rf" in ident.split() or "frequency" in par or "rf frequency" in leg:
        if "frequency" in par or "frequency" in leg or "frequency" in ident:
            return "RF frequency", "GHz"
    if "pulse blaster" in ident or "pulseblaster" in ident or "duration" in par or "pulse duration" in leg:
        if "duration" in par or "duration" in leg or not par:
            return "Pulse duration", "ns"
    if "time" in text.split() or par == "time" or ident == "time" or leg == "time":
        return "Elapsed time", "s"
    return None, None


def _unit_from_label(label: str) -> str | None:
    m = re.search(r"[\[(]\s*([^\])]+?)\s*[\])]\s*$", label or "")
    return m.group(1) if m else None


def _annotate_axis_units(metadata_out: dict, scan_axes: tuple[str, ...], x_label: str) -> None:
    idents = [s.strip() for s in str(metadata_out.get("scan_identifier", "")).split(" | ")] if metadata_out.get("scan_identifier") else []
    pars = [s.strip() for s in str(metadata_out.get("scan_parameter", "")).split(" | ")] if metadata_out.get("scan_parameter") else []
    units: dict[str, str] = {}
    for i, name in enumerate(scan_axes):
        ident = idents[i] if i < len(idents) else (idents[0] if len(idents) == 1 else "")
        par = pars[i] if i < len(pars) else (pars[0] if len(pars) == 1 else "")
        _, unit = resolve_axis_unit(ident, par, name)
        unit = unit or _unit_from_label(name)
        if unit:
            units[name] = unit
    x_unit = _unit_from_label(x_label)
    if x_unit is None and scan_axes:
        x_unit = units.get(scan_axes[0])
    if x_unit is None and "elapsed time" in (x_label or "").lower():
        x_unit = "s"
    if x_unit:
        metadata_out.setdefault("x_unit", x_unit)
    if units:
        metadata_out.setdefault("axis_units", units)


def _label_from_parameter(parameter: str) -> str:
    p = parameter.strip().lower()
    if "duration" in p:
        return "Pulse duration [ns]"
    if "frequency" in p:
        return "RF frequency [GHz]"
    if "stage x" in p:
        return "Stage X"
    if "stage y" in p:
        return "Stage Y"
    if "stage z" in p:
        return "Stage Z"
    if not p:
        return "Scan parameter"
    return p.replace("_", " ").title()


def _candidate_axis_from_bounds(start: float, end: float, step: float, nsteps: int) -> np.ndarray:
    return start + step * np.arange(nsteps, dtype=float)


def _collect_axis_candidates(bounds_obj, step_obj, nsteps: int) -> list[tuple[float, float, float, np.ndarray]]:
    candidates: list[tuple[float, float, float, np.ndarray]] = []
    seen: set[tuple[float, float, float]] = set()
    step_arr = np.asarray(step_obj, dtype=float).ravel()

    def add_candidate(start: float, end: float, step: float):
        if not np.isfinite(step) or step <= 0:
            return
        implied = int(round((end - start) / step)) + 1
        if implied != nsteps:
            return
        key = (round(start, 9), round(end, 9), round(step, 9))
        if key in seen:
            return
        seen.add(key)
        candidates.append((start, end, step, _candidate_axis_from_bounds(start, end, step, nsteps)))

    try:
        numeric_bounds = np.asarray(bounds_obj, dtype=float).ravel()
    except Exception:
        numeric_bounds = np.asarray([], dtype=float)
    if numeric_bounds.size == 2 and step_arr.size >= 1:
        add_candidate(float(numeric_bounds[0]), float(numeric_bounds[1]), float(step_arr[0]))

    bounds_arr = np.asarray(bounds_obj, dtype=object).ravel()
    for idx, bound in enumerate(bounds_arr):
        pair = np.asarray(bound, dtype=float).ravel()
        if pair.size < 2:
            continue
        if step_arr.size == 0:
            step = np.nan
        elif idx < len(step_arr):
            step = float(step_arr[idx])
        else:
            step = float(step_arr[0])
        add_candidate(float(pair[0]), float(pair[1]), step)

    return candidates


def _extract_new_format_axes(scan_info) -> tuple[np.ndarray, np.ndarray | None, list[dict[str, float]]]:
    nsteps = int(np.asarray(getattr(scan_info, "nSteps", 0), dtype=float).ravel()[0])
    if nsteps < 2:
        raise ValueError("scanInfo.nSteps must be at least 2")
    candidates = _collect_axis_candidates(getattr(scan_info, "bounds", []), getattr(scan_info, "stepSize", []), nsteps)

    if not candidates:
        raise ValueError("Could not derive a valid scan axis from scanInfo.bounds/stepSize")

    candidates.sort(key=lambda item: (item[2], abs(item[1] - item[0])))
    primary = candidates[0][3]
    alternate = candidates[1][3] if len(candidates) > 1 else None
    meta = [{"start": c[0], "end": c[1], "step": c[2]} for c in candidates]
    return primary, alternate, meta


def _parse_sequence_metadata(file_name: str, notes: str) -> dict[str, object]:
    combined = " ".join(part for part in [Path(file_name).stem, notes] if part)
    metadata: dict[str, object] = {}

    seq_match = re.search(r"(?<![A-Za-z0-9])((?:XY\d+|CPMG|DD)(?:-\d+)?)(?![A-Za-z0-9])", combined, flags=re.IGNORECASE)
    if seq_match:
        sequence_name = seq_match.group(1).upper()
        metadata["sequence_name"] = sequence_name
        count_match = re.search(r"-(\d+)$", sequence_name)
        if count_match:
            metadata["dd_pulse_count"] = int(count_match.group(1))

    pi_match = re.search(r"(?:π|pi)\s*:\s*([0-9.]+)\s*ns", combined, flags=re.IGNORECASE)
    if pi_match:
        metadata["pi_pulse_ns"] = float(pi_match.group(1))

    rf_match = re.search(r"rf\s*:\s*([0-9.]+)\s*ghz", combined, flags=re.IGNORECASE)
    if rf_match:
        metadata["rf_frequency_ghz"] = float(rf_match.group(1))

    return metadata


def _text_sequence_metadata(combined: str) -> dict[str, object]:
    """Pulse settings written out in the notes or in a file name."""
    metadata = _parse_sequence_metadata("", combined)

    seq_match = re.search(r"(?<![A-Za-z0-9])((?:XY\d+|CPMG|DD)(?:[-_]\d+)?)(?![A-Za-z0-9])", combined, flags=re.IGNORECASE)
    if seq_match:
        sequence_name = seq_match.group(1).replace("_", "-").upper()
        metadata["sequence_name"] = sequence_name
        count_match = re.search(r"-(\d+)$", sequence_name)
        if count_match:
            metadata["dd_pulse_count"] = int(count_match.group(1))

    pi_match = re.search(r"(?:π|Ï€|pi)\s*[:=]\s*([0-9.]+)\s*ns", combined, flags=re.IGNORECASE)
    if pi_match:
        metadata["pi_pulse_ns"] = float(pi_match.group(1))

    tau_match = re.search(r"(?:τ|tau)\s*=?\s*([0-9.]+)\s*ns", combined, flags=re.IGNORECASE)
    if tau_match:
        metadata["tau_ns"] = float(tau_match.group(1))

    rf2_matches = re.findall(r"rf2\s*[:=]\s*([0-9.]+)\s*(ghz|mhz|ns)?", combined, flags=re.IGNORECASE)
    if rf2_matches:
        rf2_value, rf2_unit = rf2_matches[-1]
        rf2_unit_l = rf2_unit.lower()
        if rf2_unit_l == "ns":
            metadata["rf2_duration_ns"] = float(rf2_value)
        else:
            value = float(rf2_value)
            metadata["rf2_frequency_ghz"] = value / 1000.0 if rf2_unit_l == "mhz" else value

    rf_match = re.search(r"(?<!rf2\s)rf\s*[:=]\s*([0-9.]+)\s*(ghz|mhz)?", combined, flags=re.IGNORECASE)
    if rf_match:
        value = float(rf_match.group(1))
        metadata["rf_frequency_ghz"] = value / 1000.0 if (rf_match.group(2) or "").lower() == "mhz" else value
    return metadata


def _parse_extended_sequence_metadata(file_name: str, notes: str, params: object | None = None) -> dict[str, object]:
    """The recorded parameter counts first (the notes hold a rounded copy), then the notes, then the file name."""
    metadata = {**_text_sequence_metadata(Path(file_name).stem), **_text_sequence_metadata(notes or "")}

    if params is not None:
        recorded: set[str] = set()
        for attr_name, key in (
            ("piTime", "pi_pulse_ns"),
            ("tauTime", "tau_ns"),
            ("RF1ResonanceFrequency", "rf_frequency_ghz"),
            ("RFResonanceFrequency", "rf_frequency_ghz"),
            ("RFFrequency", "rf_frequency_ghz"),
            ("RF2Frequency", "rf2_frequency_ghz"),
            ("RF2Duration", "rf2_duration_ns"),
            ("nXY", "dd_pulse_count"),
        ):
            value = _safe_float_attr(params, attr_name)
            if value is None or key in recorded or (key in metadata and (key == "dd_pulse_count" or value <= 0)):
                continue
            recorded.add(key)
            metadata[key] = int(round(value)) if key == "dd_pulse_count" else value

    if params is not None:
        # An explicit pulse count is more reliable than a filename suffix.
        # In XY8-m, m is a cycle count, so the refocusing count is 8*m.
        count = _safe_float_attr(params, "nPiPulses")
        nxy = _safe_float_attr(params, "nXY")
        sets = _safe_float_attr(params, "setsXYN")
        if count is None and nxy is not None and sets is not None:
            count = nxy * sets
        if count is not None and np.isfinite(count) and count > 0 and float(count).is_integer():
            metadata["dd_pulse_count"] = int(count)
    return metadata


def _safe_float_attr(obj, name: str) -> float | None:
    if not hasattr(obj, name):
        return None
    arr = np.asarray(getattr(obj, name), dtype=float).ravel()
    if arr.size == 0 or not np.isfinite(arr[0]):
        return None
    return float(arr[0])


def _safe_int_attr(obj, name: str) -> int | None:
    value = _safe_float_attr(obj, name)
    if value is None:
        return None
    return int(round(value))


def _safe_text_attr(obj, name: str) -> str:
    if obj is None or not hasattr(obj, name):
        return ""
    return _clean_text(getattr(obj, name))


def _reduce_new_format_values(data, nsteps: int) -> tuple[np.ndarray, np.ndarray, dict[str, object]]:
    values = np.asarray(getattr(data, "values", None), dtype=object)
    if values.ndim not in (1, 2):
        raise ValueError("data.values must be a 1D or 2D object array")
    if values.shape[0] < nsteps:
        raise ValueError("data.values has fewer rows than scanInfo.nSteps")
    ref, sig = _cell_pairs(values)
    keep = _acquired_cell_mask(values, getattr(data, "iteration", []), ref)[:nsteps]
    ref, sig = ref[:nsteps], sig[:nsteps]
    iter_capacity = int(values.shape[1]) if values.ndim == 2 else 1
    if values.ndim == 1:
        reference, signal = np.where(keep, ref, np.nan), np.where(keep, sig, np.nan)
    else:
        count = keep.sum(axis=1)
        with np.errstate(invalid="ignore", divide="ignore"):
            reference = np.where(count > 0, np.where(keep, ref, 0.0).sum(axis=1) / count, np.nan)
            signal = np.where(count > 0, np.where(keep, sig, 0.0).sum(axis=1) / count, np.nan)
    points_with_data = int(np.count_nonzero(np.isfinite(reference)))

    meta = {
        "reduction": "mean_valid_iterations",
        "points_with_data": int(points_with_data),
        "iterations_per_point": int(iter_capacity),
    }
    return signal, reference, meta


_PAIR_CACHE: dict[int, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}


def _cell_pairs(values: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Reference and signal of every raw cell as float matrices (NaN where a cell has no finite pair).

    Each cell of Data.values holds [reference, signal]. They are read once per parsed file and shared by every
    observable and detector built from it (the loaders only read the parsed file).
    """
    hit = _PAIR_CACHE.get(id(values))
    if hit is not None and hit[0] is values:
        return hit[1], hit[2]
    flat = values.ravel()
    ref = np.full(flat.size, np.nan)
    sig = np.full(flat.size, np.nan)
    for k, cell in enumerate(flat):
        if isinstance(cell, np.ndarray) and cell.dtype.kind in "fiu" and cell.size >= 2:
            pair = cell.ravel()
        else:
            try:
                pair = np.asarray(cell, dtype=float).ravel()
            except (TypeError, ValueError):
                continue
            if pair.size < 2:
                continue
        ref[k], sig[k] = pair[0], pair[1]
    finite = np.isfinite(ref) & np.isfinite(sig)
    ref, sig = np.where(finite, ref, np.nan).reshape(values.shape), np.where(finite, sig, np.nan).reshape(values.shape)
    _PAIR_CACHE[id(values)] = (values, ref, sig)
    while len(_PAIR_CACHE) > 8:
        _PAIR_CACHE.pop(next(iter(_PAIR_CACHE)))
    return ref, sig


def _acquired_cell_mask(values: np.ndarray, iterations: object, reference: np.ndarray | None = None) -> np.ndarray:
    """Finite raw pairs within the recorded acquisition progress.

    ``Data.failedPoints`` is the number of retries *before a successful*
    collection, not a validity flag. An exhausted retry stores no point.
    Respect explicit zero/nonfinite progress and unacquired trailing cells;
    old files without recognizable progress still use finite raw pairs.
    """
    if values.ndim < 1:
        return np.zeros(values.shape, dtype=bool)
    acquired = np.isfinite(_cell_pairs(values)[0] if reference is None else reference)
    progress = np.asarray(iterations, dtype=float)
    positive = np.isfinite(progress) & (progress > 0)
    if progress.shape == values.shape:
        return acquired & positive
    # With repeated acquisitions the last dimension is the iteration; one
    # count is stored for each spatial/parameter point, even on a 2D map.
    if values.ndim > 1 and progress.shape == values.shape[:-1]:
        return acquired & positive[..., None] & (np.arange(values.shape[-1]) < progress[..., None])
    if progress.size == values.shape[0] and values.ndim <= 2:
        rows = progress.ravel()
        valid = np.isfinite(rows) & (rows > 0)
        if values.ndim == 2:
            return acquired & valid[:, None] & (np.arange(values.shape[1]) < rows[:, None])
        return acquired & valid
    if progress.size == 1:
        return acquired & bool(positive.flat[0])
    return acquired


def _retry_summary(data: object, acquired: np.ndarray) -> dict[str, int]:
    """Count successful retried cells/attempts separately from data validity."""
    failed = np.asarray(getattr(data, "failedPoints", []), dtype=float)
    if failed.shape != acquired.shape:
        return {}
    retries = failed[acquired & np.isfinite(failed) & (failed > 0)]
    return {"retried_raw_points": int(retries.size), "successful_retry_count": int(retries.sum())}


def _extract_complete_iteration_contrast_stats(
    data,
    nsteps: int,
) -> tuple[np.ndarray | None, np.ndarray | None, np.ndarray | None, np.ndarray | None, np.ndarray | None, np.ndarray | None, dict[str, object]]:
    values = np.asarray(getattr(data, "values", None), dtype=object)
    if values.ndim != 2 or values.shape[0] < nsteps:
        return None, None, None, None, None, None, {"complete_iterations": 0}
    all_ref, all_sig = _cell_pairs(values)
    valid = _acquired_cell_mask(values, getattr(data, "iteration", []), all_ref)[:nsteps]
    reference = np.where(valid, all_ref[:nsteps], np.nan)
    signal = np.where(valid, all_sig[:nsteps], np.nan)
    with np.errstate(divide="ignore", invalid="ignore"):
        contrast = np.where(valid & (reference != 0), (reference - signal) / reference, np.nan)

    good_cols = [j for j in range(contrast.shape[1]) if np.all(np.isfinite(contrast[:, j]))]
    if not good_cols:
        meta = {
            "complete_iterations": 0,
            "valid_iteration_points": int(np.sum(valid)),
            "iteration_capacity": int(values.shape[1]),
        }
        return None, None, contrast, signal, reference, valid, meta

    contrast = contrast[:, good_cols]
    signal = signal[:, good_cols]
    reference = reference[:, good_cols]
    valid = valid[:, good_cols]
    mean = np.mean(contrast, axis=1)
    if contrast.shape[1] > 1:
        sem = np.std(contrast, axis=1, ddof=1) / np.sqrt(contrast.shape[1])
        positive = sem[np.isfinite(sem) & (sem > 0)]
        fill = float(np.median(positive)) if positive.size else 1.0
        sem = np.where(np.isfinite(sem) & (sem > 0), sem, fill)
    else:
        sem = np.full(contrast.shape[0], 1.0, dtype=float)

    meta = {
        "complete_iterations": int(contrast.shape[1]),
        "complete_iteration_indices": [j + 1 for j in good_cols],
        "valid_iteration_points": int(np.sum(valid)),
        "iteration_capacity": int(values.shape[1]),
        "contrast_reduction": "mean_complete_iterations",
    }
    return mean, sem, contrast, signal, reference, valid, meta


def _complete_iteration_payload(
    n_points: int,
    contrast_mean: np.ndarray | None,
    contrast_iters: np.ndarray | None,
    signal_iters: np.ndarray | None,
    reference_iters: np.ndarray | None,
    valid_iters: np.ndarray | None,
) -> tuple[np.ndarray | None, np.ndarray | None, np.ndarray | None, np.ndarray | None]:
    if contrast_mean is None or len(contrast_mean) != n_points:
        return None, None, None, None
    matrices = (contrast_iters, signal_iters, reference_iters, valid_iters)
    if any(matrix is None for matrix in matrices):
        return None, None, None, None
    normalized = tuple(np.asarray(matrix) for matrix in matrices)
    if any(matrix.ndim != 2 or matrix.shape[0] != n_points or matrix.shape[1] == 0 for matrix in normalized):
        return None, None, None, None
    return contrast_iters, signal_iters, reference_iters, valid_iters


def _as_snapshot_scan_list(scan_info) -> list:
    if isinstance(scan_info, np.ndarray):
        return [item for item in scan_info.ravel() if hasattr(item, "nSteps")]
    return [scan_info] if hasattr(scan_info, "nSteps") else []


def _snapshot_axis_descriptors(scan_info) -> tuple[tuple[str, ...], list[np.ndarray], list[dict[str, float]], str, str, str]:
    scan_list = _as_snapshot_scan_list(scan_info)
    scan_axes: list[str] = []
    scan_vectors: list[np.ndarray] = []
    axis_meta: list[dict[str, float]] = []
    parameters: list[str] = []
    identifiers: list[str] = []
    notes: list[str] = []

    for one_scan in scan_list:
        parameter = _safe_text_attr(one_scan, "parameter")
        identifier = _safe_text_attr(one_scan, "identifier")
        note = _safe_text_attr(one_scan, "notes")
        if parameter:
            parameters.append(parameter)
        if identifier:
            identifiers.append(identifier)
        if note:
            notes.append(note)
        try:
            axis, _, meta = _extract_new_format_axes(one_scan)
            scan_vectors.append(axis)
            scan_axes.append(_label_from_parameter(parameter))
            axis_meta.extend(meta)
        except Exception:
            continue

    return (
        tuple(scan_axes),
        scan_vectors,
        axis_meta,
        " | ".join(parameters),
        " | ".join(identifiers),
        " | ".join(notes),
    )


def _physical_dd_axis_if_needed(
    exp_type: str,
    axis: np.ndarray,
    x_label: str,
    metadata: dict[str, object],
) -> tuple[np.ndarray, str]:
    if exp_type != "DynamicDecoupling":
        return axis, x_label
    dd_pulse_count = metadata.get("dd_pulse_count")
    label = x_label.lower()
    if "total evolution" in label or "pulse width" in label:
        return axis, x_label
    if "pulse-center spacing" in label or "cpmg tau" in label:
        if dd_pulse_count is None:
            return axis, x_label
        metadata["dd_axis_transform"] = "dd_pulse_count * programmed pulse-center spacing"
        return float(dd_pulse_count) * np.asarray(axis, dtype=float), "Total evolution time (ns)"
    reduced_tau_half = metadata.get("reduced_tau_by_two_time_ns")
    if dd_pulse_count is None or reduced_tau_half is None:
        return axis, x_label
    raw_axis = np.asarray(axis, dtype=float)
    tau_full_actual = 2.0 * (raw_axis + float(reduced_tau_half))
    physical_axis = float(dd_pulse_count) * tau_full_actual
    metadata.setdefault("raw_x_label", x_label)
    metadata.setdefault("physical_x_label", "Total evolution time (ns)")
    metadata.setdefault("dd_axis_transform", "dd_pulse_count * 2 * (raw_x + reduced_tau_by_two_time_ns)")
    return physical_axis, "Total evolution time (ns)"


def _snapshot_series(metric_obj, expect_dim: int) -> tuple[np.ndarray, np.ndarray, np.ndarray | None, str, str, str]:
    x = np.asarray(getattr(metric_obj, "x", []), dtype=float).ravel()
    y = np.asarray(getattr(metric_obj, "y", []), dtype=float).ravel()
    z = None
    if expect_dim == 2 and hasattr(metric_obj, "z"):
        z = np.asarray(getattr(metric_obj, "z"), dtype=float)
    return (
        x,
        y,
        z,
        _safe_text_attr(metric_obj, "xLabel"),
        _safe_text_attr(metric_obj, "yLabel"),
        _safe_text_attr(metric_obj, "zLabel") or _safe_text_attr(metric_obj, "yLabel"),
    )


def _stage_position(meta: Any) -> dict[str, float]:
    """Commanded stage position when the run started (else when it was saved), as stage_x_um/_y_um/_z_um.

    readStagePosition.m has written it since 2026-10-08; anything but a successful read is left out.
    """
    for name in ("stagePositionAtStart", "stagePositionAtSave"):
        pos = getattr(meta, name, None)
        if _safe_text_attr(pos, "status") != "read":
            continue
        try:
            axes = [str(a).strip().lower() for a in np.atleast_1d(pos.axes)]
            values = np.atleast_1d(np.asarray(pos.micrometers, float)).ravel()
        except (AttributeError, TypeError, ValueError):
            continue
        found = {f"stage_{a}_um": float(v) for a, v in zip(axes, values) if a in ("x", "y", "z") and np.isfinite(v)}
        if found:
            return found
    return {}


def _stage_readback(meta: Any) -> dict[str, float]:
    """Encoder reading minus commanded position in x and y (um), at the start of the run and how much it changed by the end.

    On 135 map pairs of December 2026 the image moved by -1.10 +/- 0.06 times the change of this difference in x, so
    it is where the stage really stood and not only the reading. y varied too little to test. Commanded coordinates
    stay the frame of every map and marker.
    """
    off = []
    for name in ("stagePositionAtStart", "stagePositionAtSave"):
        pos = getattr(meta, name, None)
        try:
            axes = [str(a).strip().lower() for a in np.atleast_1d(pos.axes)]
            read, commanded = (np.ravel(np.asarray(v, float)) for v in (pos.measuredMicrometers, pos.micrometers))
            off.append({a: float(m - c) for a, m, c in zip(axes, read, commanded, strict=True) if a in ("x", "y") and np.isfinite(m - c)})
        except (AttributeError, TypeError, ValueError):
            off.append({})
    out = {f"stage_readback_{a}_um": round(v, 4) for a, v in off[0].items()}
    out.update({f"stage_slip_{a}_um": round(off[1][a] - v, 4) for a, v in off[0].items() if a in off[1]})
    return out


def _extract_snapshot_metadata(raw: dict[str, Any]) -> dict[str, object]:
    metadata: dict[str, object] = {"schema": "snapshot_run"}
    progress = raw.get("progress")
    meta = raw.get("metadata")
    params = raw.get("params")

    if meta is not None:
        save_type = _safe_text_attr(meta, "saveType")
        run_status = _safe_text_attr(meta, "runStatus")
        scan_notes = _safe_text_attr(meta, "scanNotes")
        base_save_path = _safe_text_attr(meta, "baseSavePath")
        avg_png = _safe_text_attr(meta, "averageContrastPNG")
        detector2_avg_png = _safe_text_attr(meta, "detector2AverageContrastPNG")
        if save_type:
            metadata["save_type"] = save_type
        if run_status:
            metadata["run_status"] = run_status
        if scan_notes:
            metadata["scan_notes"] = scan_notes
        if base_save_path:
            metadata["base_save_path"] = base_save_path
        if avg_png:
            metadata["average_contrast_png"] = avg_png
        if detector2_avg_png:
            metadata["detector2_average_contrast_png"] = detector2_avg_png
        metadata.update(_stage_position(meta))
        metadata.update(_stage_readback(meta))
        for attr_name, key in (("runStartTime", "run_started_at"), ("savedAt", "saved_at")):
            when = getattr(meta, attr_name, None)
            if isinstance(when, datetime):
                metadata[key] = when.isoformat()  # the acquisition PC's clock
        error_info = getattr(meta, "errorInfo", None)
        error_identifier = _safe_text_attr(error_info, "identifier")
        error_message = _safe_text_attr(error_info, "message")
        if error_identifier:
            metadata["acquisition_error_identifier"] = error_identifier
        if error_message:
            metadata["acquisition_error_message"] = error_message
        if run_status and (reason := stop_reason(_safe_text_attr(meta, "consoleLog"), run_status, error_message)):
            metadata["run_stopped"] = reason

    if progress is not None:
        progress_status = _safe_text_attr(progress, "status")
        if progress_status:
            metadata["progress_status"] = progress_status
        for attr_name, key in (
            ("completedIterations", "completed_iterations"),
            ("currentIteration", "current_iteration"),
            ("targetIterations", "target_iterations"),
            ("checkpointCount", "checkpoint_count"),
            ("odometer", "odometer"),
        ):
            value = _safe_int_attr(progress, attr_name)
            if value is not None:
                metadata[key] = value
        partial = _safe_int_attr(progress, "hasPartialIteration")
        if partial is not None:
            metadata["has_partial_iteration"] = bool(partial)

    if params is not None:
        detector_mode = _safe_text_attr(params, "detectorMode")
        per_second = _safe_int_attr(params, "perSecond")
        if per_second is not None:
            metadata["per_second"] = bool(per_second)
            metadata["value_unit"] = "counts/s" if per_second else "counts"
        if detector_mode:
            metadata["detector_mode"] = detector_mode.lower()
        for attr_name, key in (
            ("xOffset", "x_offset_ns"),
            ("dataOnBuffer", "data_on_buffer_ns"),
            ("extraBuffer", "extra_buffer_ns"),
            ("RFRampTime", "rf_ramp_time_ns"),
            ("collectionDuration", "collection_duration_ns"),
            ("collectionBufferDuration", "collection_buffer_ns"),
            ("repolarizationDuration", "repolarization_ns"),
            ("intermissionBufferDuration", "intermission_buffer_ns"),
            ("RFAmplitude", "rf_amplitude_dbm"),
            ("laser488Power_mW", "laser488_power_mW"),
        ):
            value = _safe_float_attr(params, attr_name)
            if value is not None:
                metadata[key] = value
        fly = _safe_text_attr(raw.get("Data"), "scanMethod") == "fly"
        per_point = (_safe_float_attr(params, "flyDwell") if fly else None) or _safe_float_attr(params, "sequenceTimePerDataPoint")
        if per_point:
            metadata["seconds_per_point"] = per_point
        try:
            iq = np.asarray(getattr(params, "IQBuffers", []), dtype=float).ravel()
        except (TypeError, ValueError):
            iq = np.array([])
        if iq.size and np.isfinite(iq).all():
            metadata["iq_buffers_ns"] = float(iq.sum())  # before and after a microwave pulse, added together
        for attr_name in (
            "rabiDeadTimeNs",
            "deadTimeNs",
            "pulseDeadTimeNs",
            "rabiDeadTime",
            "deadTime",
            "pulseDeadTime",
        ):
            value = _safe_float_attr(params, attr_name)
            if value is not None:
                metadata["rabi_dead_time_ns"] = value
                metadata["rabi_dead_time_source"] = f"params.{attr_name}"
                break

    data = raw.get("Data")
    data_detector_mode = _safe_text_attr(data, "detectorMode")
    if data_detector_mode:
        metadata["detector_mode"] = data_detector_mode.lower()
    try:
        samples = np.asarray(getattr(data, "nPoints", []), dtype=float).ravel()
    except (TypeError, ValueError):
        samples = np.array([])
    samples = samples[np.isfinite(samples) & (samples > 0)]  # older files zero-pad this array
    if samples.size:
        metadata["counter_samples_per_point"] = float(np.median(samples))  # reference and signal gates together
    metadata.update(exposure_summary(data))

    return metadata


def _load_param_grid_stage_scan(
    mat_path: Path,
    raw: dict[str, Any],
    mode: DataMode,
    detector_id: str = "detector1",
) -> ExperimentTrace:
    mode = _canonical_mode(mode)
    data = raw["Data"]
    params = raw.get("params")
    values_attr = "detector2Values" if detector_id == "detector2" else "values"
    values = np.asarray(getattr(data, values_attr, None), dtype=object)
    if values.ndim != 2:
        raise ValueError(f"Parameter-grid fallback expects Data.{values_attr} to be a 2D object array.")
    ny, nx = values.shape

    scan_axes_raw = np.asarray(getattr(params, "scanAxes", ["x", "y"]), dtype=object).ravel().tolist() if params is not None else ["x", "y"]
    axis_names = tuple(f"Stage {str(v).strip().upper()}" for v in scan_axes_raw[:2]) if len(scan_axes_raw) >= 2 else ("Stage X", "Stage Y")
    raw_bounds = np.asarray(getattr(params, "scanBounds", []), dtype=object).ravel()
    if raw_bounds.size >= 2:
        start_pair = np.asarray(raw_bounds[0], dtype=float).ravel()
        end_pair = np.asarray(raw_bounds[1], dtype=float).ravel()
    else:
        start_pair = np.asarray([], dtype=float)
        end_pair = np.asarray([], dtype=float)
    if start_pair.size >= 2 and end_pair.size >= 2:
        x_axis = np.linspace(float(start_pair[0]), float(end_pair[0]), nx)
        y_axis = np.linspace(float(start_pair[1]), float(end_pair[1]), ny)
    else:
        x_axis = np.arange(nx, dtype=float)
        y_axis = np.arange(ny, dtype=float)

    reference, signal = _cell_pairs(values)
    acquired = _acquired_cell_mask(values, getattr(data, "iteration", []), reference)
    reference, signal = np.where(acquired, reference, np.nan), np.where(acquired, signal, np.nan)

    signal_flat = signal.reshape(-1)
    reference_flat = reference.reshape(-1)
    y_flat, y_label = _compose_observable(signal_flat, reference_flat, mode)
    metadata = {
        **_extract_snapshot_metadata(raw),
        "schema": "param_grid_stage_scan",
        "scan_notes": _safe_text_attr(params, "scanNotes"),
        "scan_axes": list(axis_names),
        "rf_frequency_ghz": _safe_float_attr(params, "RFFrequency"),
        "detector_id": detector_id,
        "acquired_raw_points": int(acquired.sum()),
        **_retry_summary(data, acquired),
    }
    return _finalize_trace(
        mat_path=mat_path,
        experiment_type="LineScan",
        scan_axes=axis_names,
        scan_vectors=[x_axis, y_axis],
        x_ns=x_axis,
        signal=signal_flat,
        reference=reference_flat,
        y=y_flat,
        y_label=y_label,
        x_label=axis_names[0],
        mode=mode,
        metadata=metadata,
    )


def _snapshot_detector_data(data: object, detector_id: str) -> SimpleNamespace:
    values_attr = "detector2Values" if detector_id == "detector2" else "values"
    if data is None or not hasattr(data, values_attr):
        raise MatDataError(
            f"Saved data does not contain {DETECTOR_LABELS.get(detector_id, detector_id)} values.",
            detector_id=detector_id,
        )
    return SimpleNamespace(
        values=getattr(data, values_attr),
        iteration=getattr(data, "iteration", []),
        failedPoints=getattr(data, "failedPoints", []),
    )


def _snapshot_acquired_cell_count(data: object) -> int:
    """Count finite raw cells that acquisition progress marks as acquired."""
    values = np.asarray(getattr(data, "values", None), dtype=object)
    return int(_acquired_cell_mask(values, getattr(data, "iteration", [])).sum())


def _is_time_trace_snapshot(raw: dict[str, Any]) -> bool:
    data, meta, params, scan = (raw.get(key) for key in ("Data", "metadata", "params", "scanInfo"))
    scan_mode = _safe_text_attr(params, "scanMode").lower()
    scans = _as_snapshot_scan_list(scan)
    axes = tuple(_safe_text_attr(entry, "parameter").lower() for entry in scans)
    elapsed_axis = any("elapsed time" in axis for axis in axes)
    # A reused MATLAB experiment can retain Data.timeTrace after switching back
    # to a stage/parameter scan. The current scan declaration is authoritative.
    if not elapsed_axis and (scan_mode == "parameter" or len(scans) > 1 or _stage_axis_count(axes)):
        return False
    return bool(
        hasattr(data, "timeTrace") or hasattr(meta, "timeTrace")
        or scan_mode == "time" or elapsed_axis
    )


def _time_trace_numeric(obj: object, field: str) -> np.ndarray:
    try:
        return np.asarray(getattr(obj, field, []), dtype=float).ravel()
    except (TypeError, ValueError):
        return np.array([], dtype=float)


def _time_trace_saved_value(value: object) -> object:
    """Keep portable metadata: datetimes as ISO text, MATLAB objects that cannot be decoded as a note."""
    if isinstance(value, datetime):
        return value.isoformat()
    if hasattr(value, "_fieldnames"):
        return {key: _time_trace_saved_value(getattr(value, key)) for key in value._fieldnames}
    if isinstance(value, np.ndarray):
        if value.dtype.names:
            return {"storage": "MATLAB object; retained in the source MAT file"}
        return [_time_trace_saved_value(item) for item in value.ravel()]
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def _load_time_trace_snapshot(
    mat_path: Path, raw: dict[str, Any], mode: DataMode, detector_id: str,
) -> ExperimentTrace:
    stored_data = raw["Data"]
    params, scan, meta = (raw.get(key) for key in ("params", "scanInfo", "metadata"))
    timing = getattr(stored_data, "timeTrace", None)
    saved_timing = getattr(meta, "timeTrace", None)
    source = _safe_text_attr(timing, "sourceExperiment") or _safe_text_attr(saved_timing, "sourceExperiment")
    reference_only = bool(_safe_int_attr(params, "referenceOnly")) or source.lower() == "fluorescencetrace"
    requested_mode = mode
    if reference_only:
        mode = "reference"

    # Cadence, bounds and stepSize describe scheduling. They cannot recover the
    # measured midpoint axis, particularly after retries or stage optimization.
    x = _time_trace_numeric(timing, "elapsedSeconds")
    axis_source = "Data.timeTrace.elapsedSeconds"
    if not x.size:
        x = _time_trace_numeric(scan, "points")
        axis_source = "scanInfo.points"
    root_analysis = raw.get("analysis")
    analysis = getattr(root_analysis, "detector2", None) if detector_id == "detector2" else root_analysis
    if not x.size:
        metric = getattr(analysis, "averageReference", None)
        if "elapsed" in _safe_text_attr(metric, "xLabel").lower():
            x = _time_trace_numeric(metric, "x")
            axis_source = "analysis.averageReference.x"
    if not x.size:
        raise MatDataError("Time trace has no measured elapsed timestamps or completed samples.", detector_id=detector_id)
    if not np.all(np.isfinite(x)) or (x.size > 1 and np.any(np.diff(x) <= 0)):
        raise MatDataError("Time-trace midpoint timestamps must be finite and strictly increasing.", detector_id=detector_id)

    data = _snapshot_detector_data(stored_data, detector_id)
    values = np.asarray(data.values)
    n = len(x)
    if n == 1:
        cells = [values]
    elif values.dtype != object and values.ndim == 2 and values.shape[1] == 2:
        cells = list(values)
    else:
        cells = list(values.ravel())
    if len(cells) < n:
        raise MatDataError("Time trace has fewer raw measurements than midpoint timestamps.", detector_id=detector_id)
    reference, signal = np.full(n, np.nan), np.full(n, np.nan)
    iterations = _time_trace_numeric(stored_data, "iteration")
    for index, cell in enumerate(cells[:n]):
        if iterations.size and (index >= iterations.size or not np.isfinite(iterations[index]) or iterations[index] <= 0):
            continue
        try:
            pair = np.asarray(cell, dtype=float).ravel()
        except (TypeError, ValueError):
            continue
        if pair.size:
            reference[index] = pair[0]
        if not reference_only and pair.size > 1:
            signal[index] = pair[1]
    per_second = bool(_safe_int_attr(params, "perSecond"))
    units = "counts/s" if per_second else "counts"
    if reference_only:
        y, y_label = reference.copy(), f"Fluorescence [{units}]"
    else:
        y, y_label = _compose_observable(signal, reference, mode)
        if mode != "contrast":
            y_label = f"{mode.title()} [{units}]"
    keep = np.isfinite(y)
    indices = np.flatnonzero(keep)
    metadata = _extract_snapshot_metadata(raw)
    metadata.update({
        "is_time_trace": True, "reference_only": reference_only,
        "available_observables": ["reference"] if reference_only else ["contrast", "signal", "reference", "difference"],
        "x_unit": "s", "value_unit": units, "per_second": per_second,
        "time_axis_source": axis_source, "time_origin": "first measurement midpoint",
        "source_experiment": source or infer_experiment_type(mat_path.name, notes=_safe_text_attr(scan, "notes")),
        "time_trace_point_count": n, "source_point_indices": indices.tolist(),
        "acquired_raw_points": len(indices), "complete_iterations": 0,
        "analysis_source": "raw_time_trace_measurements",
    })
    sequence_time = _safe_float_attr(params, "sequenceTimePerDataPoint")
    if sequence_time is not None:
        metadata["sequence_time_per_data_point_s"] = sequence_time
    green = _safe_int_attr(params, "AOMOn")
    if green is not None:
        metadata["laser_532_on"] = bool(green)
    if requested_mode != mode:
        metadata["observable_fallback"] = f"{requested_mode} unavailable for reference-only fluorescence; using reference"
    time_metadata: dict[str, object] = {}
    for obj in (saved_timing, timing):
        for name in ("schemaVersion", "sourceExperiment", "sourceScan", "fixedValue", "timing", "durationSeconds", "cadenceSeconds", "checkpointSeconds", "events", "laser488"):
            if hasattr(obj, name):
                time_metadata[name] = _time_trace_saved_value(getattr(obj, name))
    if isinstance(time_metadata.get("events"), dict):
        time_metadata["events"] = [time_metadata["events"]]
    for name, parameter_name in (("timing", "timeTraceTiming"), ("durationSeconds", "timeTraceDurationSeconds"), ("cadenceSeconds", "timeTraceCadenceSeconds"), ("fixedValue", "timeTraceFixedValue")):
        if name not in time_metadata and hasattr(params, parameter_name):
            time_metadata[name] = _time_trace_saved_value(getattr(params, parameter_name))
    for field in ("scheduledSeconds", "latenessSeconds", "laser488Lit"):
        array = _time_trace_numeric(timing, field)
        if array.size >= n:
            time_metadata[field] = array[:n][keep].tolist()
    for field in ("failedPoints", "nPoints"):
        array = _time_trace_numeric(stored_data, field)
        if array.size >= n:
            time_metadata[field] = array[:n][keep].tolist()
    time_metadata["elapsedSeconds"] = x[keep].tolist()
    time_metadata["scheduledSecondsOrigin"] = "trace start (elapsedSeconds is relative to the first measurement midpoint)"
    metadata["time_trace"] = time_metadata
    cadence = np.diff(x[keep])
    metadata["time_sampling_irregular"] = bool(cadence.size and not np.allclose(cadence, np.median(cadence), rtol=1e-4, atol=1e-9))
    return _finalize_trace(
        mat_path=mat_path, experiment_type="TimeTrace", scan_axes=("Elapsed time (s)",),
        scan_vectors=[x[keep]], x_ns=x[keep], signal=signal[keep], reference=reference[keep],
        y=y[keep], y_label=y_label, x_label="Elapsed time (s)", mode=mode,
        raw_x=x[keep], raw_x_label="Elapsed time (s)", metadata=metadata,
    )


def _load_snapshot_run(
    mat_path: Path,
    raw: dict[str, Any],
    mode: DataMode,
    detector_id: str = "detector1",
) -> ExperimentTrace:
    mode = _canonical_mode(mode)
    stored_data = raw["Data"]
    data = _snapshot_detector_data(stored_data, detector_id)
    scan_info = raw["scanInfo"]
    root_analysis = raw.get("analysis")
    analysis = (
        getattr(root_analysis, "detector2", None)
        if detector_id == "detector2" and root_analysis is not None
        else root_analysis
    )
    params = raw.get("params")

    if _is_time_trace_snapshot(raw):
        return _load_time_trace_snapshot(mat_path, raw, mode, detector_id)

    scan_axes, scan_vectors, axis_meta, parameter, identifier, notes = _snapshot_axis_descriptors(scan_info)
    metadata = _extract_snapshot_metadata(raw)
    metadata["detector_id"] = detector_id
    metadata["detector_label"] = DETECTOR_LABELS.get(detector_id, detector_id)
    if parameter:
        metadata["scan_parameter"] = parameter
    if identifier:
        metadata["scan_identifier"] = identifier
    if notes:
        metadata["notes"] = notes
    if axis_meta:
        metadata["axis_candidates"] = axis_meta
    rf_frequency = _safe_float_attr(scan_info, "RFFrequency")
    if rf_frequency is not None:
        metadata["rf_frequency_ghz"] = rf_frequency
    rf1_frequency = _safe_float_attr(scan_info, "RF1Frequency")
    if rf1_frequency is not None:
        metadata.setdefault("rf_frequency_ghz", rf1_frequency)
    rf2_frequency = _safe_float_attr(scan_info, "RF2Frequency")
    if rf2_frequency is not None:
        metadata["rf2_frequency_ghz"] = rf2_frequency
    reduced_tau = _safe_float_attr(scan_info, "reducedTauTime")
    reduced_tau_half = _safe_float_attr(scan_info, "reducedTauByTwoTime")
    if reduced_tau is not None:
        metadata["reduced_tau_time_ns"] = reduced_tau
    if reduced_tau_half is not None:
        metadata["reduced_tau_by_two_time_ns"] = reduced_tau_half
    metadata.update(_parse_extended_sequence_metadata(mat_path.name, notes or str(metadata.get("scan_notes", "")), params))

    analysis_dim = _safe_int_attr(analysis, "dimension") if analysis is not None else None
    if analysis_dim is not None:
        metadata["analysis_dimension"] = analysis_dim
    values = np.asarray(getattr(data, "values", None), dtype=object)
    acquired = _acquired_cell_mask(values, getattr(data, "iteration", []))
    acquired_raw_points = int(acquired.sum())
    metadata["acquired_raw_points"] = acquired_raw_points
    metadata.update(_retry_summary(data, acquired))
    if analysis_dim == 2 and acquired_raw_points == 0:
        run_status = str(metadata.get("run_status") or metadata.get("progress_status") or "")
        error_identifier = str(metadata.get("acquisition_error_identifier") or "")
        error_message = str(metadata.get("acquisition_error_message") or "")
        raise MatDataError(
            "No 2D cells were acquired before this scan ended, so there is no map to show.",
            detector_id=detector_id,
            run_status=run_status,
            error_identifier=error_identifier,
            error_message=error_message,
        )
    (
        contrast_mean,
        contrast_sem,
        contrast_iters,
        signal_iters,
        reference_iters,
        valid_iters,
        contrast_meta,
    ) = _extract_complete_iteration_contrast_stats(data, len(scan_vectors[0]) if scan_vectors else 0)
    metadata.update(contrast_meta)

    played = describe_sequence(read_sequence(raw))
    if played["rf_ns"]:
        metadata["played_rf_pulses_ns"] = played["rf_ns"]
        metadata["played_rf_pulse_count"] = len(played["rf_ns"])
        if len({round(v, 3) for v in played["rf_ns"]}) == 1 and played["type"] != "Rabi":
            metadata["played_rf_pulse_ns"] = played["rf_ns"][0]  # one length for all of them, and not the swept one
        if played["refocusing"] and played["type"] == "DynamicDecoupling":
            metadata.setdefault("dd_pulse_count", played["refocusing"])
    if played["swept_label"]:
        metadata["swept_pulse"] = played["swept_label"]
    exp_type = infer_experiment_type(
        mat_path.name,
        scan_types=scan_axes,
        notes=str(metadata.get("scan_notes", notes)),
        parameter=parameter,
        identifier=identifier,
        played=played,
    )

    if analysis is not None and analysis_dim in (1, 2):
        contrast_obj = getattr(analysis, "averageContrast", None)
        signal_obj = getattr(analysis, "averageSignal", None)
        reference_obj = getattr(analysis, "averageReference", None)
        if contrast_obj is not None and signal_obj is not None and reference_obj is not None:
            signal_x, signal_y, signal_z, signal_x_label, _, _ = _snapshot_series(signal_obj, analysis_dim)
            _ref_x, ref_y, ref_z, _, _, _ = _snapshot_series(reference_obj, analysis_dim)
            if mode == "contrast":
                mode_obj = contrast_obj
            elif mode == "reference":
                mode_obj = reference_obj
            else:
                mode_obj = signal_obj
            x_axis, y_axis, selected_z, x_label, axis_y_label, value_label = _snapshot_series(mode_obj, analysis_dim)
            if mode == "difference":
                if analysis_dim == 2 and signal_z is not None and ref_z is not None:
                    selected_z = ref_z - signal_z
                else:
                    selected_z = None
                y_axis = ref_y - signal_y
                series_label = "Difference [reference - signal]"
            elif mode == "reference":
                series_label = value_label or "Reference [counts]"
            elif mode == "signal":
                series_label = value_label or "Signal [counts]"
            else:
                series_label = value_label or "Contrast"

            if analysis_dim == 2 and selected_z is not None and signal_z is not None and ref_z is not None:
                # Stored averages of incomplete checkpoints may include padded
                # cells. Only apply the raw mask when the grids align exactly.
                grid_acquired = acquired.any(axis=-1) if acquired.ndim == 3 else acquired
                if grid_acquired.shape == selected_z.shape == signal_z.shape == ref_z.shape:
                    selected_z = np.where(grid_acquired, selected_z, np.nan)
                    signal_z = np.where(grid_acquired, signal_z, np.nan)
                    ref_z = np.where(grid_acquired, ref_z, np.nan)
                metadata["analysis_source"] = "average_exports"
                return _finalize_trace(
                    mat_path=mat_path,
                    experiment_type=exp_type,
                    scan_axes=(x_label or (scan_axes[0] if len(scan_axes) > 0 else "X"), axis_y_label or (scan_axes[1] if len(scan_axes) > 1 else "Y")),
                    scan_vectors=[x_axis, y_axis],
                    x_ns=x_axis,
                    signal=signal_z.reshape(-1),
                    reference=ref_z.reshape(-1),
                    y=selected_z.reshape(-1),
                    y_label=series_label,
                    x_label=x_label or "Scan X",
                    mode=mode,
                    metadata=metadata,
                )
            if analysis_dim == 1 and len(x_axis) and len(signal_y) and len(ref_y):
                metadata["analysis_source"] = "average_exports"
                x_label_use = x_label or signal_x_label or (scan_axes[0] if scan_axes else "Scan parameter")
                raw_x_axis = x_axis.copy()
                raw_x_label_use = x_label_use
                x_axis, x_label_use = _physical_dd_axis_if_needed(exp_type, x_axis, x_label_use, metadata)
                y_series = y_axis if mode != "difference" else (ref_y - signal_y)
                # Reflection, interface and stage scans can store one count per cell. They have no
                # [reference, signal] pairs, so the mask says nothing about their stored averages.
                has_pairs = bool(np.isfinite(_cell_pairs(values)[0]).any())
                row_acquired = acquired.any(axis=1) if acquired.ndim == 2 else acquired
                if has_pairs and row_acquired.shape == signal_y.shape == ref_y.shape == y_series.shape:
                    signal_y = np.where(row_acquired, signal_y, np.nan)
                    ref_y = np.where(row_acquired, ref_y, np.nan)
                    y_series = np.where(row_acquired, y_series, np.nan)
                y_sem_use = None
                contrast_iters_use, signal_iters_use, reference_iters_use, valid_iters_use = _complete_iteration_payload(
                    len(x_axis),
                    contrast_mean,
                    contrast_iters,
                    signal_iters,
                    reference_iters,
                    valid_iters,
                )
                if mode == "contrast" and contrast_mean is not None and len(contrast_mean) == len(x_axis):
                    y_series = contrast_mean
                    y_sem_use = contrast_sem
                return _finalize_trace(
                    mat_path=mat_path,
                    experiment_type=exp_type,
                    scan_axes=(x_label_use,),
                    scan_vectors=[x_axis],
                    x_ns=x_axis,
                    signal=signal_y,
                    reference=ref_y,
                    y=y_series,
                    y_label=series_label,
                    x_label=x_label_use,
                    mode=mode,
                    raw_x=raw_x_axis,
                    raw_x_label=raw_x_label_use,
                    metadata=metadata,
                    y_sem=y_sem_use,
                    iteration_contrast=contrast_iters_use,
                    iteration_signal=signal_iters_use,
                    iteration_reference=reference_iters_use,
                    iteration_valid=valid_iters_use,
                )

    if not scan_vectors:
        raise ValueError("Snapshot MAT file did not contain usable analysis exports or scan axes.")

    nsteps = int(np.prod([len(v) for v in scan_vectors], dtype=int)) if len(scan_vectors) > 1 else len(scan_vectors[0])
    values = np.asarray(getattr(data, "values", None), dtype=object)
    if len(scan_vectors) >= 2 and values.ndim == 2:
        return _load_param_grid_stage_scan(mat_path, raw, mode, detector_id=detector_id)
    signal, reference, reduction_meta = _reduce_new_format_values(data, nsteps)
    metadata.update(reduction_meta)
    y, y_label = _compose_observable(signal, reference, mode)
    y_sem_use = contrast_sem if mode == "contrast" and contrast_mean is not None and len(contrast_mean) == len(y) else None
    contrast_iters_use, signal_iters_use, reference_iters_use, valid_iters_use = _complete_iteration_payload(
        len(y),
        contrast_mean,
        contrast_iters,
        signal_iters,
        reference_iters,
        valid_iters,
    )
    if mode == "contrast" and contrast_mean is not None and len(contrast_mean) == len(y):
        y = contrast_mean
    raw_x = scan_vectors[0]
    x_ns = raw_x if len(scan_vectors) == 1 else np.arange(nsteps, dtype=float)
    x_label = scan_axes[0] if scan_axes else _label_from_parameter(parameter)
    raw_x_for_trace = raw_x if len(scan_vectors) == 1 else None
    raw_x_label_for_trace = x_label if len(scan_vectors) == 1 else None
    if len(scan_vectors) == 1:
        x_ns, x_label = _physical_dd_axis_if_needed(exp_type, x_ns, x_label, metadata)
    return _finalize_trace(
        mat_path=mat_path,
        experiment_type=exp_type,
        scan_axes=scan_axes if scan_axes else (x_label,),
        scan_vectors=scan_vectors,
        x_ns=x_ns,
        signal=signal,
        reference=reference,
        y=y,
        y_label=y_label,
        x_label=x_label,
        mode=mode,
        raw_x=raw_x_for_trace,
        raw_x_label=raw_x_label_for_trace,
        metadata=metadata,
        y_sem=y_sem_use,
        iteration_contrast=contrast_iters_use,
        iteration_signal=signal_iters_use,
        iteration_reference=reference_iters_use,
        iteration_valid=valid_iters_use,
    )


def _load_legacy_saved_data(mat_path: Path, raw: dict[str, Any], mode: DataMode) -> ExperimentTrace:
    mode = _canonical_mode(mode)
    sd = raw["savedData"]
    if not hasattr(sd, "loadedScan"):
        raise ValueError("savedData.loadedScan not found.")

    scans = _as_scan_list(sd.loadedScan)
    scan_axes_list: list[str] = []
    scan_vectors: list[np.ndarray] = []
    for s in scans:
        try:
            axis_name, axis_vec = _scan_axis_info(s)
            scan_axes_list.append(axis_name)
            scan_vectors.append(axis_vec)
        except Exception:
            continue
    scan_axes = tuple(scan_axes_list)

    start_ns, end_ns, nsteps = _pick_scan_axis(sd.loadedScan)
    if nsteps < 2:
        raise ValueError("Need at least 2 points to build x-axis.")
    x_ns = np.linspace(start_ns, end_ns, nsteps)

    signal, reference = _extract_vectors(sd)
    y, y_label = _compose_observable(signal, reference, mode)
    exp_type = infer_experiment_type(mat_path.name, scan_types=scan_axes)
    return _finalize_trace(
        mat_path=mat_path,
        experiment_type=exp_type,
        scan_axes=scan_axes,
        scan_vectors=scan_vectors,
        x_ns=x_ns,
        signal=signal,
        reference=reference,
        y=y,
        y_label=y_label,
        x_label=(scan_axes[0] if scan_axes else "Pulse duration (ns)"),
        mode=mode,
        metadata={"schema": "savedData"},
    )


def _load_new_data_scaninfo(mat_path: Path, raw: dict[str, Any], mode: DataMode) -> ExperimentTrace:
    mode = _canonical_mode(mode)
    data = raw["data"]
    scan_info = raw["scanInfo"]
    parameter = _clean_text(getattr(scan_info, "parameter", ""))
    identifier = _clean_text(getattr(scan_info, "identifier", ""))
    notes = _clean_text(getattr(scan_info, "notes", ""))
    raw_x, alternate_x, axis_meta = _extract_new_format_axes(scan_info)
    signal, reference, reduction_meta = _reduce_new_format_values(data, len(raw_x))
    (
        contrast_mean,
        contrast_sem,
        contrast_iters,
        signal_iters,
        reference_iters,
        valid_iters,
        contrast_meta,
    ) = _extract_complete_iteration_contrast_stats(data, len(raw_x))
    y, y_label = _compose_observable(signal, reference, mode)

    raw_x_label = _label_from_parameter(parameter)
    scan_axes = (raw_x_label,)
    scan_vectors = [raw_x]
    metadata: dict[str, object] = {
        "schema": "data_scanInfo",
        "scan_parameter": parameter,
        "scan_identifier": identifier,
        "notes": notes,
        "axis_candidates": axis_meta,
        **reduction_meta,
        **contrast_meta,
    }
    rf_frequency = _safe_float_attr(scan_info, "RFFrequency")
    if rf_frequency is not None:
        metadata["rf_frequency_ghz"] = rf_frequency
    reduced_tau = _safe_float_attr(scan_info, "reducedTauTime")
    reduced_tau_half = _safe_float_attr(scan_info, "reducedTauByTwoTime")
    if reduced_tau is not None:
        metadata["reduced_tau_time_ns"] = reduced_tau
    if reduced_tau_half is not None:
        metadata["reduced_tau_by_two_time_ns"] = reduced_tau_half
    metadata.update(_parse_extended_sequence_metadata(mat_path.name, notes, raw.get("params")))

    exp_type = infer_experiment_type(
        mat_path.name,
        scan_types=scan_axes,
        notes=notes,
        parameter=parameter,
        identifier=identifier,
    )
    x_ns = raw_x.copy()
    x_label = raw_x_label

    if exp_type == "DynamicDecoupling":
        dd_pulse_count = metadata.get("dd_pulse_count")
        if dd_pulse_count is None:
            raise ValueError("Dynamic-decoupling trace detected but DD pulse count could not be inferred.")
        if reduced_tau_half is None:
            raise ValueError("Dynamic-decoupling trace detected but reducedTauByTwoTime is missing.")
        tau_half_actual = raw_x + reduced_tau_half
        tau_full_actual = 2.0 * tau_half_actual
        x_ns = float(dd_pulse_count) * tau_full_actual
        x_label = "Total evolution time (ns)"
        metadata["raw_x_label"] = raw_x_label
        metadata["physical_x_label"] = x_label
        if alternate_x is not None and reduced_tau is not None:
            alt_full = alternate_x + reduced_tau
            if not np.allclose(alt_full, tau_full_actual, rtol=0.0, atol=1e-6):
                warnings = list(metadata.get("warnings", [])) if isinstance(metadata.get("warnings"), list) else []
                warnings.append("Alternate full-delay axis disagreed with reducedTauByTwoTime-derived axis; using reducedTauByTwoTime path.")
                metadata["warnings"] = warnings

    if exp_type == "LineScan":
        if _keyword_match(parameter, ("stage x", "stage y", "stage z")) or _keyword_match(identifier, ("stage",)):
            scan_vectors = [raw_x]
        else:
            metadata["warnings"] = list(metadata.get("warnings", [])) + ["Ambiguous new-format scan classified as LineScan and kept plot-only."]

    contrast_iters_use, signal_iters_use, reference_iters_use, valid_iters_use = _complete_iteration_payload(
        len(y),
        contrast_mean,
        contrast_iters,
        signal_iters,
        reference_iters,
        valid_iters,
    )
    return _finalize_trace(
        mat_path=mat_path,
        experiment_type=exp_type,
        scan_axes=scan_axes,
        scan_vectors=scan_vectors,
        x_ns=x_ns,
        signal=signal,
        reference=reference,
        y=(contrast_mean if mode == "contrast" and contrast_mean is not None and len(contrast_mean) == len(y) else y),
        y_label=y_label,
        x_label=x_label,
        mode=mode,
        raw_x=raw_x,
        raw_x_label=raw_x_label,
        metadata=metadata,
        y_sem=(contrast_sem if mode == "contrast" and contrast_mean is not None and len(contrast_mean) == len(y) else None),
        iteration_contrast=contrast_iters_use,
        iteration_signal=signal_iters_use,
        iteration_reference=reference_iters_use,
        iteration_valid=valid_iters_use,
    )


def _canonical_detector_id(detector_id: str | int) -> str:
    text = str(detector_id).strip().lower().replace("_", "").replace(" ", "")
    aliases = {
        "1": "detector1",
        "detector1": "detector1",
        "primary": "detector1",
        "2": "detector2",
        "detector2": "detector2",
        "secondary": "detector2",
    }
    if text not in aliases:
        raise ValueError(f"Unsupported detector id: {detector_id}")
    return aliases[text]


def _snapshot_detector_ids(raw: dict[str, Any]) -> tuple[str, ...]:
    data = raw.get("Data")
    params = raw.get("params")
    analysis = raw.get("analysis")
    detector_mode = _safe_text_attr(data, "detectorMode") or _safe_text_attr(params, "detectorMode")
    has_detector2 = bool(
        (data is not None and hasattr(data, "detector2Values"))
        or (analysis is not None and hasattr(analysis, "detector2"))
        or detector_mode.lower() == "dual"
    )
    return ("detector1", "detector2") if has_detector2 else ("detector1",)


def _attach_photon_counts(trace: ExperimentTrace, data: object) -> None:
    """The counts behind each point of a 1D trace, when they reproduce the values the trace shows."""
    if trace.scan_dim == "scan2d" or trace.sample_index is None or not hasattr(data, "acquisitionDiagnostics"):
        return
    second = trace.detector_id == "detector2"
    rows = trace.sample_index
    if trace.experiment_type == "TimeTrace":  # the time-trace loader already left out unmeasured points
        rows = np.asarray((trace.metadata or {}).get("source_point_indices", []), dtype=int)[rows]
    try:
        counts = read_counts(data, getattr(data, "detector2Values" if second else "values"), int(second))
    except (AttributeError, TypeError, ValueError):
        return
    if counts is None or not len(rows) or max(rows) >= len(counts["reference"]):
        return
    counts = take(counts, rows)
    seen = np.isfinite(counts["reference"])
    mean = np.divide(np.where(seen, counts["reference"], 0.0).sum(axis=1), seen.sum(axis=1), out=np.full(len(rows), np.nan), where=seen.any(axis=1))
    both = np.isfinite(mean) & np.isfinite(trace.reference)
    if both.any() and np.allclose(mean[both], trace.reference[both], rtol=1e-3):
        trace.photon_counts = counts


def _attach_fly_smoothing(trace: ExperimentTrace, data: object, params: object) -> None:
    """``fly_smoothing``: how much larger the variance of a measured pixel is than that of a map point made from it.

    A fly scan measures pixels wherever the stage is and stores the value interpolated between the two around each scan
    point. With weights 1 - w and w the stored value has only (1 - w)^2 + w^2 of the variance of one pixel, but its
    neighbour shares a pixel with it, so a fit does not gain that precision."""
    lines = np.atleast_1d(np.asarray(getattr(data, "flyLines", []), dtype=object)).ravel()
    if trace.scan_dim not in ("scan1d", "scan2d"):
        return
    names = [str(name).strip().lower() for name in np.atleast_1d(np.asarray(getattr(params, "scanAxes", []), dtype=object)).ravel()]
    shown = [str(name).strip().lower() for name in trace.scan_axes[:2]]
    grids = {names.index(name) + 1: grid for name, grid in zip(shown, (trace.x2d, trace.y2d) if trace.scan_dim == "scan2d" else (trace.x_ns,)) if name in names}
    kept = []
    for line in lines:
        grid = grids.get(_safe_int_attr(line, "flownScan"))
        pixels = np.asarray(getattr(line, "pixelPositions", []), dtype=float).ravel()
        pixels = np.unique(pixels[np.isfinite(pixels)])
        if grid is None or pixels.size < 2:
            continue
        points = np.unique(grid)
        points = points[(points >= pixels[0]) & (points <= pixels[-1])]
        after = np.clip(np.searchsorted(pixels, points), 1, pixels.size - 1)
        if not points.size:
            continue
        w = (points - pixels[after - 1]) / (pixels[after] - pixels[after - 1])
        kept.append((1 - w) ** 2 + w**2)
    if kept:
        trace.metadata["fly_smoothing"] = float(1.0 / np.mean(np.concatenate(kept)))


def _attach_detector_context(
    trace: ExperimentTrace,
    detector_id: str,
    available_detectors: tuple[str, ...],
) -> ExperimentTrace:
    trace.detector_id = detector_id
    trace.detector_label = DETECTOR_LABELS.get(detector_id, detector_id)
    trace.available_detectors = available_detectors
    metadata = dict(trace.metadata or {})
    metadata.update(
        {
            "detector_id": detector_id,
            "detector_label": trace.detector_label,
            "available_detectors": list(available_detectors),
            "detector_count": len(available_detectors),
            "detector_mode": "dual" if len(available_detectors) > 1 else "single",
        }
    )
    trace.metadata = metadata
    return trace


def _detector_failure(
    detector_id: str,
    exc: Exception,
    metadata: dict[str, object],
) -> DetectorLoadFailure:
    run_status = str(getattr(exc, "run_status", "") or metadata.get("run_status") or metadata.get("progress_status") or "")
    error_identifier = str(getattr(exc, "error_identifier", "") or metadata.get("acquisition_error_identifier") or "")
    error_message = str(getattr(exc, "error_message", "") or metadata.get("acquisition_error_message") or "")
    label = DETECTOR_LABELS.get(detector_id, detector_id)
    detail = str(exc).strip() or type(exc).__name__
    message = f"{label}: {detail}"
    if error_message:
        message += f" MATLAB stopped with this error: {error_message}" + (f" [{error_identifier}]" if error_identifier else "")
    elif why := metadata.get("run_stopped") or error_identifier or (run_status if run_status != "completed" else ""):
        message += f" Run status: {why}."
    return DetectorLoadFailure(
        detector_id=detector_id,
        detector_label=label,
        message=message,
        run_status=run_status,
        error_identifier=error_identifier,
        error_message=error_message,
    )


class _V73Opaque:
    """A MATLAB class object in a v7.3 file that cannot be decoded (table...), like scipy's MatlabOpaque."""

    def __init__(self, matlab_class: str) -> None:
        self.matlab_class = matlab_class

    def __repr__(self) -> str:
        return f"<MATLAB {self.matlab_class or 'object'}>"


class _V73Struct:
    """Attribute view of a decoded v7.3 struct, matching scipy's mat_struct (``_fieldnames`` + attributes)."""

    def __init__(self, fields: dict) -> None:
        self._fieldnames = list(fields)
        for key, value in fields.items():
            setattr(self, key, value)


def _as_loadmat_value(value: Any) -> Any:
    """Convert AutoFind's plain v7.3 decoding to what loadmat(struct_as_record=False, squeeze_me=True) yields."""
    if isinstance(value, dict):
        if set(value) == {"opaque"}:
            return _V73Opaque(str(value["opaque"]))  # not decoded, as for v5 files
        return _V73Struct({k: _as_loadmat_value(v) for k, v in value.items()})
    if isinstance(value, list):
        out = np.empty(len(value), dtype=object)
        for i, item in enumerate(value):
            out[i] = _as_loadmat_value(item)
        return out
    if isinstance(value, np.ndarray) and value.dtype == object:
        out = np.empty(value.shape, dtype=object)
        for i in np.ndindex(value.shape):
            out[i] = _as_loadmat_value(value[i])
        return out
    return value


def load_mat_file(path: str | Path) -> dict[str, Any]:
    """Read a .mat file of either format into loadmat's struct-object form; v7.3 uses the HDF5 reader.

    MATLAB datetimes, durations and strings arrive as Python ones (see matlab_objects)."""
    from .autofind import is_v73, read_mat

    if is_v73(path):
        raw = {key: _as_loadmat_value(value) for key, value in read_mat(path).items()}
    else:
        raw = decode_loaded(loadmat(Path(path), struct_as_record=False, squeeze_me=True))
    # autoFindStageAcq saves a scan that could not save itself as "data": the same block a normal file calls "Data".
    if "Data" not in raw and hasattr(raw.get("data"), "detectorMode") and hasattr(raw["data"], "iteration"):
        raw["Data"] = raw.pop("data")
    return raw


def load_experiment_dataset(path: str | Path, mode: DataMode = "contrast", raw: dict[str, Any] | None = None) -> ExperimentDataset:
    """``raw`` may pass an already parsed file (load_mat_file) so other observables of one file skip re-reading it;
    the loaders only read it."""
    mat_path = Path(path)
    mode = _canonical_mode(mode)
    raw = load_mat_file(mat_path) if raw is None else raw
    metadata: dict[str, object] = {}
    available_detectors: tuple[str, ...] = ("detector1",)
    detector_mode = "single"
    loaders: dict[str, Any] = {}

    if "savedData" in raw:
        loaders["detector1"] = lambda: _load_legacy_saved_data(mat_path, raw, mode)
    elif "data" in raw and "scanInfo" in raw:
        loaders["detector1"] = lambda: _load_new_data_scaninfo(mat_path, raw, mode)
    elif "Data" in raw and "scanInfo" in raw:
        metadata = _extract_snapshot_metadata(raw)
        available_detectors = _snapshot_detector_ids(raw)
        detector_mode = "dual" if len(available_detectors) > 1 else "single"
        for detector_id in available_detectors:
            loaders[detector_id] = lambda detector_id=detector_id: _load_snapshot_run(
                mat_path,
                raw,
                mode,
                detector_id=detector_id,
            )
    else:
        raise NoMeasurement(raw)  # none of the three layouts the acquisition code has written: savedData, data or Data with scanInfo

    detectors: dict[str, ExperimentTrace] = {}
    detector_errors: dict[str, DetectorLoadFailure] = {}
    for detector_id in available_detectors:
        try:
            trace = _attach_detector_context(loaders[detector_id](), detector_id, available_detectors)
            if "Data" in raw:
                _attach_photon_counts(trace, raw["Data"])
                _attach_fly_smoothing(trace, raw["Data"], raw.get("params"))
                if trace.scan_dim == "time" and trace.experiment_type != "TimeTrace":
                    trace.metadata.update(run_timing(raw["Data"], recentring_on(raw)))
            detectors[detector_id] = trace
        except Exception as exc:
            detector_errors[detector_id] = _detector_failure(detector_id, exc, metadata)

    metadata = {
        **metadata,
        "detector_mode": detector_mode,
        "available_detectors": list(available_detectors),
        "detector_count": len(available_detectors),
    }
    return ExperimentDataset(
        source_path=str(mat_path.resolve()),
        file_name=mat_path.name,
        detector_mode=detector_mode,
        available_detectors=available_detectors,
        detectors=detectors,
        detector_errors=detector_errors,
        metadata=metadata,
    )


def load_saved_data_mat(
    path: str | Path,
    mode: DataMode = "contrast",
    detector_id: str | int = "detector1",
) -> ExperimentTrace:
    requested = _canonical_detector_id(detector_id)
    dataset = load_experiment_dataset(path, mode=mode)
    if requested not in dataset.available_detectors:
        raise MatDataError(
            f"{DETECTOR_LABELS.get(requested, requested)} is not available in {dataset.file_name}.",
            detector_id=requested,
        )
    if requested in dataset.detectors:
        return dataset.detectors[requested]
    failure = dataset.detector_errors.get(requested)
    if failure is None:
        raise MatDataError(
            f"{DETECTOR_LABELS.get(requested, requested)} could not be loaded from {dataset.file_name}.",
            detector_id=requested,
        )
    raise MatDataError(
        failure.message,
        detector_id=failure.detector_id,
        run_status=failure.run_status,
        error_identifier=failure.error_identifier,
        error_message=failure.error_message,
    )
