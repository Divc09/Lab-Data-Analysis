"""The one number a fit is usually made for (T1, T2, π time, line centre), as flat columns for tables."""

from __future__ import annotations

import math
import re

from .units import unit_scale

FAMILY = {"DEERFrequency": "ODMR", "DEERDuration": "Rabi", "DEERDecay": "SpinEcho"}
COLUMNS = ("result", "value", "error", "unit", "low_68", "high_68", "low_95", "high_95")
# family: (label, metric in ns, the fitted parameter it equals)
_TIMES = {
    "T1": ("T1", "T1_ns", ("T1",)),
    "SpinEcho": ("T2 (per arm)", "T2_ns", ("T2",)),
    "DynamicDecoupling": ("T2,DD", "T2_dd_ns", ("T2",)),
    "Ramsey": ("T2*", "T2_star_ns", ("T2_star", "tau")),
}


def _number(value):
    return float(value) if isinstance(value, (int, float)) and math.isfinite(value) else None


def trace_headline(ends: dict | None) -> dict:
    """COLUMNS for a time trace that was not fitted: how far its level moved from start to end (light_log.trace_ends)."""
    out = dict.fromkeys(COLUMNS, "")
    change = ends and (ends["net_change"] or ends["change"])
    if ends and ends["dark"]:
        out.update(result="No light above the 488-off level")
    elif change:
        error = change["error"] if change["error"] is not None else ""
        out.update(result="Change above 488 off" if ends["net_change"] else "Change", value=change["value"], error=error, unit="%")
    return out


def headline(exp_type: str, result, metrics: dict, x_unit: str = "", intervals: dict | None = None) -> dict:
    """COLUMNS for one fit; all blank when the model has no single headline value. An open end of a range is blank."""
    out = dict.fromkeys(COLUMNS, "")
    p = {n: float(v) for n, v in zip(result.param_names, result.params)}
    e = {n: float(v) for n, v in zip(result.param_names, result.errors)}
    family = FAMILY.get(exp_type, exp_type)
    label = value = error = name = None
    unit, factor = x_unit, 1.0
    if family in _TIMES and _TIMES[family][1] in metrics:
        label, key, names = _TIMES[family]
        name = next((n for n in names if n in p), None)
        value, unit = metrics[key], "ns"
        factor = unit_scale(x_unit or "ns", "ns")
        error = e[name] * factor if name else None
    elif family == "Rabi" and "pi_time_ns" in metrics:
        label, value, unit = "π time", metrics["pi_time_ns"], "ns"
        error = metrics.get("pi_time_ns_err", metrics.get("pi_time_ns_nominal_err"))
    elif "tau_s" in p:
        label, name, value, error, unit = "Decay time", "tau_s", p["tau_s"], e["tau_s"], "s"
    else:
        lines = sorted((n for n in p if re.fullmatch(r"(x0|center)(_\d+)?", n)), key=lambda n: p[n])
        if lines:
            name = lines[0]
            label = "Centre" if len(lines) == 1 else f"Centre (lowest of {len(lines)})"
            value, error, unit = p[name], e[name], x_unit or ("GHz" if family == "ODMR" else "")
    if _number(value) is None:
        return out
    out.update(result=label, value=float(value), error=_number(error) if _number(error) is not None else "", unit=unit)
    for level, tag in zip((intervals or {}).get(name, {}).get("levels", []), ("68", "95")):
        for side in ("low", "high"):
            if level[side] is not None:
                out[f"{side}_{tag}"] = level[side] * factor
    return out
