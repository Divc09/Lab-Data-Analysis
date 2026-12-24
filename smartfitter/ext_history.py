"""The course of one scan: fluorescence, pauses and stage moves against the time each point was measured."""

from __future__ import annotations

import numpy as np

from nvfit.io_mat import _cell_pairs
from nvfit.run_history import recentring_on, run_history as history

from . import core


@core.plain_endpoint
def run_history(ws, path):
    raw = ws.parsed(path)
    data = raw.get("Data")
    if data is None:
        return None
    rates = {}
    for detector, name in (("detector1", "values"), ("detector2", "detector2Values")):
        values = np.asarray(getattr(data, name, None), dtype=object)
        if values.ndim in (1, 2) and values.size:
            rates[detector] = _cell_pairs(values)[0]
    try:
        found = history(data, rates, recentring_on(raw))
    except (IndexError, ValueError):  # values and diagnostics of different size: an interrupted save
        return None
    return core.clean(found) if found else None


ENDPOINTS = {"run_history": run_history}
