"""The MATLAB console output saved with a run (``metadata.consoleLog``): why it stopped and how re-centring went."""

from __future__ import annotations

import re

_NUMBER = r"-?\d+(?:\.\d+)?(?:e[-+]?\d+)?"
_OPTIMUM = re.compile(rf"^Optimization ([XYZ]): ({_NUMBER})->({_NUMBER}), reference ({_NUMBER})->({_NUMBER}), "
                      rf"range=\[({_NUMBER}), ({_NUMBER})\], verification=(none|\[.*\])", re.MULTILINE)
_REJECTED = re.compile(r"Warning: Verification scan shows [^\n]*Keeping original position")
_STACK = re.compile(r"^\s*(?:\[?>?\s*In .+\(line \d+\)\]?|Error in .+\(line \d+\)|\^+)\s*$")


def clean(text: str) -> str:
    """The text as the MATLAB window showed it: links to source lines reduced to their words, no control characters."""
    text = re.sub(r"</?(?:a|strong)\b[^>]*>", "", text or "")
    return re.sub(r"[ \t]+$", "", text.replace("\x08", "").replace("\r", ""), flags=re.MULTILINE).strip()


def without_call_stacks(text: str) -> str:
    return "\n".join(line for line in text.split("\n") if not _STACK.match(line))


def stop_reason(text: str) -> str:
    """Why a run that did not complete stopped, in words; empty when the log does not say. The last cause counts."""
    found = ""
    for line in clean(text).split("\n"):
        if m := re.match(r"Scan ended early by stopCheck after (\d+) points", line):
            found = f"ended by its own stop check after {m[1]} points"
        elif m := re.match(r"Abort requested by file: (.*)", line):
            found = f"abort requested ({re.split(r'[\\/]', m[1].strip())[-1]})"
        elif re.match(r"STOP requested: ", line):
            found = "stop requested"
    return found


def recentring(text: str) -> dict | None:
    """Every axis search of the re-centring: how often a move was refused and how often the best position was the last
    one searched, where the true maximum may lie further out."""
    rows = [(m[1], *map(float, m.groups()[1:7])) for m in _OPTIMUM.finditer(text or "")]
    if not rows:
        return None
    axes = {}
    for axis, _, to, before, after, low, high in rows:
        a = axes.setdefault(axis, {"searches": 0, "edge": 0, "gain": []})
        a["searches"] += 1
        a["edge"] += min(abs(to - low), abs(to - high)) <= 1e-3 * (high - low)
        if before > 0:
            a["gain"].append(after / before)
    for a in axes.values():
        gains = sorted(a.pop("gain"))
        n = len(gains)
        a["median_gain"] = (gains[(n - 1) // 2] + gains[n // 2]) / 2 if n else None
    return {"axes": axes, "rejected": len(_REJECTED.findall(text))}
