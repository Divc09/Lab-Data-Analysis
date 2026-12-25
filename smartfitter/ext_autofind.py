"""Lazy AutoFind endpoints; parsing and plotting live in the GUI-independent nvfit modules."""

from __future__ import annotations

import os
from pathlib import Path

from . import core
from .ext_days import FOLDERS_MAX, neighbours

from nvfit.autofind import AutoFindStore

from .core import clean


def _store(ws):
    with ws._lock:
        if not hasattr(ws, "_autofind"):
            ws._autofind = AutoFindStore()
        return ws._autofind


@core.plain_endpoint
def autofind_discover(ws, path):
    return clean(_store(ws).discover(path))


@core.plain_endpoint
def autofind_near(ws, folders):
    """Which of the folders in use and of their neighbours hold searches, there or one level inside; the newest first.

    Opens no file. The search with the largest log stands for its folder: it went on longest.
    """
    seen, found = set(), {}
    todo = [(p, p, 1) for f in folders[:12] for p in neighbours(Path(f))]
    for top, folder, deeper in todo:
        key = os.path.normcase(str(folder))
        if key in seen or len(seen) > 8 * FOLDERS_MAX:
            continue
        seen.add(key)
        try:
            entries = list(os.scandir(folder))
        except OSError:
            continue
        for e in entries:
            low = e.name.lower()
            if deeper and e.is_dir() and not low.startswith((".", "__")):
                todo.append((top, Path(e.path), deeper - 1))
            # RH_*_log.mat are logs of re-honing, not of a search
            elif low.endswith("_log.mat") and not low.startswith("rh_"):
                st = e.stat()
                found.setdefault(str(top), []).append((st.st_mtime, st.st_size, e.path))
    return sorted(({"folder": top, "name": Path(top).name, "n": len(logs), "first": min(logs)[0], "last": max(logs)[0], "source": max(logs, key=lambda q: q[1])[2]}
                   for top, logs in found.items()), key=lambda r: -r["last"])


@core.plain_endpoint
def autofind_run(ws, source):
    return clean(_store(ws).payload(source))


@core.plain_endpoint
def autofind_log(ws, source):
    from nvfit.run_log import without_call_stacks

    text = _store(ws).run(source)["console"]
    return {"text": text, "short": without_call_stacks(text)}


@core.plain_endpoint
def autofind_maps(ws, source, mode="metric", offset=0, limit=12):
    return clean(_store(ws).map_batch(source, mode, offset, limit))


@core.plain_endpoint
def autofind_scan(ws, source, scan_id, mode="metric"):
    return clean(_store(ws).scan(source, scan_id, mode))


@core.plain_endpoint
def autofind_pursuit(ws, source, pursuit_id):
    return clean(_store(ws).pursuit(source, pursuit_id))


@core.plain_endpoint
def autofind_compare(ws, sources):
    if not sources or len(sources) > 24:
        raise ValueError("Select 1–24 runs for comparison.")
    store = _store(ws)
    return clean({"runs": [store.payload(p) for p in dict.fromkeys(sources)]})


@core.plain_endpoint
def autofind_export(ws, sources, directory, mode="metric", contours=False, scale="live"):
    from nvfit.autofind_figures import export_figure_set

    if not sources or len(sources) > 24:
        raise ValueError("Select 1–24 runs to export.")
    return clean(export_figure_set(_store(ws), sources, directory, mode, contours=contours, scale=scale))


ENDPOINTS = {name: fn for name, fn in list(globals().items()) if name.startswith("autofind_")}
