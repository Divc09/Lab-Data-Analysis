"""A better model for a fit whose residuals are larger than the shot noise of its points, or that misses the top of a peak."""

from __future__ import annotations

from copy import deepcopy

from nvfit.photon_noise import exceeds_shot_noise

from . import core

BIC_GAIN = 10.0


def _next_model(fit: dict, spec: dict) -> tuple[str, dict] | None:
    """The next model of the same family that a scan of this kind can call for: one more line, or a spread of T1."""
    model = str(fit.get("model") or "")
    if model in ("ODMR", "ODMRMulti") and not any(r and None not in r for r in spec.get("odmr_ranges") or []):
        lines = (len(fit["params"]) - 1) // 3 + 1
        if lines <= 8:
            return f"{lines} lines", {"odmr_multi": True, "odmr_auto_peaks": False, "odmr_peaks": lines}
    if model in ("T1Exp", "T1DecayExp"):
        return "a stretched exponential", {"t1_family": "Stretched exponential"}
    if model == "GaussianPeaks" and (peaks := (len(fit["params"]) - 1) // 3 + 1) <= 4:
        return f"{peaks} peaks", {"model": "GaussianPeaks", "peaks": peaks}
    return None


def _fails(fit: dict) -> bool:
    return bool(fit["extras"].get("shape_note")) if fit.get("model") == "GaussianPeaks" else exceeds_shot_noise(fit.get("shot_check"))


def _misses_shape(fit: dict) -> bool:
    """A peak fit whose neighbouring residuals follow each other: a shoulder or a second peak may be left over."""
    p_low = (fit.get("residual_check") or {}).get("p_low")
    return fit.get("model") == "GaussianPeaks" and p_low is not None and p_low < 0.01


def _pinned(fit: dict) -> bool:
    """Every peak is a peak of its own: height and width known to better than half their value. An added one that is not only soaks up background."""
    if fit.get("model") != "GaussianPeaks":
        return True
    own = [p for p in fit["params"] if p["name"].startswith(("amplitude", "sigma"))]
    return all(p.get("error") is not None and abs(p["error"]) < 0.5 * abs(p["value"]) for p in own)


@core.plain_endpoint
def fit_alternative(ws, path, detector, mode, proc=None, spec=None):
    """Try the next model when the current fit fails its check; None when nothing clearly does better.

    The check is the shot noise of a contrast, and for peaks in a line scan the brightest position (counts move with the
    laser and a focus is never exactly Gaussian); structure left in the residuals of a peak also calls for a try. The alternative must pass it, lower BIC by 10 ("very strong" evidence), keep
    every parameter off its bounds and, for peaks, know each height and width to better than half. The accepted fit is not changed."""
    spec = deepcopy(spec or {})
    if spec.get("robust") or spec.get("fit_smoothed") or core._locks(spec):
        return None
    base = core.run_fit(ws, path, detector, mode, proc or {}, spec)
    if not (_fails(base) or _misses_shape(base)):
        return None
    option = _next_model(base, spec)
    if option is None:
        return None
    label, patch = option
    try:
        other = core.run_fit(ws, path, detector, mode, proc or {}, {**spec, **patch})
    except ValueError:
        return None
    gain = float(base["bic"]) - float(other["bic"])
    if not other["success"] or other["bound_hits"] or _fails(other) or not _pinned(other) or gain < BIC_GAIN:
        return None
    return core.clean({"label": label, "patch": patch, "ratio": (base.get("shot_check") or {}).get("ratio"), "new_ratio": (other.get("shot_check") or {}).get("ratio"),
                       "bic_gain": gain, "params": [{k: p.get(k) for k in ("name", "value", "error", "unit")} for p in other["params"]]})


ENDPOINTS = {"fit_alternative": fit_alternative}
