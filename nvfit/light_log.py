"""When the 488 was on during a time trace, read from the switch log the acquisition saves (never from names or notes).

The log holds the command times; the light follows by the saved delays. Compared on 300 recent traces, the brightness
settles about 0.25 s after the logged light-on time and can start to fade 0.1 s before the logged light-off time, so
samples count as steadily lit only from SETTLE_S after the first to FADE_S before the second.
"""

from __future__ import annotations

from datetime import datetime

import numpy as np

SETTLE_S = 0.3
FADE_S = 0.15
EDGE_POINTS = 7  # samples averaged at each end of a segment, as in the live log's SEG lines


def _number(value):
    try:
        out = float(np.ravel(value)[0])
    except (TypeError, ValueError, IndexError):
        return None
    return out if np.isfinite(out) else None


def _delay(event: dict, fallback) -> float:
    """Seconds from the command to the light, as logged for this switch."""
    try:
        light = datetime.fromisoformat(str((event.get("details") or {})["lightEstimated"]))
        return (light - datetime.fromisoformat(str(event["startedAt"]))).total_seconds()
    except (KeyError, TypeError, ValueError, AttributeError):
        return _number(fallback) or 0.0


def light_log(timing: dict, x) -> dict | None:
    """Lit intervals, tracking pauses and a state per sample; None when the trace has neither.

    ``state``: 1 steadily lit, 0 off, -1 while switching (or partly lit). Times are on the trace's own axis.
    """
    x = np.asarray(x, float)
    events = [e for e in (timing.get("events") or []) if isinstance(e, dict)]
    laser = timing.get("laser488") if isinstance(timing.get("laser488"), dict) else {}
    tracking, intervals = [], []
    switches = 0
    for event in events:
        span = np.ravel(np.asarray(event.get("elapsedSeconds", []), dtype=float)) if event.get("elapsedSeconds") is not None else np.array([])
        if not span.size or not np.isfinite(span[0]):
            continue
        kind = event.get("type")
        if kind == "optimization":
            tracking.append({"start": float(span[0]), "end": float(span[-1])})
        elif kind == "laser488On":
            switches += 1
            power = _number((event.get("details") or {}).get("setpoint_mW")) if isinstance(event.get("details"), dict) else None
            intervals.append({
                "start": float(span[0]) + _delay(event, laser.get("lightOnDelay_s")), "end": None,
                "setpoint_mW": power if power is not None else _number(laser.get("setpoint_mW")),
            })
        elif kind == "laser488Off" and intervals and intervals[-1]["end"] is None:
            switches += 1
            intervals[-1]["end"] = float(span[0]) + _delay(event, laser.get("lightOffDelay_s"))
    if not tracking and not switches and not laser:
        return None
    note = laser.get("note")
    out = {
        "scheduled": bool(laser), "note": note if isinstance(note, str) else "", "intervals": intervals,
        "tracking": tracking, "spans": [], "state": None, "exposure_s": None,
    }
    if not (intervals or laser) or not x.size:
        return out
    state = np.zeros(len(x), int)
    lit = np.asarray(timing.get("laser488Lit") or [], float)
    exposure = 0.0
    for interval in intervals:
        start, end = interval["start"], interval["end"]
        last = end if end is not None else float(x[-1])
        exposure += max(0.0, last - start)
        # The brightness is already moving at the command itself, so the off level stops before it.
        state[(x > start - SETTLE_S) & (x < last + SETTLE_S)] = -1
        steady = (x >= start + SETTLE_S) & (x <= last - (FADE_S if end is not None else 0.0))
        if lit.shape == x.shape:
            steady &= lit >= 1
        state[steady] = 1
    if lit.shape == x.shape:
        state[(state == 0) & (lit > 0)] = -1
    for interval in intervals:
        last = interval["end"] if interval["end"] is not None else np.inf
        inside = np.flatnonzero((state == 1) & (x >= interval["start"]) & (x <= last))
        if inside.size:
            out["spans"].append([float(x[inside[0]]), float(x[inside[-1]])])
    out.update(state=state.tolist(), exposure_s=exposure)
    return out


def lit_samples(log: dict | None, x, bin_size: int = 1) -> np.ndarray | None:
    """Mask of the (possibly binned) samples taken under steady 488 light; None when there is nothing to choose."""
    if not log or not log["spans"] or log["state"] is None:
        return None
    x = np.asarray(x, float)
    finite = np.unique(x[np.isfinite(x)])
    # A bin counts only when all its samples do: its centre lies half a bin inside.
    margin = 0.5 * (bin_size - 1) / bin_size * float(np.median(np.diff(finite))) if bin_size > 1 and finite.size > 1 else 0.0
    keep = np.zeros(len(x), bool)
    for lo, hi in log["spans"]:
        tiny = 1e-9 * max(1.0, abs(hi))
        keep |= (x >= lo + margin - tiny) & (x <= hi - margin + tiny)
    return keep if keep.any() and not keep.all() else None


def segments(log: dict | None, x, y) -> list[dict]:
    """Each lit stretch between switches and re-centrings: its level at both ends, and what re-centring brought back."""
    if not log or log["state"] is None or not log["spans"]:
        return []
    x, y = np.asarray(x, float), np.asarray(y, float)
    out, before = [], None
    for index, (lo, hi) in enumerate(log["spans"]):
        cuts = [lo] + [p["start"] for p in log["tracking"] if lo < p["start"] < hi] + [np.inf if index == len(log["spans"]) - 1 else hi + 1e-9]
        for a, b in zip(cuts, cuts[1:]):
            inside = np.flatnonzero((x >= a) & (x < b) & (x <= hi) & np.isfinite(y))
            m = min(EDGE_POINTS, inside.size // 2)
            if m < 2:
                continue
            first, last = float(np.mean(y[inside[:m]])), float(np.mean(y[inside[-m:]]))
            out.append({
                "t0": float(x[inside[0]]), "t1": float(x[inside[-1]]), "n": int(inside.size), "edge_n": m,
                "mean": float(np.mean(y[inside])), "start": first, "end": last,
                "change": last / first - 1 if first else None,
                "recovery": first / before - 1 if before else None,
            })
            before = last
    return out


OFF_MOVED = 5.0  # sigma between the levels before and after the light from which each end of the trace gets its own
LIGHT_SEEN = 3.0  # sigma above the 488-off level a trace needs before a change of its light means anything


def off_level(log: dict | None, x, y) -> dict | None:
    """Mean of the samples taken with the 488 off.

    ``start`` and ``end`` are the levels that belong to the start and the end of the light. They are this same mean,
    unless the level before the light and the level after it clearly differ (``moved``), as when a room light changes.
    """
    if not log or log["state"] is None:
        return None
    x, y = np.asarray(x, float), np.asarray(y, float)
    dark = (np.asarray(log["state"]) == 0) & np.isfinite(y)

    def level(values):
        sd = float(np.std(values, ddof=1))
        return {"mean": float(np.mean(values)), "sd": sd, "n": int(values.size), "sem": sd / float(np.sqrt(values.size))}

    if np.count_nonzero(dark) < 2:
        return None
    out = level(y[dark])
    out.update(start=dict(out), end=dict(out), moved=False)
    if log["spans"]:
        before, after = y[dark & (x < log["spans"][0][0])], y[dark & (x > log["spans"][-1][1])]
        if min(before.size, after.size) >= 5:
            a, b = level(before), level(after)
            if abs(a["mean"] - b["mean"]) > OFF_MOVED * np.hypot(a["sem"], b["sem"]):
                out.update(start=a, end=b, moved=True)
    return out


def fitted_drop(result, x, off: dict | None = None) -> dict:
    """How far the fitted decay falls between the first and the last fitted sample, with its error.

    Measured above ``off`` (off_level) when that is known, else as a share of the whole level.
    """
    index = {n: i for i, n in enumerate(result.param_names)}
    if not {"background", "amplitude", "tau_s"} <= set(index) or not len(x):
        return {}
    ends = np.array([np.min(x), np.max(x)], float)
    dark = np.array([off["start"]["mean"], off["end"]["mean"]]) if off else np.zeros(2)

    def levels(p):
        return p[index["background"]] + p[index["amplitude"]] * np.exp(-ends / p[index["tau_s"]])

    def drop(p):
        a, b = levels(p) - dark
        return 100.0 * (1.0 - b / a)

    p = np.asarray(result.params, float)
    start, end = levels(p)
    if not np.isfinite(start) or start <= dark[0]:
        return {}
    out = {"start_level": float(start), "end_level": float(end), "drop_percent": float(drop(p))}
    if off is not None:
        out["off_level"] = float(off["mean"])
    if result.covariance is not None:
        cov = np.asarray(result.covariance, float)
        free = np.ones(len(p), bool) if result.free_mask is None else np.asarray(result.free_mask, bool)
        slope = np.zeros(len(p))
        for i in np.flatnonzero(free):
            step = min((s for s in (1e-4 * abs(p[i]), 1e-2 * np.sqrt(max(cov[i, i], 0.0))) if s > 0), default=0.0)
            if step:
                up, down = p.copy(), p.copy()
                up[i] += step
                down[i] -= step
                slope[i] = (drop(up) - drop(down)) / (2 * step)
        part = np.ix_(free, free)
        variance = float(slope[free] @ cov[part] @ slope[free]) if np.all(np.isfinite(cov[part])) else np.nan
        if np.isfinite(variance) and variance > 0:
            out["drop_percent_err"] = float(np.sqrt(variance))
    return out


def end_windows(log: dict | None, x, seconds: float | None = None) -> dict | None:
    """The first and last ``seconds`` of the light, or of the whole trace when nothing was switched.

    By default a quarter of that time, at most a minute; never more than half, so that the two do not overlap.
    """
    x = np.asarray(x, float)
    if not x.size:
        return None
    spans = (log or {}).get("spans") or []
    lo, hi = (spans[0][0], spans[-1][1]) if spans else (min(0.0, float(x[0])), float(x[-1]))
    width = min(60.0, (hi - lo) / 4) if not seconds else min(float(seconds), (hi - lo) / 2)
    if not width > 0:
        return None
    first, last = [lo, lo + width], [hi - width, hi]
    if spans:
        first[1], last[0] = min(first[1], spans[0][1]), max(last[0], spans[-1][0])
    return {"a": first, "b": last}


BLOCKS = 8


def window_mean(x, y, window) -> dict | None:
    """Mean of the samples in a window. Its error comes from the means of consecutive blocks about a straight line,
    so scatter shared by neighbouring samples counts and the decay itself does not. Simulated: 66 % of errors within
    one sigma for independent noise, 60 % when it lasts some 0.4 s; wandering over many seconds is underestimated."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    inside = (x >= window[0]) & (x <= window[1]) & np.isfinite(y)
    x, y = x[inside], y[inside]
    if not y.size:
        return None
    out = {"mean": float(np.mean(y)), "sem": None, "n": int(y.size)}
    if y.size < 4:
        return out
    size = max(1, y.size // BLOCKS)
    count = y.size // size
    bx, by = (np.mean(v[:count * size].reshape(count, size), axis=1) for v in (x, y))
    rest = by - np.polyval(np.polyfit(bx - bx.mean(), by, 1), bx - bx.mean())
    out["sem"] = float(np.sqrt(np.sum(rest**2) / (count - 2) / count))
    return out


def end_levels(x, y, windows: dict, off: dict | None = None) -> dict:
    """Level at the start (window A) and the end (B) of a trace and the change between them, in %.

    ``net_change`` is the same change above ``off``, the level measured with the 488 off (off_level); ``dark`` says that
    the start does not stand out from it, so that there is no light whose change could be given. Errors are one sigma,
    from the scatter within the windows; a sample that moved out of focus is not in them.
    """
    a, b = window_mean(x, y, windows["a"]), window_mean(x, y, windows["b"])
    out = {"start": a, "end": b, "change": None, "net_change": None, "dark": False}
    if not a or not b:
        return out

    def change(first, last, moved=False):
        above = a["mean"] - first["mean"]
        if not above > 0:
            return None
        left = (b["mean"] - last["mean"]) / above
        sem = None
        if a["sem"] is not None and b["sem"] is not None:
            # One level subtracted from both ends partly cancels; two levels do not.
            dark = np.hypot(last["sem"], left * first["sem"]) if moved else (1 - left) * first["sem"]
            sem = float(np.sqrt(b["sem"] ** 2 + (left * a["sem"]) ** 2 + dark**2) / above)
        return {"value": 100 * (left - 1), "error": None if sem is None else 100 * sem}

    nothing = {"mean": 0.0, "sem": 0.0}
    out["change"] = change(nothing, nothing)
    if off:
        first = off["start"]
        out["dark"] = bool(a["mean"] - first["mean"] < LIGHT_SEEN * np.hypot(a["sem"] or 0.0, first["sem"]))
        if not out["dark"]:
            out["net_change"] = change(first, off["end"], off["moved"])
    return out


def trace_ends(log: dict | None, x, y, kept=None, seconds: float | None = None, above_off: bool = True) -> dict | None:
    """``end_levels`` of a recorded trace: the samples ``kept`` (indices; all by default) that were taken with the 488
    steadily on, where the switch log says so. The level with the 488 off is used only when ``above_off``."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    kept = np.arange(len(x)) if kept is None else np.asarray(kept, int)
    lit = lit_samples(log, x)
    use = kept if lit is None else kept[lit[kept]]
    windows = end_windows(log, x[use], seconds)
    if windows is None:
        return None
    off = off_level({**log, "state": np.asarray(log["state"])[kept]}, x[kept], y[kept]) if above_off and log and log["state"] is not None else None
    out = {**end_levels(x[use], y[use], windows, off), "off": off, "windows": windows}
    # The level over the whole time between the two windows, above the level with the 488 off where that is known.
    whole = window_mean(x[use], y[use], (windows["a"][0], windows["b"][1]))
    if whole and off:
        sem = None if whole["sem"] is None else float(np.hypot(whole["sem"], off["sem"]))
        whole = {**whole, "mean": whole["mean"] - off["mean"], "sem": sem}
    return {**out, "whole": whole}
