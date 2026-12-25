"""Pictures of saved batch fits: the points and the fitted curve of each row, small enough to show a whole folder at once."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from . import core

POINTS = 90


def small_curve(series: dict, points: int = POINTS) -> dict | None:
    """x, y and fit as whole numbers 0..1000; y and fit share one scale. Long traces as the mean of equal parts."""
    x, y, fit = (np.asarray([np.nan if v is None else v for v in series.get(k) or []], float) for k in ("x", "input_y", "y_fit"))
    if len(x) != len(y):
        return None
    has_fit = len(fit) == len(x) and np.isfinite(fit).any()
    ok = np.isfinite(x) & np.isfinite(y) & (np.isfinite(fit) if has_fit else True)
    x, y, fit = x[ok], y[ok], fit[ok] if has_fit else np.array([])
    if len(x) < 2:
        return None
    order = np.argsort(x, kind="stable")
    x, y, fit = x[order], y[order], fit[order] if has_fit else fit
    if len(x) > 2 * points:
        parts = np.array_split(np.arange(len(x)), points)
        x, y = (np.array([v[p].mean() for p in parts]) for v in (x, y))
        fit = np.array([fit[p].mean() for p in parts]) if has_fit else fit
    both = np.concatenate([y, fit])
    low, high = float(both.min()), float(both.max())

    def scaled(v, lo, hi):
        return np.rint(1000 * (v - lo) / (hi - lo)).astype(int).tolist() if hi > lo else [500] * len(v)

    return {"x": scaled(x, float(x.min()), float(x.max())), "y": scaled(y, low, high), "fit": scaled(fit, low, high) if has_fit else None}


@core.plain_endpoint
def batch_curves(ws, manifest_path, rows):
    from nvfit.batch_manifest import load_manifest

    wanted, out = set(rows), {}
    for row in load_manifest(manifest_path, validate_sources=False)["rows"]:
        if row["row_id"] not in wanted:
            continue
        saved = next((o["path"] for o in row.get("outputs") or [] if o["path"].endswith("_result.json")), None)
        try:
            out[row["row_id"]] = small_curve(json.loads(Path(saved).read_text(encoding="utf-8")).get("series") or {}) if saved else None
        except (OSError, ValueError):
            out[row["row_id"]] = None
    return out


ENDPOINTS = {"batch_curves": batch_curves}
