"""Starting guesses for damped oscillations.

``y = b(x)·β + e(x)·m(x)·[c·cos(2πfx) + s·sin(2πfx)]`` is linear in β, c and s once the frequency f and the envelope e
are fixed. So a grid over f and the decay time, with a linear least-squares solve at every point, finds the
oscillation without guessing amplitude, phase or offset. Unlike the largest FFT bin it is not pulled away by a slow
drift or by an oscillation that has decayed long before the end of the scan, and it accepts uneven sampling.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

MAX_FREQUENCIES = 20000
_CHUNK = 512


@dataclass(frozen=True)
class OscillationGuess:
    f: float  # cycles per unit x
    tau: float
    n: float
    c: float  # coefficient of cos(2πfx)
    s: float  # coefficient of sin(2πfx)
    base: np.ndarray  # coefficients of the background columns
    rss: float  # weighted residual sum of squares

    @property
    def amplitude(self) -> float:
        return float(np.hypot(self.c, self.s))

    @property
    def phase(self) -> float:
        """φ in A·cos(2πfx + φ)."""
        return float(np.arctan2(-self.s, self.c))


def nyquist(x: np.ndarray) -> float:
    """Highest frequency these x values can tell apart from a slower one: 1 / (2 · smallest step)."""
    steps = np.diff(np.unique(np.asarray(x, dtype=float)))
    steps = steps[steps > 1e-3 * np.median(steps)] if len(steps) else steps  # rounding is not a real step
    return 0.5 / float(np.min(steps)) if len(steps) else float("inf")


def envelope(x, tau: float, n: float) -> np.ndarray:
    return np.exp(-(np.abs(np.asarray(x, dtype=float) / tau) ** n))


def scan_damped_oscillation(
    x, y, *, f_min: float, f_max: float, background=None, modulation=None, weights=None,
    exponents=(1.0, 2.0), n_tau: int = 12, count: int = 4,
) -> list[OscillationGuess]:
    """The ``count`` best separate frequencies, best first, each with its best envelope.

    ``background`` holds extra linear columns (default: a constant). ``modulation`` is the fixed factor m(x), for
    example the beat of a hyperfine multiplet with a known splitting.
    """
    x, y = np.asarray(x, dtype=float), np.asarray(y, dtype=float)
    span = float(np.ptp(x)) if x.size else 0.0
    if x.size < 6 or span <= 0 or not f_max > f_min > 0:
        return []
    root_w = np.ones_like(y) if weights is None else np.sqrt(np.asarray(weights, dtype=float))
    base = np.ones((x.size, 1)) if background is None else np.asarray(background, dtype=float)
    factor = root_w if modulation is None else root_w * np.asarray(modulation, dtype=float)
    q, _ = np.linalg.qr(base * root_w[:, None])
    yw = y * root_w
    yr = yw - q @ (q.T @ yw)  # what the background alone cannot explain
    total = float(yr @ yr)
    step = 1.0 / (4.0 * span)  # four points per natural line width
    freqs = np.linspace(f_min, f_max, int(np.clip(np.ceil((f_max - f_min) / step) + 1, 8, MAX_FREQUENCIES)))
    dx = span / max(1, x.size - 1)
    shapes = [(tau, n) for tau in np.geomspace(max(3.0 * dx, span / 200.0), 1.5 * span, n_tau) for n in exponents]
    best_rss, best_shape = np.full(freqs.size, np.inf), np.zeros(freqs.size, dtype=int)
    env = np.column_stack([envelope(x, tau, n) * factor for tau, n in shapes])
    for lo in range(0, freqs.size, _CHUNK):
        arg = 2.0 * np.pi * np.outer(freqs[lo: lo + _CHUNK], x)
        cos, sin = np.cos(arg), np.sin(arg)
        cy, sy = cos @ (env * yr[:, None]), sin @ (env * yr[:, None])  # frequency × shape
        env2 = env**2
        cc, ss, cs = (cos**2) @ env2, (sin**2) @ env2, (cos * sin) @ env2
        for col in q.T:  # remove the part of each oscillation that the background already covers
            qc, qs = cos @ (env * col[:, None]), sin @ (env * col[:, None])
            cc, ss, cs = cc - qc**2, ss - qs**2, cs - qc * qs
        det = cc * ss - cs**2
        usable = det > 1e-9 * np.maximum(cc * ss, 1e-300)
        gain = np.where(usable, (ss * cy**2 - 2 * cs * cy * sy + cc * sy**2) / np.where(usable, det, 1.0), 0.0)
        k = np.argmax(gain, axis=1)
        best_shape[lo: lo + _CHUNK] = k
        best_rss[lo: lo + _CHUNK] = total - gain[np.arange(k.size), k]
    left, right = np.r_[np.inf, best_rss[:-1]], np.r_[best_rss[1:], np.inf]
    minima = np.flatnonzero((best_rss <= left) & (best_rss <= right))
    picked: list[int] = []
    for i in minima[np.argsort(best_rss[minima])]:
        if all(abs(freqs[i] - freqs[j]) > 0.75 / span for j in picked):
            picked.append(int(i))
        if len(picked) >= count:
            break
    guesses = []
    for i in picked:
        (tau, n), f = shapes[best_shape[i]], float(freqs[i])
        e = envelope(x, tau, n) * factor
        design = np.column_stack([base * root_w[:, None], e * np.cos(2 * np.pi * f * x), e * np.sin(2 * np.pi * f * x)])
        coef = np.linalg.lstsq(design, yw, rcond=None)[0]
        rss = float(np.sum((design @ coef - yw) ** 2))
        guesses.append(OscillationGuess(f, float(tau), float(n), float(coef[-2]), float(coef[-1]), coef[:-2], rss))
    return guesses


def exponential_backgrounds(x, count: int = 3) -> list[tuple[float, np.ndarray]]:
    """(decay time, [1, exp(-x/Td)]) pairs for a slowly drifting baseline."""
    x = np.asarray(x, dtype=float)
    span = max(float(np.ptp(x)), 1e-12)
    return [(float(td), np.column_stack([np.ones_like(x), np.exp(-x / td)])) for td in np.geomspace(span / 8, 2 * span, count)]
