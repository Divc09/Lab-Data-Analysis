"""What happened while a scan ran: when each point was measured, the fluorescence then, and where the stage was.

``Data.acquisitionDiagnostics`` stores, per scan point and iteration, ``startedAt``, ``finishedAt`` and the commanded
stage position after the move. Times are the computer clock; positions are in um.
"""

from __future__ import annotations

import numpy as np

AXES = ("X", "Y", "Z")
PAUSE_S = 1.0  # a longer break between two points, and PAUSE_FACTOR times the usual one, is a pause
PAUSE_FACTOR = 5.0


def _cells(data) -> np.ndarray | None:
    cells = getattr(data, "acquisitionDiagnostics", None)
    if cells is None:
        return None
    cells = np.asarray(cells, dtype=object)
    if not cells.size or cells.ndim not in (1, 2):
        return None
    return cells.reshape(cells.shape[0], -1)


def _stamp(cell, name: str) -> float:
    value = getattr(cell, name, None)
    try:
        return float(value.timestamp())
    except (AttributeError, OSError, OverflowError, ValueError):
        return np.nan


def _position(cell) -> list[float]:
    out = dict.fromkeys(AXES, np.nan)
    try:
        for name, value in np.asarray(getattr(cell, "stagePositionAfterMove", None), dtype=object).reshape(-1, 2):
            if str(name).upper() in out:
                out[str(name).upper()] = float(np.ravel(value)[0])
    except (IndexError, TypeError, ValueError):
        pass
    return [out[a] for a in AXES]


def point_times(data) -> tuple[np.ndarray, np.ndarray] | None:
    """Start and finish of every measurement in seconds, points x iterations (NaN where not measured)."""
    cells = _cells(data)
    if cells is None:
        return None
    start = np.array([[_stamp(c, "startedAt") for c in row] for row in cells])
    finish = np.array([[_stamp(c, "finishedAt") for c in row] for row in cells])
    return (start, finish) if np.isfinite(start).any() and np.isfinite(finish).any() else None


def recentring_on(raw) -> bool:
    """Whether the scan re-centred on the spot between points (``params.optimizationEnabled``)."""
    try:
        return bool(np.ravel(getattr(raw.get("params"), "optimizationEnabled", 0))[0])
    except (IndexError, TypeError, ValueError):
        return False


def run_timing(data, recentring: bool = False) -> dict[str, float]:
    """Seconds from the first point to the last, and per complete iteration including every pause; how far re-centring
    had moved the stage by the last point (um, commanded)."""
    times = point_times(data)
    if times is None:
        return {}
    start, finish = times
    out = {"measured_run_seconds": float(np.nanmax(finish) - np.nanmin(start))}
    whole = np.isfinite(start).all(axis=0) & np.isfinite(finish).all(axis=0)
    if whole.any():
        # Complete iterations only, from the first one's start to the last one's finish, so the breaks between them count.
        out["measured_iteration_seconds"] = float(finish[:, whole].max() - start[:, whole].min()) / int(whole.sum())
    out = {k: v for k, v in out.items() if v > 0}
    if recentring:
        cells, seen = _cells(data).ravel(), np.where(np.isfinite(start), start, np.nan).ravel()
        first, last = _position(cells[int(np.nanargmin(seen))]), _position(cells[int(np.nanargmax(seen))])
        out.update({f"recentring_move_{a.lower()}_um": round(q - p, 6) for a, p, q in zip(AXES, first, last) if np.isfinite(q - p)})
    return out


def run_history(data, rates: dict[str, np.ndarray], recentring: bool = False) -> dict | None:
    """``rates``: reference counts per detector, points x iterations. One entry per measurement, in time order."""
    times = point_times(data)
    if times is None:
        return None
    start, finish = times
    cells = _cells(data)
    order = np.argsort(start, axis=None, kind="stable")
    order = order[np.isfinite(start.ravel()[order]) & np.isfinite(finish.ravel()[order])]
    if len(order) < 2:
        return None
    t0 = float(start.ravel()[order[0]])
    begin, end = start.ravel()[order] - t0, finish.ravel()[order] - t0
    gap = begin[1:] - end[:-1]
    long = np.flatnonzero((gap > PAUSE_S) & (gap > PAUSE_FACTOR * max(float(np.median(gap)), 0.0)))
    place = np.array([_position(c) for c in cells.ravel()[order]])
    moved = {}
    for k, axis in enumerate(AXES):
        column = place[:, k]
        if np.isfinite(column).all() and np.ptp(column) > 1e-6:
            moved[axis] = column - column[0]
    level, per_iteration, error = {}, {}, {}
    for name, rate in rates.items():
        rate = np.asarray(rate, float).reshape(start.shape)
        seen = np.isfinite(rate)
        mean = np.divide(np.where(seen, rate, 0.0).sum(axis=1), seen.sum(axis=1), out=np.full(len(rate), np.nan), where=seen.any(axis=1))
        with np.errstate(divide="ignore", invalid="ignore"):
            # With several iterations each point is compared with itself, so the shape of the scan drops out.
            share = rate / (mean[:, None] if rate.shape[1] > 1 else np.nanmean(rate))
        level[name] = share.ravel()[order]
        if rate.shape[1] > 1:
            whole = np.isfinite(share).all(axis=0)
            per_iteration[name] = [float(np.mean(share[:, j])) if whole[j] else None for j in range(rate.shape[1])]
            if len(share) > 2:  # standard error of each mean, from the scatter of its points
                error[name] = [float(np.std(share[:, j], ddof=1) / np.sqrt(len(share))) if whole[j] else None for j in range(rate.shape[1])]
    point, iteration = np.unravel_index(order, start.shape)
    return {
        "t": (begin + end) / 2, "point": point, "iteration": iteration, "level": level, "per_iteration": per_iteration, "error": error,
        "moved": moved, "pauses": [[float(end[i]), float(begin[i + 1])] for i in long], "recentring": bool(recentring),
        "duration": float(end[-1]), "measuring": float(np.sum(end - begin)), "iterations": int(start.shape[1]), "points": int(start.shape[0]),
    }
