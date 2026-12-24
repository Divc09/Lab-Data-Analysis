"""Fit-range check: refit with points dropped from the start and from the end (auto-registered by server.make_handler)."""

from __future__ import annotations

from copy import deepcopy

import numpy as np

from nvfit import range_check
from nvfit.fit_workflows import aligned_sem

from . import core
from .ext_iterations import lock_model_choice
from .ext_planning import PREFERRED


@core.analysis_result
def fit_range_check(ws, path, detector, mode, proc=None, spec=None):
    """How the fitted values move when the range shrinks. Nothing about the accepted fit changes."""
    proc, spec = deepcopy(proc or {}), deepcopy(spec or {})
    if spec.get("robust"):
        raise ValueError("The range check uses ordinary fits; turn off robust fitting.")
    if spec.get("fit_smoothed"):
        raise ValueError("The range check needs independent points; fit the unsmoothed data.")
    spec["multistart"] = min(int(spec.get("multistart") or 4), 4)
    tr, x, y, exp_type, cfg, locks = core.fit_inputs(ws, path, detector, mode, proc, spec)
    full, _ = core.fit_dispatch(tr, x, y, exp_type, cfg, locks, spec)
    if not full.success:
        raise ValueError("The fit did not converge; the range check needs a converged fit.")
    extras = full.extras or {}
    fixed, locked = lock_model_choice(spec, {"model": full.model_name, "extras": extras})
    free = [n for i, n in enumerate(full.param_names) if full.free_mask is None or full.free_mask[i]]
    if extras.get("t1_prep_mode") == "normalized_1_minus_data":
        free = [n for n in free if n not in ("A", "y0")]  # each refit rescales the data, so these are not comparable
    if not free:
        raise ValueError("Every parameter is locked.")
    target = np.asarray(extras["plot_y"], float) if extras.get("plot_y") is not None else np.asarray(y, float)
    residuals = target - np.asarray(full.y_fit, float)
    sem = aligned_sem(tr, x) if extras.get("sem_weights_applied") else None
    value = dict(zip(full.param_names, (float(v) for v in full.params)))
    rows = []
    for side, dropped, low, high in range_check.subsets(x, len(full.param_names)):
        row = {"side": side, "dropped": dropped, "x_min": low, "x_max": high, "params": {}, "error": None}
        rows.append(row)
        try:
            inputs = core.fit_inputs(ws, path, detector, mode, proc, {**fixed, "range_min": low, "range_max": high})
            subset, _ = core.fit_dispatch(*inputs, fixed)
        except Exception as exc:
            row["error"] = str(exc)
            continue
        if not subset.success or list(subset.param_names) != list(full.param_names):
            row["error"] = "did not converge" if not subset.success else "needed a different model"
            continue
        z = range_check.shift_scores(full, x, residuals, (x >= low) & (x <= high), sem)
        for i, name in enumerate(subset.param_names):
            if name in free:
                row["params"][name] = {"value": float(subset.params[i]), "error": float(subset.errors[i]),
                                       "shift": float(subset.params[i]) - value[name], "z": z.get(name)}
    if not rows:
        raise ValueError(f"{len(x)} points are too few to drop any and still fit {len(full.param_names)} parameters.")
    return core.clean({
        "rows": rows, "points": int(len(x)), "range": [float(np.min(x)), float(np.max(x))], "model": full.model_name,
        "full": {n: {"value": value[n], "error": float(full.errors[full.param_names.index(n)])} for n in free},
        "verdicts": {n: range_check.verdict(rows, n) for n in free},
        "headline": next((n for n in PREFERRED if n in free), free[0]), "limit": range_check.LIMIT,
        "detector": tr.detector_id, "mode": mode, "processing": proc, "requested_spec": spec, "locked": locked,
    })


ENDPOINTS = {"fit_range_check": fit_range_check}
