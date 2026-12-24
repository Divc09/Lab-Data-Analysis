"""The 488 light a place on the sample had received before each scan, from what the files recorded.

Every file gives its start time, the stage position then, and the 488 exposures it contains: the lit stretches of a time
trace, or the timed exposures inside a run. Files at the same place form a chain. The place is followed from file to file,
because re-centring on a drifting particle moves the stage by up to a micrometre over a few hours.

Energies are at the laser head (power x time). A filter in the beam is known only from its note, so they are not the
energy on the sample; exposures behind different filters must not be added up without its transmission.
"""

from __future__ import annotations

import math

REACH_UM = 1.0


def light_before(files: list[dict], reach: float = REACH_UM) -> dict[str, dict]:
    """``files``: dicts with ``path``, ``started`` (epoch s), ``stage`` ({x, y}, um), ``light`` (see below), ``map``.

    ``light`` is None or {seconds, joules, mW, note, first, ended}; ``ended``: epoch s of the last light; ``first``: part of ``seconds`` given before the run's own
    first point, as (seconds, joules). Maps move the stage over the sample, so they do not count as a place, but one taken
    with the 488 on (``lit_map``) is listed as light that is not in the sum.
    Returns {path: {seconds, joules, since, exposures, uncounted}} for every file whose place and time are known; ``since``:
    seconds from the last light to the start of the run, None without any or when the run began with its own."""
    places: list[dict] = []
    out: dict[str, dict] = {}
    seen: set[tuple] = set()
    known = [f for f in files if f.get("started") is not None and f.get("stage") and all(f["stage"].get(a) is not None for a in "xy")]
    for f in sorted(known, key=lambda f: (f["started"], f["path"])):
        x, y = f["stage"]["x"], f["stage"]["y"]
        near = sorted((math.hypot(p["x"] - x, p["y"] - y), i) for i, p in enumerate(places))
        place = places[near[0][1]] if near and near[0][0] <= reach else None
        if f.get("map"):
            if f.get("lit_map") and place is not None:
                place["uncounted"].append(f["path"])
            continue
        if place is None:
            place = {"seconds": 0.0, "joules": 0.0, "last": None, "exposures": [], "uncounted": []}
            places.append(place)
        place.update(x=x, y=y)
        light = f.get("light")
        own = (light or {}).get("first") or (0.0, 0.0)
        since = None if own[0] or place["last"] is None else max(0.0, f["started"] - place["last"])
        out[f["path"]] = {"since": since, "seconds": place["seconds"] + own[0], "joules": place["joules"] + own[1],
                          "exposures": [*place["exposures"], *([{**light, "seconds": own[0], "joules": own[1], "path": f["path"], "started": f["started"], "own": True}] if own[0] else [])],
                          "uncounted": list(place["uncounted"])}
        run = (round(f["started"]), round(x, 2), round(y, 2))  # a checkpoint holds the same exposure as its finished file
        if light and light["seconds"] > 0 and run not in seen:
            seen.add(run)
            place["last"] = light.get("ended") or f["started"]
            place["seconds"] += light["seconds"]
            place["joules"] += light["joules"] or 0.0
            place["exposures"].append({**light, "path": f["path"], "started": f["started"]})
    return out
