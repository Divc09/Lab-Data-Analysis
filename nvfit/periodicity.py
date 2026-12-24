"""Periodic signals in unevenly sampled time traces: a full-resolution Lomb-Scargle periodogram and its tones."""

from __future__ import annotations

import math

import numpy as np

OVERSAMPLE = 5  # frequency points per 1/duration, so a narrow peak cannot fall between two of them
FALSE_ALARM = 0.01
MIN_CYCLES = 5  # slower than this is drift, not a repeating signal


def _trig_sums(t: np.ndarray, h: np.ndarray, df: float, n: int) -> tuple[np.ndarray, np.ndarray]:
    """sum(h cos wt), sum(h sin wt) at w = 2 pi df (0..n-1), by spreading h on a grid (Press & Rybicki, 1989)."""
    size = 1 << math.ceil(math.log2(n * 8))
    where = (t * size * df) % size
    grid, order = np.zeros(size), 6
    first = np.floor(where).astype(int) - order // 2 + 1
    offset = where - first
    nodes = np.arange(order)
    for j in nodes:  # Lagrange weights of the ``order`` nearest grid points
        weight = np.ones_like(where)
        for k in nodes:
            if k != j:
                weight *= (offset - k) / (j - k)
        np.add.at(grid, (first + j) % size, h * weight)
    spectrum = np.fft.rfft(grid)[:n]
    return spectrum.real, -spectrum.imag


def power(t: np.ndarray, y: np.ndarray, df: float, n: int) -> np.ndarray:
    """Normalized Lomb-Scargle power (0 to 1, the share of the variance) at df, 2 df, ... n df."""
    c, s = _trig_sums(t, y, df, n + 1)
    c2, s2 = _trig_sums(t, np.ones_like(t), 2 * df, n + 1)
    c, s, c2, s2 = c[1:], s[1:], c2[1:], s2[1:]
    r = np.hypot(c2, s2)
    phase = 0.5 * np.arctan2(s2, c2)
    yc, ys = c * np.cos(phase) + s * np.sin(phase), s * np.cos(phase) - c * np.sin(phase)
    cc, ss = 0.5 * (len(t) + r), 0.5 * (len(t) - r)
    with np.errstate(divide="ignore", invalid="ignore"):
        out = yc**2 / cc + np.where(ss > 1e-9 * len(t), ys**2 / ss, 0.0)
    return np.clip(out / float(y @ y), 0.0, 1.0)


def background(freq: np.ndarray, p: np.ndarray) -> np.ndarray:
    """Mean noise power at each frequency: a straight line in log-log through the neighbourhood.

    Drift and wander fall steeply with frequency, so a flat local level would leave their slow end standing out.
    The logarithm of exponentially distributed noise power averages 0.577 below the logarithm of its mean, with a
    spread of 1.28. The line's own standard error is added, which matters for short traces and at the ends of the band.
    """
    u, v = np.log(freq), np.log(np.maximum(p, 1e-300))
    centres = np.geomspace(freq[0], freq[-1], 100)
    reach = 20 * OVERSAMPLE * freq[0]
    level = []
    for c in centres:
        lo, hi = np.searchsorted(freq, [min(c / 1.6, c - reach), max(c * 1.6, c + reach)])
        x, y = u[max(lo, 0):hi] - math.log(c), v[max(lo, 0):hi]
        use = np.ones(len(x), bool)
        for _ in range(3):  # leave out tones standing far above the line
            slope, at = np.polyfit(x[use], y[use], 1)
            use = y - (at + slope * x) < 2.2
        x = x[use]
        error = 1.28 * math.sqrt(OVERSAMPLE * (1 / len(x) + np.mean(x) ** 2 / np.sum((x - np.mean(x)) ** 2)))
        level.append(at + 0.5772 + error)
    return np.exp(np.interp(u, np.log(centres), level))


def false_alarm(z: float, independent: int) -> float:
    """Chance that noise alone gives a peak z times its mean power anywhere (Baluev, MNRAS 385, 1279 (2008))."""
    return -math.expm1(-independent * math.sqrt(max(z, 0.0)) * math.exp(-z))


def analyse(t, y, max_tones: int = 5) -> dict:
    """Periodogram of ``y`` and the tones that stand out from the noise around them.

    Each tone is fitted, removed and the rest searched again, so the side lobes of a strong tone are not reported.
    A tone must be there in both halves of the trace. A drifting trace has high power at low frequency; judging against the local background keeps that from counting.
    """
    t, y = np.asarray(t, float), np.asarray(y, float)
    t = t - t.min()
    span = float(t.max())
    top = 0.5 / float(np.median(np.diff(np.unique(t))))
    df = 1.0 / (OVERSAMPLE * span)
    n = int(top / df)
    freq = df * np.arange(1, n + 1)
    mean, rest = float(np.mean(y)), y - np.mean(y)
    data = rest  # what is left when only the tones reported so far are taken out
    variance = float(np.mean(rest**2))
    keep = freq >= 1.0 / span
    independent = max(int(keep.sum() / OVERSAMPLE), 1)
    tones, first, noise = [], None, None
    for _ in range(max_tones + 1):
        p = power(t, rest, df, n)
        b = np.ones_like(p)
        b[keep] = background(freq[keep], p[keep])
        if first is None:
            first, noise = p, b
        ratio = np.where(freq >= MIN_CYCLES / span, p / b, 0.0)
        best = int(np.argmax(ratio))
        chance = false_alarm(float(ratio[best]), independent)
        if len(tones) == max_tones or not chance < FALSE_ALARM:
            break
        w = 2 * np.pi * freq[best]
        fine = w + 2 * np.pi * df * np.linspace(-1, 1, 21)
        fits = [np.linalg.lstsq(np.column_stack([np.cos(v * t), np.sin(v * t), np.ones_like(t)]), rest, rcond=None) for v in fine]
        sizes = [float(np.hypot(f[0][0], f[0][1])) for f in fits]
        k = int(np.argmax(sizes))
        a = fits[k][0]
        wave = a[0] * np.cos(fine[k] * t) + a[1] * np.sin(fine[k] * t)
        # A bump, a step or a realignment also puts power at some frequency, but only while it happens.
        steady = all(float(wave[h] @ (data[h] - np.mean(data[h]))) > 0.3 * float(wave[h] @ wave[h])
                     for h in (t < span / 2, t >= span / 2) if h.any())
        rest = rest - wave - a[2]
        hz = float(fine[k] / (2 * np.pi))
        if not steady:
            continue
        data = data - wave - a[2]
        tones.append({"freq_hz": hz, "period_s": 1.0 / hz, "amplitude": sizes[k], "relative": sizes[k] / abs(mean) if mean else None,
                      "false_alarm": float(chance)})
    z = 10.0
    for _ in range(20):  # invert false_alarm(z) = FALSE_ALARM
        z = math.log(independent * math.sqrt(z) / -math.log1p(-FALSE_ALARM))
    level = noise * z
    return {"freq_hz": freq[keep], "power": first[keep], "threshold": np.minimum(level, 1.0)[keep], "nyquist_hz": top,
            "resolution_hz": 1.0 / span, "min_hz": MIN_CYCLES / span, "variance": variance, "tones": tones}


def thin(x: np.ndarray, *series: np.ndarray, limit: int = 3000) -> list[np.ndarray]:
    """Fewer points for plotting on a log axis; each bin keeps its highest value of the first series."""
    if len(x) <= limit:
        return [x, *series]
    edges = np.unique(np.searchsorted(x, np.geomspace(x[0], x[-1], limit)))
    ends = np.append(edges[1:], len(x))
    pick = np.array([a + int(np.argmax(series[0][a:b])) for a, b in zip(edges, ends)])
    return [x[pick], *(s[pick] for s in series)]
