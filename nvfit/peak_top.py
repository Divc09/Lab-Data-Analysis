"""Where a line scan is brightest, without assuming a peak shape."""

from __future__ import annotations

import numpy as np

from .models import gaussian_peaks

TOP = 0.7  # the parabola is fitted to the points in the upper 30 % of the peak
LEAST = 5
OFF_CENTRE = 0.1  # of the FWHM


def brightest_position(x, y, sigma=None) -> dict | None:
    """Maximum of a parabola through the points around the top: ``position`` and ``error`` in units of ``x``.

    ``sigma``: standard error of each point; without it the scatter around the parabola is used. ``edge`` is True when
    the scan is still rising at its end, so that the maximum lies outside. None when the data do not determine it.
    Simulated peaks (30 to 20,000 counts, December 2026): scatter over quoted error 0.97 to 1.08, 1.4 for the dimmest.
    """
    x, y = np.asarray(x, float), np.asarray(y, float)
    use = np.isfinite(x) & np.isfinite(y)
    known = sigma is not None and np.all(np.isfinite(np.asarray(sigma, float)[use])) and np.all(np.asarray(sigma, float)[use] > 0)
    s = np.asarray(sigma, float)[use] if known else np.ones(int(use.sum()))
    x, y = x[use], y[use]
    if len(x) < LEAST + 1 or not np.ptp(y):
        return None
    order = np.argsort(x)
    x, y, s = x[order], y[order], s[order]
    n, step = len(x), float(np.median(np.diff(x)))
    if step <= 0:
        return None
    level = np.convolve(np.pad(y, 1, mode="edge"), np.ones(3) / 3, "valid")
    k = int(np.argmax(level))
    cut = level.min() + TOP * (level[k] - level.min())
    a = b = k
    while a > 0 and level[a - 1] >= cut:
        a -= 1
    while b < n - 1 and level[b + 1] >= cut:
        b += 1
    while b - a + 1 < LEAST:
        if a > 0 and (b == n - 1 or level[a - 1] >= level[b + 1]):
            a -= 1
        else:
            b += 1
    u, top, w = (x[a : b + 1] - x[k]) / step, y[a : b + 1], 1 / s[a : b + 1] ** 2
    design = np.vander(u, 3)
    try:
        cov = np.linalg.inv((design.T * w) @ design)
    except np.linalg.LinAlgError:
        return None
    c2, c1, c0 = coef = cov @ ((design.T * w) @ top)
    scatter = float((w * (top - design @ coef) ** 2).sum()) / max(len(u) - 3, 1)
    cov = cov * (max(1.0, scatter) if known else scatter)
    peak = -c1 / (2 * c2) if c2 < 0 else np.inf
    if not u[0] <= peak <= u[-1]:
        # Still rising at the end of the scan, by more than the noise of the smoothed points there.
        rise = level[k] - level.min()
        noise = float(np.median(s)) if known else float(np.sqrt(scatter))
        return {"position": float(x[k]), "error": None, "edge": True} if k in (0, n - 1) and rise > 5 * noise else None
    slope = np.array([c1 / (2 * c2**2), -1 / (2 * c2), 0.0])
    return {"position": float(x[k] + peak * step), "error": float(np.sqrt(slope @ cov @ slope) * step), "edge": False}


def compare_with_fit(brightest: dict | None, params, errors, unit: str = "") -> str:
    """What the brightest position says about a Gaussian-peak fit (background, then amplitude, centre, sigma); "" if it agrees."""
    if not brightest:
        return ""
    if brightest["edge"]:
        return "The signal still rises at the end of the scan, so the maximum may lie outside it"
    params, errors = np.asarray(params, float), np.asarray(errors, float)
    centres, widths = params[2::3], np.abs(params[3::3])
    # Of maxima about as high as the highest, the nearest counts: noise decides which of two equal ones is brighter.
    grid = np.unique(np.concatenate([np.linspace(c - 2 * w, c + 2 * w, 401) for c, w in zip(centres, widths)]))
    curve = gaussian_peaks(grid, *params) - params[0]
    peak = np.flatnonzero((curve >= np.roll(curve, 1)) & (curve >= np.roll(curve, -1)) & (curve >= 0.9 * curve.max()))
    top = float(grid[peak[np.argmin(np.abs(grid[peak] - brightest["position"]))]]) if peak.size else float(grid[np.argmax(curve)])
    i = int(np.argmin(np.abs(centres - top)))
    off, error = brightest["position"] - top, float(np.hypot(brightest["error"], errors[2 + 3 * i] if np.isfinite(errors[2 + 3 * i]) else 0.0))
    if abs(off) <= max(3 * error, OFF_CENTRE * 2.354820045 * widths[i]):
        return ""
    space = f" {unit}" if unit else ""
    return (f"The scan is brightest at {brightest['position']:.2f}{space}, {abs(off):.2g}{space} from the {'nearest ' if len(centres) > 1 else ''}maximum of the fit, "
            f"so {'one Gaussian does' if len(centres) == 1 else f'{len(centres)} Gaussians do'} not describe its shape")
