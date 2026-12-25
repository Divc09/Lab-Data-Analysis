"""Small pictures of files for the run list: a few points of a curve, or a coarse map. Kept on disk between sessions."""

from __future__ import annotations

import base64
import json
import os
import threading
from pathlib import Path

import numpy as np

from . import core
from .files import write_file

VERSION = 2  # raise it when the pictures change, so stored ones are made again
MAX_KEPT = 6000
_lock = threading.RLock()
_kept: dict[str, dict] | None = None
_path: Path | None = None
_later: threading.Timer | None = None


def _store() -> dict[str, dict]:
    global _kept, _path
    path = core.SETTINGS_DIR / "previews.json"
    if _kept is None or _path != path:
        _path = path
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            _kept = data if isinstance(data, dict) else {}
        except Exception:
            _kept = {}
    return _kept


def _save_soon() -> None:
    """One write for a whole scroll through the list: the store holds thousands of pictures."""
    global _later
    with _lock:
        if _later is None or not _later.is_alive():
            _later = threading.Timer(2.0, _save)
            _later.daemon = True
            _later.start()


def _save() -> None:
    with _lock:
        kept = _store()
        while len(kept) > MAX_KEPT:
            kept.pop(next(iter(kept)))
        try:
            write_file(_path, json.dumps(kept, separators=(",", ":")))
        except OSError:
            pass  # a picture that cannot be kept is made again next time


def curve(x, y, points: int = 64) -> dict | None:
    """x and y as whole numbers 0..1000 of their own range; long traces as the mean of equal parts."""
    x, y = np.asarray([np.nan if v is None else v for v in x], float), np.asarray([np.nan if v is None else v for v in y], float)
    ok = np.isfinite(x) & np.isfinite(y)
    x, y = x[ok], y[ok]
    if len(x) < 2:
        return None
    if len(x) > 2 * points:
        parts = np.array_split(np.arange(len(x)), points)
        x, y = np.array([x[p].mean() for p in parts]), np.array([y[p].mean() for p in parts])

    def scaled(v):
        lo, hi = float(v.min()), float(v.max())
        return np.rint((v - lo) / ((hi - lo) or 1) * 1000).astype(int).tolist()

    return {"x": scaled(x), "y": scaled(y)}


def coarse(z, most: int = 44) -> dict | None:
    """The map in at most ``most`` cells a side (means of blocks), 0..255 between its 1 and 99.5 percentiles."""
    z = np.asarray(z, float)
    if z.ndim != 2 or not np.isfinite(z).any():
        return None
    rows, cols = (np.array_split(np.arange(n), min(n, most)) for n in z.shape)
    with np.errstate(all="ignore"):
        small = np.array([[np.nanmean(z[np.ix_(r, c)]) if np.isfinite(z[np.ix_(r, c)]).any() else np.nan for c in cols] for r in rows])
    lo, hi = np.nanpercentile(small, [1, 99.5])
    level = np.nan_to_num(np.clip((small - lo) / ((hi - lo) or 1), 0, 1)) * 255
    return {"rows": len(rows), "cols": len(cols), "cells": base64.b64encode(np.rint(level).astype(np.uint8).tobytes()).decode("ascii")}


def _values(rows):
    return [[np.nan if v is None else v for v in r] for r in rows]


def picture(ws, path: str) -> dict:
    data = core.trace_payload(ws, path, None, "contrast", {})
    m = data.get("map")
    if m:
        z = m["z"].get("reference") or m["z"].get("signal") or m["z"]["value"]
        out = coarse(_values(z))
        if out is None:
            return {"kind": "none"}
        span = [abs(float(v[-1]) - float(v[0])) * len(v) / max(1, len(v) - 1) for v in (m["x"], m["y"])]
        return {"kind": "map", "span": [round(s, 6) for s in span], **out}
    if data["info"].get("reference_only"):
        data = core.trace_payload(ws, path, None, "reference", {})
    proc = data["proc"]
    found = curve(proc["x"], proc["y"])
    return {"kind": "trace" if data["info"]["type"] == "TimeTrace" else "points", **found} if found else {"kind": "none"}


def _stamp(path: str) -> tuple[list, str]:
    st = os.stat(path)
    return [VERSION, st.st_mtime_ns, st.st_size], os.path.normcase(path)


def keep(path: str, made: dict) -> None:
    """A picture that was made while the file was read for the list."""
    stamp, key = _stamp(path)
    with _lock:
        _store()[key] = {"stamp": stamp, "picture": made}
    _save_soon()


@core.plain_endpoint
def previews(ws, paths):
    """One small picture per file; {"kind": "none"} where there is nothing to draw."""
    out, new = {}, False
    for path in paths[:60]:
        try:
            stamp, key = _stamp(path)
        except OSError:
            stamp, key = None, path
        with _lock:
            hit = _store().get(key)
        if hit and hit.get("stamp") == stamp:
            out[path] = hit["picture"]
            continue
        ws.give_way()
        try:
            out[path] = core.clean(picture(ws, path))
        except Exception:
            out[path] = {"kind": "none"}
        if stamp:
            with _lock:
                _store()[key] = {"stamp": stamp, "picture": out[path]}
            new = True
    if new:
        _save_soon()
    return out


ENDPOINTS = {"previews": previews}
