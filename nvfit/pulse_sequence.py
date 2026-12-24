"""The pulse sequence saved with a scan: which channels were on, for how long, and which pulses the scan swept.

``metadata.dataInfo`` holds the sequence as loaded into the PulseBlaster (one entry per instruction, durations in ns,
starting with a loop marker). ``scanInfo.address`` numbers the swept pulses without that marker, so an address is
directly the zero-based index into the saved list. Durations of swept pulses are those of one scan point.
"""

from __future__ import annotations

import re

import numpy as np

SIGNAL = "Signal"  # marks the half of the sequence that carries the signal


def _text(value) -> str:
    return value if isinstance(value, str) else ""


def _channels(value) -> list[str]:
    if isinstance(value, str):
        return [value] if value else []
    return [str(v) for v in np.ravel(value) if isinstance(v, str) and v]


def _saved_list(metadata) -> list:
    info = getattr(metadata, "dataInfo", None)
    if not isinstance(info, np.ndarray) or info.ndim != 2 or info.shape[1] != 2:
        return []
    for key, value in info:
        if str(key).strip().lower() == "pulse sequence":
            return [p for p in np.ravel(value) if hasattr(p, "duration") and hasattr(p, "activeChannels")]
    return []


def read_sequence(raw: dict) -> list[dict]:
    """Every pulse inside the loop: channels, duration_ns, label, swept. Empty when the file holds none."""
    pulses = _saved_list(raw.get("metadata"))
    if not pulses:
        return []
    scan = raw.get("scanInfo")
    address = getattr(scan, "address", None)
    try:
        swept = {int(a) for a in np.asarray(address, float).ravel() if np.isfinite(a)} if address is not None else set()
    except (TypeError, ValueError):
        swept = set()
    out = []
    for index, pulse in enumerate(pulses):
        kind = _text(getattr(pulse, "directionType", "")).lower()
        if kind in ("start loop", "end loop", "stop"):
            if kind == "end loop":
                break
            continue
        try:
            duration = float(np.ravel(pulse.duration)[0])
        except (TypeError, ValueError, IndexError):
            continue
        if not np.isfinite(duration) or duration < 0:
            continue
        out.append({
            "channels": _channels(pulse.activeChannels), "duration_ns": duration,
            "label": _text(getattr(pulse, "notes", "")), "swept": index in swept,
        })
    return out


def _merge(pulses: list[dict], channel: str) -> list[dict]:
    """Uninterrupted stretches with ``channel`` on (a pulse split over several instructions is one pulse)."""
    out = []
    before = False
    for pulse in pulses:
        on = channel in pulse["channels"]
        if on and before:
            out[-1]["duration_ns"] += pulse["duration_ns"]
            out[-1]["swept"] |= pulse["swept"]
        elif on:
            out.append({"duration_ns": pulse["duration_ns"], "label": pulse["label"], "swept": pulse["swept"]})
        before = on
    return out


def swept_label(pulses: list[dict]) -> str:
    """One name for what the scan swept, from the labels the sequence gave those pulses ('' when they disagree)."""
    names = set()
    for pulse in pulses:
        if pulse["swept"]:
            name = re.sub(r"\([^)]*\)|\b(?:sig|signal|ref|reference)\b|\d+", " ", pulse["label"], flags=re.IGNORECASE)
            names.add(" ".join(name.split()))
    name = names.pop() if len(names) == 1 else ""
    return name if len(name) >= 3 else ""


def describe_sequence(pulses: list[dict]) -> dict:
    """RF pulses of the signal half and the experiment they make up, from the pulses alone (no text)."""
    signal = [p for p in pulses if SIGNAL in p["channels"]] or pulses
    rf = _merge(signal, "RF")
    second = sorted({c for p in pulses for c in p["channels"] if c.upper().startswith("RF") and c != "RF"})
    swept = [p for p in signal if p["swept"]]
    kind = None
    if swept and not second:
        if any(p["swept"] for p in rf):
            kind = "Rabi"
        elif len(rf) <= 1:
            kind = "T1"
        elif len(rf) == 2:
            kind = "Ramsey"
        elif rf[0]["duration_ns"] < 0.8 * np.median([p["duration_ns"] for p in rf[1:-1]]):
            # A coherence sequence opens with a pi/2 pulse, shorter than the pi pulses after it.
            # Pulses of one length are a train, not an echo.
            kind = "SpinEcho" if len(rf) == 3 else "DynamicDecoupling"
    return {"type": kind, "rf_pulses": len(rf), "rf_ns": [p["duration_ns"] for p in rf], "refocusing": max(0, len(rf) - 2), "second_rf": second,
            "swept": any(p["swept"] for p in pulses), "swept_label": swept_label(pulses)}
