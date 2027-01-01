"""Analysis backend for SmartFitter.

Everything scientific is delegated to the validated ``nvfit`` package (loaders,
processing, fit workflows, NV metrics, spot detection, map overlays, batch).
This module only adapts those results into JSON payloads for the interface.
"""

from __future__ import annotations

import base64
import csv
import io
import json
import math
import hashlib
import uuid
from contextlib import contextmanager
from copy import deepcopy
from functools import partial, wraps
from inspect import signature
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, replace
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np

from . import reader
from nvfit.analysis_tools import AnalysisStep, process_series, selected_samples
from nvfit.app_state import CleanList, fit_result_to_dict, json_safe
from nvfit.fit_engine import FitResult
from nvfit.prepared_fit import PreparedFit, evaluate_result
from nvfit.analysis_identity import analysis_descriptor, result_envelope, source_path
from nvfit.units import compatibility, trace_units, unit_scale
from nvfit.photon_noise import excess_noise, fit_check, mean_columns, shot_sem
from nvfit.fit_workflows import FitWorkflowConfig, aligned_sem, fit_non_ramsey
from nvfit.io_mat import DETECTOR_LABELS, ExperimentDataset, ExperimentTrace, load_experiment_dataset, load_mat_file
from nvfit.iterations import (
    iteration_matrix,
    selected_trace,
    selection_indices,
    iteration_sources,
    matrix_stats,
    combine_datasets,
)
from nvfit.light_log import fitted_drop, light_log, lit_samples, off_level, segments, trace_ends as nv_trace_ends
from nvfit.map_comparison import axis_edges, axis_key, build_map_overlay, compatible_axes
from nvfit.models import MODEL_REGISTRY
from nvfit.preprocess import smooth_trace
from nvfit.profile_interval import lifetime_intervals
from nvfit.run_lists import NoMeasurement, runs_named_in
from nvfit.profiles import PROFILES, classify_status, flat_line_gain, nothing_found, reported_on_bound, undetermined
from nvfit.rabi_utils import rabi_envelope_bounds
from nvfit.ramsey import fit_ramsey_physics_first
from nvfit.scan_spots import SpotFit, detect_fluorescent_spots, match_offset, pixel_noise
from nvfit import planning, pro_batch

from .files import patiently, publish, write_file, write_own
from .params import param_meta
from .run_identity import acquisition_mark_key


def plain_endpoint(function):
    """Declare a command/query endpoint that does not create an analysis result."""
    function.__smartfitter_result_policy__ = "plain"
    return function


def owned_result(function):
    """Declare a calculation that constructs its own richer result envelope."""

    @wraps(function)
    def wrapped(*args, **kwargs):
        result = function(*args, **kwargs)
        if not isinstance(result, dict) or not result.get("analysis"):
            raise ValueError(f"{function.__name__} did not provide its analysis envelope.")
        return result

    wrapped.__smartfitter_result_policy__ = "owned"
    return wrapped


def analysis_result(function=None, *, aggregate=False, detector_argument="detector", reference_paths=()):
    """Capture provenance at the calculation boundary, also for direct callers.

    Each endpoint must declare this policy, owned_result, or plain_endpoint.
    Registration rejects undeclared endpoints so a new calculation cannot
    silently bypass result provenance.
    """
    if function is None:
        return partial(
            analysis_result, aggregate=aggregate, detector_argument=detector_argument, reference_paths=reference_paths
        )
    parameters = signature(function)

    @wraps(function)
    def wrapped(*args, **kwargs):
        bound = parameters.bind(*args, **kwargs)
        bound.apply_defaults()
        values = dict(bound.arguments)
        ws = values.pop("ws")
        kind = function.__name__
        if aggregate:
            paths = values.get("paths") or []
            revisions = {
                source_path(path): ws.source_revision(path) if hasattr(ws, "source_revision") else None
                for path in paths
            }
            descriptor = analysis_descriptor(
                "aggregate",
                values.get("detectors") or values.get("detector", "detector1"),
                values.get("mode", "contrast"),
                {"paths": [source_path(path) for path in paths], "opts": values.get("opts") or {}},
            )
            envelope = result_envelope(descriptor, revisions, clean(values), revisions, kind)
        elif values.get("path"):
            path = values["path"]
            mode = values.get("mode", "contrast")
            trace = ws.trace(path, values.get(detector_argument), mode)
            settings = {key: value for key, value in values.items() if key not in ("path", "detector", "mode", "proc")}
            envelope = analysis_for(
                ws, path, trace.detector_id, mode, values.get("proc") or {}, clean(settings), kind=kind
            )
            dependencies = dict(envelope["dependencies"])
            for key in reference_paths:
                if values.get(key):
                    dependencies[source_path(values[key])] = (
                        ws.source_revision(values[key]) if hasattr(ws, "source_revision") else None
                    )
            envelope = result_envelope(
                envelope["descriptor"], envelope["source_revision"], envelope["settings"], dependencies, kind
            )
        else:
            envelope = result_envelope(analysis_descriptor("manual", None, "manual"), None, clean(values), kind=kind)
        result = function(*args, **kwargs)
        if not isinstance(result, dict):
            raise ValueError(f"{kind} must return an analysis result object.")
        result.setdefault("analysis", envelope)
        return result

    wrapped.__smartfitter_result_policy__ = "analysis"
    return wrapped


def bind_endpoint(function, workspace=None):
    """Validate an endpoint's explicit result policy, then bind its workspace."""
    if getattr(function, "__smartfitter_result_policy__", None) not in {"plain", "owned", "analysis"}:
        raise ValueError(
            f"Endpoint {getattr(function, '__name__', function)!r} must declare analysis_result, owned_result, or plain_endpoint."
        )
    return partial(function, workspace) if workspace is not None else function


APP_VERSION = "3.0.1"


def _file_stamp(stat: os.stat_result) -> tuple[int, int, int]:
    """Cheap identity for cache keys: modification time, size and file id (inode / NTFS file index).

    Modification time alone misses a replacement copied in with its timestamp preserved; the size or file id
    then differs.  Content hashes (``source_revision``) are computed once per stamp, not on every access.
    """
    return (stat.st_mtime_ns, stat.st_size, getattr(stat, "st_ino", 0))
SETTINGS_DIR = (Path.home() / "Library" / "Application Support" / "SmartFitter" if sys.platform == "darwin"
                else Path(os.environ.get("APPDATA", str(Path.home()))) / "SmartFitter")
SETTINGS_PATH = SETTINGS_DIR / "settings.json"
PEEK_CACHE_NAME = "peek_cache.json"
PEEK_CACHE_MAX = 20000
PEEK_VERSION = 15  # raise it when a file's description changes, so stored ones are read again
MODES = ("contrast", "signal", "reference", "difference")
FWHM_PER_SIGMA = 2.0 * math.sqrt(2.0 * math.log(2.0))


def clean(value: Any) -> Any:
    """JSON-safe conversion that maps NaN/inf to None (JSON has no NaN).

    One pass over the tree. Arrays become CleanList via arr() (vectorized), and CleanList is returned as is,
    so large maps are not walked value by value in Python.
    """
    if isinstance(value, CleanList):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {str(k): clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    if isinstance(value, np.ndarray):
        return arr(value) if value.dtype.kind in "fiub" else clean(value.tolist())
    if isinstance(value, np.generic):
        return clean(value.item())
    if value is None or isinstance(value, (str, int, bool)):
        return value
    return clean(json_safe(value))


def arr(values: Any) -> list | None:
    """Numeric array as nested JSON lists with NaN/inf as None, built with NumPy rather than per value."""
    if values is None:
        return None
    a = np.asarray(values, dtype=float)
    out = a.tolist()
    bad = ~np.isfinite(a)
    if bad.any():
        if a.ndim == 0:
            return None
        for index in np.argwhere(bad):
            row = out
            for i in index[:-1]:
                row = row[i]
            row[index[-1]] = None
    return CleanList(out) if a.ndim else (out if math.isfinite(out) else None)


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

DEFAULT_SETTINGS: dict[str, Any] = {
    "recent_folders": [],
    "recent_files": [],
    "watch_folders": [],
    "last_dir": "",
    "plot_style": {},  # user default presentation (Plot editor "Save as my default")
    "fit_presets": {},
    "swap_2d_axes": True,  # matches the original app's default
    "pixel_geometry": "physical",
    "colormap": "viridis",
    "detector_labels": {"detector1": "Detector 1", "detector2": "Detector 2"},
}


def load_settings(before_saving: bool = False) -> dict[str, Any]:
    data = dict(DEFAULT_SETTINGS)
    try:
        data.update(json.loads(patiently(lambda: SETTINGS_PATH.read_text(encoding="utf-8"))))
    except OSError as exc:
        if before_saving and not isinstance(exc, FileNotFoundError):
            raise  # saving now would put the defaults over settings that are only held for a moment
    except (ValueError, TypeError):  # damaged: start fresh, but keep what was there
        try:
            os.replace(SETTINGS_PATH, SETTINGS_PATH.with_name("settings.damaged.json"))
        except OSError:
            pass
    return data


_SETTINGS_LOCK = threading.RLock()


def save_settings(patch: dict[str, Any]) -> dict[str, Any]:
    with _SETTINGS_LOCK:
        data = load_settings(before_saving=True)
        data.update(patch or {})
        write_own(SETTINGS_PATH, json.dumps(clean(data), indent=2))
        return data


PRACTICE = "Practice runs (simulated)"  # folder of the tour's practice runs, inside SETTINGS_DIR


def remember(kind: str, path: str, limit: int = 15) -> None:
    if PRACTICE in Path(path).parts:
        return  # practice runs never stand among your own files and folders
    with _SETTINGS_LOCK:
        settings = load_settings()
        items = [p for p in settings.get(kind, []) if os.path.normcase(p) != os.path.normcase(path)]
        save_settings({kind: [path, *items][:limit]})


# ---------------------------------------------------------------------------
# Loading / classification
# ---------------------------------------------------------------------------

TYPE_TAGS = {
    "Rabi": "RABI",
    "Ramsey": "RAMSEY",
    "SpinEcho": "ECHO",
    "DynamicDecoupling": "DD",
    "T1": "T1",
    "ODMR": "ODMR",
    "DEERFrequency": "DEER",
    "DEERDuration": "DEER",
    "DEERDecay": "DEER",
    "DEERPosition": "DEER",
    "LineScan": "Z",
    "Scan2D": "XY",
    "TimeTrace": "TT",
    "CustomSequence": "SEQ",
}


def type_tag(tr: ExperimentTrace) -> str:
    """Short label of a scan; stage scans are named after the axes they moved (XY, XZ, Z, ...)."""
    axes = sorted(str(a).strip().upper().removeprefix("STAGE ") for a in tr.scan_axes or ())
    if tr.experiment_type in ("Scan2D", "LineScan") and axes and set(axes) <= {"X", "Y", "Z"}:
        return "".join(axes)
    return TYPE_TAGS.get(tr.experiment_type, tr.experiment_type[:4].upper())


def stage_position(meta: dict) -> dict | None:
    """Stage coordinates (µm) recorded when the run started, e.g. {"x": .., "y": .., "z": ..}; None in older files."""
    found = {a: meta.get(f"stage_{a}_um") for a in "xyz"}
    return {a: float(v) for a, v in found.items() if v is not None} or None


def stage_readback(meta: dict) -> dict | None:
    """Encoder reading minus commanded position (µm) in x and y at the run start; None in older files."""
    found = {a: meta.get(f"stage_readback_{a}_um") for a in "xy"}
    return {a: float(v) for a, v in found.items() if v is not None} or None


def map_extent(tr: ExperimentTrace) -> list | None:
    """First and last coordinate of a 2D map along each of its axes, in the order of ``scan_axes``."""
    if tr.scan_dim != "scan2d" or tr.x2d is None or tr.y2d is None:
        return None
    x, y = np.asarray(tr.x2d, float), np.asarray(tr.y2d, float)
    if not (np.isfinite(x).any() and np.isfinite(y).any()):
        return None
    return [[round(float(np.nanmin(v)), 4), round(float(np.nanmax(v)), 4)] for v in (x, y)]


def run_started(meta: dict, key: str = "run_started_at") -> float | None:
    """Epoch seconds of the run start recorded in the file (the acquisition PC's clock); None in older files."""
    when = meta.get(key)
    return datetime.fromisoformat(when).timestamp() if when else None


class Workspace:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._cache: dict[tuple[str, str], tuple[int, ExperimentDataset]] = {}
        self._raw: dict[str, tuple[tuple, dict]] = {}  # parsed .mat per file version (see _parsed)
        self._peek: dict[str, tuple[int, dict]] = {}
        self._disk: dict[str, dict] | None = None  # persistent peek cache, loaded lazily
        self._disk_dirty = False
        self._disk_saved = -1e9
        self._pool = ThreadPoolExecutor(max_workers=4)
        self._running = threading.Condition()
        self._calculations = 0
        self._readers = reader.Readers()
        self.jobs: dict[str, dict] = {}
        self.combined: dict[str, dict] = {}
        self._revisions: dict[str, tuple[tuple, dict]] = {}

    def source_revision(self, path: str) -> dict:
        if path.startswith("combined:"):
            recipe = self.combined[path]
            return {"recipe": recipe, "sources": {r["path"]: self.source_revision(r["path"]) for r in recipe["runs"]}}
        p = Path(path)
        if not p.exists() and getattr(self.dataset, "__func__", None) is not Workspace.dataset:
            # Explicit in-memory dataset providers have no filesystem timestamp.
            dataset = self.dataset(path)
            digest = hashlib.sha256()
            size = 0
            for detector, tr in sorted(dataset.detectors.items()):
                digest.update(detector.encode())
                for name in ("x_ns", "y", "iteration_contrast", "iteration_signal", "iteration_reference", "z2d"):
                    value = getattr(tr, name, None)
                    if value is None:
                        continue
                    value = np.asarray(value, dtype=float)
                    digest.update(str(value.shape).encode())
                    digest.update(value.tobytes())
                    size += value.nbytes
            return {"sha256": digest.hexdigest(), "size": size, "virtual": True}
        stat = p.stat()
        stamp = _file_stamp(stat)
        key = source_path(str(p.resolve()))
        with self._lock:
            hit = self._revisions.get(key)
            if hit and hit[0] == stamp:
                return hit[1]
        digest = hashlib.sha256()
        with p.open("rb") as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        after = p.stat()
        if _file_stamp(after) != stamp:
            raise ValueError(f"Source changed while reading: {p.name}; retry after acquisition finishes saving.")
        revision = {"mtime_ns": str(stat.st_mtime_ns), "size": stat.st_size, "sha256": digest.hexdigest()}
        with self._lock:
            self._revisions[key] = (stamp, revision)
        return revision

    # -- datasets ---------------------------------------------------------
    def dataset(self, path: str, mode: str = "contrast") -> ExperimentDataset:
        if path.startswith("combined:"):
            recipe = self.combined.get(path)
            if recipe is None:
                raise ValueError("Combined dataset is not registered. Reopen its saved analysis session.")
            return combine_datasets(self.dataset, recipe, mode)
        p = str(Path(path))
        stamp = _file_stamp(Path(p).stat())
        key = (os.path.normcase(p), mode)
        with self._lock:
            hit = self._cache.get(key)
            if hit and hit[0] == stamp:
                return hit[1]
        ds = load_experiment_dataset(p, mode, raw=self._parsed(p, stamp))
        if _file_stamp(Path(p).stat()) != stamp:
            raise ValueError(f"Source changed while loading: {Path(p).name}; retry after saving.")
        with self._lock:
            self._cache[key] = (stamp, ds)
            if len(self._cache) > 64:
                self._cache.pop(next(iter(self._cache)))
        return ds

    def parsed(self, path: str) -> dict:
        """The raw variables of a file, from memory when it was just opened."""
        p = Path(path)
        return self._parsed(str(p), _file_stamp(p.stat()))

    def _parsed(self, p: str, stamp) -> dict:
        """Parsed .mat contents shared by all observables of one file version (Contrast, Signal, ... each
        used to re-read and re-parse the whole file). A few recent files only: parsed maps can be large."""
        key = os.path.normcase(p)
        with self._lock:
            hit = self._raw.get(key)
            if hit and hit[0] == stamp:
                self._raw[key] = self._raw.pop(key)  # most recently used last
                return hit[1]
        raw = load_mat_file(p)
        with self._lock:
            self._raw[key] = (stamp, raw)
            while len(self._raw) > 4:
                self._raw.pop(next(iter(self._raw)))
        return raw

    def trace(self, path: str, detector: str | None, mode: str) -> ExperimentTrace:
        ds = self.dataset(path, mode)
        if detector:
            # An explicit detector must never be answered with another channel's data.
            if detector in ds.detectors:
                return ds.detectors[detector]
            failure = ds.detector_errors.get(detector)
            label = DETECTOR_LABELS.get(detector, detector)
            raise ValueError(failure.message if failure else f"{label} is not available in {ds.file_name}.")
        det = next((d for d in (getattr(ds, "available_detectors", None) or list(ds.detectors)) if d in ds.detectors), None)
        if det is None:
            failure = next(iter(ds.detector_errors.values()), None)
            raise ValueError(failure.message if failure else "No detector data could be loaded.")
        return ds.detectors[det]

    def peek(self, path: str, *, helped: bool = False) -> dict:
        """Lightweight description used by the library list (cached by mtime)."""
        if path.startswith("combined:"):
            ds = self.dataset(path)
            return describe(ds, next(iter(ds.detectors.values())))
        p = Path(path)
        try:
            stamp = _file_stamp(p.stat())
        except OSError as exc:
            return {"path": str(p), "error": str(exc)}
        mtime, size, ino = stamp
        key = os.path.normcase(str(p))
        hit = self._peek.get(key)
        if hit and hit[0] == stamp:
            return hit[1]
        with self._lock:
            rec = self._disk_cache().get(key)
        if (rec and rec.get("mtime_ns") == mtime and rec.get("size") == size and rec.get("ino") == ino
                and isinstance(rec.get("info"), dict) and rec.get("v") == PEEK_VERSION):
            self._peek[key] = (stamp, rec["info"])
            return rec["info"]
        info = self._read_by_helper(p, stamp) if helped else None
        if info is None:
            info = self.read_info(p)
        self._peek[key] = (stamp, info)
        with self._lock:
            cache = self._disk_cache()
            cache.pop(key, None)
            cache[key] = {"v": PEEK_VERSION, "mtime_ns": mtime, "size": size, "ino": ino, "info": json.loads(json.dumps(clean(info)))}
            while len(cache) > PEEK_CACHE_MAX:
                cache.pop(next(iter(cache)))
            self._disk_dirty = True
        return info

    def _read_by_helper(self, p: Path, stamp) -> dict | None:
        answer = self._readers.read(str(p))
        if not answer or "info" not in answer or _file_stamp(p.stat()) != stamp:
            return None
        from . import ext_preview  # it imports this module

        ext_preview.keep(str(p), answer["picture"])
        return answer["info"]

    def read_info(self, p: Path) -> dict:
        """The description itself, read from the file."""
        stat = p.stat()
        info: dict[str, Any] = {"path": str(p), "name": p.name, "mtime": stat.st_mtime, "size": stat.st_size, "stage": None, "started": None}
        try:
            ds = self.dataset(str(p), "contrast")
            info.update({"started": run_started(ds.metadata), "mark_identity": acquisition_mark_key(ds.metadata), "stopped": ds.metadata.get("run_stopped") or "",
                         "stage": stage_position(ds.metadata), "light": light_given(ds.metadata)})
            if not ds.detectors:
                raise ValueError(next(iter(ds.detector_errors.values())).message)
            tr = next(iter(ds.detectors.values()))
            meta = tr.metadata or {}
            info.update(
                {
                    "type": tr.experiment_type,
                    "tag": type_tag(tr),
                    "stage": stage_position(meta),
                    "readback": stage_readback(meta),
                    "started": run_started(meta),
                    "mark_identity": acquisition_mark_key(meta) or info.get("mark_identity"),
                    "ended": run_started(meta, "saved_at"),
                    "stopped": meta.get("run_stopped") or "",
                    "level": contrast_level(tr),
                    "change": trace_changes(ds),
                    "light": light_given(meta, tr),
                    "settings": searched_settings(tr),
                    "sequence": str(meta.get("sequence_name") or ""),
                    "dim": tr.scan_dim,
                    "detectors": len(ds.available_detectors),
                    "x": [float(tr.x_ns[0]), float(tr.x_ns[-1])] if tr.scan_dim == "time" and len(tr.x_ns) else None,
                    "points": int(tr.z2d.size if tr.scan_dim == "scan2d" and tr.z2d is not None else len(tr.x_ns)),
                    "grid": list(tr.z2d.shape) if tr.z2d is not None and tr.scan_dim == "scan2d" else None,
                    "axes": list(tr.scan_axes),
                    "extent": map_extent(tr),
                    "run_status": str(meta.get("run_status") or meta.get("save_type") or ""),
                    "iterations": (
                        f"{meta.get('completed_iterations')}/{meta.get('target_iterations')}"
                        if meta.get("target_iterations")
                        else ""
                    ),
                    "reference_only": bool(meta.get("reference_only")),
                    "notes": str(meta.get("scan_notes") or meta.get("notes") or "")[:300],
                }
            )
        except Exception as exc:  # unreadable/unsupported file: keep it visible with the reason
            info.update({"type": "Unreadable", "tag": "?", "dim": "", "error": str(exc)[:300]})
            if isinstance(exc, NoMeasurement):  # a summary that names the runs of a sweep opens them instead
                info["lists"] = runs_named_in(p, exc.content)
        return info

    @contextmanager
    def calculating(self):
        """Marks a calculation someone is waiting for; the library scan makes way for it."""
        with self._running:
            self._calculations += 1
        try:
            yield
        finally:
            with self._running:
                self._calculations -= 1
                self._running.notify_all()

    def give_way(self) -> None:
        """For work nobody waits for: lets what was clicked go first.

        Reading files and fitting share one interpreter: together a fit takes 6-13 times longer. At most 1 s per
        file, so that a long batch slows the scan down but does not stop it."""
        with self._running:
            self._running.wait_for(lambda: not self._calculations, timeout=1.0)

    def _peek_after(self, path: str) -> dict:
        self.give_way()
        return self.peek(path, helped=True)

    def _known(self, path: str) -> bool:
        key = os.path.normcase(str(Path(path)))
        with self._lock:
            return key in self._peek or (self._disk_cache().get(key) or {}).get("v") == PEEK_VERSION

    def peek_many(self, paths: list[str], *, make_way: bool = False) -> list[dict]:
        """``make_way`` is for the library scan only: a calculation that peeks itself would wait for itself."""
        if make_way and sum(not self._known(p) for p in paths) >= reader.WORTH:
            self._readers.start()
        out = list(self._pool.map(self._peek_after if make_way else self.peek, paths))
        self._flush_peek_cache()
        return out

    def known_start(self, path: str, st: os.stat_result) -> float | None:
        """The recorded start time if this version of the file was read before; never opens the file."""
        key = os.path.normcase(str(Path(path)))
        hit = self._peek.get(key)
        if hit and hit[0][:2] == (st.st_mtime_ns, st.st_size):
            return hit[1].get("started")
        with self._lock:
            rec = self._disk_cache().get(key)
        # A folder listing carries no file id, so time and size decide here.
        if rec and (rec.get("mtime_ns"), rec.get("size")) == (st.st_mtime_ns, st.st_size) and isinstance(rec.get("info"), dict):
            return rec["info"].get("started")
        return None

    def _disk_cache(self) -> dict[str, dict]:
        if self._disk is None:  # caller holds self._lock
            try:
                data = json.loads((SETTINGS_DIR / PEEK_CACHE_NAME).read_text(encoding="utf-8"))
                self._disk = data if isinstance(data, dict) else {}
            except Exception:
                self._disk = {}
        return self._disk

    def _flush_peek_cache(self, min_interval: float = 2.0) -> None:
        with self._lock:
            if not self._disk_dirty or self._disk is None or time.monotonic() - self._disk_saved < min_interval:
                return
            try:
                write_file(SETTINGS_DIR / PEEK_CACHE_NAME, json.dumps(self._disk))
                self._disk_dirty = False
            except Exception:
                pass
            self._disk_saved = time.monotonic()


# Rehone/AutoFind run logs (RH_/AF_<date>_<time>_log.mat) hold run results, not scan data.
RUN_LOG_RE = re.compile(r"^(RH|AF)_\d{4}_\d{6}_log\.mat$", re.IGNORECASE)


def _windows_own(entry) -> bool:
    """Folders Windows keeps for itself (both hidden and system, such as NetHood or $Recycle.Bin); Explorer hides them too."""
    return getattr(entry.stat(follow_symlinks=False), "st_file_attributes", 0) & 6 == 6


def list_dir(path: str, started=None) -> dict:
    """Folder contents. ``started(path, stat)`` gives a file's recorded start time when it is already known (else None)."""
    known = (lambda entry, st: started(entry.path, st)) if started else (lambda entry, st: None)
    root = Path(path)
    if not root.is_dir():
        raise ValueError(f"Not a folder: {path}")
    folders, files = [], []
    try:
        entries = sorted(os.scandir(root), key=lambda e: e.name.lower())
    except PermissionError:
        raise ValueError(f"Windows does not allow this folder to be read: {path}") from None
    for entry in entries:
        try:
            if entry.is_dir() and not entry.name.startswith((".", "__")) and not _windows_own(entry):
                folders.append({"name": entry.name, "path": entry.path})
            elif entry.is_file() and entry.name.lower().endswith(".mat") and not RUN_LOG_RE.match(entry.name):
                st = entry.stat()
                files.append({"name": entry.name, "path": entry.path, "mtime": st.st_mtime, "size": st.st_size, "started": known(entry, st)})
        except OSError:
            continue
    parent = str(root.parent) if root.parent != root else None
    groups = [g for g in (_rehone_group(d["path"], d["name"], known) for d in folders if d["name"].lower().startswith("rehone")) if g]
    return {"path": str(root), "name": root.name or str(root), "parent": parent, "folders": folders, "files": files, "groups": groups}


def _rehone_group(path: str, name: str, known=lambda entry, st: None) -> dict | None:
    """A Rehone_* run folder (autoFindRehone.m): its scans in order plus the RH_*_log.mat result, if readable."""
    scans, log = [], None
    try:
        for entry in os.scandir(path):
            if not entry.is_file() or not entry.name.lower().endswith(".mat"):
                continue
            if entry.name.lower().endswith("_log.mat"):
                log = entry.path
                continue
            st = entry.stat()
            scans.append({"name": entry.name, "path": entry.path, "mtime": st.st_mtime, "size": st.st_size, "started": known(entry, st)})
    except OSError:
        return None
    if not scans:
        return None
    scans.sort(key=lambda f: f["name"].lower())
    result = None
    if log:
        try:
            from nvfit.autofind import read_mat

            d = read_mat(log, ["start", "final", "moved", "why"])
            # A run that found no particle saves final = NaN and moved = 0; report neither as a position.
            vec = lambda v: [float(x) for x in np.ravel(v)] if v is not None and np.size(v) == 3 and np.all(np.isfinite(np.ravel(v).astype(float))) else None
            final = vec(d.get("final"))
            result = {"start": vec(d.get("start")), "final": final, "moved": vec(d.get("moved")) if final else None, "why": str(d.get("why") or "")}
        except Exception:
            result = None
    first = min(f["started"] or f["mtime"] for f in scans)
    return {"kind": "rehone", "name": name, "path": path, "start": first, "end": max(f["mtime"] for f in scans), "files": scans, "log": log, "result": result}


# ---------------------------------------------------------------------------
# Trace payloads
# ---------------------------------------------------------------------------


def _iteration_matrix(tr: ExperimentTrace, mode: str) -> np.ndarray | None:
    return iteration_matrix(tr, mode)


def reference_only(tr: ExperimentTrace) -> bool:
    meta = tr.metadata or {}
    if meta.get("reference_only"):
        return True
    sig, ref = np.asarray(tr.signal, float), np.asarray(tr.reference, float)
    if sig.size and np.all(~np.isfinite(sig) | (sig == 0)) and np.any(np.isfinite(ref) & (ref != 0)):
        return True
    return False


def swept_axis(tr: ExperimentTrace) -> str:
    """The axis name; a custom sequence names what it swept, where the scan only says "duration"."""
    name = (tr.metadata or {}).get("swept_pulse")
    return name if name and tr.experiment_type == "CustomSequence" and tr.x_label.strip().lower() == "duration" else tr.x_label


# Saved settings the Library can search and lists in a row's tooltip: name there -> metadata key.
SEARCHED_SETTINGS = {
    "rf": "rf_frequency_ghz", "rfamp": "rf_amplitude_dbm", "rf2": "rf2_frequency_ghz", "pi": "pi_pulse_ns", "pulses": "dd_pulse_count",
    "tau": "tau_ns", "488": "laser488_exposure_mW", "488s": "laser488_exposure_s", "532": "laser_532_on", "dwell": "seconds_per_point", "run": "measured_run_seconds",
}


def searched_settings(tr: ExperimentTrace) -> dict[str, float]:
    """The numbers of SEARCHED_SETTINGS the file recorded. A scan without a signal window
    saves an RF setting it never played."""
    meta = tr.metadata or {}
    plays_rf = not reference_only(tr)
    out = {}
    for name, key in SEARCHED_SETTINGS.items():
        value = meta.get(key)
        if name == "488" and value is None:
            value = meta.get("laser488_power_mW")
        if isinstance(value, (int, float)) and math.isfinite(value) and (plays_rf or not name.startswith("rf")):
            out[name] = round(float(value), 6)
    if tr.experiment_type == "ODMR":
        out.pop("rf", None)  # the swept quantity
    return out


def describe(ds: ExperimentDataset, tr: ExperimentTrace) -> dict:
    meta = tr.metadata or {}
    ref_only = reference_only(tr)
    observables = list(meta.get("available_observables") or (["reference"] if ref_only else list(MODES)))
    timing = meta.get("time_trace") if isinstance(meta.get("time_trace"), dict) else {}
    return clean(
        {
            "path": ds.source_path,
            "name": ds.file_name,
            "type": tr.experiment_type,
            "tag": type_tag(tr),
            "stage": stage_position(meta),
            "readback": stage_readback(meta),
            "started": run_started(meta),
            "mark_identity": acquisition_mark_key(meta) or acquisition_mark_key(ds.metadata),
            "settings": searched_settings(tr),
            "sequence": str(meta.get("sequence_name") or ""),
            "dim": tr.scan_dim,
            "fit_allowed": bool(tr.fit_allowed) or tr.experiment_type == "TimeTrace",
            "axes": list(tr.scan_axes),
            "extent": map_extent(tr),
            "x_label": swept_axis(tr),
            "raw_x_label": tr.raw_x_label,
            "x_unit": meta.get("x_unit"),
            "axis_units": meta.get("axis_units") if isinstance(meta.get("axis_units"), dict) else None,
            "y_label": tr.y_label,
            "detectors": list(ds.available_detectors),
            "detector_labels": {k: v.detector_label for k, v in ds.detectors.items()},
            "detector_errors": {k: v.message for k, v in ds.detector_errors.items()},
            "detector_mode": ds.detector_mode,
            "reference_only": ref_only,
            "observables": observables,
            "unit": meta.get("value_unit", ""),
            "combined": meta.get("combined"),
            "combined_recipe": ds.metadata.get("combined_recipe"),
            "is_time_trace": bool(meta.get("is_time_trace")),
            "irregular": bool(meta.get("time_sampling_irregular")),
            "timing": (
                {
                    k: timing.get(k)
                    for k in (
                        "timing",
                        "durationSeconds",
                        "cadenceSeconds",
                        "checkpointSeconds",
                        "sourceExperiment",
                        "fixedValue",
                        "events",
                        "failedPoints",
                        "scheduledSeconds",
                        "latenessSeconds",
                        "nPoints",
                    )
                }
                if timing
                else None
            ),
            "metadata": {
                k: (v if isinstance(v, (int, float, bool)) or v is None else str(v)[:400])
                for k, v in meta.items()
                if k not in ("time_trace", "source_point_indices")
            },
        }
    )


def smoothing_window(n: int, requested: int) -> int:
    """Effective window used by nvfit.preprocess.smooth_trace."""
    w = max(1, int(requested))
    if w <= 1:
        return 1
    if w % 2 == 0:
        w += 1
    if w >= n:
        w = n - 1 if n % 2 == 0 else n
    return w if w >= 3 else 1


def analysis_for(ws, path, detector, mode, proc=None, settings=None, kind="fit"):
    revision = ws.source_revision(path) if hasattr(ws, "source_revision") else None
    dependencies = {}
    baseline = (proc or {}).get("baseline") or {}
    if baseline.get("path") and hasattr(ws, "source_revision"):
        dependencies[source_path(baseline["path"])] = ws.source_revision(baseline["path"])
    settings = {k: v for k, v in (settings or {}).items() if k != "apply_both"}
    return result_envelope(analysis_descriptor(path, detector, mode, proc), revision, settings, dependencies, kind)


def _payload_info(ws: Workspace, path: str, ds, tr, mode: str, proc: dict) -> tuple[dict, dict]:
    info = describe(ds, tr)
    analysis = analysis_for(ws, path, tr.detector_id, mode, proc, kind="data")
    info["source_revision"] = analysis["source_revision"]
    if info["source_revision"] and "mtime_ns" in info["source_revision"]:
        info["mtime"] = int(info["source_revision"]["mtime_ns"]) / 1e9
    return info, analysis


def load_info(ws: Workspace, path: str, mode: str = "contrast") -> dict:
    """The file description that opening a file needs, without building the plot payload (that follows per
    detector). Opening used to build and send the whole payload twice, once only for this header."""
    ds = ws.dataset(path, mode)
    tr = ws.trace(path, None, mode)
    info, _ = _payload_info(ws, path, ds, tr, mode, {})
    return clean({"info": info, "detector": tr.detector_id, "mode": mode})


def _map_axis_label(tr, index: int, fallback: str) -> str:
    """Map axis name with the unit the loader resolved, e.g. "x" on the PI stage -> "Stage X [µm]"."""
    name = tr.scan_axes[index] if len(tr.scan_axes) > index else fallback
    units = (tr.metadata or {}).get("axis_units")
    unit = units.get(name) if isinstance(units, dict) else None
    if not unit or "[" in name or "(" in name:
        return name
    if unit == "µm" and name.strip().lower() in ("x", "y", "z"):
        name = f"Stage {name.strip().upper()}"  # the loader assigns µm only to stage axes
    return f"{name} [{unit}]"


def trace_payload(ws: Workspace, path: str, detector: str | None, mode: str, proc: dict | None = None) -> dict:
    ds = ws.dataset(path, mode)
    tr = ws.trace(path, detector, mode)
    proc = proc or {}
    info, analysis = _payload_info(ws, path, ds, tr, mode, proc)
    out: dict[str, Any] = {"info": info, "detector": tr.detector_id, "mode": mode}
    out["analysis"] = analysis
    if tr.scan_dim == "scan2d" and tr.z2d is not None:
        x2d, y2d = np.asarray(tr.x2d, float), np.asarray(tr.y2d, float)
        maps = {"value": tr.z2d}
        if tr.signal2d is not None:
            maps["signal"] = tr.signal2d
        if tr.reference2d is not None:
            maps["reference"] = tr.reference2d
        out["map"] = {
            "x": arr(x2d[0, :]),
            "y": arr(y2d[:, 0]),
            "x_label": _map_axis_label(tr, 0, "X"),
            "y_label": _map_axis_label(tr, 1, "Y"),
            "z": {k: arr(v) for k, v in maps.items()},
            "label": tr.y_label,
        }
        return clean(out)

    original = tr
    tr = selected_trace(tr, mode, proc.get("iterations"))
    x = np.asarray(tr.x_ns, float)
    y = np.asarray(tr.y, float)
    its = _iteration_matrix(original, mode)
    indices = selection_indices(its.shape[1], proc.get("iterations")) if its is not None else []
    plot_its = its
    base = proc.get("baseline") or {}
    if base.get("path") and os.path.normcase(base["path"]) != os.path.normcase(path):
        # Subtract another loaded file (same observable), interpolated onto this file's axis.
        btr = ws.trace(base["path"], base.get("detector") or detector, mode)
        xscale, yscale = compatibility(trace_units(tr), trace_units(btr), label="Baseline subtraction")
        bx, by = np.asarray(btr.x_ns, float), np.asarray(btr.y, float)
        bx, by = bx * xscale, by * yscale
        ok = np.isfinite(bx) & np.isfinite(by)
        order = np.argsort(bx[ok])
        bvals = np.interp(x, bx[ok][order], by[ok][order], left=np.nan, right=np.nan)
        if np.isfinite(y).any() and not np.isfinite(y - bvals).any():
            raise ValueError(f"{btr.file_name} cannot be subtracted: it covers no point of this run's x range.")
        y = y - bvals
        if its is not None:
            plot_its = its - bvals[:, None]
        out["baseline_note"] = (
            f"Subtracted {btr.file_name} ({btr.detector_label}); points outside its range are dropped, its own errors are not added."
        )
    steps = [AnalysisStep.from_dict(s) for s in proc.get("steps", []) if s.get("enabled", True)]
    ps = process_series(
        x,
        y,
        bin_size=int(proc.get("bin", 1) or 1),
        roi=(proc.get("roi_min"), proc.get("roi_max")),
        excluded_raw_indices=set(int(i) for i in proc.get("excluded", [])),
        exclusion_ranges=[tuple(r) for r in proc.get("exclusion_ranges", [])],
        steps=steps,
    )
    smooth_w = int(proc.get("smooth", 1) or 1)
    sem = np.asarray(tr.y_sem, float) if tr.y_sem is not None else None
    proc_sem, proc_sd, processed_its = None, None, None
    if its is not None and not steps:
        # Average within each bin *per iteration*, then estimate variation across iterations.
        # This retains within-iteration point covariance instead of assuming independent x points.
        processed_its = np.array([np.mean(plot_its[g], axis=0) for g in ps.source_groups]).reshape(-1, its.shape[1])
        _, proc_sd, estimated_sem, _ = matrix_stats(processed_its[:, indices])
        proc_sem = estimated_sem if len(indices) > 1 else None
    elif sem is not None and len(ps.source_groups) == len(ps.analysis_y) and not steps:
        proc_sem = np.array([math.sqrt(float(np.nansum(sem[g] ** 2))) / max(1, len(g)) for g in ps.source_groups])
    effective_window = smoothing_window(len(ps.analysis_y), smooth_w)
    # Shot noise of the same means, from the photon counts saved with every measurement.
    counts = None if out.get("baseline_note") else tr.photon_counts
    chosen = indices if proc.get("iterations") is not None or info.get("combined") else None
    columns = mean_columns(original.metadata, mode, chosen)
    proc_shot = None if steps else shot_sem(counts, mode, columns, ps.source_groups)
    provenance = {
        "selected_iterations": [i + 1 for i in indices],
        "iteration_count": len(indices),
        "iteration_sources": iteration_sources(tr) if its is not None else [],
        "combined": info.get("combined"),
        "sem": "sample SD (ddof=1) / sqrt(n); undefined for n<2",
        "smoothing": {
            "method": "Savitzky-Golay",
            "requested_window": smooth_w,
            "window": effective_window,
            "polyorder": min(2, effective_window - 1),
        },
    }
    out["provenance"] = provenance
    out.update(
        {
            "raw": {
                "x": arr(x),
                "y": arr(y),
                "signal": arr(tr.signal),
                "reference": arr(tr.reference),
                "sem": arr(sem),
                "raw_x": arr(tr.raw_x) if tr.raw_x is not None else None,
                "trace_y": arr(tr.y) if out.get("baseline_note") else None,
            },
            "proc": {
                "x": arr(ps.analysis_x),
                "y": arr(ps.analysis_y),
                "fit_x": arr(ps.fit_x),
                "fit_y": arr(ps.fit_y),
                "groups": [g.tolist() for g in ps.source_groups],
                "derived": list(ps.derived),
                "sem": arr(proc_sem),
                "shot": arr(proc_shot),
                "sd": arr(proc_sd),
                "smooth": arr(smooth_trace(ps.analysis_y, smooth_w)) if effective_window > 1 else None,
                "smoothing_window": effective_window,
                "provenance": ps.provenance,
            },
            "iterations": (
                {
                    "count": int(its.shape[1]),
                    "selected": indices,
                    "values": arr(its.T),
                    "x": arr(ps.fit_x),
                    "processed_values": arr(processed_its.T) if processed_its is not None else None,
                    "sources": iteration_sources(original),
                }
                if its is not None
                else None
            ),
        }
    )
    if tr.experiment_type == "TimeTrace":
        out["time"] = _time_trace_extras(tr)
    elif tr.scan_dim == "time":
        point_shot = shot_sem(counts, mode, columns)
        out["level"] = mean_level(x, y, None if plot_its is None else plot_its[:, indices], proc, point_shot, mode == "contrast")
    if its is not None and indices:
        out["noise"] = excess_noise(its[:, indices], counts, mode, mean_columns(original.metadata, mode, indices))
    return clean(out)


FEW_ITERATIONS = 5  # the scatter of fewer means is itself uncertain by a third or more


def mean_level(x, y, matrix, proc: dict | None, shot=None, at_shot_noise: bool = False) -> dict | None:
    """Mean over the scan points (range and exclusions applied); its error from how the iterations' means scatter,
    or from the photon counts (``shot``, per point) when there is only one iteration. An observable known to scatter
    by its shot noise (``at_shot_noise``: contrast) uses the counts for a few iterations as well."""
    use = selected_samples(x, y, proc)
    if not len(use):
        return None
    out = {"mean": float(np.mean(np.asarray(y, float)[use])), "sem": None, "points": int(len(use)), "iterations": None}
    if matrix is not None:
        means = np.mean(np.asarray(matrix, float)[use], axis=0)
        means = means[np.isfinite(means)]
        out["iterations"] = int(len(means))
        if len(means) >= (FEW_ITERATIONS if at_shot_noise and shot is not None else 2):
            out["sem"], out["sem_from"] = float(np.std(means, ddof=1) / np.sqrt(len(means))), "iterations"
    if out["sem"] is None and shot is not None:
        out["sem"], out["sem_from"] = float(np.sqrt(np.sum(shot[use] ** 2)) / len(use)), "shot"
    return out


def contrast_level(tr: ExperimentTrace) -> dict | None:
    """Mean contrast of a pulsed scan as saved, for lists that do not open the file."""
    if tr.scan_dim != "time" or tr.experiment_type == "TimeTrace" or tr.mode != "contrast" or tr.signal is None:
        return None
    shot = shot_sem(tr.photon_counts, "contrast", mean_columns(tr.metadata, "contrast"))
    return mean_level(tr.x_ns, tr.y, iteration_matrix(tr, "contrast"), None, shot, True)


def light_of(tr: ExperimentTrace) -> dict | None:
    """The saved 488 log of a time trace, on its own time axis."""
    timing = (tr.metadata or {}).get("time_trace")
    return light_log(timing, tr.x_ns) if isinstance(timing, dict) else None


def light_given(meta: dict, tr: ExperimentTrace | None = None) -> dict | None:
    """The 488 light one file recorded, for nvfit.light_dose. Energy at the laser head: J = W x s."""
    if seconds := meta.get("laser488_exposure_s"):
        mw = meta.get("laser488_exposure_mW")
        joules = None if mw is None else seconds * mw / 1000
        first = float(meta.get("laser488_exposure_first_s") or 0.0)
        return {"seconds": seconds, "joules": joules, "mW": mw, "note": meta.get("laser488_exposure_note") or "",
                "first": [first, (joules or 0.0) * first / seconds], "ended": meta.get("laser488_exposure_off")}
    log = light_of(tr) if tr is not None and tr.experiment_type == "TimeTrace" else None
    if not log or not log["intervals"] or not log["exposure_s"]:
        return None
    end = float(np.nanmax(tr.x_ns))
    spans = [(max(0.0, (end if i["end"] is None else i["end"]) - i["start"]), i["setpoint_mW"]) for i in log["intervals"]]
    seconds = sum(s for s, _ in spans)
    joules = sum(s * p for s, p in spans) / 1000 if all(p is not None for _, p in spans) else None
    started, last = run_started(meta), log["intervals"][-1]["end"]
    return {"ended": None if started is None else started + (end if last is None else last), "seconds": round(seconds, 3), "joules": joules, "mW": None if joules is None or not seconds else round(1000 * joules / seconds, 3),
            "note": log["note"], "first": None}


def trace_ends(tr: ExperimentTrace, proc: dict | None = None, seconds: float | None = None) -> dict | None:
    """Level at the start and the end of a time trace and the change between them, from the samples the processing keeps."""
    x, y = np.asarray(tr.x_ns, float), np.asarray(tr.y, float)
    return nv_trace_ends(light_of(tr), x, y, selected_samples(x, y, proc), seconds, tr.mode in ("signal", "reference"))


def trace_changes(ds) -> list[dict] | None:
    """The change over a time trace per detector, for lists that do not open the file: above the level with the 488
    off where that was measured, like the level at the ``start`` and the ``end`` {v, e}."""
    def above(level, dark):
        if not dark:
            return {"v": level["mean"], "e": level["sem"]}
        return {"v": level["mean"] - dark["mean"], "e": None if level["sem"] is None else float(np.hypot(level["sem"], dark["sem"]))}

    out = []
    for det, tr in ds.detectors.items():
        ends = trace_ends(tr) if tr.experiment_type == "TimeTrace" else None
        change = ends and (ends["net_change"] or ends["change"])
        if ends and ends["dark"]:
            out.append({"detector": det, "dark": True})
        elif change:
            a, b = ends["windows"]["a"], ends["windows"]["b"]
            out.append({"detector": det, **change, "above_off": bool(ends["net_change"]), "seconds": b[1] - a[0],
                        **{end: above(ends[end], ends["off"] and ends["off"][end]) for end in ("start", "end")}})
    return out or None


def trace_samples(tr: ExperimentTrace, proc: dict | None) -> np.ndarray:
    """Raw samples left by the data range, the exclusions and, with ``lit_only``, the 488 log of a time trace."""
    x, y = np.asarray(tr.x_ns, float), np.asarray(tr.y, float)
    use = selected_samples(x, y, proc)
    lit = lit_samples(light_of(tr), x) if (proc or {}).get("lit_only") else None
    return use if lit is None else use[lit[use]]


def _time_trace_extras(tr: ExperimentTrace) -> dict:
    meta = tr.metadata or {}
    timing = meta.get("time_trace") if isinstance(meta.get("time_trace"), dict) else {}
    x = np.asarray(tr.x_ns, float)
    dt = np.diff(x) if len(x) > 1 else np.array([])
    failed = timing.get("failedPoints") or []
    idx = meta.get("source_point_indices") or list(range(len(x)))
    retries = []
    try:
        fp = np.asarray(failed, float)
        for i, src in enumerate(idx):
            if i < min(len(fp), len(x)) and fp[i] > 0:  # the loader already dropped unmeasured points
                retries.append({"index": int(src), "t": float(x[i]), "count": float(fp[i])})
    except Exception:
        pass
    events = timing.get("events") or []
    if not isinstance(events, list):
        events = []
    return clean(
        {
            "dt": {
                "median": float(np.median(dt)) if dt.size else None,
                "mean": float(np.mean(dt)) if dt.size else None,
                "sd": float(np.std(dt)) if dt.size else None,
                "p5": float(np.percentile(dt, 5)) if dt.size else None,
                "p95": float(np.percentile(dt, 95)) if dt.size else None,
                "max": float(np.max(dt)) if dt.size else None,
            },
            "retries": retries,
            "events": events,
            "light": light_log(timing, x),
            "scheduled": timing.get("scheduledSeconds"),
            "lateness": timing.get("latenessSeconds"),
        }
    )


# ---------------------------------------------------------------------------
# Fitting
# ---------------------------------------------------------------------------

FIT_FAMILY = {"DEERFrequency": "ODMR", "DEERDuration": "Rabi", "DEERDecay": "SpinEcho"}


def _locks(spec: dict) -> dict | None:
    locks = {}
    for name, item in (spec.get("params") or {}).items():
        value = item.get("value")
        lock = bool(item.get("lock"))
        lo, hi = item.get("min"), item.get("max")
        if value is None and lo is None and hi is None and not lock:
            continue
        locks[name] = (
            float(value) if value is not None else float("nan"),
            lock,
            float(lo) if lo is not None else None,
            float(hi) if hi is not None else None,
        )
    return locks or None


def curve_axis(x, params: dict[str, float]) -> np.ndarray:
    """x values for drawing a fitted curve: dense enough for its fastest oscillation and narrowest line.

    800 even points alone would draw a long Rabi or Ramsey scan as a jagged beat pattern, and would leave the first
    decades of a log-x decay almost empty; the measured x values are included so the curve passes over the data.
    """
    x = np.asarray(x, float)
    x = x[np.isfinite(x)]
    lo, hi = float(np.min(x)), float(np.max(x))
    span = hi - lo
    value = {n: abs(float(v)) for n, v in params.items() if np.isfinite(v)}
    count = 800.0
    rates = [v for n, v in value.items() if n in ("f", "f0", "f1", "f2")]
    if rates:
        count = max(count, 24.0 * span * max(rates))
    widths = [v for n, v in value.items() if re.fullmatch(r"w\d*|sigma_\d+", n) and v > 0]
    if widths:
        count = max(count, 8.0 * span / min(widths))
    grid = np.linspace(lo, hi, int(min(count, 6000)))
    if lo > 0 and hi > 30 * lo:
        grid = np.concatenate([grid, np.geomspace(lo, hi, 300)])
    return np.unique(np.concatenate([grid, x])) if x.size <= 2000 else np.unique(grid)


def _evaluate(result: FitResult, x: np.ndarray, x_data: np.ndarray) -> np.ndarray | None:
    """Evaluate the fitted model on ``x``; verified against the stored y_fit first."""
    try:
        check = evaluate_result(result, x_data)
        ref = np.asarray(result.y_fit, float)
        if check.shape != ref.shape or not np.allclose(
            check, ref, rtol=1e-6, atol=1e-9 * max(1.0, float(np.nanmax(np.abs(ref))))
        ):
            return None
        return evaluate_result(result, x)
    except Exception:
        return None


def fit_inputs(ws: Workspace, path: str, detector: str | None, mode: str, proc: dict, spec: dict):
    """Select the fit data exactly as run_fit does: (trace, x, y, exp_type, cfg, locks)."""
    tr = ws.trace(path, detector, mode)
    if tr.scan_dim == "scan2d":
        raise ValueError("2D maps are characterized with spot detection, not the 1D fitter.")
    tr = selected_trace(tr, mode, proc.get("iterations"))
    data = trace_payload(ws, path, detector, mode, proc)
    transformed = bool(spec.get("fit_transformed") and any(s.get("enabled", True) for s in proc.get("steps", [])))
    key_x, key_y = ("x", "y") if transformed else ("fit_x", "fit_y")
    x = np.asarray(data["proc"][key_x], float)
    y = np.asarray(data["proc"][key_y], float)
    window = smoothing_window(len(y), int(proc.get("smooth", 1) or 1)) if spec.get("fit_smoothed") else 1
    if spec.get("fit_smoothed"):
        if window <= 1:
            raise ValueError(
                "Fit smoothed requires an effective smoothing window of at least 3 points. Set it in Process."
            )
        y = smooth_trace(y, int(proc.get("smooth", 1) or 1))
    provenance = {
        **data["provenance"],
        "fit_target": "smoothed" if spec.get("fit_smoothed") else "raw_mean",
        "fit_transformed": transformed,
        "smoothing_window": window,
        "uncertainty_note": (
            "Smoothing correlates samples and underestimates ordinary fit uncertainties; no corrected estimate is supplied. SEM weights are disabled."
            if window > 1
            else ""
        ),
    }
    review = proc.get("iteration_review")
    if review and review.get("retained") == proc.get("iterations"):
        provenance["iteration_review"] = review
    tr = replace(tr, metadata={**(tr.metadata or {}), "fit_provenance": provenance})
    if not transformed and not proc.get("steps") and int(proc.get("bin", 1) or 1) > 1:
        # Feed the existing weighting routines the SEM of binned iteration means on the actual fit grid.
        tr = replace(
            tr,
            x_ns=x.copy(),
            y_sem=np.asarray(data["proc"]["sem"], float) if data["proc"]["sem"] is not None else None,
            iteration_contrast=None,
            iteration_signal=None,
            iteration_reference=None,
            iteration_valid=None,
        )
    lo, hi = spec.get("range_min"), spec.get("range_max")
    if lo is not None and hi is not None and float(lo) > float(hi):
        raise ValueError(f"The fit range starts ({lo}) above where it ends ({hi}); swap or clear the limits.")
    keep = np.isfinite(x) & np.isfinite(y)
    if lo is not None:
        keep &= x >= float(lo)
    if hi is not None:
        keep &= x <= float(hi)
    if tr.experiment_type == "TimeTrace" and spec.get("lit_only", True):
        lit = lit_samples(light_of(tr), x, int(proc.get("bin", 1) or 1))
        if lit is not None:
            tr.metadata["fit_provenance"]["lit_only"] = {"used": int(np.sum(keep & lit)), "left_out": int(np.sum(keep & ~lit))}
            keep &= lit
    x, y = x[keep], y[keep]
    sem = data["proc"].get("sem")
    sem = np.asarray(sem, float) if sem is not None else None
    usable_sem = sem is not None and sem.shape == keep.shape and not proc.get("steps") and not spec.get("fit_smoothed")
    shot = data["proc"].get("shot")
    shot = None if shot is None or spec.get("fit_smoothed") else np.asarray(shot, float)
    shot = shot[keep] if shot is not None and shot.shape == keep.shape else None
    by_shot = spec.get("weights_from") == "shot"
    if by_shot:
        tr.metadata["weights_from"] = "shot"
    tr = replace(tr, x_ns=x.copy(), y=y.copy(), y_shot=shot, y_sem=shot if by_shot else sem[keep] if usable_sem else None)
    if len(x) < 5:
        measured = int(np.count_nonzero(np.isfinite(ws.trace(path, detector, mode).y)))
        if measured < 5:
            raise ValueError(f"This scan has only {measured} point{'' if measured == 1 else 's'}; a fit needs at least 5.")
        raise ValueError(f"Fewer than 5 finite points in the fit range (found {len(x)}); widen the range or reduce binning.")
    if np.unique(x).size < 3:
        raise ValueError("The fit range holds fewer than 3 distinct x values; no model can be identified.")
    exp_type = spec.get("experiment") or tr.experiment_type
    model = spec.get("model") or "Auto"
    if model == "Auto" and tr.experiment_type == "LineScan" and not spec.get("experiment"):
        # 1D stage/fluorescence scans: Auto means a Gaussian peak fit (the LineScan profile's model).
        model = "GaussianPeaks"
        spec = {**spec, "peaks": spec.get("peaks") or 1}
    elif model == "Auto" and not tr.fit_allowed and tr.experiment_type != "TimeTrace" and not spec.get("experiment"):
        raise ValueError("This scan is plot-only under Auto. Choose Gaussian peaks or a custom model to fit it.")
    if tr.experiment_type == "TimeTrace":
        exp_type = "TimeTraceDecay" if model in ("Auto", "TimeTraceDecay") else model
    if model == "GaussianPeaks":
        exp_type = "GaussianPeaks"
    if model == "CustomModel":
        exp_type = "CustomModel"
    cfg = FitWorkflowConfig(
        multistart=int(spec.get("multistart", 12)),
        gaussian_peak_count=int(spec.get("peaks", 1)),
        rabi_use_sem=bool(spec.get("sem_weights", True)) and not spec.get("fit_smoothed"),
        sem_weights=bool(spec.get("sem_weights_all", False))
        and not spec.get("fit_smoothed"),  # non-Rabi SEM weighting is opt-in (UI default off)
        rabi_pi_lock=bool(spec.get("pi_lock", False)),
        rabi_pi_ns=float(spec.get("pi_ns", 200.0)),
        rabi_pi2_ns=float(spec.get("pi2_ns", 100.0)),
        rabi_dead_time_ns=float(spec.get("dead_time_ns", 0.0)),
        rabi_mode=str(spec.get("rabi_mode", "Auto compare")),
        odmr_multipeak=bool(spec.get("odmr_multi", False)),
        odmr_peak_count=int(spec.get("odmr_peaks", 2)),
        odmr_auto_peak=bool(spec.get("odmr_auto_peaks", True)),
        odmr_polarity=str(spec.get("odmr_polarity", "Auto")),
        odmr_peak_ranges=tuple(tuple(r) for r in spec.get("odmr_ranges", []) if r and None not in r),
        t1_prep_mode=str(spec.get("t1_prep", "Auto")),
        t1_model_family=str(spec.get("t1_family", "Regular exponential")),
        custom_expr=str(spec.get("custom_expr", "")),
        custom_spec=spec.get("custom_spec"),
        parameter_model=spec.get("params_model"),
    )
    return tr, x, y, exp_type, cfg, _locks(spec)


def fit_dispatch(
    tr: ExperimentTrace, x: np.ndarray, y: np.ndarray, exp_type: str, cfg: FitWorkflowConfig, locks, spec: dict
):
    """Run the model-family fit; returns (FitResult, ramsey candidate summaries | None)."""
    family = FIT_FAMILY.get(exp_type, exp_type)
    request = PreparedFit.create(x, y, family, cfg, locks, tr, spec.get("ramsey_model", "Auto"))
    return request.run(robust=bool(spec.get("robust")))


def _conf_band(result: FitResult, dense_x: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray | None:
    """1-sigma model-mean band from the fit's covariance and free parameters."""
    if result.covariance is None:
        return None
    try:
        covariance = np.asarray(result.covariance, float)
        free = np.asarray(result.free_mask if result.free_mask is not None else [True] * len(result.params), bool)
        if not np.all(np.isfinite(covariance[np.ix_(free, free)])):
            return None
        columns = []
        for i, value in enumerate(result.params):
            if not free[i]:
                columns.append(np.zeros_like(dense_x, dtype=float))
                continue
            # Small against both the value and its error: chirp terms are ~1e-9, far below any fixed step.
            sigma = float(np.sqrt(max(covariance[i, i], 0.0)))
            step = min(s for s in (1e-4 * abs(value), 1e-2 * sigma, np.inf) if s > 0)
            if not np.isfinite(step):
                step = 1e-9
            hi, lo = result.params.copy(), result.params.copy()
            hi[i] += step
            lo[i] -= step
            columns.append(
                (
                    evaluate_result(replace(result, params=hi), dense_x)
                    - evaluate_result(replace(result, params=lo), dense_x)
                )
                / (2 * step)
            )
        jac = np.column_stack(columns)
        variance = np.einsum("ij,jk,ik->i", jac, covariance, jac)
        return np.sqrt(np.maximum(variance, 0.0))
    except Exception:
        return None


def run_fit(ws: Workspace, path: str, detector: str | None, mode: str, proc: dict, spec: dict) -> dict:
    tr, x, y, exp_type, cfg, locks = fit_inputs(ws, path, detector, mode, proc, spec)
    analysis = analysis_for(ws, path, tr.detector_id, mode, proc, spec)
    t0 = time.perf_counter()
    result, candidates = fit_dispatch(tr, x, y, exp_type, cfg, locks, spec)
    elapsed = time.perf_counter() - t0

    return _fit_payload(tr, x, y, exp_type, result, candidates, elapsed, analysis, locks, ws.trace(path, detector, mode))


# Decay/lifetime parameters, in the same native units as the fitted x axis.
DECAY_PARAMS = {"T1", "T2", "T2_star", "tau", "T", "tau_s"}
STRONG_CORRELATION = 0.95


def _identifiability(result: FitResult, x: np.ndarray, unit: str = "") -> dict:
    """Parameter correlations from the fit covariance, and warnings about weakly determined parameters.

    Correlations come from the same linearized covariance as the ± errors, so they are indicative, not exact.
    The lifetime rules compare a decay constant with the measured span and step of the fitted x values.
    """
    out: dict[str, Any] = {"correlation": None, "warnings": []}
    names = list(result.param_names)
    cov = None if result.covariance is None else np.asarray(result.covariance, float)
    free = np.asarray(result.free_mask if result.free_mask is not None else [True] * len(names), bool)
    if cov is not None and cov.shape == (len(names), len(names)):
        sd = np.sqrt(np.where(np.diag(cov) > 0, np.diag(cov), np.nan))
        keep = [i for i in range(len(names)) if free[i] and np.isfinite(sd[i])]
        if len(keep) >= 2:
            corr = cov[np.ix_(keep, keep)] / np.outer(sd[keep], sd[keep])
            out["correlation"] = {"names": [names[i] for i in keep], "matrix": np.clip(corr, -1.0, 1.0).tolist()}
            pairs = [f"{names[keep[a]]} and {names[keep[b]]} (r = {corr[a, b]:+.3f})" for a in range(len(keep)) for b in range(a + 1, len(keep))
                     if abs(corr[a, b]) >= STRONG_CORRELATION]
            if pairs:
                out["warnings"].append(
                    f"{', '.join(pairs)} {'are' if len(pairs) == 1 else 'are each'} strongly correlated: "
                    "the data constrain a combination of the two better than either one."
                )
    xs = np.asarray(x, float)
    xs = xs[np.isfinite(xs)]
    u = f" {unit}" if unit else ""
    if xs.size >= 2:
        span = float(np.ptp(xs))
        steps = np.diff(np.unique(xs))
        step = float(np.min(steps)) if steps.size else 0.0
        for name, value in zip(names, np.asarray(result.params, float)):
            if name not in DECAY_PARAMS or not np.isfinite(value) or value <= 0:
                continue
            if span > 0 and value > 3 * span:
                out["warnings"].append(
                    f"{name} = {value:.4g}{u} is over 3x the measured span ({span:.4g}{u}): the decay is mostly "
                    "extrapolated and largely unconstrained by these data."
                )
            elif span > 0 and value > span:
                out["warnings"].append(
                    f"{name} = {value:.4g}{u} exceeds the measured span ({span:.4g}{u}): part of the decay is extrapolated."
                )
            elif step > 0 and value < step:
                out["warnings"].append(
                    f"{name} = {value:.4g}{u} is shorter than the smallest x step ({step:.4g}{u}): the decay is not resolved."
                )
    return out


def _odmr_peak_review(result: FitResult, x: np.ndarray, residuals: np.ndarray) -> list[dict] | None:
    """Per-resonance values and local fit quality for ODMR Lorentzians.

    ``w`` is the Lorentzian half width at half maximum, so FWHM = 2w. The local residual RMS uses the fitted
    points within ±2 FWHM of each centre; a value well above the overall RMS points to a misfit at that peak.
    """
    if not result.model_name.startswith("ODMR"):
        return None
    p = dict(zip(result.param_names, np.asarray(result.params, float)))
    e = dict(zip(result.param_names, np.asarray(result.errors, float)))
    peaks = [("", "C", "w", "x0")] if "x0" in p else [(str(i), f"C{i}", f"w{i}", f"x0_{i}") for i in range(1, 9) if f"x0_{i}" in p]
    xs, res = np.asarray(x, float), np.asarray(residuals, float)
    ok = np.isfinite(xs) & np.isfinite(res)
    overall = float(np.sqrt(np.mean(res[ok] ** 2))) if ok.any() else float("nan")
    out = []
    for n, (label, c, w, x0) in enumerate(peaks, start=1):
        center, hwhm = p[x0], abs(p[w])
        near = ok & (np.abs(xs - center) <= 4.0 * hwhm)
        local = float(np.sqrt(np.mean(res[near] ** 2))) if near.sum() >= 2 else float("nan")
        flags = []
        if near.sum() < 3:
            flags.append("fewer than 3 points within ±2 FWHM: the line is not resolved")
        if np.isfinite(local) and np.isfinite(overall) and overall > 0 and local > 2.0 * overall:
            flags.append(f"local residual {local / overall:.1f}x the overall RMS: check the line shape here")
        out.append({"peak": n, "center": center, "center_err": e.get(x0), "fwhm": 2.0 * hwhm,
                    "fwhm_err": 2.0 * abs(e[w]) if np.isfinite(e.get(w, np.nan)) else None,
                    "amplitude": p[c], "amplitude_err": e.get(c), "points": int(near.sum()),
                    "local_rms": local, "rms_ratio": local / overall if overall > 0 else None, "flags": flags})
    return sorted(out, key=lambda r: r["center"])


RABI_DEFINITIONS = {
    "pi_time_ns": "π pulse length after the delay, from the fitted Rabi frequency (or pulse-area model)",
    "pi_over_2_time_ns": "π/2 pulse length after the delay",
    "programmed_pi_time_ns": "Delay + π: the duration to program for a π pulse",
    "programmed_pi_over_2_time_ns": "Delay + π/2: the duration to program for a π/2 pulse",
    "first_peak_ns": "First maximum of the fitted curve on the scanned axis (includes the delay)",
    "delay_ns": "Fitted delay or dead time before driven oscillation starts",
    "rabi_period_ns": "1 / fitted Rabi frequency",
    "rabi_decay_ns": "Envelope decay time of the oscillation",
}


def _rabi_calibration(tr, result, metrics: dict, x: np.ndarray, status: str, analysis) -> dict:
    """π / π/2 timing with the context needed to judge and reproduce it later."""
    meta = tr.metadata or {}
    values = {}
    for key in RABI_DEFINITIONS:
        if isinstance(metrics.get(key), (int, float)) and math.isfinite(metrics[key]):
            err = metrics.get(f"{key}_err", metrics.get(f"{key}_nominal_err"))
            values[key] = {"value": float(metrics[key]), "error": float(err) if isinstance(err, (int, float)) else None,
                           "error_kind": "full" if f"{key}_err" in metrics else ("frequency only" if f"{key}_nominal_err" in metrics else None),
                           "definition": RABI_DEFINITIONS[key]}
    from nvfit.scan_stack import parse_file_time

    file_time, time_source = parse_file_time(tr.source_path, meta) if Path(str(tr.source_path)).exists() else (float("nan"), "unavailable")
    revision = (analysis or {}).get("source_revision") or {}
    return {
        "values": values,
        "context": {
            "source": tr.file_name, "path": str(tr.source_path), "detector": getattr(tr, "detector_id", None),
            "observable": tr.mode, "model": result.model_name, "selection": result.selection_note,
            "fitted_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "acquired": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(file_time)) if math.isfinite(file_time) else None,
            "acquired_source": time_source, "source_sha256": revision.get("sha256"),
            "scan_ns": [float(np.min(x)), float(np.max(x))], "points": int(len(x)),
            "iterations": meta.get("completed_iterations"), "rf_frequency_ghz": meta.get("rf_frequency_ghz"),
            "saved_rf_ramp_time_ns": metrics.get("saved_rf_ramp_time_ns"),
        },
        "quality": {"status": status, "r2": float(result.r2), "converged": bool(result.success),
                    "bound_hits": int(sum(result.bound_hits))},
    }


def _odmr_sensitivity(tr, result, x, residuals) -> dict | None:
    """Magnetic sensitivity of an ODMR fit, with a time-per-point estimate the user can override."""
    if not result.model_name.startswith("ODMR"):
        return None
    meta = tr.metadata or {}
    rate = None
    if meta.get("per_second") and tr.reference is not None:
        ref = np.asarray(tr.reference, float)
        rate = float(np.nanmean(ref)) if np.isfinite(ref).any() else None
    try:
        out = planning.odmr_sensitivity(result, x, residuals, meta.get("x_unit") or "", tr.mode, rate)
    except Exception as exc:
        return {"error": str(exc)}
    if out and "error" not in out:
        out["timing"] = planning.acquisition_timing(tr.source_path, meta.get("completed_iterations"), len(np.asarray(tr.x_ns)), meta)
        out["rate_source"] = "mean reference counts/s of the file" if rate else "no count rate (file not saved per second)"
    return out


def _echo_sensitivity(tr, result, x, exp_type) -> dict | None:
    """AC-field shot-noise limit of a Hahn-echo or decoupling fit, from the count rate and timings in the file."""
    if exp_type not in ("SpinEcho", "DynamicDecoupling") or tr.experiment_type.startswith("DEER"):
        return None
    meta = tr.metadata or {}
    if (meta.get("fit_provenance") or {}).get("fit_transformed"):
        return {"error": "AC sensitivity needs the measured contrast, not processed data."}
    rate = source = None
    if tr.reference is not None:
        ref = np.asarray(tr.reference, float)
        rate = float(np.nanmean(ref)) if np.isfinite(ref).any() else None
        source = "mean reference counts/s of the file"
        if not meta.get("per_second"):
            samples = meta.get("counter_samples_per_point")
            gate_s = samples / 2 / planning.COUNTER_SAMPLE_RATE_HZ if samples and meta.get("per_second") is False else None
            rate = rate / gate_s if rate and gate_s else None
            source = "mean reference counts divided by the open gate time (saved samples at 2 MHz)"
    try:
        out = planning.echo_sensitivity(result, x, meta, tr.mode, exp_type, rate, tr.x_label or "")
    except Exception as exc:
        return {"error": str(exc)}
    if out and "error" not in out:
        out["rate_source"] = source
    return out


def _lifetime_intervals(tr, result, locks=None) -> dict:
    if ((tr.metadata or {}).get("fit_provenance") or {}).get("fit_target") == "smoothed":
        return {}
    return lifetime_intervals(result, [name for name, (_, _, low, high) in (locks or {}).items() if low is not None or high is not None])


def _fit_payload(tr, x, y, exp_type, result, candidates=None, elapsed=0.0, analysis=None, locks=None, ws_trace=None):
    """``ws_trace``: the measured trace before any selection, for the level with the 488 off."""
    mode = tr.mode
    profile_name = tr.experiment_type if tr.experiment_type in PROFILES else FIT_FAMILY.get(tr.experiment_type, "Rabi")
    profile = PROFILES.get(profile_name) or PROFILES.get("Rabi")
    fitted_y = (result.extras or {}).get("plot_y")
    residuals = np.asarray(y if fitted_y is None else fitted_y, float) - np.asarray(result.y_fit, float)
    shot = fit_check(result, residuals, tr.y_shot)
    nothing = nothing_found(result, profile)
    status, reason = classify_status(
        r2=float(result.r2) if np.isfinite(result.r2) else -1.0, bound_hits=int(sum(result.bound_hits)), profile=profile,
        on_bound=reported_on_bound(result.param_names, result.bound_hits),
        open_ended=undetermined(result.param_names, result.params, result.errors),
        shot=shot if mode == "contrast" else None, shape=(result.extras or {}).get("shape_note", ""), nothing=nothing,
        gain=flat_line_gain(result),
    )
    if not result.success:
        status, reason = (
            "WARN" if status == "PASS" else status
        ), f"{reason}; optimizer: {result.message.splitlines()[0]}"
    try:
        metrics = pro_batch._extract_nv_metrics(exp_type, result, tr.metadata)
    except Exception as exc:
        metrics = {"metrics_error": str(exc)}
    if result.model_name == "TimeTraceDecay" and mode in ("signal", "reference"):
        dark = off_level(light_of(ws_trace), ws_trace.x_ns, ws_trace.y) if ws_trace is not None else None
        metrics.update(fitted_drop(result, x, dark))

    dense_x = curve_axis(x, dict(zip(result.param_names, np.asarray(result.params, float))))
    dense_y = _evaluate(result, dense_x, x)
    extras = dict(result.extras or {})
    envelope = None
    if isinstance(extras.get("rabi_envelope"), dict):
        bounds = rabi_envelope_bounds(dense_x, extras["rabi_envelope"])
        if bounds is not None:
            envelope = {"x": arr(dense_x), "upper": arr(bounds[0]), "lower": arr(bounds[1])}
    plot_y = extras.pop("plot_y", None)
    band = (
        _conf_band(result, dense_x, x, np.asarray(plot_y, float) if plot_y is not None else y)
        if dense_y is not None
        else None
    )
    uncertainty = {
        **(result.uncertainty or {}),
        "band_available": band is not None,
        "band_note": (
            "1-sigma uncertainty of model mean from retained fit covariance"
            if band is not None
            else "Band unavailable: fit covariance or model evaluator missing/invalid"
        ),
    }
    params = []
    transformed = plot_y is not None or ((tr.metadata or {}).get("fit_provenance") or {}).get("fit_transformed")
    errs = np.asarray(result.errors, float)
    by_name = dict(zip(result.param_names, (float(v) for v in result.params)))
    for i, name in enumerate(result.param_names):
        meta = param_meta(name)
        err = float(errs[i]) if i < len(errs) else float("nan")
        val = float(result.params[i])
        # A standard error many orders below the value usually means a degenerate covariance. The size of a position
        # says nothing (z 10489 um, 2.87 GHz): it is judged against the width of its peak.
        width = {"center": "sigma", "x0": "w"}.get(name.split("_")[0])
        scale = by_name.get(width + name[len(name.split("_")[0]):], val) if width else val
        reliable = math.isfinite(err) and err > 0 and (scale == 0 or err / max(abs(scale), 1e-300) > 1e-7)
        fixed = result.free_mask is not None and not bool(result.free_mask[i])
        unit, desc = meta.units, meta.description
        native_time = (tr.metadata or {}).get("x_unit") or ("s" if tr.experiment_type == "TimeTrace" else "ns")
        if tr.scan_dim == "time" and tr.experiment_type != "TimeTrace":
            if unit == "ns":
                unit = native_time
            if unit == "GHz":
                unit = {"ps": "THz", "ns": "GHz", "us": "MHz", "µs": "MHz", "μs": "MHz", "ms": "kHz", "s": "Hz"}.get(
                    native_time, "1/" + native_time
                )
        if unit == "arb." and mode != "contrast" and not transformed:
            unit = (tr.metadata or {}).get("value_unit") or unit  # the fit ran on the recorded counts
        if result.model_name.startswith("T1"):
            if name == "T1":
                unit = tr.metadata.get("x_unit") or "ns"
                desc = "T1 timescale in the file's x units (not display-calibrated units)."
            elif name in ("A", "y0"):
                normalized = extras.get("t1_prep_mode") == "normalized_1_minus_data"
                unit = (
                    "normalized a.u."
                    if normalized
                    else ("dimensionless contrast" if mode == "contrast" else tr.metadata.get("value_unit") or "a.u.")
                )
                desc = (
                    f"{name} in normalized 1 - data space." if normalized else f"{name} in the measured {mode} space."
                )
        elif name == "T2" and exp_type in ("SpinEcho", "DEERDecay"):
            desc = "Echo coherence time on the file's axis: the delay τ of ONE arm. Over the total evolution 2τ it is twice this."
        params.append(
            {
                "name": name,
                "symbol": meta.symbol,
                "unit": unit,
                "desc": desc,
                "value": val,
                "error": 0.0 if fixed else err if reliable else None,
                "locked": fixed,
                "bound_hit": bool(result.bound_hits[i]) if i < len(result.bound_hits) else False,
            }
        )
    return clean(
        {
            "analysis": analysis,
            "model": result.model_name,
            "experiment": exp_type,
            "selection": result.selection_note,
            "provenance": (tr.metadata or {}).get("fit_provenance"),
            "message": result.message,
            "success": result.success,
            "status": status,
            "reason": reason,
            "nothing_found": nothing,
            "r2": result.r2,
            "rmse": result.rmse,
            "aic": result.aic,
            "bic": result.bic,
            "dw": result.durbin_watson,
            "residual_check": result.residual_check,
            "shot_check": shot,
            "weights_from": (tr.metadata or {}).get("weights_from", "sem"),
            "bound_hits": int(sum(result.bound_hits)),
            "params": params,
            "intervals": _lifetime_intervals(tr, result, locks),
            "metrics": metrics,
            "x": arr(x),
            "y_fit": arr(result.y_fit),
            "residuals": arr(residuals),
            "plot_y": arr(plot_y) if plot_y is not None else None,
            "plot_y_label": extras.pop("plot_y_label", None),
            "dense": {"x": arr(dense_x), "y": arr(dense_y), "band": arr(band)} if dense_y is not None else None,
            "envelope": envelope,
            "candidates": candidates or extras.pop("model_candidates", None),
            "identifiability": _identifiability(result, x, (tr.metadata or {}).get("x_unit") or ""),
            "peak_review": _odmr_peak_review(result, x, residuals),
            "rabi_calibration": _rabi_calibration(tr, result, metrics, x, status, analysis) if result.model_name.startswith("Rabi") else None,
            "odmr_sensitivity": _odmr_sensitivity(tr, result, x, residuals),
            "echo_sensitivity": _echo_sensitivity(tr, result, x, exp_type),
            "uncertainty": uncertainty,
            "extras": {k: v for k, v in extras.items() if not isinstance(v, (np.ndarray,)) or np.size(v) < 64},
            "elapsed_s": elapsed,
            "raw": fit_result_to_dict(result),
        }
    )


# ---------------------------------------------------------------------------
# 2D maps: spots and overlays
# ---------------------------------------------------------------------------


def _map_structure(z: np.ndarray) -> float:
    """How much neighbouring cells agree, along the axis where they agree less: about 0 for noise, 1 for smooth spots."""
    found = []
    for m in (z, z.T):
        a, b = m[:, :-1].ravel(), m[:, 1:].ravel()
        ok = np.isfinite(a) & np.isfinite(b)
        a, b = a[ok], b[ok]
        if a.size > 2 and np.ptp(a) > 0 and np.ptp(b) > 0:
            found.append(float(np.corrcoef(a, b)[0, 1]))
    return min(found, default=0.0)


def _auto_map(tr) -> tuple[str, np.ndarray]:
    """"Auto fluorescence": the recorded counts, unless the derived map clearly has more structure.

    Spread relative to the mean cannot decide this: contrast noise around zero always wins it.
    """
    maps = {}
    for key, m in (("reference", tr.reference2d), ("signal", tr.signal2d), ("value", tr.z2d)):
        m = None if m is None else np.asarray(m, float)
        if m is not None and np.any(np.isfinite(m) & (m != 0)):
            maps[key] = m
    if not maps:
        return "value", tr.z2d
    score = {key: _map_structure(m) for key, m in maps.items()}
    name = next(iter(maps))  # the first in the order above, replaced only by a clearly better one
    for key in maps:
        if score[key] > score[name] + 0.1:
            name = key
    return name, maps[name]


def _map_arrays(ws: Workspace, path: str, detector: str, mode: str, source: str = "value"):
    tr = ws.trace(path, detector, mode)
    if tr.scan_dim != "scan2d" or tr.z2d is None:
        raise ValueError("Not a 2D map.")
    x = np.asarray(tr.x2d, float)[0, :]
    y = np.asarray(tr.y2d, float)[:, 0]
    if source == "signal" and tr.signal2d is not None:
        z = tr.signal2d
    elif source == "reference" and tr.reference2d is not None:
        z = tr.reference2d
    elif source == "difference" and tr.signal2d is not None and tr.reference2d is not None:
        z = np.asarray(tr.reference2d, float) - np.asarray(tr.signal2d, float)
    elif source == "auto":
        z = _auto_map(tr)[1]
    else:
        z = tr.z2d
    return tr, x, y, np.asarray(z, float)


@analysis_result
def spots(ws: Workspace, path: str, detector: str, mode: str, opts: dict) -> dict:
    tr, x, y, z = _map_arrays(ws, path, detector, mode, opts.get("source", "auto"))
    polarity = {"Auto": "auto", "Bright": "bright", "Dark": "dark", "Bright and dark": "both"}.get(
        opts.get("polarity", "Auto"), "auto"
    )
    res = detect_fluorescent_spots(
        x,
        y,
        z,
        polarity=polarity,
        threshold_sigma=float(opts.get("threshold", 3.0)),
        min_pixels=int(opts.get("min_pixels", 4)),
        max_spots=int(opts.get("max_spots") or 12),
        background_window_pixels=int(opts.get("bg_window", 0) or 0),
        **pixel_noise(tr, z),
    )
    rows = []
    for s in res.spots:
        d = asdict(s)
        d.update(
            {
                "fwhm_major": s.sigma_major * FWHM_PER_SIGMA,
                "fwhm_minor": s.sigma_minor * FWHM_PER_SIGMA,
                "hwhm_major": s.sigma_major * FWHM_PER_SIGMA / 2,
                "hwhm_minor": s.sigma_minor * FWHM_PER_SIGMA / 2,
                "axis_ratio": s.sigma_major / s.sigma_minor if s.sigma_minor else None,
                "detector": tr.detector_id,
            }
        )
        for side in ("major", "minor"):
            err = d.pop(f"sigma_{side}_err")
            d[f"fwhm_{side}_err"] = None if err is None else err * FWHM_PER_SIGMA
        rows.append(d)
    source = opts.get("source", "auto")
    return clean(
        {
            "spots": rows,
            "map": _auto_map(tr)[0] if source == "auto" else source,
            "skipped": res.skipped,
            "noise_sigma": res.noise_sigma,
            "bg_window": res.background_window_pixels,
            "polarities": list(res.tested_polarities),
            "source_map": arr(z),
        }
    )


def spot_offset(first: list[dict], second: list[dict]) -> dict | None:
    """The shift between two lists of fitted spots (nvfit.scan_spots.match_offset), second minus first."""
    return clean(match_offset([SpotFit.from_dict(s) for s in first], [SpotFit.from_dict(s) for s in second]))


def compare_spots(ws: Workspace, a: dict, b: dict, mode: str) -> dict:
    dx, dy = b["center_x"] - a["center_x"], b["center_y"] - a["center_y"]
    out = {
        "dx": dx,
        "dy": dy,
        "distance": math.hypot(dx, dy),
        "fwhm_major_ratio": b["fwhm_major"] / a["fwhm_major"] if a.get("fwhm_major") else None,
        "fwhm_minor_ratio": b["fwhm_minor"] / a["fwhm_minor"] if a.get("fwhm_minor") else None,
        # An ellipse looks the same after half a turn, so 89 and -89 degrees are 2 degrees apart.
        "angle_diff": (b["angle_deg"] - a["angle_deg"] + 90.0) % 180.0 - 90.0,
        "amplitude_ratio": b["amplitude"] / a["amplitude"] if a.get("amplitude") else None,
    }
    ex, ey = (math.hypot(a[k], b[k]) if a.get(k) is not None and b.get(k) is not None else None
              for k in ("center_x_err", "center_y_err"))
    if ex is not None and ey is not None:
        out.update(dx_err=ex, dy_err=ey)
        if out["distance"] > 0:
            out["distance_err"] = math.hypot(dx * ex, dy * ey) / out["distance"]
    x1 = y1 = None
    try:
        _, x1, y1, z1 = _map_arrays(ws, a["path"], a["detector"], mode, a.get("source", "auto"))
        _, x2, y2, z2 = _map_arrays(ws, b["path"], b["detector"], mode, b.get("source", "auto"))
        # Equal shapes are not enough: shifted or reversed grids would pair unrelated cells. Correlate only
        # maps measured on the same coordinates (within a small fraction of a pixel).
        if z1.shape == z2.shape and _same_grid(x1, x2) and _same_grid(y1, y2):
            cx, cy = (a["center_x"] + b["center_x"]) / 2, (a["center_y"] + b["center_y"]) / 2
            r = 2.0 * max(a.get("fwhm_major", 0), b.get("fwhm_major", 0))
            mx = np.abs(x1 - cx) <= r
            my = np.abs(y1 - cy) <= r
            p, q = z1[np.ix_(my, mx)].ravel(), z2[np.ix_(my, mx)].ravel()
            ok = np.isfinite(p) & np.isfinite(q)
            if ok.sum() >= 4:
                out["profile_correlation"] = float(np.corrcoef(p[ok], q[ok])[0, 1])
        else:
            out["profile_correlation_note"] = "Not computed: the two maps are not on the same measured grid."
    except Exception as exc:
        out["profile_correlation_note"] = f"Not computed: {exc}"
    # Pixel distance uses each axis's own spacing, so anisotropic pixels are counted correctly.
    px, py = _median_step(x1), _median_step(y1)
    if px and py:
        out["dx_px"], out["dy_px"] = dx / px, dy / py
        out["distance_px"] = math.hypot(dx / px, dy / py)
    else:
        out["distance_px"] = None
    return clean(out)


def _median_step(axis) -> float | None:
    try:
        step = abs(float(np.median(np.diff(np.asarray(axis, dtype=float)))))
    except Exception:
        return None
    return step if math.isfinite(step) and step > 0 else None


def _same_grid(u, v, tol: float = 1e-3) -> bool:
    u, v = np.asarray(u, dtype=float), np.asarray(v, dtype=float)
    if u.shape != v.shape:
        return False
    step = _median_step(u) or 1.0
    return bool(np.allclose(u, v, rtol=0.0, atol=tol * step))


def map_overlay(ws: Workspace, first: dict, second: dict, opts: dict) -> dict:
    first_analysis = analysis_for(
        ws,
        first["path"],
        first["detector"],
        first.get("mode", "contrast"),
        {"map_source": first.get("source", "value")},
        kind="map",
    )
    second_analysis = analysis_for(
        ws,
        second["path"],
        second["detector"],
        second.get("mode", "contrast"),
        {"map_source": second.get("source", "value")},
        kind="map",
    )
    t1, x1, y1, z1 = _map_arrays(
        ws, first["path"], first["detector"], first.get("mode", "contrast"), first.get("source", "value")
    )
    t2, x2, y2, z2 = _map_arrays(
        ws, second["path"], second["detector"], second.get("mode", "contrast"), second.get("source", "value")
    )
    if not compatible_axes(tuple(t1.scan_axes), tuple(t2.scan_axes)):
        raise ValueError("The maps are not in the same plane.")
    if axis_key(t1.scan_axes[0]) != axis_key(t2.scan_axes[0]):  # opposite stored order: transpose the second map
        x2, y2, z2 = y2, x2, z2.T

    def map_unit(tr, axis):
        units = (tr.metadata or {}).get("axis_units") or {}
        if not isinstance(units, dict):
            units = {}
        return units.get(axis_key(axis), units.get(axis, (tr.metadata or {}).get("x_unit") or ""))

    x2 = x2 * unit_scale(map_unit(t2, t1.scan_axes[0]), map_unit(t1, t1.scan_axes[0]))
    y2 = y2 * unit_scale(map_unit(t2, t1.scan_axes[1]), map_unit(t1, t1.scan_axes[1]))
    obs1 = first.get("source", "value")
    obs2 = second.get("source", "value")
    obs1 = first.get("mode", "contrast") if obs1 == "value" else obs1
    obs2 = second.get("mode", "contrast") if obs2 == "value" else obs2
    if obs1 != obs2:
        raise ValueError("Map comparison requires matching source observables.")
    value_unit = lambda tr: "dimensionless" if obs1 == "contrast" else (tr.metadata or {}).get("value_unit") or "a.u."
    z2 = z2 * unit_scale(value_unit(t2), value_unit(t1))
    ov = build_map_overlay(
        (x1, y1, z1),
        (x2, y2, z2),
        shared=bool(opts.get("shared")),
        background_percentile=float(opts.get("background", 10.0)),
        palette=str(opts.get("palette", "Pink / teal")),
    )
    png = _overlay_png(ov.x_edges, ov.y_edges, ov.rgba, swap=bool(opts.get("swap")))
    request = {"first": first, "second": second, "opts": opts}
    analysis = result_envelope(
        first_analysis["descriptor"],
        first_analysis["source_revision"],
        request,
        {source_path(second["path"]): second_analysis["source_revision"]},
        "map_overlay",
    )
    return clean(
        {
            "x_edges": arr(ov.x_edges),
            "y_edges": arr(ov.y_edges),
            "png": png,
            "ranges": ov.ranges,
            "request": request,
            "analysis": analysis,
            "analyses": [first_analysis, second_analysis],
            "units": {"x": map_unit(t1, t1.scan_axes[0]), "y": map_unit(t1, t1.scan_axes[1]), "value": value_unit(t1)},
            "x_label": _map_axis_label(t1, 0, "X"),
            "y_label": _map_axis_label(t1, 1, "Y"),
            "cells": {"primary": arr(ov.primary), "secondary": arr(ov.secondary), "rgba": arr(ov.rgba)},
        }
    )


def _overlay_png(xe: np.ndarray, ye: np.ndarray, rgba: np.ndarray, swap: bool = False, max_px: int = 1200) -> str:
    """Rasterize native cell rectangles by copying each cell's colour (no interpolation)."""
    from PIL import Image

    if swap:
        xe, ye, rgba = ye, xe, np.transpose(rgba, (1, 0, 2))
    w_span, h_span = float(xe[-1] - xe[0]), float(ye[-1] - ye[0])
    min_cell = min(np.min(np.diff(xe)) / w_span, np.min(np.diff(ye)) / h_span)
    scale = int(min(max_px, max(rgba.shape[1], rgba.shape[0], math.ceil(4 / max(min_cell, 1e-6)))))
    nx = max(rgba.shape[1], min(max_px, scale))
    ny = max(rgba.shape[0], min(max_px, int(round(nx * h_span / w_span)) if w_span else scale))
    px = xe[0] + (np.arange(nx) + 0.5) * w_span / nx
    py = ye[0] + (np.arange(ny) + 0.5) * h_span / ny
    ix = np.clip(np.searchsorted(xe, px, side="right") - 1, 0, rgba.shape[1] - 1)
    iy = np.clip(np.searchsorted(ye, py, side="right") - 1, 0, rgba.shape[0] - 1)
    img = rgba[np.ix_(iy, ix)]
    img = (np.clip(img, 0, 1) * 255).astype(np.uint8)[::-1]  # image rows top-down
    buf = io.BytesIO()
    Image.fromarray(img, "RGBA").save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


# ---------------------------------------------------------------------------
# Time traces
# ---------------------------------------------------------------------------


@analysis_result
def time_stats(ws: Workspace, path: str, mode: str, windows: dict, proc: dict | None = None) -> dict:
    ds = ws.dataset(path, mode)
    out = {}
    for det, tr in ds.detectors.items():
        x, y = np.asarray(tr.x_ns, float), np.asarray(tr.y, float)
        # Levels with the light off are reported next to the statistics, so they never need the lit samples dropped.
        light, chosen = light_of(tr), selected_samples(x, y, proc)
        if light and light["state"] is not None:
            light = {**light, "state": np.asarray(light["state"])[chosen]}
        off, parts = off_level(light, x[chosen], y[chosen]), segments(light, x[chosen], y[chosen])
        ok = trace_samples(tr, proc)
        x, y = x[ok], y[ok]
        if not len(y):
            out[det] = {"n": 0}
            continue
        row = {"mean": float(np.mean(y)), "sd": float(np.std(y, ddof=1)) if len(y) > 1 else None, "n": int(len(y))}
        row["cv"] = row["sd"] / row["mean"] if row["sd"] is not None and row["mean"] else None
        row["off"], row["segments"] = off, parts
        for key in ("a", "b"):
            w = windows.get(key)
            if w:
                sel = (x >= w[0]) & (x <= w[1])
                row[f"{key}_mean"] = float(np.mean(y[sel])) if sel.any() else None
                row[f"{key}_n"] = int(sel.sum())
        if row.get("a_mean") and row.get("b_mean") is not None:
            row["change"] = row["b_mean"] / row["a_mean"] - 1.0
            above = row["a_mean"] - row["off"]["start"]["mean"] if row["off"] and mode in ("signal", "reference") else 0.0
            if above > 0:
                row["net_change"] = (row["b_mean"] - row["off"]["end"]["mean"]) / above - 1.0
        out[det] = row
    return clean(out)


def periodogram(ws: Workspace, path: str, detector: str, mode: str, proc: dict | None = None) -> dict:
    """Lomb–Scargle power of an unevenly sampled time trace, and the tones that stand out from its noise."""
    from nvfit import periodicity

    tr = ws.trace(path, detector, mode)
    x, y = np.asarray(tr.x_ns, float), np.asarray(tr.y, float)
    ok = trace_samples(tr, proc)
    x, y = x[ok], y[ok]
    trimmed, middle = 0, float(np.median(y)) if len(y) else 0.0
    if mode in ("signal", "reference") and middle > 0:
        # Light switched on late or off early: that edge spreads power over every frequency and hides real tones.
        lit = np.flatnonzero(y > 0.3 * middle)
        trimmed = len(y) - (lit[-1] - lit[0] + 1)
        x, y = x[lit[0]:lit[-1] + 1], y[lit[0]:lit[-1] + 1]
    steps = np.diff(np.unique(x))
    if len(x) < 4 or len(steps) < 3:
        raise ValueError(f"A periodogram needs at least 4 samples at distinct times; this trace has {len(steps) + 1 if len(x) else 0}.")
    if float(np.ptp(y)) <= np.finfo(float).eps * max(1.0, float(np.max(np.abs(y)))):
        raise ValueError("The signal is constant, so it has no periodic content to show.")
    span = float(x.max() - x.min())
    dt = float(np.median(steps))  # spacing between distinct timestamps; duplicates would give zero
    if 1.0 / span >= 0.5 / dt:
        raise ValueError("The trace is too short for its sampling: the lowest resolvable frequency is not below Nyquist.")
    if len(x) < 50:  # too few frequencies to know the noise level: show the power, judge nothing
        step = 1.0 / (periodicity.OVERSAMPLE * span)
        n = int(0.5 / dt / step)
        p = periodicity.power(x - x.min(), y - np.mean(y), step, n)[periodicity.OVERSAMPLE - 1:]
        f = step * np.arange(periodicity.OVERSAMPLE, n + 1)
        return clean({"freq_hz": arr(f), "power": arr(p), "threshold": None, "nyquist_hz": 0.5 / dt, "tones": [], "judged": False, "trimmed": trimmed})
    out = periodicity.analyse(x, y)
    f, p, level = periodicity.thin(out["freq_hz"], out["power"], out["threshold"])
    return clean({**out, "freq_hz": arr(f), "power": arr(p), "threshold": arr(level), "judged": True, "mean": float(np.mean(y)), "trimmed": trimmed})


# ---------------------------------------------------------------------------
# Batch
# ---------------------------------------------------------------------------


def _row_key(r: dict) -> tuple:
    return (r.get("relative_path") or r.get("file") or "", r.get("detector_id") or "")


def merge_summary_rows(old: list[dict], new: list[dict]) -> list[dict]:
    """Replace old rows matching a new row's (path, detector) key, keep the rest in order, append unmatched new rows."""
    new_by_key = {_row_key(r): r for r in new}
    used, out = set(), []
    for r in old:
        k = _row_key(r)
        if k in new_by_key:
            if k not in used:
                out.append(new_by_key[k])
                used.add(k)
        else:
            out.append(r)
    out.extend(r for r in new if _row_key(r) not in used)
    return out


def _merge_csv(path: Path, old: list[dict]) -> list[dict]:
    """Merge `old` rows into the freshly written CSV at `path`, rewriting it with the union of columns."""
    if not path.exists():
        return old
    with path.open(newline="", encoding="utf-8") as fh:
        rd = csv.DictReader(fh)
        new, cols = list(rd), list(rd.fieldnames or [])
    if not old:
        return new
    merged = merge_summary_rows(old, new)
    names = list(old[0].keys())
    for r in merged:
        names.extend(k for k in r if k not in names)
    for c in cols:
        if c not in names:
            names.append(c)
    text = io.StringIO(newline="")
    wr = csv.DictWriter(text, fieldnames=names, restval="")
    wr.writeheader()
    wr.writerows(merged)
    write_file(path, text.getvalue().encode("utf-8"))
    return merged


def _read_csv(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def batch_run_record(output_dir):
    from nvfit.batch_manifest import load_manifest

    path = Path(output_dir) / "batch_manifest.json"
    return load_manifest(path, validate_sources=False) if path.exists() else None


def batch_start(ws: Workspace, opts: dict) -> str:
    opts = deepcopy(opts)
    from nvfit.batch_manifest import load_manifest

    replay = load_manifest(opts["manifest_path"]) if opts.get("manifest_path") else None
    output_dir = replay["options"]["output_dir"] if replay else opts["output_dir"]
    job_id = "batch" + uuid.uuid4().hex
    job = {
        "id": job_id,
        "state": "running",
        "done": 0,
        "total": 0,
        "log": [],
        "rows": [],
        "error": None,
        "output_dir": output_dir,
        "cancel": False,
        "manifest_path": None,
    }
    with ws._lock:
        if any(
            j["state"] == "running" and os.path.normcase(j["output_dir"]) == os.path.normcase(output_dir)
            for j in ws.jobs.values()
        ):
            raise ValueError("A batch is already writing this output folder.")
        ws.jobs[job_id] = job

    def progress(done, total, name, message):
        job["done"], job["total"] = done, total
        job["log"].append(f"[{done}/{total}] {name}: {message}")
        record = batch_run_record(output_dir)
        if record:
            job["manifest_path"] = record["manifest_path"]
            job["unfinished_count"] = sum(r["state"] == "pending" for r in record["rows"])
            job["discovery_complete"] = record.get("discovery_complete", True)
            job["rows"] = [r["summary"] for r in record["rows"] if r["state"] in ("completed", "preserved")]

    def work():
        try:
            runtime = {"progress_callback": progress, "cancel_requested": lambda: job["cancel"]}
            if replay:
                result = pro_batch.replay_batch(
                    opts["manifest_path"],
                    selected_rows=opts.get("rows"),
                    resume_unfinished=bool(opts.get("resume_unfinished")),
                    **runtime,
                )
            else:
                result = pro_batch.run_batch(
                    input_dir=Path(opts["input_dir"]),
                    output_dir=Path(output_dir),
                    mode=opts.get("mode", "contrast"),
                    bin_size=int(opts.get("bin", 1)),
                    smooth_window=int(opts.get("smooth", 1)),
                    roi_min=opts.get("roi_min"),
                    roi_max=opts.get("roi_max"),
                    single_file=Path(opts["single_file"]) if opts.get("single_file") else None,
                    model_override=opts.get("model") or None,
                    multistart=int(opts.get("multistart", 12)),
                    robust=bool(opts.get("robust")),
                    odmr_multipeak=bool(opts.get("odmr_multi")),
                    dpi=int(opts.get("dpi", 180)),
                    write_origin_bundles=bool(opts.get("origin", True)),
                    recursive=bool(opts.get("recursive")),
                    skip_checkpoints="finished" if opts.get("skip_checkpoints") == "finished" else bool(opts.get("skip_checkpoints")),
                    kinds=opts.get("kinds") or None,
                    kind_of=lambda p: ws.peek(str(p)).get("type"),
                    detector=opts.get("detector", "all"),
                    detector_labels=opts.get("detector_labels"),
                    ui_options=opts,
                    **runtime,
                )
            if result:
                job.update(result)
            else:
                job.update(state="finished", rows=read_batch_summary(output_dir))
        except KeyboardInterrupt:
            job["state"] = "cancelled"
        except Exception as exc:
            job["state"], job["error"] = "failed", str(exc)
        finally:
            if job.get("manifest_path"):
                record = load_manifest(job["manifest_path"], validate_sources=False)
                job.update(
                    done=record["completed_count"],
                    total=len(record["requested_rows"]),
                    unfinished_count=sum(r["state"] == "pending" for r in record["rows"]),
                    discovery_complete=record.get("discovery_complete", True),
                    rows=[r["summary"] for r in record["rows"] if r["state"] in ("completed", "preserved")],
                )

    threading.Thread(target=work, daemon=True).start()
    return job_id


def batch_import(ws, manifest_path, row_key, look=False):
    """The saved fit of one row. look: only to show it, so any verdict will do and only its own source has to be unchanged."""
    from nvfit.batch_manifest import load_manifest, fingerprint

    manifest = load_manifest(manifest_path, validate_sources=not look)
    row = next((r for r in manifest["rows"] if r["row_id"] == row_key), None)
    if not row or not row.get("summary") or (not look and row["summary"]["status"] not in ("PASS", "WARN")):
        raise ValueError("This row has no ordinary converged fit to import.")
    output = next((o for o in row.get("outputs", []) if o["path"].endswith("_result.json")), None)
    if not output or fingerprint(output["path"])["sha256"] != output["revision"]["sha256"]:
        raise ValueError("The stored result is missing or changed.")
    if look and fingerprint(row["source_path"])["sha256"] != row["summary"].get("source_sha256"):
        raise ValueError("The file changed after this fit was made.")
    saved = json.loads(Path(output["path"]).read_text(encoding="utf-8"))
    series = saved.get("series")
    if not series:
        raise ValueError("This older run lacks stored curves; start a new batch before importing.")
    options = manifest["options"]
    mode = saved["provenance"]["mode"]
    path = row["source_path"]
    det = row["detector_id"]
    proc = {
        "bin": options["bin_size"],
        "smooth": options["smooth_window"],
        "roi_min": options["roi_min"],
        "roi_max": options["roi_max"],
        "iterations": None,
        "excluded": [],
        "exclusion_ranges": [],
        "steps": [],
    }
    extras = saved.get("fit_extras") or {}
    custom = manifest.get("auxiliary", {}).get("custom_model")
    if custom:
        extras["custom_spec"] = custom
    spec = {
        "model": "CustomModel" if custom else "Auto",
        "experiment": saved["experiment_type"],
        "multistart": options["multistart"],
        "robust": options["robust"],
        "odmr_multi": options["odmr_multipeak"],
        "odmr_peaks": 4,
        "odmr_auto_peaks": True,
        "odmr_polarity": "Auto",
        "rabi_mode": "Single reliable Rabi",
        "sem_weights": True,
        "sem_weights_all": False,
        "t1_prep": {
            "normalized_1_minus_data": "Normalize then 1-data",
            "direct_decay": "Direct decay",
            "direct": "Direct T1",
        }.get(extras.get("t1_prep_mode"), "Auto"),
        "t1_family": "Stretched exponential" if extras.get("t1_model_family") == "stretched" else "Regular exponential",
        "range_min": None,
        "range_max": None,
        "fit_smoothed": options["smooth_window"] > 1,
        "params": {},
        "custom_spec": custom,
        "batch_options": options,
    }
    names = list(saved["params"])
    metrics = saved["metrics"]
    result = FitResult(
        model_name=saved["selected_model"],
        param_names=names,
        params=np.array([saved["params"][n] for n in names], float),
        errors=np.array([saved["errors"].get(n) for n in names], float),
        y_fit=np.asarray(series["y_fit"], float),
        r2=metrics["r2"],
        rmse=metrics["rmse"],
        aic=metrics["aic"],
        bic=metrics["bic"],
        durbin_watson=metrics["durbin_watson"],
        bound_hits=[bool(saved["bound_hits"].get(n)) for n in names],
        success=metrics["success"],
        message=metrics["message"],
        extras=extras,
        selection_note=saved["selection_note"],
        covariance=np.asarray(saved["covariance"], float) if saved.get("covariance") is not None else None,
        free_mask=saved.get("free_mask"),
        uncertainty=saved.get("uncertainty") or {},
        residual_check=saved.get("residual_check"),
    )
    analysis = analysis_for(ws, path, det, mode, proc, spec)
    analysis["imported_from"] = {"run_id": manifest["run_id"], "row_id": row_key, "manifest_path": manifest_path}
    tr = ws.trace(path, det, mode)
    fit = _fit_payload(
        tr,
        np.asarray(series["x"], float),
        np.asarray(series["input_y"], float),
        saved["experiment_type"],
        result,
        analysis=analysis,
    )
    fit.update(status=saved["status"], reason=saved["status_reason"], metrics=saved["nv_metrics"])
    data = trace_payload(ws, path, det, mode, proc)
    data["proc"].update(x=series["x"], y=series["input_y"], fit_x=series["x"], fit_y=series["input_y"], smooth=None)
    return clean(
        {"path": path, "detector": det, "mode": mode, "proc": proc, "spec": spec, "data": {det: data}, "fit": fit}
    )


def batch_rerun(ws, manifest_path, rows):
    if not rows:
        raise ValueError("Choose at least one row to rerun.")
    return batch_start(ws, {"manifest_path": manifest_path, "rows": list(rows)})


def batch_resume(ws, manifest_path):
    from nvfit.batch_manifest import load_manifest

    record = load_manifest(manifest_path)
    pending = [r["row_id"] for r in record["rows"] if r["state"] in ("pending", "not_requested")]
    if not pending and record.get("discovery_complete", True):
        raise ValueError("This run has no unfinished rows.")
    return batch_start(ws, {"manifest_path": manifest_path, "rows": pending, "resume_unfinished": True})


def read_batch_summary(output_dir: str) -> list[dict]:
    record = batch_run_record(output_dir)
    if record:
        return [r["summary"] for r in record["rows"] if r["state"] in ("completed", "preserved")]
    path = Path(output_dir) / "batch_summary.csv"
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def batch_cli(opts: dict) -> str:
    """Command line reproducing every option batch_start passes to run_batch (Windows quoting)."""
    if opts.get("manifest_path"):
        args = ["python", "-m", "nvfit.pro_batch", "--manifest", str(opts["manifest_path"])]
        for row in opts.get("rows") or []:
            args += ["--row", str(row)]
        return subprocess.list2cmdline(args)
    args = ["python", "-m", "nvfit.pro_batch"]
    if opts.get("single_file"):
        args += ["--single-file", str(opts["single_file"])]
    else:
        args += ["--input-dir", str(opts.get("input_dir", ""))]
    args += ["--output-dir", str(opts.get("output_dir", ""))]
    if opts.get("mode", "contrast") != "contrast":
        args += ["--mode", str(opts["mode"])]
    args += ["--detector", str(opts.get("detector", "all"))]
    labels = opts.get("detector_labels") or {}
    for det, default in (("detector1", "Detector 1"), ("detector2", "Detector 2")):
        if labels.get(det) and labels[det] != default:
            args += [f"--{det}-label", str(labels[det])]
    for flag, key, default in (
        ("--bin-size", "bin", 1),
        ("--smooth-window", "smooth", 1),
        ("--multistart", "multistart", 12),
        ("--dpi", "dpi", 180),
    ):
        if int(opts.get(key, default)) != default:
            args += [flag, str(int(opts[key]))]
    for flag, key in (("--roi-min", "roi_min"), ("--roi-max", "roi_max")):
        if opts.get(key) is not None:
            args += [flag, repr(float(opts[key]))]
    if opts.get("model"):
        args += ["--model-override", str(opts["model"])]
    for flag, key in (
        ("--robust", "robust"),
        ("--odmr-multipeak", "odmr_multi"),
        ("--recursive", "recursive"),
    ):
        if opts.get(key):
            args.append(flag)
    if opts.get("skip_checkpoints"):
        args += ["--skip-checkpoints", "finished" if opts["skip_checkpoints"] == "finished" else "all"]
    for kind in opts.get("kinds") or []:
        args += ["--kind", str(kind)]
    if not opts.get("origin", True):
        args.append("--no-origin-bundle")
    return subprocess.list2cmdline(args)


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------


def _decode_data_url(data: str) -> bytes:
    return base64.b64decode(data.split(",", 1)[1] if "," in data else data)


def svg_to_pdf_bytes(svg: str) -> bytes:
    """Convert a Plotly-style SVG string to vector PDF bytes (svglib + reportlab)."""
    import re
    import xml.etree.ElementTree as ET
    from reportlab.graphics import renderPDF
    from svglib.svglib import svg2rlg

    # svglib mishandles percentage font sizes (Plotly superscripts use 70%): resolve them to px.
    def fix(node, parent_px=16.0):
        style = node.get("style") or ""
        m = re.search(r"font-size:\s*([\d.]+)(px|%)", style)
        px = parent_px
        if m:
            px = float(m.group(1)) * (parent_px / 100.0 if m.group(2) == "%" else 1.0)
            if m.group(2) == "%":
                node.set("style", style.replace(m.group(0), f"font-size: {px:.2f}px"))
        for child in node:
            fix(child, px)

    root = ET.fromstring(svg.encode("utf-8"))
    fix(root)
    ET.register_namespace("", "http://www.w3.org/2000/svg")
    ET.register_namespace("xlink", "http://www.w3.org/1999/xlink")
    drawing = svg2rlg(io.BytesIO(ET.tostring(root, encoding="utf-8")))
    if drawing is None:
        raise ValueError("SVG could not be converted")
    return renderPDF.drawToString(drawing)


def validate_analysis(ws, envelope):
    from nvfit.analysis_identity import scientific_revision, canonical

    try:
        expected = result_envelope(
            envelope["descriptor"],
            envelope["source_revision"],
            envelope["settings"],
            envelope["dependencies"],
            envelope["kind"],
        )
        if expected["signature"] != envelope["signature"] or envelope.get("unverified"):
            return {"fresh": False, "reason": "the result does not match the record saved with it"}
        sources = dict(envelope.get("dependencies") or {})
        path = envelope["descriptor"]["source"]
        if path == "aggregate":
            sources.update(envelope["source_revision"])
        elif path != "manual":
            sources[path] = envelope["source_revision"]
        for path, revision in sources.items():
            if canonical(scientific_revision(ws.source_revision(path))) != canonical(scientific_revision(revision)):
                return {"fresh": False, "reason": f"{Path(path).name} has changed on disk since then"}
        return {"fresh": True, "reason": ""}
    except (OSError, KeyError, ValueError) as exc:
        return {"fresh": False, "reason": str(exc)}


def export_results(ws: Workspace, req: dict) -> dict:
    if req.get("combined_recipe"):
        recipe = req["combined_recipe"]
        # Validate virtual sources before writing any output.
        combine_datasets(ws.dataset, recipe, req.get("mode", "contrast"))
        with ws._lock:
            ws.combined[recipe["path"]] = recipe
    for envelope in (
        req.get("analysis"),
        (req.get("fit") or {}).get("analysis"),
        (req.get("map_comparison") or {}).get("analysis"),
    ):
        if envelope:
            validation = validate_analysis(ws, envelope)
            if not validation["fresh"]:
                raise ValueError("Export source changed; reload before saving. " + validation["reason"])
    folder = Path(req["output_dir"])
    # Build everything first, then swap it in: an error on the way leaves earlier exports untouched.
    with tempfile.TemporaryDirectory(prefix="smartfitter_export_") as stage:
        staged, warnings = _export_files(ws, req, Path(stage))
        written = publish([Path(p) for p in staged], folder)
    return {"written": [str(p) for p in written], "folder": str(folder), "warnings": warnings}


_STAGE_AXIS = re.compile(r"^Stage ([XYZ])\b")


def _named_spot(row: dict, labels) -> dict:
    """A fitted spot for the CSV: positions under the names of the map's axes, stage axes in the order X, Y, Z.

    Spots are fitted along the stored axes, and most scans store Y first, so ``center_x`` is not Stage X there."""
    first, second = ([str(v) for v in labels] if labels and len(labels) == 2 and all(labels) else ["first axis", "second axis"])
    pairs = [(first, "center_x"), (second, "center_y")]
    angle = row.get("angle_deg")
    letters = [_STAGE_AXIS.match(v) for v in (first, second)]
    if all(letters) and letters[0][1] > letters[1][1]:
        pairs.reverse()
        if angle is not None:
            angle = 90.0 - ((float(angle) + 90.0) % 180.0 - 90.0)
            angle = angle - 180.0 if angle > 90.0 else angle
    out = {k: row.get(k) for k in ("detector", "detector_label", "spot_id", "polarity") if k in row}
    for name, key in pairs:
        out[name], out[f"{name} error"] = row.get(key), row.get(f"{key}_err")
    out[f"angle from {pairs[0][0].split(' [')[0]} (deg)"] = angle
    used = {"center_x", "center_y", "center_x_err", "center_y_err", "angle_deg", *out}
    return {**out, **{k: v for k, v in row.items() if k not in used}}


def _raw_axis_names(ds) -> list[str]:
    tr = next(iter(ds.detectors.values()))
    return [_map_axis_label(tr, 0, "x"), _map_axis_label(tr, 1, "y_coord")] if tr.scan_dim == "scan2d" else ["x", "y_coord"]


def _export_files(ws: Workspace, req: dict, out_dir: Path) -> tuple[list[str], list[str]]:
    """Write every requested export into ``out_dir``; returns the files and any warnings."""
    stem = req["stem"]
    written = []
    warnings: list[str] = []
    images = req.get("images") or {}
    if images.get("png"):
        p = out_dir / f"{stem}_fit.png"
        p.write_bytes(_decode_data_url(images["png"]))
        written.append(str(p))
    if images.get("svg"):
        p = out_dir / f"{stem}_fit.svg"
        p.write_text(images["svg"], encoding="utf-8")
        written.append(str(p))
    pdf_done = False
    if images.get("pdf_svg"):
        try:
            p = out_dir / Path(req.get("pdf_filename") or f"{stem}_fit.pdf").name
            p.write_bytes(svg_to_pdf_bytes(images["pdf_svg"]))
            written.append(str(p))
            pdf_done = True
        except Exception as exc:  # fall back to the raster PDF below, and say so
            vector_error = str(exc) or exc.__class__.__name__
        else:
            vector_error = None
    if images.get("pdf_png") and not pdf_done:
        from PIL import Image

        p = out_dir / Path(req.get("pdf_filename") or f"{stem}_fit.pdf").name
        Image.open(io.BytesIO(_decode_data_url(images["pdf_png"]))).convert("RGB").save(
            p, "PDF", resolution=float(req.get("dpi", 300))
        )
        written.append(str(p))
        if images.get("pdf_svg"):
            warnings.append(
                f"{p.name} is a raster (bitmap) PDF at {float(req.get('dpi', 300)):g} dpi: "
                f"vector conversion failed ({vector_error}). Text and lines will not scale."
            )
    elif (images.get("pdf_svg") or images.get("pdf_png")) and not pdf_done:
        warnings.append(f"PDF was not written: vector conversion failed ({vector_error}) and no raster fallback was supplied.")
    if images.get("report_png"):
        p = out_dir / f"{stem}_report.png"
        p.write_bytes(_decode_data_url(images["report_png"]))
        written.append(str(p))
    doc = {
        "app": f"SmartFitter {APP_VERSION}",
        "exported_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "analysis": req.get("analysis"),
        "historical_results": req.get("historical_results"),
        "source": req.get("source"),
        "detector": req.get("detector"),
        "mode": req.get("mode"),
        "processing": req.get("processing"),
        "fit_spec": req.get("fit_spec"),
        "fit": req.get("fit"),
        "spots": req.get("spots"),
        # center_x of a spot lies along the first of these, center_y along the second, angle_deg from first to second.
        "spot_axes": req.get("spot_axes"),
        "map_comparison": req.get("map_comparison"),
        "plot_state": req.get("plot_state"),
        "provenance": req.get("provenance"),
        "iteration_fits": req.get("iteration_fits"),
        "iteration_sensitivity": req.get("iteration_sensitivity"),
        "combined_recipe": req.get("combined_recipe"),
    }
    if req.get("json", True):
        p = out_dir / f"{stem}_result.json"
        p.write_text(json.dumps(clean(doc), indent=2), encoding="utf-8")
        written.append(str(p))
    fit = req.get("fit") or {}
    src = req.get("source")
    if req.get("csv") and fit:
        p = out_dir / f"{stem}_result.csv"
        with p.open("w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["parameter", "value", "error", "unit"])
            for prm in fit.get("params", []):
                w.writerow([prm["name"], prm["value"], prm.get("error"), prm.get("unit", "")])
            for k, v in (fit.get("metrics") or {}).items():
                w.writerow([k, v, "", ""])
            for k in ("r2", "rmse", "aic", "bic", "dw"):
                w.writerow([k, fit.get(k), "", ""])
            for key, value in (fit.get("provenance") or req.get("provenance") or {}).items():
                w.writerow(["provenance." + key, json.dumps(clean(value), ensure_ascii=False), "", ""])
        written.append(str(p))
    if req.get("origin") and src:
        data = trace_payload(ws, src, req.get("detector"), req.get("mode", "contrast"), req.get("processing"))
        if "proc" in data:
            p = out_dir / f"{stem}_origin_bundle.csv"
            fx = {round(v, 12): i for i, v in enumerate(fit.get("x") or [])}
            fp = fit.get("provenance") or {}
            with p.open("w", newline="", encoding="utf-8") as fh:
                w = csv.writer(fh)
                w.writerow(
                    [
                        "x",
                        "y",
                        "y_smooth",
                        "y_fit",
                        "residual",
                        "fit_target_y",
                        "x_unit",
                        "y_unit",
                        "fit_space",
                        "fit_target",
                        "smoothing_window",
                        "selected_iterations",
                        "iteration_sources",
                        "uncertainty_note",
                        "sem_iterations",
                        "shot_noise",
                    ]
                )
                bars = [data["proc"].get(k) or [None] * len(data["proc"]["x"]) for k in ("sem", "shot")]
                sm = data["proc"].get("smooth") or [None] * len(data["proc"]["x"])

                def at(key, i):
                    values = fit.get(key) or []
                    return values[i] if i is not None and i < len(values) else None

                for xv, yv, sv, sem, shot in zip(data["proc"]["x"], data["proc"]["y"], sm, *bars):
                    i = fx.get(round(xv, 12)) if xv is not None else None
                    w.writerow(
                        [
                            xv,
                            yv,
                            sv,
                            at("y_fit", i),
                            at("residuals", i),
                            at("plot_y", i),
                            data["info"].get("x_unit"),
                            "dimensionless" if req.get("mode", "contrast") == "contrast" else data["info"].get("unit"),
                            fit.get("plot_y_label") or req.get("mode", "contrast"),
                            fp.get("fit_target"),
                            fp.get("smoothing_window"),
                            json.dumps(fp.get("selected_iterations", [])),
                            json.dumps(fp.get("iteration_sources", [])),
                            fp.get("uncertainty_note", ""),
                            sem,
                            shot,
                        ]
                    )
            written.append(str(p))
    if req.get("detectors_raw") and src:
        ds = ws.dataset(src, req.get("mode", "contrast"))
        if len(ds.detectors) > 1:
            p = out_dir / f"{stem}__detectors_raw.csv"
            with p.open("w", newline="", encoding="utf-8") as fh:
                w = csv.writer(fh)
                w.writerow(
                    ["detector_id", "detector_label", *_raw_axis_names(ds), "signal", "reference", "contrast", "difference"]
                )
                for det, tr in ds.detectors.items():
                    if tr.scan_dim == "scan2d" and tr.signal2d is not None and tr.reference2d is not None:
                        xs, ys = np.asarray(tr.x2d, float), np.asarray(tr.y2d, float)
                        for r, c in np.ndindex(xs.shape):
                            s, ref = tr.signal2d[r, c], tr.reference2d[r, c]
                            w.writerow(
                                [
                                    det,
                                    tr.detector_label,
                                    xs[r, c],
                                    ys[r, c],
                                    s,
                                    ref,
                                    (ref - s) / ref if ref else "",
                                    ref - s,
                                ]
                            )
                    else:
                        for i, xv in enumerate(tr.x_ns):
                            s, ref = tr.signal[i], tr.reference[i]
                            w.writerow(
                                [det, tr.detector_label, xv, "", s, ref, (ref - s) / ref if ref else "", ref - s]
                            )
            written.append(str(p))
    if req.get("time_trace") and src:
        ds = ws.dataset(src, req.get("mode", "reference"))
        p = out_dir / f"{stem}__time_trace.csv"
        with p.open("w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(
                [
                    "source_file",
                    "detector_id",
                    "source_point_index",
                    "elapsed_s",
                    "reference",
                    "signal",
                    "contrast",
                    "difference",
                    "scheduled_start_s",
                    "lateness_s",
                    "retries",
                    "n_points",
                    "laser488_lit_fraction",
                    "recorded_units",
                ]
            )
            for tr in ds.detectors.values():
                meta = tr.metadata or {}
                timing = meta.get("time_trace") if isinstance(meta.get("time_trace"), dict) else {}
                ref_only = bool(meta.get("reference_only"))
                idx = meta.get("source_point_indices") or list(range(len(tr.x_ns)))

                def val(values, i):
                    try:
                        v = float(values[i])
                        return v if math.isfinite(v) else ""
                    except Exception:
                        return ""

                for i, t in enumerate(tr.x_ns):
                    ref, sig = tr.reference[i], tr.signal[i]
                    contrast = (ref - sig) / ref if np.isfinite(sig) and ref else float("nan")
                    src_i = int(idx[i]) if i < len(idx) else i
                    w.writerow(
                        [
                            tr.source_path,
                            tr.detector_id,
                            src_i,
                            t,
                            val(tr.reference, i),
                            "" if ref_only else val(tr.signal, i),
                            "" if ref_only or not np.isfinite(contrast) else contrast,
                            "" if ref_only else ref - sig,
                            val(timing.get("scheduledSeconds") or [], i),
                            val(timing.get("latenessSeconds") or [], i),
                            val(timing.get("failedPoints") or [], i),
                            val(timing.get("nPoints") or [], i),
                            val(timing.get("laser488Lit") or [], i),
                            meta.get("value_unit", "counts"),
                        ]
                    )
        written.append(str(p))
    if req.get("spots_csv") and req.get("spots"):
        p = out_dir / f"{stem}__spots.csv"
        rows = [_named_spot(row, req.get("spot_axes")) for row in req["spots"]]
        keys = [k for k in rows[0].keys()] if rows else []
        with p.open("w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=keys)
            w.writeheader()
            w.writerows(rows)
        written.append(str(p))
    if req.get("map_comparison_csv") and (req.get("map_comparison") or req.get("map_comparison_request")):
        mc = req.get("map_comparison") or map_overlay(ws, *req["map_comparison_request"])
        p = out_dir / f"{stem}__map_comparison.csv"
        xe, ye = mc["x_edges"], mc["y_edges"]
        first, second = mc.get("x_label") or "x", mc.get("y_label") or "y"
        prim, sec, rgba = mc["cells"]["primary"], mc["cells"]["secondary"], mc["cells"]["rgba"]
        with p.open("w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(
                [
                    f"{first} low",
                    f"{first} high",
                    f"{second} low",
                    f"{second} high",
                    "primary_recorded",
                    "secondary_recorded",
                    "red",
                    "green",
                    "blue",
                    "coverage",
                ]
            )
            for r in range(len(prim)):
                for c in range(len(prim[r])):
                    w.writerow([xe[c], xe[c + 1], ye[r], ye[r + 1], prim[r][c], sec[r][c], *rgba[r][c]])
        written.append(str(p))
    if req.get("extra_csv"):
        for name, text in req["extra_csv"].items():
            p = out_dir / f"{stem}{name}"
            p.write_text(text, encoding="utf-8")
            written.append(str(p))
    return written, warnings
