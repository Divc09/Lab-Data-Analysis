"""Practice runs for the tour: simulated measurements, written in the lab's own file format so the app treats them like
any other folder. Each file says that it is simulated in its name and in its notes; nothing here was measured."""

from __future__ import annotations

import os
import threading
from datetime import datetime

import numpy as np
from scipy.io import savemat

from . import core

VERSION = 1
SAID = "simulated practice run, not a measurement"
DAY = "20260115"
_LOCK = threading.Lock()
SPOTS = ((49.1, 49.3, 0.0, 1.0), (50.6, 50.9, 0.4, 0.75), (51.0, 48.9, -0.5, 0.55))  # x, y, height [um], brightness


def folder():
    return core.SETTINGS_DIR / core.PRACTICE


def _cells(reference, signal):
    out = np.empty(reference.shape, dtype=object)
    for at in np.ndindex(out.shape):
        out[at] = np.array([reference[at], signal[at]], float)
    return out


def _place(z, spot):
    return {"status": "read", "axes": np.array(["x", "y", "z"], dtype=object), "micrometers": np.array([*spot, z])}


def _write(name, info, reference, signal, analysis, notes, params, z=100.0, spot=(50.0, 50.0)):
    iterations = 1 if len(np.atleast_1d(info)) == 2 else reference.shape[1]
    path = folder() / f"{name}.mat"
    text = f"{notes} ({SAID})"
    for one in np.atleast_1d(info):
        one["notes"] = text
    done = np.ones(reference.shape) if iterations == 1 else np.full(reference.shape[0], float(iterations))
    savemat(path, {
        "Data": {"iteration": done, "values": _cells(reference, signal), "nPoints": np.ones(reference.shape),
                 "failedPoints": np.zeros(reference.shape)},
        "scanInfo": info,
        "params": {"collectionType": "counter", "nIterations": iterations, "perSecond": 1, "RFAmplitude": 10, **params},
        "progress": {"status": "completed", "completedIterations": iterations, "currentIteration": iterations,
                     "targetIterations": iterations, "hasPartialIteration": 0},
        "metadata": {"runStatus": "completed", "saveType": "final", "scanNotes": text, "stagePositionAtStart": _place(z, spot)},
        "analysis": analysis,
    })
    when = datetime.strptime("_".join(name.rsplit("_", 2)[1:]), "%Y%m%d_%H%M%S").timestamp()
    os.utime(path, (when, when))


def _curve(rng, name, x, contrast, *, parameter, identifier, notes, rate=6.0e5, noise=0.004, iterations=8, params=None):
    """contrast = (reference - signal) / reference, the convention of the saved files."""
    drift = 1 + 0.02 * np.sin(np.linspace(0, 3, iterations))[None, :]
    reference = rate * drift * (1 + noise * rng.standard_normal((x.size, iterations)))
    signal = rate * drift * (1 - contrast[:, None]) * (1 + noise * rng.standard_normal((x.size, iterations)))
    r, s = reference.mean(1), signal.mean(1)
    step = float(x[1] - x[0])
    info = {"bounds": np.array([x[0], x[-1]]), "stepSize": step, "nSteps": x.size, "parameter": parameter,
            "identifier": identifier, "address": 5}
    line = lambda y, label: {"x": x, "y": y, "xLabel": parameter, "yLabel": label}  # noqa: E731
    _write(name, info, reference, signal, {
        "dimension": 1, "averageContrast": line((r - s) / r, "Contrast"), "averageReference": line(r, "Reference"),
        "averageSignal": line(s, "Signal")}, notes,
        {"scanBounds": info["bounds"], "scanStepSize": step, "piTime": 50, "RFResonanceFrequency": 2.87, **(params or {})}, spot=SPOTS[0][:2])


def _map(rng, name, height, notes):
    x, y = np.linspace(48, 52, 41), np.linspace(48, 52, 41)
    gx, gy = np.meshgrid(x, y, indexing="ij")
    rate = np.full(gx.shape, 2.2e4)
    for sx, sy, sz, bright in SPOTS:
        wide = 0.24 * np.sqrt(1 + ((height - sz) / 0.6) ** 2)
        rate += 2.4e5 * bright * (0.24 / wide) ** 2 * np.exp(-((gx - sx) ** 2 + (gy - sy) ** 2) / (2 * wide**2))
    seconds = 0.05
    reference = rng.poisson(rate * seconds) / seconds
    info = np.empty(2, dtype=object)
    for i, (axis, v) in enumerate((("x", x), ("y", y))):
        info[i] = {"bounds": np.array([v[0], v[-1]]), "stepSize": 0.1, "nSteps": v.size, "parameter": axis,
                   "identifier": "PI Stage"}
    sheet = lambda z, label: {"x": y, "y": x, "z": z, "xLabel": "y", "yLabel": "x", "zLabel": label}  # noqa: E731
    none = np.zeros_like(reference)
    _write(name, info, reference, none, {
        "dimension": 2, "averageContrast": sheet(none, "Contrast"), "averageReference": sheet(reference, "Reference"),
        "averageSignal": sheet(none, "Signal")}, notes,
        {"sequenceTimePerDataPoint": seconds, "contrastVSReference": "ref"}, z=100.0 + height)


def _make():
    rng = np.random.default_rng(20260115)
    folder().mkdir(parents=True, exist_ok=True)
    for i, height in enumerate((-1.0, -0.5, 0.0, 0.5, 1.0)):
        _map(rng, f"Practice_XYScan_{DAY}_09{10 + 6 * i}00", height, "Stage scan")
    f = np.linspace(2.84, 2.90, 61)
    dips = sum(0.022 / (1 + ((f - at) / 0.0032) ** 2) for at in (2.8625, 2.8775))
    _curve(rng, f"Practice_ODMR_{DAY}_101500", f, dips, parameter="frequency", identifier="SRS RF", notes="ODMR")
    t = np.arange(0, 1001, 20.0)
    for clock, mhz in (("104000", 5.0), ("151000", 4.6)):
        rabi = 0.012 - 0.012 * np.cos(2 * np.pi * mhz * 1e-3 * t) * np.exp(-t / 900)
        _curve(rng, f"Practice_Rabi_{DAY}_{clock}", t, rabi, parameter="duration", identifier="Pulse Blaster", notes="Rabi",
               noise=0.0025, iterations=20)
    tau = np.arange(1000, 1201001, 40000.0)
    for clock, t1 in (("112000", 310e3), ("131500", 260e3), ("142000", 205e3), ("160500", 215e3)):
        _curve(rng, f"Practice_T1_{DAY}_{clock}", tau, 0.004 + 0.034 * np.exp(-tau / t1), parameter="duration",
               identifier="Pulse Blaster", notes="T1", noise=0.003, iterations=10)


@core.plain_endpoint
def tour_examples(ws):
    """Writes the practice runs once and gives back their folder."""
    with _LOCK:
        stamp = folder() / "version.txt"
        try:
            ready = stamp.read_text(encoding="utf-8") == str(VERSION) and len(list(folder().glob("*.mat"))) == 12
        except OSError:
            ready = False
        if not ready:
            _make()
            stamp.write_text(str(VERSION), encoding="utf-8")
    return {"folder": str(folder())}


ENDPOINTS = {"tour_examples": tour_examples}
