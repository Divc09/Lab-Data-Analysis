"""Colour shift of a two-detector scan: does the emission spectrum change along it?"""

from __future__ import annotations

from nvfit.colour_shift import colour_shift as compute

from . import core


@core.plain_endpoint
def colour_shift(ws, path):
    traces = ws.dataset(path).detectors
    if not {"detector1", "detector2"} <= traces.keys():
        return None
    return core.clean(compute(traces["detector1"], traces["detector2"]))


ENDPOINTS = {"colour_shift": colour_shift}
